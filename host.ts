import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

type ParticipantId = 'openrouter' | 'claude' | 'codex';
type BackendMode = 'werk' | 'cli';

interface ParticipantMeta {
  id: ParticipantId;
  label: string;
  role: string;
  instructions: string;
}

interface RoomMessage {
  id: string;
  sender: string;
  role: string;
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
  backend: BackendMode;
  participants: ParticipantId[];
  participantThreads?: Partial<Record<ParticipantId, string>>;
  messages: RoomMessage[];
  createdAt: number;
  updatedAt: number;
  running?: boolean;
}

const PARTICIPANTS: Record<ParticipantId, ParticipantMeta> = {
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    role: 'Architect',
    instructions:
      'Evaluate system architecture, boundaries, trade-offs, and long-term maintainability. Propose clear structural choices.',
  },
  claude: {
    id: 'claude',
    label: 'Claude CLI',
    role: 'Pragmatic Critic',
    instructions:
      'Focus on implementation feasibility, developer ergonomics, edge cases, and concrete next steps in the current workspace.',
  },
  codex: {
    id: 'codex',
    label: 'Codex CLI',
    role: "Devil's Advocate",
    instructions:
      'Challenge hidden assumptions, surface failure modes, security/performance risks, and simpler alternatives.',
  },
};

const VALID_PARTICIPANTS: ParticipantId[] = ['openrouter', 'claude', 'codex'];
const STORAGE_KEY = 'rooms';
const CLI_TIMEOUT_MS = 120_000;
const OPENROUTER_TIMEOUT_MS = 90_000;
const WERK_TURN_TIMEOUT_MS = 180_000;
const MAX_BUFFER_BYTES = 4 * 1024 * 1024;

let stopped = false;
const inFlightRooms = new Set<string>();
const unregisterCallbacks: Array<() => void> = [];

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
}

function normalizeBackend(input: unknown, fallback: BackendMode = 'werk'): BackendMode {
  return input === 'cli' || input === 'werk' ? input : fallback;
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

function normalizeParticipants(input: unknown): ParticipantId[] {
  if (!Array.isArray(input) || input.length === 0) {
    return [...VALID_PARTICIPANTS];
  }
  const filtered = input.filter((p): p is ParticipantId =>
    typeof p === 'string' && (VALID_PARTICIPANTS as string[]).includes(p)
  );
  return filtered.length > 0 ? Array.from(new Set(filtered)) : [...VALID_PARTICIPANTS];
}

function clampRounds(val: unknown, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 1) return Math.max(1, Math.min(10, Math.round(fallback || 3)));
  return Math.max(1, Math.min(10, Math.round(n)));
}

async function isBinaryAvailable(bin: string): Promise<boolean> {
  if (!bin || typeof bin !== 'string') return false;
  try {
    await execFileAsync(bin, ['--version'], { timeout: 3000, maxBuffer: 512 * 1024 });
    return true;
  } catch (err: any) {
    // If binary exists but exits non-zero on --version, ENOENT/EACCES won't be set
    if (err && (err.code === 'ENOENT' || err.code === 'EACCES')) {
      return false;
    }
    return false;
  }
}

