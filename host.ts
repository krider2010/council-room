import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

interface Seat {
  id: string;
  label: string;
  modelId: string;
}

interface RoomMessage {
  id: string;
  sender: string;
  modelId?: string;
  text: string;
  at: number;
  agreed?: boolean;
  error?: boolean;
}

interface Room {
  id: string;
  topic: string;
  status: 'open' | 'closed';
  round: number;
  maxRounds: number;
  seats: Seat[];
  seatThreads: Record<string, string>;
  messages: RoomMessage[];
  createdAt: number;
  updatedAt: number;
  running?: boolean;
}

interface CatalogModel {
  label: string;
  provider: string;
  modelId: string;
}

const MODEL_CATALOG: CatalogModel[] = [
  // Anthropic (Claude subscription)
  { label: 'Claude Fable 5.2', provider: 'Claude', modelId: 'claude-subscription/claude-fable-5-2' },
  { label: 'Claude Sonnet 5.6', provider: 'Claude', modelId: 'claude-subscription/claude-sonnet-5-6' },
  { label: 'Claude Opus 5.6', provider: 'Claude', modelId: 'claude-subscription/claude-opus-5-6' },
  { label: 'Claude Haiku 5.5', provider: 'Claude', modelId: 'claude-subscription/claude-haiku-5-5' },
  // OpenAI (ChatGPT subscription)
  { label: 'GPT-6.3 Astra', provider: 'ChatGPT', modelId: 'chatgpt-subscription/gpt-6.3-astra' },
  { label: 'GPT-6.2 Sol', provider: 'ChatGPT', modelId: 'chatgpt-subscription/gpt-6.2-sol' },
  { label: 'GPT-6.2 Astra', provider: 'ChatGPT', modelId: 'chatgpt-subscription/gpt-6.2-astra' },
  { label: 'GPT-6.1 Terra', provider: 'ChatGPT', modelId: 'chatgpt-subscription/gpt-6.1-terra' },
  // OpenRouter
  { label: 'Gemini 4 Neon', provider: 'OpenRouter', modelId: 'openrouter/google/gemini-4-neon' },
  { label: 'Gemini Neon Latest', provider: 'OpenRouter', modelId: 'openrouter/~google/gemini-neon-latest' },
  { label: 'Gemini 4 Hydrogen', provider: 'OpenRouter', modelId: 'openrouter/google/gemini-4-hydrogen' },
  { label: 'Gemini 4 Carbon', provider: 'OpenRouter', modelId: 'openrouter/google/gemini-4-carbon' },
  { label: 'Grok 4.7', provider: 'OpenRouter', modelId: 'openrouter/x-ai/grok-4.7' },
  { label: 'Grok Latest', provider: 'OpenRouter', modelId: 'openrouter/~x-ai/grok-latest' },
  { label: 'DeepSeek V4.1 Flash', provider: 'OpenRouter', modelId: 'openrouter/deepseek/deepseek-v4.1-flash' },
  { label: 'DeepSeek Pro Latest', provider: 'OpenRouter', modelId: 'openrouter/~deepseek/deepseek-pro-latest' },
  { label: 'Kimi K3.1 Pro', provider: 'OpenRouter', modelId: 'openrouter/moonshotai/kimi-k3.1-pro' },
  { label: 'Mistral Large 4', provider: 'OpenRouter', modelId: 'openrouter/mistralai/mistral-large-4-0' },
  { label: 'Qwen4 35B-A3B', provider: 'OpenRouter', modelId: 'openrouter/qwen/qwen4-35b-a3b' },
  { label: 'GLM-5.4', provider: 'OpenRouter', modelId: 'openrouter/z-ai/glm-5.4' },
  { label: 'MiniMax-M4', provider: 'OpenRouter', modelId: 'openrouter/minimax/minimax-m4' },
  { label: 'Sonar Pro', provider: 'OpenRouter', modelId: 'openrouter/perplexity/sonar-pro' },
  { label: 'Claude Sonnet 5.6', provider: 'OpenRouter', modelId: 'openrouter/anthropic/claude-sonnet-5.6' },
  { label: 'GPT-6.3 Astra', provider: 'OpenRouter', modelId: 'openrouter/openai/gpt-6.3-astra' },
  { label: 'Auto Router', provider: 'OpenRouter', modelId: 'openrouter/openrouter/auto' },
];

const PRESET_MODELS = MODEL_CATALOG;
const CUSTOM_MODELS_KEY = 'customModels';

function providerFromModelId(modelId: string): string {
  const id = String(modelId || '');
  if (id.startsWith('claude-subscription/')) return 'Claude';
  if (id.startsWith('chatgpt-subscription/')) return 'ChatGPT';
  if (id.startsWith('openrouter/')) return 'OpenRouter';
  const first = id.split('/')[0];
  return first ? first.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : 'Custom';
}

const DEFAULT_MODELS_CSV =
  'openrouter/google/gemini-4-neon, claude-subscription/claude-sonnet-5-6, chatgpt-subscription/gpt-6.3-astra';

const STORAGE_KEY = 'rooms';
const WERK_TURN_TIMEOUT_MS = 180_000;
const MAX_SEATS = 6;

let stopped = false;
const inFlightRooms = new Set<string>();
const unregisterCallbacks: Array<() => void> = [];

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
}

function labelFromModelId(modelId: string): string {
  const known = PRESET_MODELS.find((p) => p.modelId === modelId);
  if (known) return known.label;
  const last = String(modelId || '').split('/').pop() || modelId;
  return last
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim() || modelId;
}

function parseDefaultModels(csv: string): Seat[] {
  const parts = String(csv || DEFAULT_MODELS_CSV)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const unique = Array.from(new Set(parts)).slice(0, MAX_SEATS);
  const list = unique.length > 0 ? unique : DEFAULT_MODELS_CSV.split(',').map((s) => s.trim());
  return list.map((modelId) => ({
    id: makeId('seat'),
    label: labelFromModelId(modelId),
    modelId,
  }));
}

function normalizeSeats(input: unknown, fallbackCsv: string): Seat[] {
  if (!Array.isArray(input) || input.length === 0) {
    return parseDefaultModels(fallbackCsv);
  }
  const seen = new Set<string>();
  const seats: Seat[] = [];
  for (const item of input) {
    if (seats.length >= MAX_SEATS) break;
    let modelId = '';
    let label = '';
    if (typeof item === 'string') {
      modelId = item.trim();
    } else if (item && typeof item === 'object') {
      modelId = String((item as any).modelId || (item as any).model || '').trim();
      label = String((item as any).label || '').trim();
    }
    if (!modelId || seen.has(modelId)) continue;
    seen.add(modelId);
    seats.push({
      id: makeId('seat'),
      label: label || labelFromModelId(modelId),
      modelId,
    });
  }
  return seats.length > 0 ? seats : parseDefaultModels(fallbackCsv);
}

function clampRounds(val: unknown, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 1) return Math.max(1, Math.min(10, Math.round(fallback || 3)));
  return Math.max(1, Math.min(10, Math.round(n)));
}

function extractLastAssistantText(events: unknown): string {
  if (!Array.isArray(events)) return '';
  for (let i = events.length - 1; i >= 0; i--) {
    const ev: any = events[i];
    if (!ev || typeof ev !== 'object') continue;
    const role = ev.role || ev.type || ev.kind;
    if (role === 'assistant' || role === 'assistant_message' || role === 'message') {
      if (ev.role && ev.role !== 'assistant') continue;
      if (typeof ev.text === 'string' && ev.text.trim()) return ev.text.trim();
      if (typeof ev.content === 'string' && ev.content.trim()) return ev.content.trim();
      if (Array.isArray(ev.content)) {
        const joined = ev.content
          .map((c: any) => (typeof c === 'string' ? c : typeof c?.text === 'string' ? c.text : ''))
          .filter(Boolean)
          .join('\n')
          .trim();
        if (joined) return joined;
      }
    }
  }
  return '';
}