export default {
  async onStart(ctx: any) {
    stopped = false;
    inFlightRooms.clear();

    const getSettings = () => ({
      defaultBackend: normalizeBackend(ctx.settings.get('defaultBackend'), 'werk'),
      werkOpenrouterModel: String(ctx.settings.get('werkOpenrouterModel') || 'openrouter/google/gemini-4-neon'),
      werkClaudeModel: String(ctx.settings.get('werkClaudeModel') || 'claude-subscription/claude-sonnet-5-6'),
      werkCodexModel: String(ctx.settings.get('werkCodexModel') || 'chatgpt-subscription/gpt-6.3-astra'),
      openrouterModel: String(ctx.settings.get('openrouterModel') || 'anthropic/claude-sonnet-4'),
      claudeBin: String(ctx.settings.get('claudeBin') || 'claude'),
      codexBin: String(ctx.settings.get('codexBin') || 'codex'),
      maxRounds: clampRounds(ctx.settings.get('maxRounds'), 3),
      preferencesFile: String(ctx.settings.get('preferencesFile') || 'PREFERENCES.md'),
    });

    const loadRooms = (): Record<string, Room> => {
      const raw = ctx.storage.get(STORAGE_KEY);
      if (!raw || typeof raw !== 'object') return {};
      return raw as Record<string, Room>;
    };

    const saveRooms = (rooms: Record<string, Room>) => {
      ctx.storage.set(STORAGE_KEY, rooms);
    };

    const listRoomsSorted = (): Room[] => {
      const rooms = loadRooms();
      return Object.values(rooms)
        .map((r) => ({ ...r, running: inFlightRooms.has(r.id) }))
        .sort((a, b) => b.updatedAt - a.updatedAt);
    };

    const getRoom = (roomId: string): Room | null => {
      const rooms = loadRooms();
      const room = rooms[roomId];
      return room ? { ...room, running: inFlightRooms.has(room.id) } : null;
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

    const buildPrompt = (room: Room, participantId: ParticipantId, prefs: string): string => {
      const meta = PARTICIPANTS[participantId];
      const transcript =
        room.messages.length === 0
          ? '(No messages yet. You are opening the discussion.)'
          : room.messages
              .map((m) => `[${m.sender} | ${m.role}${m.agreed ? ' | AGREE' : ''}]:\n${m.text}`)
              .join('\n\n---\n\n');

      const sections = [
        `You are participating in a Council Room multi-model sparring session.`,
        `Topic: ${room.topic}`,
        `Round: ${room.round} of ${room.maxRounds}`,
        `Your persona: ${meta.label} (${meta.role})`,
        `Role guidance: ${meta.instructions}`,
      ];

      if (prefs) {
        sections.push(`Workspace preferences (${getSettings().preferencesFile}):\n${prefs}`);
      }

      sections.push(`Shared transcript so far:\n${transcript}`);
      sections.push(
        `Rules:\n` +
          `1. Respond concisely (under 250 words) with concrete reasoning or critique.\n` +
          `2. Build directly on prior points instead of repeating them.\n` +
          `3. If you fully agree with the emerging consensus and have no substantial objections or additions, start your reply with [AGREE] followed by a 1-2 sentence confirmation.`
      );

      return sections.join('\n\n');
    };

    const callOpenRouter = async (prompt: string): Promise<{ text: string; error?: boolean }> => {
      const apiKey = ctx.secrets.get('OPENROUTER_API_KEY');
      if (!apiKey) {
        return {
          text: 'OpenRouter API key not configured. Add OPENROUTER_API_KEY in Settings → Mods → Council Room.',
          error: true,
        };
      }
      const { openrouterModel } = getSettings();
      try {
        const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            'X-Title': 'n8n Werk Council Room',
          },
          body: JSON.stringify({
            model: openrouterModel,
            messages: [
              {
                role: 'system',
                content:
                  'You are a concise, high-signal technical advisor in a multi-model Council Room debate.',
              },
              { role: 'user', content: prompt },
            ],
          }),
          signal: AbortSignal.timeout(OPENROUTER_TIMEOUT_MS),
        });

        if (!res.ok) {
          const errBody = await res.text().catch(() => '');
          return {
            text: `OpenRouter HTTP ${res.status}: ${errBody.slice(0, 300) || res.statusText}`,
            error: true,
          };
        }

        const data: any = await res.json();
        const content = data?.choices?.[0]?.message?.content;
        const text = typeof content === 'string' ? content.trim() : '';
        if (!text) {
          return { text: 'OpenRouter returned an empty response.', error: true };
        }
        return { text };
      } catch (err: any) {
        return {
          text: `OpenRouter request failed: ${err?.message || String(err)}`,
          error: true,
        };
      }
    };

    const callClaudeCli = async (
      prompt: string,
      cwd: string | null
    ): Promise<{ text: string; error?: boolean }> => {
      const { claudeBin } = getSettings();
      try {
        const { stdout, stderr } = await execFileAsync(
          claudeBin,
          ['-p', prompt, '--output-format', 'text'],
          {
            cwd: cwd || undefined,
            timeout: CLI_TIMEOUT_MS,
            maxBuffer: MAX_BUFFER_BYTES,
          }
        );
        const text = String(stdout || '').trim() || String(stderr || '').trim();
        if (!text) return { text: 'Claude CLI returned an empty response.', error: true };
        return { text };
      } catch (err: any) {
        if (err?.code === 'ENOENT') {
          return {
            text: `Claude CLI binary ("${claudeBin}") was not found on PATH. Install Claude Code CLI or set claudeBin in Settings → Mods.`,
            error: true,
          };
        }
        const detail = String(err?.stderr || err?.message || err).trim().slice(0, 300);
        return { text: `Claude CLI error: ${detail}`, error: true };
      }
    };

    const callCodexCli = async (
      prompt: string,
      cwd: string | null
    ): Promise<{ text: string; error?: boolean }> => {
      const { codexBin } = getSettings();
      try {
        const { stdout, stderr } = await execFileAsync(codexBin, ['exec', prompt], {
          cwd: cwd || undefined,
          timeout: CLI_TIMEOUT_MS,
          maxBuffer: MAX_BUFFER_BYTES,
        });
        const text = String(stdout || '').trim() || String(stderr || '').trim();
        if (!text) return { text: 'Codex CLI returned an empty response.', error: true };
        return { text };
      } catch (err: any) {
        if (err?.code === 'ENOENT') {
          return {
            text: `Codex CLI binary ("${codexBin}") was not found on PATH. Install Codex CLI or set codexBin in Settings → Mods.`,
            error: true,
          };
        }
        const detail = String(err?.stderr || err?.message || err).trim().slice(0, 300);
        return { text: `Codex CLI error: ${detail}`, error: true };
      }
    };

    const getWerkModelForParticipant = (participantId: ParticipantId): string => {
      const s = getSettings();
      if (participantId === 'openrouter') return s.werkOpenrouterModel;
      if (participantId === 'claude') return s.werkClaudeModel;
      return s.werkCodexModel;
    };

    const callWerkModel = async (
      room: Room,
      participantId: ParticipantId,
      prompt: string,
      workspaceId?: string
    ): Promise<{ text: string; error?: boolean }> => {
      if (typeof ctx.threads?.create !== 'function') {
        return {
          text: 'Werk-native threads API is unavailable. Switch this room to Local CLIs mode or check mod permissions.',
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
          text: 'Thread delivery API is unavailable in this Werk version. Switch to Local CLIs mode.',
          error: true,
        };
      }

      const meta = PARTICIPANTS[participantId];
      const modelId = getWerkModelForParticipant(participantId);

      try {
        let threadId = room.participantThreads?.[participantId];
        if (!threadId) {
          const created = await ctx.threads.create({
            title: `Council: ${meta.label} — ${room.topic.slice(0, 48)}`,
            workspaceId: workspaceId || undefined,
            groupKey: `council-room:${room.id}`,
            modelId,
            systemPrompt: `You are ${meta.label} (${meta.role}) in a Council Room multi-model sparring session. ${meta.instructions} Reply concisely (under 250 words) without modifying files.`,
          });
          threadId = typeof created === 'string' ? created : created?.id || created?.threadId;
          if (!threadId) {
            return { text: `Failed to create Werk thread for ${modelId}.`, error: true };
          }
          const refreshed = getRoom(room.id);
          if (refreshed) {
            refreshed.participantThreads = { ...(refreshed.participantThreads || {}), [participantId]: threadId };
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
            reject(new Error(`Timed out waiting for Werk model (${modelId}) after ${WERK_TURN_TIMEOUT_MS / 1000}s`));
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
          return { text: `Werk model (${modelId}) returned an empty response.`, error: true };
        }
        return { text: replyText };
      } catch (err: any) {
        return {
          text: `Werk model (${modelId}) error: ${err?.message || String(err)}`,
          error: true,
        };
      }
    };

    const callParticipant = async (
      room: Room,
      participantId: ParticipantId,
      prompt: string,
      cwd: string | null,
      workspaceId?: string
    ): Promise<{ text: string; error?: boolean }> => {
      if (room.backend === 'werk') {
        return callWerkModel(room, participantId, prompt, workspaceId);
      }
      if (participantId === 'openrouter') return callOpenRouter(prompt);
      if (participantId === 'claude') return callClaudeCli(prompt, cwd);
      return callCodexCli(prompt, cwd);
    };

    const createRoom = (input: {
      topic?: string;
      backend?: BackendMode;
      participants?: ParticipantId[];
      maxRounds?: number;
    }): Room => {
      const topic = String(input?.topic || '').trim();
      if (!topic) {
        throw new Error('Topic is required to start a Council Room.');
      }
      const settings = getSettings();
      const now = Date.now();
      const room: Room = {
        id: makeId('room'),
        topic,
        status: 'open',
        round: 0,
        backend: normalizeBackend(input?.backend, settings.defaultBackend),
        maxRounds: clampRounds(input?.maxRounds, settings.maxRounds),
        participants: normalizeParticipants(input?.participants),
        participantThreads: {},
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
      role?: string;
    }): { room: Room; message: RoomMessage } => {
      const room = getRoom(input?.roomId);
      if (!room) throw new Error(`Room not found: ${input?.roomId}`);
      const text = String(input?.message || '').trim();
      if (!text) throw new Error('Message cannot be empty.');
      const msg: RoomMessage = {
        id: makeId('msg'),
        sender: String(input?.sender || 'Human').trim() || 'Human',
        role: String(input?.role || 'Moderator').trim() || 'Moderator',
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

        for (const participantId of current.participants) {
          if (stopped) break;
          const latest = getRoom(roomId);
          if (!latest || latest.status !== 'open') break;

          const prompt = buildPrompt(latest, participantId, prefs);
          const reply = await callParticipant(latest, participantId, prompt, cwd, workspaceId);
          const meta = PARTICIPANTS[participantId];
          const agreed = !reply.error && /^\s*\[AGREE\]/i.test(reply.text);

          if (!reply.error) {
            activeCount += 1;
            if (agreed) agreedCount += 1;
          }

          const msg: RoomMessage = {
            id: makeId('msg'),
            sender: meta.label,
            role: meta.role,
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
              .map((m) => `### ${m.sender} (${m.role})${m.agreed ? ' [AGREE]' : ''}\n${m.text}`)
              .join('\n\n');

      return [
        `Synthesize an actionable implementation plan from the following Council Room discussion.`,
        ``,
        `**Topic:** ${room.topic}`,
        `**Rounds:** ${room.round}/${room.maxRounds} (${room.status})`,
        ``,
        `## Council Transcript`,
        transcript,
        ``,
        `## Deliverable`,
        `Produce a clear, concrete plan with key architectural decisions, trade-offs resolved, open risks, and ordered next steps.`,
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
      example: 'Summarize the latest Council Room round and propose next steps.',
    });
    if (typeof unregTrigger === 'function') unregisterCallbacks.push(unregTrigger);

    const unregBotPrompt = ctx.extendBotPrompt(() => [
      'You have access to the Council Room mod tools (`mod:council-room`):',
      '- `room_start` (topic, participants?, maxRounds?): open a multi-model sparring room with OpenRouter, local Claude CLI, and local Codex CLI.',
      '- `room_post` (roomId, message, sender?): post steering context or questions into an active room.',
      '- `room_round` (roomId): run one moderated sparring round across enabled external participants.',
      '- `room_read` (roomId): read the full transcript and status of a room.',
      '- `room_close` (roomId): close a room once enough signal has been gathered.',
      'Use these tools when the user wants multiple models to debate a design, plan, or decision, then synthesize a clear recommendation.',
    ].join('\n'));
    if (typeof unregBotPrompt === 'function') unregisterCallbacks.push(unregBotPrompt);

    // --- Agent Tools (mod:council-room) ---
    ctx.tools.register({
      name: 'room_start',
      description: 'Start a new Council Room multi-model sparring session.',
      inputSchema: {
        type: 'object',
        properties: {
          topic: { type: 'string', description: 'Topic, question, or proposal to debate.' },
          backend: {
            type: 'string',
            enum: ['werk', 'cli'],
            description: 'Backend mode: "werk" reuses Werk configured models/keys, "cli" uses local CLIs + direct OpenRouter API.',
          },
          participants: {
            type: 'array',
            items: { type: 'string', enum: ['openrouter', 'claude', 'codex'] },
            description: 'Subset of participants to include (defaults to all three).',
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
          sender: { type: 'string', description: 'Optional sender label (default: Agent).' },
        },
        required: ['roomId', 'message'],
      },
      run: async (args: any) => {
        const res = postMessage({
          roomId: args?.roomId,
          message: args?.message,
          sender: args?.sender || 'Agent',
          role: 'Participant',
        });
        return { ok: true, roomId: res.room.id, message: res.message };
      },
    });

    ctx.tools.register({
      name: 'room_round',
      description:
        'Run one moderated sparring round across enabled participants (OpenRouter, Claude CLI, Codex CLI) in a Council Room.',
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
              participants: r.participants,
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
    ctx.rpc.handle('getState', async () => {
      const settings = getSettings();
      const [claudeReady, codexReady] = await Promise.all([
        isBinaryAvailable(settings.claudeBin),
        isBinaryAvailable(settings.codexBin),
      ]);
      return {
        rooms: listRoomsSorted(),
        status: {
          werk: typeof ctx.threads?.create === 'function',
          openrouter: Boolean(ctx.secrets.has('OPENROUTER_API_KEY')),
          claude: claudeReady,
          codex: codexReady,
        },
        settings,
        participants: PARTICIPANTS,
      };
    });

    ctx.rpc.handle('createRoom', async (payload: any) => {
      const room = createRoom(payload || {});
      return { ok: true, room };
    });

    ctx.rpc.handle('postMessage', async (payload: any) => {
      const res = postMessage({
        roomId: payload?.roomId,
        message: payload?.message,
        sender: payload?.sender || 'Human',
        role: payload?.role || 'Moderator',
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

      // Run in background so UI RPC returns immediately within the 30s RPC timeout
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
      return { ok: deleted, deletedId: payload?.roomId };
    });

    ctx.rpc.handle('draftPlan', async (payload: any) => {
      const room = getRoom(payload?.roomId);
      if (!room) throw new Error(`Room not found: ${payload?.roomId}`);
      const prompt = buildDraftPrompt(room);
      ctx.threads.draft({
        prompt,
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