export default {
  async onStart(ctx: any) {
    stopped = false;
    inFlightRooms.clear();

    const getSettings = () => ({
      defaultModels: String(ctx.settings.get('defaultModels') || DEFAULT_MODELS_CSV),
      maxRounds: clampRounds(ctx.settings.get('maxRounds'), 3),
      preferencesFile: String(ctx.settings.get('preferencesFile') || 'COUNCIL-PREFERENCES.md'),
    });

    const loadRooms = (): Record<string, Room> => {
      const raw = ctx.storage.get(STORAGE_KEY);
      if (!raw || typeof raw !== 'object') return {};
      return raw as Record<string, Room>;
    };

    const saveRooms = (rooms: Record<string, Room>) => {
      ctx.storage.set(STORAGE_KEY, rooms);
    };

    const normalizeRoom = (r: any): Room => ({
      id: r.id,
      topic: r.topic || 'Untitled',
      status: r.status === 'closed' ? 'closed' : 'open',
      round: Number(r.round || 0),
      maxRounds: clampRounds(r.maxRounds, 3),
      seats: Array.isArray(r.seats) ? r.seats : parseDefaultModels(getSettings().defaultModels),
      seatThreads: r.seatThreads && typeof r.seatThreads === 'object' ? r.seatThreads : {},
      messages: Array.isArray(r.messages) ? r.messages : [],
      createdAt: Number(r.createdAt || Date.now()),
      updatedAt: Number(r.updatedAt || Date.now()),
      running: inFlightRooms.has(r.id),
    });

    const listRoomsSorted = (): Room[] => {
      const rooms = loadRooms();
      return Object.values(rooms)
        .map(normalizeRoom)
        .sort((a, b) => b.updatedAt - a.updatedAt);
    };

    const getRoom = (roomId: string): Room | null => {
      const rooms = loadRooms();
      const room = rooms[roomId];
      return room ? normalizeRoom(room) : null;
    };

    const saveRoom = (room: Room): Room => {
      const rooms = loadRooms();
      const clean: Room = { ...room, updatedAt: Date.now() };
      delete clean.running;
      rooms[clean.id] = clean;
      saveRooms(rooms);
      const emitted = { ...clean, running: inFlightRooms.has(clean.id) };
      ctx.emit('room:updated', { room: emitted });
      return emitted;
    };

    const resolveWorkspaceDir = (hintPath?: string): string | null => {
      if (hintPath && typeof hintPath === 'string') return hintPath;
      try {
        const list = ctx.workspace.workspaces?.() ?? ctx.workspace.list?.() ?? [];
        for (const ws of list) {
          if (Array.isArray(ws.dirs) && ws.dirs.length > 0) {
            return ws.dirs[0];
          }
        }
      } catch {
        // ignore
      }
      return null;
    };

    const readPreferences = async (workspaceDir: string | null): Promise<string> => {
      if (!workspaceDir) return '';
      const { preferencesFile } = getSettings();
      if (!preferencesFile || path.isAbsolute(preferencesFile)) return '';
      const resolvedRoot = path.resolve(workspaceDir);
      const target = path.resolve(resolvedRoot, preferencesFile);
      if (!target.startsWith(resolvedRoot + path.sep) && target !== resolvedRoot) {
        return '';
      }
      try {
        const text = await readFile(target, 'utf8');
        const trimmed = text.trim();
        return trimmed.length > 6000 ? `${trimmed.slice(0, 6000)}\n...(truncated)` : trimmed;
      } catch {
        return '';
      }
    };

    const buildPrompt = (room: Room, seat: Seat, prefs: string): string => {
      const others = room.seats
        .filter((s) => s.id !== seat.id)
        .map((s) => s.label)
        .join(', ');

      const transcript =
        room.messages.length === 0
          ? '(No messages yet. You are opening the discussion.)'
          : room.messages
              .map((m) => `[${m.sender}${m.agreed ? ' | AGREE' : ''}]:\n${m.text}`)
              .join('\n\n---\n\n');

      const sections = [
        `Council Room discussion`,
        `Topic: ${room.topic}`,
        `Round: ${room.round} of ${room.maxRounds}`,
        `You are speaking as: ${seat.label}${others ? ` (in the room with: ${others})` : ''}`,
      ];

      if (prefs) {
        sections.push(`User preferences (${getSettings().preferencesFile}):\n${prefs}`);
      }

      sections.push(`Transcript so far:\n${transcript}`);
      sections.push(
        `Guidelines:\n` +
          `1. Respond directly to the topic and the other participants' points. Challenge weak assumptions, point out blind spots, or propose sharper alternatives.\n` +
          `2. Keep it concise (under 250 words), direct, and free of polite filler or repetition.\n` +
          `3. If you genuinely agree with the emerging consensus and have no substantial objection or addition, begin your reply with [AGREE] followed by a 1-2 sentence summary.`
      );

      return sections.join('\n\n');
    };

    const callWerkSeat = async (
      room: Room,
      seat: Seat,
      prompt: string,
      workspaceId?: string
    ): Promise<{ text: string; error?: boolean }> => {
      if (typeof ctx.threads?.create !== 'function') {
        return {
          text: 'Werk threads API is unavailable. Check that Council Room has threads.create permission.',
          error: true,
        };
      }
      const deliverFn =
        typeof ctx.threads?.deliver === 'function'
          ? (tid: string, payload: any) => ctx.threads.deliver(tid, payload)
          : typeof ctx.bots?.deliver === 'function'
            ? (tid: string, payload: any) => ctx.bots.deliver(tid, payload)
            : null;
      if (!deliverFn) {
        return {
          text: 'Thread delivery API is unavailable in this version of n8n Werk.',
          error: true,
        };
      }

      try {
        let threadId = room.seatThreads?.[seat.id];
        if (!threadId) {
          const created = await ctx.threads.create({
            title: `Council: ${seat.label} — ${room.topic.slice(0, 44)}`,
            workspaceId: workspaceId || undefined,
            groupKey: `council-room:${room.id}`,
            modelId: seat.modelId,
            systemPrompt:
              `You are ${seat.label}, participating in an open multi-model Council Room discussion. ` +
              `Think independently, challenge weak ideas or hidden assumptions from other participants, and keep replies concise (under 250 words). ` +
              `Do not edit files during the discussion.`,
          });
          threadId = typeof created === 'string' ? created : created?.id || created?.threadId;
          if (!threadId) {
            return { text: `Failed to create Werk thread for ${seat.modelId}.`, error: true };
          }
          const refreshed = getRoom(room.id);
          if (refreshed) {
            refreshed.seatThreads = { ...(refreshed.seatThreads || {}), [seat.id]: threadId };
            saveRoom(refreshed);
          }
        }

        const replyText = await new Promise<string>((resolve, reject) => {
          let settled = false;
          let unsub: (() => void) | undefined;
          const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            try { unsub?.(); } catch {}
            reject(
              new Error(`Timed out waiting for ${seat.label} (${seat.modelId}) after ${WERK_TURN_TIMEOUT_MS / 1000}s`)
            );
          }, WERK_TURN_TIMEOUT_MS);

          const finish = (err?: Error, text?: string) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            try { unsub?.(); } catch {}
            if (err) reject(err);
            else resolve(text || '');
          };

          if (typeof ctx.onTurnFinished === 'function') {
            unsub = ctx.onTurnFinished(async (ev: any) => {
              const evThreadId = ev?.threadId || ev?.id;
              if (evThreadId !== threadId) return;
              const direct =
                (typeof ev?.text === 'string' && ev.text.trim()) ||
                (typeof ev?.reply === 'string' && ev.reply.trim()) ||
                (typeof ev?.lastMessage === 'string' && ev.lastMessage.trim()) ||
                '';
              if (direct) {
                finish(undefined, direct);
                return;
              }
              try {
                const events = await ctx.threads.events?.(threadId);
                finish(undefined, extractLastAssistantText(events));
              } catch (e: any) {
                finish(e instanceof Error ? e : new Error(String(e)));
              }
            });
          }

          Promise.resolve(deliverFn(threadId!, { text: prompt })).catch((e: any) => {
            finish(e instanceof Error ? e : new Error(String(e)));
          });
        });

        if (!replyText) {
          return { text: `${seat.label} (${seat.modelId}) returned an empty response.`, error: true };
        }
        return { text: replyText };
      } catch (err: any) {
        return {
          text: `${seat.label} (${seat.modelId}) error: ${err?.message || String(err)}`,
          error: true,
        };
      }
    };

    const createRoom = (input: {
      topic?: string;
      seats?: Array<string | { label?: string; modelId: string }>;
      models?: Array<string | { label?: string; modelId: string }>;
      maxRounds?: number;
    }): Room => {
      const topic = String(input?.topic || '').trim();
      if (!topic) {
        throw new Error('Topic is required to start a Council Room.');
      }
      const settings = getSettings();
      const now = Date.now();
      const seats = normalizeSeats(input?.seats ?? input?.models, settings.defaultModels);
      const room: Room = {
        id: makeId('room'),
        topic,
        status: 'open',
        round: 0,
        maxRounds: clampRounds(input?.maxRounds, settings.maxRounds),
        seats,
        seatThreads: {},
        messages: [],
        createdAt: now,
        updatedAt: now,
      };
      return saveRoom(room);
    };

    const postMessage = (input: {
      roomId: string;
      message: string;
      sender?: string;
    }): { room: Room; message: RoomMessage } => {
      const room = getRoom(input?.roomId);
      if (!room) throw new Error(`Room not found: ${input?.roomId}`);
      const text = String(input?.message || '').trim();
      if (!text) throw new Error('Message cannot be empty.');
      const msg: RoomMessage = {
        id: makeId('msg'),
        sender: String(input?.sender || 'You').trim() || 'You',
        text,
        at: Date.now(),
        agreed: /^\s*\[AGREE\]/i.test(text),
      };
      room.messages = [...room.messages, msg];
      const saved = saveRoom(room);
      return { room: saved, message: msg };
    };

    const closeRoom = (roomId: string): Room => {
      const room = getRoom(roomId);
      if (!room) throw new Error(`Room not found: ${roomId}`);
      room.status = 'closed';
      return saveRoom(room);
    };

    const reopenRoom = (roomId: string): Room => {
      const room = getRoom(roomId);
      if (!room) throw new Error(`Room not found: ${roomId}`);
      room.status = 'open';
      return saveRoom(room);
    };

    const deleteRoom = (roomId: string): boolean => {
      const rooms = loadRooms();
      if (!rooms[roomId]) return false;
      delete rooms[roomId];
      saveRooms(rooms);
      ctx.emit('room:deleted', { roomId });
      return true;
    };

    const runRoundInternal = async (
      roomId: string,
      workspacePath?: string,
      workspaceId?: string
    ): Promise<{ room: Room; consensus: boolean; addedMessages: RoomMessage[] }> => {
      const initial = getRoom(roomId);
      if (!initial) throw new Error(`Room not found: ${roomId}`);
      if (initial.status !== 'open') {
        throw new Error('Room is closed. Reopen it before running another round.');
      }
      if (inFlightRooms.has(roomId)) {
        throw new Error('A round is already running for this room.');
      }

      inFlightRooms.add(roomId);
      const addedMessages: RoomMessage[] = [];
      let consensus = false;

      try {
        const cwd = resolveWorkspaceDir(workspacePath);
        const prefs = await readPreferences(cwd);

        const current = getRoom(roomId)!;
        current.round += 1;
        saveRoom(current);

        let agreedCount = 0;
        let activeCount = 0;

        for (const seat of current.seats) {
          if (stopped) break;
          const latest = getRoom(roomId);
          if (!latest || latest.status !== 'open') break;

          const prompt = buildPrompt(latest, seat, prefs);
          const reply = await callWerkSeat(latest, seat, prompt, workspaceId);
          const agreed = !reply.error && /^\s*\[AGREE\]/i.test(reply.text);

          if (!reply.error) {
            activeCount += 1;
            if (agreed) agreedCount += 1;
          }

          const msg: RoomMessage = {
            id: makeId('msg'),
            sender: seat.label,
            modelId: seat.modelId,
            text: reply.text,
            at: Date.now(),
            agreed,
            error: reply.error || false,
          };

          const refreshed = getRoom(roomId);
          if (!refreshed) break;
          refreshed.messages = [...refreshed.messages, msg];
          saveRoom(refreshed);
          addedMessages.push(msg);
        }

        const finalRoom = getRoom(roomId);
        if (finalRoom) {
          consensus = activeCount > 0 && agreedCount === activeCount;
          if (consensus || finalRoom.round >= finalRoom.maxRounds) {
            finalRoom.status = 'closed';
          }
          inFlightRooms.delete(roomId);
          const saved = saveRoom(finalRoom);

          try {
            ctx.triggers.emit('round_complete', {
              summary: `Council Room "${saved.topic}" finished round ${saved.round}/${saved.maxRounds}${consensus ? ' (consensus reached)' : ''}.`,
              details: [
                { label: 'Room', value: saved.id },
                { label: 'Topic', value: saved.topic },
                { label: 'Models', value: saved.seats.map((s) => s.label).join(', ') },
                { label: 'Round', value: `${saved.round}/${saved.maxRounds}` },
                { label: 'Status', value: saved.status },
                { label: 'Consensus', value: consensus ? 'Yes' : 'No' },
              ],
              fields: {
                roomId: saved.id,
                status: saved.status,
                consensus: consensus ? 'yes' : 'no',
              },
            });
          } catch (err) {
            ctx.log.warn('Failed to emit round_complete trigger', err);
          }

          return { room: saved, consensus, addedMessages };
        }

        throw new Error('Room was deleted while round was running.');
      } finally {
        if (inFlightRooms.has(roomId)) {
          inFlightRooms.delete(roomId);
          const r = getRoom(roomId);
          if (r) saveRoom(r);
        }
      }
    };

    const buildDraftPrompt = (room: Room): string => {
      const transcript =
        room.messages.length === 0
          ? '(No messages recorded yet.)'
          : room.messages
              .map((m) => `### ${m.sender}${m.agreed ? ' [AGREE]' : ''}\n${m.text}`)
              .join('\n\n');

      return [
        `Synthesize a clear, actionable outcome from the following Council Room discussion.`,
        ``,
        `**Topic:** ${room.topic}`,
        `**Models:** ${room.seats.map((s) => `${s.label} (${s.modelId})`).join(', ')}`,
        `**Rounds:** ${room.round}/${room.maxRounds} (${room.status})`,
        ``,
        `## Transcript`,
        transcript,
        ``,
        `## Deliverable`,
        `Summarize the strongest arguments, key trade-offs, where the models converged or disagreed, and concrete next steps.`,
      ].join('\n');
    };

    // --- Bot Trigger & Prompt Extension ---
    const unregTrigger = ctx.triggers.register({
      id: 'round_complete',
      label: 'Council round completed',
      description: 'Fires when a Council Room sparring round finishes.',
      fields: [
        {
          key: 'status',
          label: 'Room status',
          options: [
            { value: 'open', label: 'Open' },
            { value: 'closed', label: 'Closed' },
          ],
        },
        {
          key: 'consensus',
          label: 'Consensus reached',
          options: [
            { value: 'yes', label: 'Yes' },
            { value: 'no', label: 'No' },
          ],
        },
      ],
      example: 'Summarize the latest Council Room round and highlight key disagreements.',
    });
    if (typeof unregTrigger === 'function') unregisterCallbacks.push(unregTrigger);

    const unregBotPrompt = ctx.extendBotPrompt(() =>
      [
        'You have access to the Council Room mod tools (`mod:council-room`):',
        '- `room_start` (topic, models?, maxRounds?): open a multi-model sparring room with any Werk model IDs (e.g. Gemini Neon, Claude, GPT, Grok, DeepSeek).',
        '- `room_post` (roomId, message, sender?): post steering context or follow-up questions into an active room.',
        '- `room_round` (roomId): run one round where each seated model responds and challenges the others.',
        '- `room_read` (roomId?): read the full transcript and status of a room (or list rooms).',
        '- `room_close` (roomId): close a room once enough signal has been gathered.',
        'Use these tools whenever the user wants multiple models to pressure-test an idea, product decision, or design.',
      ].join('\n')
    );
    if (typeof unregBotPrompt === 'function') unregisterCallbacks.push(unregBotPrompt);

    // --- Agent Tools (mod:council-room) ---
    ctx.tools.register({
      name: 'room_start',
      description: 'Start a new Council Room multi-model discussion with flexible Werk model seats.',
      inputSchema: {
        type: 'object',
        properties: {
          topic: { type: 'string', description: 'Topic, idea, or decision to discuss.' },
          models: {
            type: 'array',
            items: { type: 'string' },
            description:
              'Optional list of 1-6 Werk model IDs (e.g. ["openrouter/google/gemini-4-neon", "claude-subscription/claude-sonnet-5-6", "openrouter/x-ai/grok-4.7"]). Uses default seats if omitted.',
          },
          maxRounds: {
            type: 'number',
            description: 'Maximum number of sparring rounds (1-10).',
          },
        },
        required: ['topic'],
      },
      run: async (args: any) => {
        const room = createRoom(args || {});
        return { ok: true, room };
      },
    });

    ctx.tools.register({
      name: 'room_post',
      description: 'Post a message into an existing Council Room.',
      inputSchema: {
        type: 'object',
        properties: {
          roomId: { type: 'string', description: 'Council Room ID.' },
          message: { type: 'string', description: 'Message content to post.' },
          sender: { type: 'string', description: 'Optional sender label (default: You).' },
        },
        required: ['roomId', 'message'],
      },
      run: async (args: any) => {
        const res = postMessage({
          roomId: args?.roomId,
          message: args?.message,
          sender: args?.sender || 'Agent',
        });
        return { ok: true, roomId: res.room.id, message: res.message };
      },
    });

    ctx.tools.register({
      name: 'room_round',
      description: 'Run one sparring round across all seated models in a Council Room.',
      inputSchema: {
        type: 'object',
        properties: {
          roomId: { type: 'string', description: 'Council Room ID.' },
        },
        required: ['roomId'],
      },
      run: async (args: any) => {
        const result = await runRoundInternal(args?.roomId);
        return {
          ok: true,
          roomId: result.room.id,
          round: result.room.round,
          maxRounds: result.room.maxRounds,
          status: result.room.status,
          consensus: result.consensus,
          addedMessages: result.addedMessages,
        };
      },
    });

    ctx.tools.register({
      name: 'room_read',
      description: 'Read the full transcript and status of a Council Room (or list all rooms if roomId is omitted).',
      readOnly: true,
      inputSchema: {
        type: 'object',
        properties: {
          roomId: { type: 'string', description: 'Optional Council Room ID.' },
        },
      },
      run: async (args: any) => {
        if (!args?.roomId) {
          return {
            ok: true,
            rooms: listRoomsSorted().map((r) => ({
              id: r.id,
              topic: r.topic,
              status: r.status,
              round: r.round,
              maxRounds: r.maxRounds,
              seats: r.seats.map((s) => s.label),
              messageCount: r.messages.length,
              updatedAt: r.updatedAt,
            })),
          };
        }
        const room = getRoom(args.roomId);
        if (!room) return { ok: false, error: `Room not found: ${args.roomId}` };
        return { ok: true, room };
      },
    });

    ctx.tools.register({
      name: 'room_close',
      description: 'Close an open Council Room.',
      inputSchema: {
        type: 'object',
        properties: {
          roomId: { type: 'string', description: 'Council Room ID.' },
        },
        required: ['roomId'],
      },
      run: async (args: any) => {
        const room = closeRoom(args?.roomId);
        return { ok: true, room };
      },
    });

    // --- RPC Handlers ---
    const getMergedCatalog = (): CatalogModel[] => {
      const raw = ctx.storage.get(CUSTOM_MODELS_KEY);
      const custom: CatalogModel[] = Array.isArray(raw) ? raw : [];
      const seen = new Set(MODEL_CATALOG.map((m) => m.modelId));
      const extras = custom.filter((m) => m && m.modelId && !seen.has(m.modelId));
      return [...MODEL_CATALOG, ...extras];
    };

    const rememberCustomSeats = (seats: Seat[]) => {
      const known = new Set(MODEL_CATALOG.map((m) => m.modelId));
      const raw = ctx.storage.get(CUSTOM_MODELS_KEY);
      const existing: CatalogModel[] = Array.isArray(raw) ? raw : [];
      const existingIds = new Set(existing.map((m) => m.modelId));
      let changed = false;
      for (const s of seats) {
        if (!s.modelId || known.has(s.modelId) || existingIds.has(s.modelId)) continue;
        existing.push({
          label: s.label || labelFromModelId(s.modelId),
          provider: providerFromModelId(s.modelId),
          modelId: s.modelId,
        });
        existingIds.add(s.modelId);
        changed = true;
      }
      if (changed) {
        ctx.storage.set(CUSTOM_MODELS_KEY, existing.slice(-50));
      }
    };

    ctx.rpc.handle('getState', async () => {
      const settings = getSettings();
      const catalog = getMergedCatalog();
      return {
        rooms: listRoomsSorted(),
        settings,
        catalog,
        presets: catalog,
        defaultSeats: parseDefaultModels(settings.defaultModels),
        werkReady: typeof ctx.threads?.create === 'function',
      };
    });

    ctx.rpc.handle('createRoom', async (payload: any) => {
      const room = createRoom(payload || {});
      rememberCustomSeats(room.seats);
      return { ok: true, room, catalog: getMergedCatalog() };
    });

    ctx.rpc.handle('postMessage', async (payload: any) => {
      const res = postMessage({
        roomId: payload?.roomId,
        message: payload?.message,
        sender: payload?.sender || 'You',
      });
      return { ok: true, room: res.room, message: res.message };
    });

    ctx.rpc.handle('runRound', async (payload: any) => {
      const roomId = payload?.roomId;
      const room = getRoom(roomId);
      if (!room) throw new Error(`Room not found: ${roomId}`);
      if (room.status !== 'open') {
        throw new Error('Room is closed. Reopen it before running another round.');
      }
      if (inFlightRooms.has(roomId)) {
        return { ok: true, started: false, alreadyRunning: true, room };
      }

      if (payload?.wait) {
        const res = await runRoundInternal(roomId, payload?.workspacePath, payload?.workspaceId);
        return { ok: true, started: true, ...res };
      }

      void runRoundInternal(roomId, payload?.workspacePath, payload?.workspaceId).catch((err) => {
        ctx.log.error('Council round failed', err);
        ctx.emit('room:error', { roomId, error: err?.message || String(err) });
      });

      return { ok: true, started: true, room: { ...room, running: true } };
    });

    ctx.rpc.handle('closeRoom', async (payload: any) => {
      const room = closeRoom(payload?.roomId);
      return { ok: true, room };
    });

    ctx.rpc.handle('reopenRoom', async (payload: any) => {
      const room = reopenRoom(payload?.roomId);
      return { ok: true, room };
    });

    ctx.rpc.handle('deleteRoom', async (payload: any) => {
      const deleted = deleteRoom(payload?.roomId);
      return { ok: deleted };
    });

    ctx.rpc.handle('draftPlan', async (payload: any) => {
      const room = getRoom(payload?.roomId);
      if (!room) throw new Error(`Room not found: ${payload?.roomId}`);
      ctx.threads.draft({
        prompt: buildDraftPrompt(room),
        threadId: payload?.threadId || undefined,
        workspaceId: payload?.workspaceId || undefined,
      });
      return { ok: true };
    });

    // --- UI Panel & Command ---
    ctx.ui.registerPanel({
      id: 'council',
      title: 'Council',
      icon: 'messages-square',
      surfaces: ['thread', 'bot'],
      htmlFile: 'panel.html',
    });

    ctx.ui.registerCommand({
      id: 'open-council',
      title: 'Open Council Room',
      icon: 'messages-square',
      run: async () => {
        ctx.ui.openPanel('council');
      },
    });

    ctx.log.info('Council Room mod started');
  },

  onStop() {
    stopped = true;
    inFlightRooms.clear();
    while (unregisterCallbacks.length > 0) {
      const fn = unregisterCallbacks.pop();
      try {
        fn?.();
      } catch {
        // ignore
      }
    }
  },
};
