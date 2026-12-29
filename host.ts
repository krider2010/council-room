import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

type AccessMode = 'text-only' | 'workspace';
type OutcomeMode = 'decision' | 'stress-test' | 'ideas' | 'open';
type OutcomeState =
  | 'pending'
  | 'in_progress'
  | 'unanimous'
  | 'unresolved_conditions'
  | 'stable_disagreement'
  | 'complete';

interface Seat {
  id: string;
  label: string;
  modelId: string;
}

interface SnapshotMessage {
  id: string;
  sender: string;
  seatId?: string;
  seatAlias?: string;
  text: string;
  position?: string;
  condition?: string;
  blocker?: string;
  agreed?: boolean;
}

interface TurnSnapshot {
  round: number;
  isDeltaTurn: boolean;
  messages: SnapshotMessage[];
}

interface RoomMessage {
  id: string;
  sender: string;
  seatId?: string;
  seatAlias?: string;
  modelId?: string;
  text: string;
  at: number;
  round: number;
  position?: string;
  condition?: string;
  blocker?: string;
  agreed?: boolean;
  error?: boolean;
  inputSnapshot?: TurnSnapshot;
}

interface TallyEntry {
  key: string;
  label: string;
  count: number;
  seats: Array<{
    seatId: string;
    label: string;
    modelId: string;
    messageId: string;
  }>;
}

interface ConditionEntry {
  seatId: string;
  seatLabel: string;
  type: 'condition' | 'blocker';
  text: string;
  round: number;
  messageId: string;
}

interface PositionShift {
  seatId: string;
  seatLabel: string;
  fromRound: number;
  toRound: number;
  fromPosition: string;
  toPosition: string;
  messageId: string;
  precedingMessageId?: string;
}

interface SeatPositionSummary {
  position?: string;
  condition?: string;
  blocker?: string;
  round: number;
  messageId: string;
  error?: boolean;
}

interface DecisionSummary {
  outcomeState: OutcomeState;
  outcomeLabel: string;
  outcomeDetail: string;
  completedRounds: number;
  tally: TallyEntry[];
  conditions: ConditionEntry[];
  shifts: PositionShift[];
  seatPositions: Record<string, SeatPositionSummary>;
  markdown: string;
}

interface Room {
  id: string;
  topic: string;
  status: 'open' | 'closed';
  round: number;
  maxRounds: number;
  mode: OutcomeMode;
  options: string[];
  accessMode: AccessMode;
  workspaceId?: string;
  sharedContext: string;
  autoRun: boolean;
  anonymous?: boolean;
  stabilityResetAtRound: number;
  seats: Seat[];
  seatThreads: Record<string, string>;
  seatLastSeenCount: Record<string, number>;
  messages: RoomMessage[];
  createdAt: number;
  updatedAt: number;
  running?: boolean;
  autoRunning?: boolean;
  activeSeats?: string[];
  decision?: DecisionSummary;
  handoffs?: Array<{
    id: string;
    action: 'execute' | 'tasks';
    mode: 'draft' | 'launch';
    workspaceId: string;
    workspaceName: string;
    threadId?: string;
    at: number;
  }>;
}

interface RoomRunController {
  aborted: boolean;
  autoRunning: boolean;
  activeSeats: Set<string>;
  cancelers: Set<() => void>;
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

const DEFAULT_MODELS_CSV =
  'openrouter/google/gemini-4-neon, claude-subscription/claude-sonnet-5-6, chatgpt-subscription/gpt-6.3-astra';

const STORAGE_KEY = 'rooms';
const WERK_TURN_TIMEOUT_MS = 180_000;
const POLL_INTERVAL_MS = 1_500;
const MAX_SEATS = 6;

const STRESS_TEST_OPTIONS = ['Proceed', 'Proceed with changes', 'Block'];

let stopped = false;
const activeControllers = new Map<string, RoomRunController>();
const unregisterCallbacks: Array<() => void> = [];

function providerFromModelId(modelId: string): string {
  const id = String(modelId || '');
  if (id.startsWith('claude-subscription/')) return 'Claude';
  if (id.startsWith('chatgpt-subscription/')) return 'ChatGPT';
  if (id.startsWith('openrouter/')) return 'OpenRouter';
  const first = id.split('/')[0];
  return first ? first.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : 'Custom';
}

function seatAliasForIndex(index: number): string {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  return `Seat ${letters[index] || String(index + 1)}`;
}

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
}

function labelFromModelId(modelId: string): string {
  const known = PRESET_MODELS.find((p) => p.modelId === modelId);
  if (known) return known.label;
  const last = String(modelId || '').split('/').pop() || modelId;
  return (
    last
      .replace(/[-_]+/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .trim() || modelId
  );
}

function normalizeMode(val: unknown): OutcomeMode {
  const v = String(val || '').toLowerCase().trim();
  if (v === 'stress-test' || v === 'ideas' || v === 'open' || v === 'decision') {
    return v;
  }
  return 'decision';
}

function normalizeAccessMode(val: unknown): AccessMode {
  return String(val || '').toLowerCase().trim() === 'workspace' ? 'workspace' : 'text-only';
}

function normalizeOptions(val: unknown, mode: OutcomeMode): string[] {
  if (mode === 'stress-test') {
    if (Array.isArray(val) && val.length > 0) {
      const cleaned = val.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 8);
      if (cleaned.length > 0) return cleaned;
    }
    return [...STRESS_TEST_OPTIONS];
  }
  if (mode !== 'decision') return [];
  if (Array.isArray(val)) {
    return val.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 8);
  }
  if (typeof val === 'string' && val.trim()) {
    return val
      .split(/[,\n]/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 8);
  }
  return [];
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

const MAX_INITIAL_ROUNDS = 10;
const MAX_AUTO_RUN_BURST = 10;

function clampInitialRounds(val: unknown, fallback: number): number {
  const n = Number(val);
  const fb = Math.max(1, Math.min(MAX_INITIAL_ROUNDS, Math.round(fallback || 3)));
  if (!Number.isFinite(n) || n < 1) return fb;
  return Math.max(1, Math.min(MAX_INITIAL_ROUNDS, Math.round(n)));
}

function normalizeRounds(val: unknown, fallback: number): number {
  const n = Number(val);
  const fb = Math.max(1, Math.round(fallback || 3));
  if (!Number.isFinite(n) || n < 1) return fb;
  return Math.max(1, Math.round(n));
}

function normalizePositionKey(pos: string): string {
  return String(pos || '')
    .toLowerCase()
    .replace(/[`*_~"'()[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanFieldValue(val: string): string {
  const cleaned = String(val || '')
    .replace(/^\*\*|\*\*$/g, '')
    .replace(/^[*_`]+|[*_`]+$/g, '')
    .trim();
  if (!cleaned) return '';
  if (/^(none|n\/a|na|nil|-|—|no blockers?|no conditions?)\.?$/i.test(cleaned)) {
    return '';
  }
  return cleaned;
}

function parseStructuredReply(
  text: string,
  mode: OutcomeMode,
  options: string[]
): { position?: string; condition?: string; blocker?: string } {
  if (mode !== 'decision' && mode !== 'stress-test') return {};
  const lines = String(text || '').split(/\r?\n/);
  let position: string | undefined;
  let condition: string | undefined;
  let blocker: string | undefined;

  // Scan top ~14 lines for structured headers (handles bold/bullet variants)
  const scanLimit = Math.min(lines.length, 16);
  for (let i = 0; i < scanLimit; i++) {
    const rawLine = lines[i].trim();
    if (!rawLine) continue;
    const stripped = rawLine
      .replace(/^[-*•>\s]+/, '')
      .replace(/^\*\*/, '')
      .replace(/\*\*:/, ':')
      .replace(/^__/, '')
      .replace(/__:/, ':')
      .trim();

    const posMatch = stripped.match(/^position\s*[:\-–—]\s*(.+)$/i);
    if (posMatch && !position) {
      const rawPos = cleanFieldValue(posMatch[1].replace(/\*\*$/g, ''));
      if (rawPos) {
        // Snap to configured option if it closely matches
        const norm = normalizePositionKey(rawPos);
        const exactOpt = options.find((o) => normalizePositionKey(o) === norm);
        const prefixOpt = !exactOpt
          ? options.find((o) => norm.startsWith(normalizePositionKey(o)) || normalizePositionKey(o).startsWith(norm))
          : undefined;
        position = exactOpt || prefixOpt || rawPos.slice(0, 80);
      }
      continue;
    }

    const condMatch = stripped.match(/^condition\s*[:\-–—]\s*(.+)$/i);
    if (condMatch && !condition) {
      const val = cleanFieldValue(condMatch[1].replace(/\*\*$/g, ''));
      if (val) condition = val;
      continue;
    }

    const blockMatch = stripped.match(/^blocker\s*[:\-–—]\s*(.+)$/i);
    if (blockMatch && !blocker) {
      const val = cleanFieldValue(blockMatch[1].replace(/\*\*$/g, ''));
      if (val) blocker = val;
      continue;
    }
  }

  return { position, condition, blocker };
}

function buildDecisionMarkdown(room: Room, summary: Omit<DecisionSummary, 'markdown'>): string {
  const lines: string[] = [];
  lines.push(`# Council Decision: ${room.topic}`);
  lines.push('');
  lines.push(
    `- **Outcome:** ${summary.outcomeLabel}${summary.outcomeDetail ? ` — ${summary.outcomeDetail}` : ''}`
  );
  lines.push(
    `- **Mode:** ${room.mode} | **Access:** ${room.accessMode === 'workspace' ? 'Workspace (prompt-enforced read-only)' : 'Text-only'} | **Rounds:** ${room.round}/${room.maxRounds}`
  );
  lines.push(`- **Seats:** ${room.seats.map((s) => `${s.label} (${s.modelId})`).join(', ')}`);

  if (summary.tally.length > 0) {
    lines.push('');
    lines.push('## Positions');
    for (const item of summary.tally) {
      const seatNames = item.seats.map((s) => s.label).join(', ');
      lines.push(`- **${item.label}** (${item.count}/${room.seats.length}): ${seatNames}`);
    }
  }

  if (summary.conditions.length > 0) {
    lines.push('');
    lines.push('## Conditions & Blockers');
    for (const c of summary.conditions) {
      const tag = c.type === 'blocker' ? 'Blocker' : 'Condition';
      lines.push(`- **${tag}** (${c.seatLabel}, R${c.round}): ${c.text}`);
    }
  }

  if (summary.shifts.length > 0) {
    lines.push('');
    lines.push('## Position Shifts');
    for (const s of summary.shifts) {
      lines.push(`- **${s.seatLabel}** (R${s.fromRound} -> R${s.toRound}): ${s.fromPosition} -> ${s.toPosition}`);
    }
  }

  return lines.join('\n');
}

function computeDecisionState(room: Room): DecisionSummary {
  const seatIds = room.seats.map((s) => s.id);
  const seatMap = new Map(room.seats.map((s) => [s.id, s]));
  const isPositionMode = room.mode === 'decision' || room.mode === 'stress-test';

  // Group seat messages by round (only non-error seat messages count toward completed rounds)
  const roundSeatMessages = new Map<number, Map<string, RoomMessage>>();
  const latestSeatMessage = new Map<string, RoomMessage>();
  const seatPositions: Record<string, SeatPositionSummary> = {};

  for (const m of room.messages) {
    if (!m.seatId || !seatMap.has(m.seatId)) continue;
    const r = Number(m.round || 1);
    if (!m.error) {
      latestSeatMessage.set(m.seatId, m);
      if (!roundSeatMessages.has(r)) roundSeatMessages.set(r, new Map());
      roundSeatMessages.get(r)!.set(m.seatId, m);
      seatPositions[m.seatId] = {
        position: m.position,
        condition: m.condition,
        blocker: m.blocker,
        round: r,
        messageId: m.id,
        error: false,
      };
    } else if (!seatPositions[m.seatId]) {
      seatPositions[m.seatId] = {
        round: r,
        messageId: m.id,
        error: true,
      };
    }
  }

  // Determine which rounds are "complete" (every seat produced a non-error reply)
  const completeRoundNums: number[] = [];
  const allRoundsSorted = Array.from(roundSeatMessages.keys()).sort((a, b) => a - b);
  for (const r of allRoundsSorted) {
    const map = roundSeatMessages.get(r)!;
    if (seatIds.length > 0 && seatIds.every((id) => map.has(id))) {
      completeRoundNums.push(r);
    }
  }

  // Build vote tally from latest non-error message per seat
  const tallyMap = new Map<string, TallyEntry>();
  const conditions: ConditionEntry[] = [];

  for (const seat of room.seats) {
    const m = latestSeatMessage.get(seat.id);
    if (!m) continue;
    if (isPositionMode && m.position) {
      const key = normalizePositionKey(m.position);
      if (!tallyMap.has(key)) {
        tallyMap.set(key, {
          key,
          label: m.position,
          count: 0,
          seats: [],
        });
      }
      const entry = tallyMap.get(key)!;
      entry.count += 1;
      entry.seats.push({
        seatId: seat.id,
        label: seat.label,
        modelId: seat.modelId,
        messageId: m.id,
      });
    }
    if (m.condition) {
      conditions.push({
        seatId: seat.id,
        seatLabel: seat.label,
        type: 'condition',
        text: m.condition,
        round: m.round || 1,
        messageId: m.id,
      });
    }
    if (m.blocker) {
      conditions.push({
        seatId: seat.id,
        seatLabel: seat.label,
        type: 'blocker',
        text: m.blocker,
        round: m.round || 1,
        messageId: m.id,
      });
    }
  }

  const tally = Array.from(tallyMap.values()).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

  // Build raw position shift diff across rounds (with preceding message ID so user can inspect)
  const shifts: PositionShift[] = [];
  if (isPositionMode && allRoundsSorted.length >= 2) {
    const msgIndexMap = new Map<string, number>();
    room.messages.forEach((m, idx) => msgIndexMap.set(m.id, idx));

    for (const seat of room.seats) {
      let prevRound: number | null = null;
      let prevPos: string | null = null;
      for (const r of allRoundsSorted) {
        const m = roundSeatMessages.get(r)?.get(seat.id);
        if (!m || !m.position) continue;
        if (prevPos !== null && prevRound !== null && normalizePositionKey(m.position) !== normalizePositionKey(prevPos)) {
          const idx = msgIndexMap.get(m.id) ?? -1;
          let precedingMessageId: string | undefined;
          for (let j = idx - 1; j >= 0; j--) {
            const candidate = room.messages[j];
            if (!candidate.error && candidate.seatId !== seat.id) {
              precedingMessageId = candidate.id;
              break;
            }
          }
          shifts.push({
            seatId: seat.id,
            seatLabel: seat.label,
            fromRound: prevRound,
            toRound: r,
            fromPosition: prevPos,
            toPosition: m.position,
            messageId: m.id,
            precedingMessageId,
          });
        }
        prevRound = r;
        prevPos = m.position;
      }
    }
  }

  // Compute OutcomeState
  let outcomeState: OutcomeState = 'pending';
  let outcomeLabel = 'Ready';
  let outcomeDetail = 'Start a round to collect independent positions.';

  if (room.messages.length === 0 && room.round === 0) {
    outcomeState = 'pending';
    outcomeLabel = 'Ready';
    outcomeDetail = 'Start a round to collect independent positions.';
  } else if (!isPositionMode) {
    if (room.status === 'closed' || room.round >= room.maxRounds) {
      outcomeState = 'complete';
      outcomeLabel = 'Complete';
      outcomeDetail = `Finished ${room.round} of ${room.maxRounds} rounds (${room.mode} mode).`;
    } else {
      outcomeState = 'in_progress';
      outcomeLabel = 'In progress';
      outcomeDetail = `Round ${room.round} of ${room.maxRounds} (${room.mode} mode).`;
    }
  } else {
    // Decision or Stress-test mode: evaluate only complete rounds for convergence & stability
    const latestCompleteRound = completeRoundNums[completeRoundNums.length - 1];
    if (latestCompleteRound !== undefined) {
      const latestMap = roundSeatMessages.get(latestCompleteRound)!;
      const latestPositions = seatIds.map((id) => latestMap.get(id)?.position || '');
      const allHavePosition = latestPositions.every((p) => Boolean(p));
      const uniqueKeys = new Set(latestPositions.map((p) => normalizePositionKey(p)));

      if (allHavePosition && uniqueKeys.size === 1) {
        const chosenLabel = latestMap.get(seatIds[0])!.position!;
        const latestHasConditions = seatIds.some((id) => {
          const msg = latestMap.get(id);
          return Boolean(msg?.condition || msg?.blocker);
        });
        if (latestHasConditions) {
          outcomeState = 'unresolved_conditions';
          outcomeLabel = 'Unresolved conditions';
          outcomeDetail = `All ${seatIds.length} seats chose "${chosenLabel}", but conditions or blockers remain.`;
        } else {
          outcomeState = 'unanimous';
          outcomeLabel = 'Unanimous preference';
          outcomeDetail = `All ${seatIds.length} seats converged on "${chosenLabel}" with no blockers.`;
        }
      } else {
        // Check stable disagreement: 2 consecutive complete rounds AFTER stabilityResetAtRound with identical positions
        const eligibleComplete = completeRoundNums.filter((r) => r > (room.stabilityResetAtRound || 0));
        let isStableDisagreement = false;
        if (eligibleComplete.length >= 2) {
          const rPrev = eligibleComplete[eligibleComplete.length - 2];
          const rCurr = eligibleComplete[eligibleComplete.length - 1];
          const prevMap = roundSeatMessages.get(rPrev)!;
          const currMap = roundSeatMessages.get(rCurr)!;
          const bothHavePositions = seatIds.every(
            (id) => Boolean(prevMap.get(id)?.position) && Boolean(currMap.get(id)?.position)
          );
          if (bothHavePositions) {
            const unchanged = seatIds.every(
              (id) =>
                normalizePositionKey(prevMap.get(id)!.position!) ===
                normalizePositionKey(currMap.get(id)!.position!)
            );
            if (unchanged) {
              isStableDisagreement = true;
            }
          }
        }

        if (isStableDisagreement) {
          outcomeState = 'stable_disagreement';
          outcomeLabel = 'Stable disagreement';
          outcomeDetail = `Positions held steady across 2 consecutive rounds (${tally.map((t) => `${t.label}: ${t.count}`).join(', ')}).`;
        } else if (room.status === 'closed' || room.round >= room.maxRounds) {
          outcomeState = 'complete';
          outcomeLabel = 'Split decision';
          outcomeDetail = tally.length > 0
            ? tally.map((t) => `${t.label} (${t.count})`).join(' vs ')
            : `Completed ${room.round} rounds.`;
        } else {
          outcomeState = 'in_progress';
          outcomeLabel = 'In progress';
          outcomeDetail = tally.length > 0
            ? `Current split: ${tally.map((t) => `${t.label} (${t.count})`).join(', ')}.`
            : `Round ${room.round} of ${room.maxRounds}.`;
        }
      }
    } else {
      outcomeState = 'in_progress';
      outcomeLabel = 'In progress';
      outcomeDetail =
        room.round > 0
          ? `Round ${room.round} incomplete (some seats errored or are still running).`
          : 'Waiting for first completed round.';
    }
  }

  const base = {
    outcomeState,
    outcomeLabel,
    outcomeDetail,
    completedRounds: completeRoundNums.length,
    tally,
    conditions,
    shifts,
    seatPositions,
  };

  return {
    ...base,
    markdown: buildDecisionMarkdown(room, base),
  };
}

function extractTextFromContent(content: unknown): string {
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const block of content) {
      if (typeof block === 'string' && block.trim()) {
        parts.push(block.trim());
      } else if (block && typeof block === 'object') {
        const b: any = block;
        if (b.type === 'tool_use' || b.type === 'tool_call' || b.type === 'thinking' || b.type === 'reasoning') {
          continue;
        }
        const t = typeof b.text === 'string' ? b.text : typeof b.content === 'string' ? b.content : '';
        if (t.trim()) parts.push(t.trim());
      }
    }
    return parts.join('\n').trim();
  }
  return '';
}

function extractAssistantTextFromEvent(ev: any): string {
  if (!ev || typeof ev !== 'object') return '';
  const type = String(ev.type || ev.kind || '').toLowerCase();
  const role = String(ev.role || ev.message?.role || ev.payload?.role || ev.data?.role || '').toLowerCase();

  if (role && role !== 'assistant') return '';
  if (
    type.includes('user') ||
    type.includes('tool_result') ||
    type.includes('tool_call') ||
    type.includes('tool_use') ||
    type === 'system' ||
    type === 'thinking' ||
    type === 'reasoning'
  ) {
    return '';
  }

  const isAssistantLike =
    role === 'assistant' ||
    type === 'assistant' ||
    type === 'assistant_message' ||
    type === 'assistant.message' ||
    type === 'message' ||
    type === 'text' ||
    type === 'response' ||
    type === 'turn_finished' ||
    type === 'turn.finished' ||
    type === 'turn_complete' ||
    type === 'done';

  if (!isAssistantLike) return '';

  const candidates = [
    ev.text,
    ev.reply,
    ev.lastMessage,
    ev.content,
    ev.message?.text,
    ev.message?.content,
    ev.payload?.text,
    ev.payload?.content,
    ev.payload?.message?.text,
    ev.payload?.message?.content,
    ev.data?.text,
    ev.data?.content,
  ];
  for (const c of candidates) {
    const extracted = extractTextFromContent(c);
    if (extracted) return extracted;
  }
  return '';
}

function extractLastAssistantText(events: unknown): string {
  if (!Array.isArray(events) || events.length === 0) return '';

  let startIdx = 0;
  for (let i = events.length - 1; i >= 0; i--) {
    const t = String((events[i] as any)?.type || '').toLowerCase();
    if (t === 'turn.started' || t === 'turn_started') {
      startIdx = i + 1;
      break;
    }
  }

  const segments: string[] = [];
  let current = '';
  for (let i = startIdx; i < events.length; i++) {
    const ev: any = events[i];
    if (!ev || typeof ev !== 'object') continue;
    const t = String(ev.type || ev.kind || '').toLowerCase();
    if (t === 'assistant.delta' || t === 'assistant_delta' || t === 'text.delta') {
      if (typeof ev.text === 'string') current += ev.text;
    } else if (t.startsWith('tool.') || t.startsWith('tool_')) {
      if (current.trim()) segments.push(current.trim());
      current = '';
    }
  }
  if (current.trim()) segments.push(current.trim());
  if (segments.length > 0) {
    return segments[segments.length - 1];
  }

  for (let i = events.length - 1; i >= startIdx; i--) {
    const text = extractAssistantTextFromEvent(events[i]);
    if (text) return text;
  }
  return '';
}

function hasTurnFinishedEvent(events: unknown): boolean {
  if (!Array.isArray(events)) return false;
  for (let i = events.length - 1; i >= 0; i--) {
    const t = String((events[i] as any)?.type || '').toLowerCase();
    if (t === 'turn.finished' || t === 'turn_finished' || t === 'turn.failed' || t === 'turn.error') {
      return true;
    }
  }
  return false;
}

function summarizeEventsForLog(events: unknown): string {
  if (!Array.isArray(events)) return typeof events;
  return events
    .slice(-6)
    .map((ev: any) => {
      if (!ev || typeof ev !== 'object') return typeof ev;
      return `{type:${ev.type ?? ''},role:${ev.role ?? ev.message?.role ?? ''},keys:[${Object.keys(ev).slice(0, 6).join(',')}]}`;
    })
    .join(', ');
}

export default {
  async onStart(ctx: any) {
    stopped = false;
    activeControllers.clear();

    const getSettings = () => ({
      defaultModels: String(ctx.settings.get('defaultModels') || DEFAULT_MODELS_CSV),
      maxRounds: clampInitialRounds(ctx.settings.get('maxRounds'), 3),
      preferencesFile: String(ctx.settings.get('preferencesFile') || 'COUNCIL-PREFERENCES.md'),
      defaultWorkspace: String(ctx.settings.get('defaultWorkspace') || '').trim(),
    });

    const listWorkspaces = (): Array<{ id: string; name: string; dir: string }> => {
      try {
        const raw =
          (typeof ctx.workspace?.workspaces === 'function'
            ? ctx.workspace.workspaces()
            : typeof ctx.workspace?.list === 'function'
              ? ctx.workspace.list()
              : []) || [];
        return raw
          .filter((w: any) => w && typeof w.id === 'string' && w.id)
          .map((w: any) => ({
            id: String(w.id),
            name: String(w.name || w.id),
            dir: Array.isArray(w.dirs) && w.dirs[0] ? String(w.dirs[0]) : '',
          }));
      } catch {
        return [];
      }
    };

    // Never infer a workspace — only resolve an explicitly provided workspace ID or name.
    const resolveExplicitWorkspaceId = (query?: string): string | undefined => {
      const q = String(query || '').trim();
      if (!q) return undefined;
      const lower = q.toLowerCase();
      const found = listWorkspaces().find(
        (w) => w.id.toLowerCase() === lower || w.name.toLowerCase() === lower
      );
      return found?.id;
    };

    const pickWorkspaceInteractively = async (
      title: string,
      message: string,
      preferredWorkspaceId?: string
    ): Promise<string | null> => {
      const workspaces = listWorkspaces();
      if (workspaces.length === 0) {
        throw new Error('No Werk workspaces are available.');
      }
      if (typeof ctx.ui?.pick !== 'function') {
        throw new Error('Workspace picker is unavailable. Specify a workspace explicitly.');
      }
      const ordered = preferredWorkspaceId
        ? [
            ...workspaces.filter((w) => w.id === preferredWorkspaceId),
            ...workspaces.filter((w) => w.id !== preferredWorkspaceId),
          ]
        : workspaces;
      const picked = await ctx.ui.pick({
        title,
        message,
        placeholder: 'Choose a workspace…',
        options: ordered.map((w) => ({
          value: w.id,
          label: w.name,
          detail: w.id === preferredWorkspaceId ? 'Room workspace' : w.dir || w.id,
        })),
      });
      return picked ? resolveExplicitWorkspaceId(picked) || null : null;
    };

    const ensureRoomWorkspace = async (roomId: string): Promise<string | null> => {
      const room = getRoom(roomId);
      if (!room) throw new Error(`Room not found: ${roomId}`);
      const existing = resolveExplicitWorkspaceId(room.workspaceId);
      if (existing) return existing;
      const picked = await pickWorkspaceInteractively(
        'Choose workspace for Council Room',
        `Select which workspace should hold seat threads for "${room.topic}":`
      );
      if (!picked) return null;
      const refreshed = getRoom(roomId);
      if (refreshed) {
        refreshed.workspaceId = picked;
        saveRoom(refreshed);
      }
      return picked;
    };

    const loadRooms = (): Record<string, Room> => {
      const raw = ctx.storage.get(STORAGE_KEY);
      if (!raw || typeof raw !== 'object') return {};
      return raw as Record<string, Room>;
    };

    const saveRooms = (rooms: Record<string, Room>) => {
      ctx.storage.set(STORAGE_KEY, rooms);
    };

    const normalizeRoom = (r: any): Room => {
      const ctrl = activeControllers.get(r.id);
      const mode = normalizeMode(r.mode);
      const room: Room = {
        id: r.id,
        topic: r.topic || 'Untitled',
        status: r.status === 'closed' ? 'closed' : 'open',
        round: Number(r.round || 0),
        maxRounds: normalizeRounds(r.maxRounds, 3),
        mode,
        options: normalizeOptions(r.options, mode),
        accessMode: normalizeAccessMode(r.accessMode),
        workspaceId: typeof r.workspaceId === 'string' && r.workspaceId ? r.workspaceId : undefined,
        sharedContext: typeof r.sharedContext === 'string' ? r.sharedContext : '',
        autoRun: r.autoRun !== false,
        anonymous: Boolean(r.anonymous),
        stabilityResetAtRound: Number(r.stabilityResetAtRound || 0),
        seats: Array.isArray(r.seats) ? r.seats : parseDefaultModels(getSettings().defaultModels),
        seatThreads: r.seatThreads && typeof r.seatThreads === 'object' ? r.seatThreads : {},
        seatLastSeenCount:
          r.seatLastSeenCount && typeof r.seatLastSeenCount === 'object' ? r.seatLastSeenCount : {},
        messages: Array.isArray(r.messages)
          ? r.messages.map((m: any) => ({
              ...m,
              round: typeof m.round === 'number' ? m.round : 1,
            }))
          : [],
        createdAt: Number(r.createdAt || Date.now()),
        updatedAt: Number(r.updatedAt || Date.now()),
        running: Boolean(ctrl && !ctrl.aborted),
        autoRunning: Boolean(ctrl && !ctrl.aborted && ctrl.autoRunning),
        activeSeats: ctrl ? Array.from(ctrl.activeSeats) : [],
      };
      room.decision = computeDecisionState(room);
      return room;
    };

    const listRoomsSorted = (): Room[] => {
      const rooms = loadRooms();
      return Object.values(rooms)
        .map(normalizeRoom)
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    };

    const getRoom = (roomId: string): Room | null => {
      const rooms = loadRooms();
      const raw = rooms[roomId];
      return raw ? normalizeRoom(raw) : null;
    };

    const saveRoom = (room: Room): Room => {
      const rooms = loadRooms();
      const ctrl = activeControllers.get(room.id);
      const { decision: _omitDecision, ...rest } = room;
      const toSave: Room = {
        ...rest,
        updatedAt: Date.now(),
        running: Boolean(ctrl && !ctrl.aborted),
        autoRunning: Boolean(ctrl && !ctrl.aborted && ctrl.autoRunning),
        activeSeats: ctrl ? Array.from(ctrl.activeSeats) : [],
      };
      rooms[toSave.id] = toSave;
      saveRooms(rooms);
      const enriched = normalizeRoom(toSave);
      ctx.emit('room:updated', { room: enriched });
      return enriched;
    };

    const emitRoomProgress = (roomId: string) => {
      const room = getRoom(roomId);
      if (room) {
        ctx.emit('room:updated', { room });
      }
    };

    const loadCustomModels = (): CatalogModel[] => {
      const raw = ctx.storage.get(CUSTOM_MODELS_KEY);
      if (!Array.isArray(raw)) return [];
      return raw.filter((m: any) => m && typeof m.modelId === 'string' && m.modelId.trim());
    };

    const rememberCustomModels = (seats: Seat[]) => {
      const catalogIds = new Set(MODEL_CATALOG.map((m) => m.modelId));
      const existing = loadCustomModels();
      const existingIds = new Set(existing.map((m) => m.modelId));
      let changed = false;
      for (const s of seats) {
        if (!s.modelId || catalogIds.has(s.modelId) || existingIds.has(s.modelId)) continue;
        existing.unshift({
          label: s.label || labelFromModelId(s.modelId),
          provider: providerFromModelId(s.modelId),
          modelId: s.modelId,
        });
        existingIds.add(s.modelId);
        changed = true;
      }
      if (changed) {
        ctx.storage.set(CUSTOM_MODELS_KEY, existing.slice(0, 30));
      }
    };

    const getMergedCatalog = (): CatalogModel[] => {
      const custom = loadCustomModels();
      const seen = new Set(MODEL_CATALOG.map((m) => m.modelId));
      return [...MODEL_CATALOG, ...custom.filter((c) => !seen.has(c.modelId))];
    };

    const resolveWorkspaceDirById = (workspaceId?: string): string | null => {
      const resolved = resolveExplicitWorkspaceId(workspaceId);
      if (!resolved) return null;
      const ws = listWorkspaces().find((w) => w.id === resolved);
      return ws?.dir || null;
    };

    const readPreferences = async (cwd: string | null): Promise<{ text: string; found: boolean; file: string }> => {
      const file = getSettings().preferencesFile;
      if (!cwd || !file) return { text: '', found: false, file };
      try {
        const full = path.resolve(cwd, file);
        const content = await readFile(full, 'utf8');
        const trimmed = content.trim().slice(0, 4000);
        return { text: trimmed, found: Boolean(trimmed), file };
      } catch {
        return { text: '', found: false, file };
      }
    };

    const getDisplayNameForModel = (room: Room, seat: Seat): string => {
      if (!room.anonymous) return seat.label;
      const idx = room.seats.findIndex((s) => s.id === seat.id);
      return seatAliasForIndex(idx >= 0 ? idx : 0);
    };

    const getSenderLabelForModel = (room: Room, m: SnapshotMessage): string => {
      if (!room.anonymous || !m.seatId) return m.sender;
      if (m.seatAlias) return m.seatAlias;
      const idx = room.seats.findIndex((s) => s.id === m.seatId);
      return idx >= 0 ? seatAliasForIndex(idx) : m.sender;
    };

    const buildModeInstructions = (room: Room): string => {
      if (room.mode === 'decision') {
        const optLine =
          room.options.length > 0
            ? `Choose exactly one of these options for Position: ${room.options.map((o) => `"${o}"`).join(', ')}.`
            : `State a concise, canonical 1-5 word choice for Position (e.g. "Option A", "Build in-house", "Defer") so votes can be tallied across seats.`;
        return [
          `Format your reply starting with these exact header lines:`,
          `Position: <your chosen option>`,
          `Condition: <optional — include only if your vote depends on a specific condition, otherwise omit>`,
          `Blocker: <optional — include only if there is a hard dealbreaker, otherwise omit>`,
          ``,
          optLine,
          `Follow the headers with your concise reasoning (under 250 words). Challenge weak assumptions directly and avoid filler.`,
        ].join('\n');
      }

      if (room.mode === 'stress-test') {
        const opts = room.options.length > 0 ? room.options : STRESS_TEST_OPTIONS;
        return [
          `Format your reply starting with these exact header lines:`,
          `Position: <one of: ${opts.join(' | ')}>`,
          `Condition: <optional — required safeguard or change, otherwise omit>`,
          `Blocker: <optional — fatal flaw or risk that blocks proceeding, otherwise omit>`,
          ``,
          `Pressure-test the idea ruthlessly for hidden risks, failure modes, and blind spots in under 250 words.`,
        ].join('\n');
      }

      if (room.mode === 'ideas') {
        return `Generate distinct, non-obvious ideas or build sharper combinations on top of other seats' proposals in under 250 words. Avoid repeating ideas already on the table.`;
      }

      return `Respond directly to the topic and other seats' points. Challenge weak assumptions, point out blind spots, or propose sharper alternatives in under 250 words.`;
    };

    const buildPrompt = (
      room: Room,
      seat: Seat,
      roundNum: number,
      isDeltaTurn: boolean,
      messagesToInclude: SnapshotMessage[]
    ): string => {
      const myName = getDisplayNameForModel(room, seat);
      const others = room.seats
        .filter((s) => s.id !== seat.id)
        .map((s) => getDisplayNameForModel(room, s))
        .join(', ');

      const formatted =
        messagesToInclude.length === 0
          ? '(No messages yet. You are opening the discussion independently.)'
          : messagesToInclude
              .map((m) => {
                const tags: string[] = [];
                if (m.position) tags.push(`Position: ${m.position}`);
                if (m.condition) tags.push(`Condition: ${m.condition}`);
                if (m.blocker) tags.push(`Blocker: ${m.blocker}`);
                const tagStr = tags.length > 0 ? ` | ${tags.join(' | ')}` : '';
                return `[${getSenderLabelForModel(room, m)}${tagStr}]:\n${m.text}`;
              })
              .join('\n\n---\n\n');

      const modeGuide = buildModeInstructions(room);

      if (isDeltaTurn) {
        return [
          `Round ${roundNum} of ${room.maxRounds} — speaking as ${myName}`,
          `New messages since your last turn:\n${formatted}`,
          modeGuide,
        ].join('\n\n');
      }

      const sections = [
        `Council Room deliberation`,
        `Topic: ${room.topic}`,
        `Mode: ${room.mode} | Round: ${roundNum} of ${room.maxRounds}`,
        `You are speaking as: ${myName}${others ? ` (in the room with: ${others})` : ''}`,
      ];

      if (room.sharedContext && room.sharedContext.trim()) {
        sections.push(`Shared context:\n${room.sharedContext.trim()}`);
      }

      sections.push(`Transcript so far:\n${formatted}`);
      sections.push(`Instructions:\n${modeGuide}`);

      return sections.join('\n\n');
    };

    const callWerkSeat = async (
      room: Room,
      seat: Seat,
      prompt: string,
      workspaceId: string | undefined,
      ctrl: RoomRunController,
      forceNewThread = false
    ): Promise<{ text: string; error?: boolean; cancelled?: boolean }> => {
      if (ctrl.aborted || stopped) {
        return { text: 'Stopped by user.', error: true, cancelled: true };
      }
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
        let threadId = forceNewThread ? undefined : room.seatThreads?.[seat.id];
        if (!threadId) {
          const speakerName = getDisplayNameForModel(room, seat);
          const accessNotice =
            room.accessMode === 'workspace'
              ? 'You have read-only workspace access for inspection. Do NOT edit files, write to disk, or run destructive commands.'
              : 'This is a text-only deliberation room. Do NOT attempt to read/edit files or call external tools; respond solely from the prompt context.';

          const createOpts: any = {
            title: `Council: ${seat.label} — ${room.topic.slice(0, 44)}`,
            groupKey: `council-room:${room.id}`,
            modelId: seat.modelId,
            mcpServers: [],
            systemPrompt:
              `You are ${speakerName}, participating in a multi-model Council Room deliberation. ` +
              `Think independently, challenge weak ideas or hidden assumptions from other participants, and keep replies concise (under 250 words). ` +
              accessNotice,
          };

          // Never infer a workspace — require an explicit workspaceId on the room.
          const seatWorkspaceId = resolveExplicitWorkspaceId(room.workspaceId || workspaceId);
          if (!seatWorkspaceId) {
            return {
              text: 'No workspace selected for this Council Room. Choose a workspace before running.',
              error: true,
            };
          }
          createOpts.workspaceId = seatWorkspaceId;

          const created = await ctx.threads.create(createOpts);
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

        if (ctrl.aborted || stopped) {
          return { text: 'Stopped by user.', error: true, cancelled: true };
        }

        let beforeCount = 0;
        try {
          const existingEvents = await ctx.threads.events?.(threadId);
          if (Array.isArray(existingEvents)) beforeCount = existingEvents.length;
        } catch {
          // ignore
        }

        const deliveredAt = Date.now();

        const replyText = await new Promise<string>((resolve, reject) => {
          let settled = false;
          let sawActivity = false;
          let idleSince: number | null = null;
          const unsubs: Array<() => void> = [];

          const cleanup = () => {
            clearTimeout(timer);
            clearInterval(poller);
            ctrl.cancelers.delete(onCancel);
            while (unsubs.length > 0) {
              const fn = unsubs.pop();
              try {
                fn?.();
              } catch {
                // ignore
              }
            }
          };

          const finish = (err?: Error, text?: string) => {
            if (settled) return;
            settled = true;
            cleanup();
            if (err) reject(err);
            else resolve(text || '');
          };

          const onCancel = () => {
            finish(new Error('Stopped by user.'));
          };
          ctrl.cancelers.add(onCancel);

          const timer = setTimeout(() => {
            finish(
              new Error(`Timed out waiting for ${seat.label} (${seat.modelId}) after ${WERK_TURN_TIMEOUT_MS / 1000}s`)
            );
          }, WERK_TURN_TIMEOUT_MS);

          const readNewReply = async (): Promise<{ text: string; newEvents: any[] }> => {
            if (typeof ctx.threads?.events !== 'function') return { text: '', newEvents: [] };
            const all = await ctx.threads.events(threadId);
            if (!Array.isArray(all)) return { text: '', newEvents: [] };
            const newEvents = all.slice(beforeCount);
            if (newEvents.length > 0) sawActivity = true;
            return { text: extractLastAssistantText(newEvents), newEvents };
          };

          const matchesThread = (ev: any): boolean => {
            const id = ev?.threadId || ev?.id || ev?.thread?.id;
            return id === threadId;
          };

          if (typeof ctx.onTurnFinished === 'function') {
            const u = ctx.onTurnFinished(async (ev: any) => {
              if (!matchesThread(ev)) return;
              const direct = extractAssistantTextFromEvent(ev);
              if (direct) {
                finish(undefined, direct);
                return;
              }
              try {
                const { text } = await readNewReply();
                if (text) finish(undefined, text);
              } catch {
                // poller will retry
              }
            });
            if (typeof u === 'function') unsubs.push(u);
          }

          if (typeof ctx.onThreadEvent === 'function') {
            const u = ctx.onThreadEvent(async (ev: any) => {
              if (!matchesThread(ev)) return;
              sawActivity = true;
              const type = String(ev?.type || ev?.event?.type || '').toLowerCase();
              if (type.includes('finish') || type.includes('complete') || type.includes('idle') || type === 'done') {
                const direct = extractAssistantTextFromEvent(ev) || extractAssistantTextFromEvent(ev?.event);
                if (direct) {
                  finish(undefined, direct);
                  return;
                }
                try {
                  const { text } = await readNewReply();
                  if (text) finish(undefined, text);
                } catch {
                  // poller will retry
                }
              }
            });
            if (typeof u === 'function') unsubs.push(u);
          }

          const poller = setInterval(async () => {
            if (settled) return;
            if (ctrl.aborted || stopped) {
              finish(new Error('Stopped by user.'));
              return;
            }
            try {
              const isRunning =
                typeof ctx.threads?.running === 'function'
                  ? Boolean(await ctx.threads.running(threadId))
                  : null;
              if (isRunning === true) {
                sawActivity = true;
                idleSince = null;
                return;
              }

              const { text, newEvents } = await readNewReply();
              const finishedEvent = hasTurnFinishedEvent(newEvents);
              if (text && (finishedEvent || isRunning === false)) {
                finish(undefined, text);
                return;
              }

              if ((finishedEvent || isRunning === false) && (sawActivity || Date.now() - deliveredAt > 4000)) {
                if (idleSince === null) {
                  idleSince = Date.now();
                } else if (Date.now() - idleSince > 3000) {
                  ctx.log.warn(
                    `Seat ${seat.label} thread ${threadId} became idle with no extracted assistant text. New events: ${summarizeEventsForLog(newEvents)}`
                  );
                  finish(undefined, '');
                }
              }
            } catch {
              // ignore transient poll errors
            }
          }, POLL_INTERVAL_MS);

          Promise.resolve(deliverFn(threadId!, { text: prompt })).catch((e: any) => {
            finish(e instanceof Error ? e : new Error(String(e)));
          });
        });

        if (!replyText) {
          return { text: `${seat.label} (${seat.modelId}) returned an empty response.`, error: true };
        }
        return { text: replyText };
      } catch (err: any) {
        const msg = err?.message || String(err);
        if (ctrl.aborted || msg === 'Stopped by user.') {
          return { text: 'Stopped by user.', error: true, cancelled: true };
        }
        return {
          text: `${seat.label} (${seat.modelId}) error: ${msg}`,
          error: true,
        };
      }
    };

    const toSnapshotMessage = (m: RoomMessage): SnapshotMessage => ({
      id: m.id,
      sender: m.sender,
      seatId: m.seatId,
      seatAlias: m.seatAlias,
      text: m.text,
      position: m.position,
      condition: m.condition,
      blocker: m.blocker,
      agreed: m.agreed,
    });

    const createRoom = (input: {
      topic?: string;
      seats?: Array<string | { label?: string; modelId: string }>;
      models?: Array<string | { label?: string; modelId: string }>;
      maxRounds?: number;
      anonymous?: boolean;
      mode?: OutcomeMode;
      options?: string[] | string;
      accessMode?: AccessMode;
      workspaceId?: string;
      workspace?: string;
      sharedContext?: string;
      autoRun?: boolean;
    }): Room => {
      const rawPrompt = String(input?.topic || '').trim();
      if (!rawPrompt) {
        throw new Error('Question or topic is required to start a Council Room.');
      }
      const explicitWorkspaceId = resolveExplicitWorkspaceId(input?.workspaceId || input?.workspace);
      if (!explicitWorkspaceId) {
        const names = listWorkspaces().map((w) => w.name).join(', ');
        throw new Error(
          names
            ? `Please choose a workspace for this Council Room (available: ${names}).`
            : 'Please choose a workspace for this Council Room.'
        );
      }
      const firstLine = rawPrompt.split(/\r?\n/)[0].trim();
      const isDetailedPrompt = rawPrompt.includes('\n') || rawPrompt.length > 110;
      const topic =
        firstLine.length > 100 ? firstLine.slice(0, 97).trimEnd() + '…' : firstLine;
      const settings = getSettings();
      const now = Date.now();
      const seats = normalizeSeats(input?.seats ?? input?.models, settings.defaultModels);
      const mode = normalizeMode(input?.mode);
      const accessMode = normalizeAccessMode(input?.accessMode);
      const openingMessages: RoomMessage[] = isDetailedPrompt
        ? [
            {
              id: makeId('msg'),
              sender: 'You',
              text: rawPrompt,
              at: now,
              round: 0,
            },
          ]
        : [];
      const room: Room = {
        id: makeId('room'),
        topic,
        status: 'open',
        round: 0,
        maxRounds: clampInitialRounds(input?.maxRounds, settings.maxRounds),
        mode,
        options: normalizeOptions(input?.options, mode),
        accessMode,
        workspaceId: explicitWorkspaceId,
        sharedContext: typeof input?.sharedContext === 'string' ? input.sharedContext.trim().slice(0, 6000) : '',
        autoRun: input?.autoRun !== false,
        anonymous: Boolean(input?.anonymous),
        stabilityResetAtRound: 0,
        seats,
        seatThreads: {},
        seatLastSeenCount: {},
        messages: openingMessages,
        createdAt: now,
        updatedAt: now,
      };
      rememberCustomModels(seats);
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
        round: room.round,
      };
      room.messages = [...room.messages, msg];
      // Steering a paused or closed room reopens it and adds a round if at max
      if (room.status === 'closed') {
        room.status = 'open';
      }
      if (room.round >= room.maxRounds) {
        room.maxRounds = normalizeRounds(room.round + 1, room.round + 1);
      }
      // Stage 2 safeguard: reset stability baseline after any user intervention
      room.stabilityResetAtRound = room.round;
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
      if (room.round >= room.maxRounds) {
        room.maxRounds = normalizeRounds(room.round + 2, room.round + 2);
      }
      return saveRoom(room);
    };

    const extendRounds = (roomId: string, addRounds = 2): Room => {
      const room = getRoom(roomId);
      if (!room) throw new Error(`Room not found: ${roomId}`);
      const delta = Math.max(1, Math.min(5, Math.round(Number(addRounds) || 1)));
      room.status = 'open';
      room.maxRounds = normalizeRounds(Math.max(room.maxRounds, room.round) + delta, room.round + delta);
      room.stabilityResetAtRound = room.round;
      return saveRoom(room);
    };

    const deleteRoom = (roomId: string): boolean => {
      const ctrl = activeControllers.get(roomId);
      if (ctrl) {
        ctrl.aborted = true;
        for (const fn of Array.from(ctrl.cancelers)) {
          try {
            fn();
          } catch {}
        }
        activeControllers.delete(roomId);
      }
      const rooms = loadRooms();
      if (!rooms[roomId]) return false;
      delete rooms[roomId];
      saveRooms(rooms);
      ctx.emit('room:deleted', { roomId });
      return true;
    };

    const executeOneRound = async (
      roomId: string,
      workspaceId: string | undefined,
      ctrl: RoomRunController
    ): Promise<{ room: Room; addedMessages: RoomMessage[]; successCount: number; shouldStopAuto: boolean }> => {
      const current = getRoom(roomId);
      if (!current) throw new Error(`Room not found: ${roomId}`);
      if (current.status !== 'open') {
        throw new Error('Room is closed. Reopen it before running another round.');
      }

      const addedMessages: RoomMessage[] = [];
      let successCount = 0;

      current.round += 1;
      const roundNum = current.round;
      saveRoom(current);

      const runOneSeat = async (seat: Seat, snapshotMessages?: RoomMessage[]) => {
        if (stopped || ctrl.aborted) return;
        const latest = getRoom(roomId);
        if (!latest || latest.status !== 'open') return;

        const seatIndex = latest.seats.findIndex((s) => s.id === seat.id);
        const seatAlias = latest.anonymous ? seatAliasForIndex(seatIndex >= 0 ? seatIndex : 0) : undefined;
        const allMsgs = snapshotMessages ?? latest.messages;
        const hasExistingThread = Boolean(latest.seatThreads?.[seat.id]);
        const lastSeen = latest.seatLastSeenCount?.[seat.id];
        const isDeltaTurn = hasExistingThread && typeof lastSeen === 'number' && lastSeen <= allMsgs.length;

        const validMsgs = allMsgs.filter((m) => !m.error);
        const msgsForPrompt = (
          isDeltaTurn ? allMsgs.slice(lastSeen).filter((m) => !m.error && m.seatId !== seat.id) : validMsgs
        ).map(toSnapshotMessage);

        const inputSnapshot: TurnSnapshot = {
          round: roundNum,
          isDeltaTurn,
          messages: msgsForPrompt,
        };

        ctrl.activeSeats.add(seat.id);
        emitRoomProgress(roomId);

        const prompt = buildPrompt(latest, seat, roundNum, isDeltaTurn, msgsForPrompt);
        const reply = await callWerkSeat(latest, seat, prompt, workspaceId, ctrl);

        ctrl.activeSeats.delete(seat.id);
        if (reply.cancelled || ctrl.aborted) {
          emitRoomProgress(roomId);
          return;
        }

        const parsed = reply.error ? {} : parseStructuredReply(reply.text, latest.mode, latest.options);
        if (!reply.error) {
          successCount += 1;
        }

        const msg: RoomMessage = {
          id: makeId('msg'),
          sender: seat.label,
          seatId: seat.id,
          seatAlias,
          modelId: seat.modelId,
          text: reply.text,
          at: Date.now(),
          round: roundNum,
          position: parsed.position,
          condition: parsed.condition,
          blocker: parsed.blocker,
          error: reply.error || false,
          inputSnapshot: reply.error ? inputSnapshot : undefined,
        };

        const refreshed = getRoom(roomId);
        if (!refreshed) return;
        refreshed.messages = [...refreshed.messages, msg];
        if (!reply.error) {
          refreshed.seatLastSeenCount = {
            ...(refreshed.seatLastSeenCount || {}),
            [seat.id]: refreshed.messages.length,
          };
        }
        saveRoom(refreshed);
        addedMessages.push(msg);
      };

      if (roundNum === 1 && current.seats.length > 1) {
        // Parallelize Round 1 so every model forms an independent position without anchoring
        const openingSnapshot = [...current.messages];
        for (const s of current.seats) ctrl.activeSeats.add(s.id);
        emitRoomProgress(roomId);
        await Promise.allSettled(current.seats.map((seat) => runOneSeat(seat, openingSnapshot)));
      } else {
        // Rotate speaking order on Round 2+ so the same model doesn't always speak first
        const offset = current.seats.length > 0 ? (roundNum - 1) % current.seats.length : 0;
        const orderedSeats = [...current.seats.slice(offset), ...current.seats.slice(0, offset)];
        for (const seat of orderedSeats) {
          if (stopped || ctrl.aborted) break;
          await runOneSeat(seat);
        }
      }

      const finalRoom = getRoom(roomId);
      if (!finalRoom) {
        throw new Error('Room was deleted while round was running.');
      }

      const decision = finalRoom.decision || computeDecisionState(finalRoom);
      const shouldPauseAuto =
        decision.outcomeState === 'unanimous' ||
        decision.outcomeState === 'unresolved_conditions' ||
        decision.outcomeState === 'stable_disagreement';
      const shouldStopAuto =
        ctrl.aborted || shouldPauseAuto || successCount === 0 || finalRoom.round >= finalRoom.maxRounds;

      // Only auto-close on clean unanimous preference; keep room open on unresolved conditions,
      // stable disagreement, or max rounds so the user can steer or add rounds without dead-ending.
      if (!ctrl.aborted && decision.outcomeState === 'unanimous') {
        finalRoom.status = 'closed';
      }

      const saved = saveRoom(finalRoom);

      try {
        ctx.triggers.emit('round_complete', {
          summary: `Council Room "${saved.topic}" finished round ${saved.round}/${saved.maxRounds} (${saved.decision?.outcomeLabel || saved.status}).`,
          details: [
            { label: 'Room', value: saved.id },
            { label: 'Topic', value: saved.topic },
            { label: 'Mode', value: saved.mode },
            { label: 'Models', value: saved.seats.map((s) => s.label).join(', ') },
            { label: 'Round', value: `${saved.round}/${saved.maxRounds}` },
            { label: 'Outcome', value: saved.decision?.outcomeLabel || saved.status },
          ],
          fields: {
            roomId: saved.id,
            status: saved.status,
            consensus: saved.decision?.outcomeState === 'unanimous' ? 'yes' : 'no',
          },
        });
      } catch (err) {
        ctx.log.warn('Failed to emit round_complete trigger', err);
      }

      return { room: saved, addedMessages, successCount, shouldStopAuto };
    };

    const runRoundInternal = async (
      roomId: string,
      workspaceId?: string,
      autoLoop = false
    ): Promise<{ room: Room; consensus: boolean; addedMessages: RoomMessage[] }> => {
      const initial = getRoom(roomId);
      if (!initial) throw new Error(`Room not found: ${roomId}`);
      if (initial.status !== 'open') {
        throw new Error('Room is closed. Reopen it before running another round.');
      }
      if (activeControllers.has(roomId)) {
        throw new Error('A round is already running for this room.');
      }

      const ctrl: RoomRunController = {
        aborted: false,
        autoRunning: autoLoop,
        activeSeats: new Set<string>(),
        cancelers: new Set<() => void>(),
      };
      activeControllers.set(roomId, ctrl);
      const allAdded: RoomMessage[] = [];
      let lastRoom = initial;

      try {
        let roundsThisBurst = 0;
        do {
          const res = await executeOneRound(roomId, workspaceId, ctrl);
          roundsThisBurst += 1;
          lastRoom = res.room;
          allAdded.push(...res.addedMessages);
          if (!autoLoop || res.shouldStopAuto || stopped || ctrl.aborted || roundsThisBurst >= MAX_AUTO_RUN_BURST) {
            break;
          }
        } while (lastRoom.status === 'open' && lastRoom.round < lastRoom.maxRounds);

        return {
          room: lastRoom,
          consensus: lastRoom.decision?.outcomeState === 'unanimous',
          addedMessages: allAdded,
        };
      } finally {
        if (activeControllers.has(roomId)) {
          activeControllers.delete(roomId);
          const r = getRoom(roomId);
          if (r) saveRoom(r);
        }
      }
    };

    const retrySeatInternal = async (
      roomId: string,
      messageId: string,
      workspaceId?: string
    ): Promise<{ room: Room; message: RoomMessage }> => {
      const room = getRoom(roomId);
      if (!room) throw new Error(`Room not found: ${roomId}`);
      if (activeControllers.has(roomId)) {
        throw new Error('A round or retry is already running for this room.');
      }
      const msgIdx = room.messages.findIndex((m) => m.id === messageId);
      if (msgIdx < 0) throw new Error(`Message not found: ${messageId}`);
      const failedMsg = room.messages[msgIdx];
      if (!failedMsg.error || !failedMsg.seatId) {
        throw new Error('Only errored seat messages can be retried.');
      }
      const seat = room.seats.find((s) => s.id === failedMsg.seatId);
      if (!seat) throw new Error('Seat no longer exists in this room.');

      const snapshot: TurnSnapshot = failedMsg.inputSnapshot || {
        round: failedMsg.round || 1,
        isDeltaTurn: false,
        messages: room.messages
          .slice(0, msgIdx)
          .filter((m) => !m.error && m.round < (failedMsg.round || 1))
          .map(toSnapshotMessage),
      };

      const ctrl: RoomRunController = {
        aborted: false,
        autoRunning: false,
        activeSeats: new Set<string>([seat.id]),
        cancelers: new Set<() => void>(),
      };
      activeControllers.set(roomId, ctrl);
      emitRoomProgress(roomId);

      try {
        const prompt = buildPrompt(room, seat, snapshot.round, snapshot.isDeltaTurn, snapshot.messages);
        // If Round 1 failed before a working turn, start fresh thread so no stale state lingers
        const forceNewThread = snapshot.round === 1 && !snapshot.isDeltaTurn;
        const reply = await callWerkSeat(room, seat, prompt, workspaceId, ctrl, forceNewThread);

        const refreshed = getRoom(roomId);
        if (!refreshed) throw new Error('Room was deleted during retry.');

        if (reply.cancelled || ctrl.aborted) {
          return { room: refreshed, message: failedMsg };
        }

        const parsed = reply.error ? {} : parseStructuredReply(reply.text, refreshed.mode, refreshed.options);
        const updatedMsg: RoomMessage = {
          ...failedMsg,
          text: reply.text,
          at: Date.now(),
          position: parsed.position,
          condition: parsed.condition,
          blocker: parsed.blocker,
          error: reply.error || false,
          inputSnapshot: reply.error ? snapshot : undefined,
        };

        const idxNow = refreshed.messages.findIndex((m) => m.id === messageId);
        if (idxNow >= 0) {
          refreshed.messages = [
            ...refreshed.messages.slice(0, idxNow),
            updatedMsg,
            ...refreshed.messages.slice(idxNow + 1),
          ];
        }
        if (!reply.error) {
          refreshed.seatLastSeenCount = {
            ...(refreshed.seatLastSeenCount || {}),
            [seat.id]: Math.max(refreshed.seatLastSeenCount?.[seat.id] || 0, idxNow + 1),
          };
        }

        activeControllers.delete(roomId);
        const saved = saveRoom(refreshed);
        return { room: saved, message: updatedMsg };
      } finally {
        if (activeControllers.has(roomId)) {
          activeControllers.delete(roomId);
          const r = getRoom(roomId);
          if (r) saveRoom(r);
        }
      }
    };

    const buildDraftPrompt = (room: Room): string => {
      const decision = room.decision || computeDecisionState(room);
      const validMessages = room.messages.filter((m) => !m.error);
      const transcript =
        validMessages.length === 0
          ? '(No messages recorded yet.)'
          : validMessages
              .map((m) => {
                const meta: string[] = [`R${m.round || 1}`];
                if (m.position) meta.push(`Position: ${m.position}`);
                if (m.condition) meta.push(`Condition: ${m.condition}`);
                if (m.blocker) meta.push(`Blocker: ${m.blocker}`);
                return `### ${m.sender} (${meta.join(' | ')})\n${m.text}`;
              })
              .join('\n\n');

      return [
        `Synthesize an actionable decision brief from the following Council Room deliberation.`,
        ``,
        decision.markdown,
        ``,
        `## Full Transcript`,
        transcript,
        ``,
        `## Narrative Decision Brief`,
        `1. **Recommended direction** (with confidence level and any unresolved conditions)`,
        `2. **Key trade-offs & dissenting views** (preserve unresolved disagreements instead of smoothing them over)`,
        `3. **Concrete next steps** ready to execute`,
      ].join('\n');
    };

    const buildActionPrompt = (room: Room, action: 'execute' | 'tasks'): string => {
      const decision = room.decision || computeDecisionState(room);
      const validMessages = room.messages.filter((m) => !m.error);
      const transcript =
        validMessages.length === 0
          ? '(No messages recorded yet.)'
          : validMessages
              .map((m) => {
                const meta: string[] = [`R${m.round || 1}`];
                if (m.position) meta.push(`Position: ${m.position}`);
                if (m.condition) meta.push(`Condition: ${m.condition}`);
                if (m.blocker) meta.push(`Blocker: ${m.blocker}`);
                return `### ${m.sender} (${meta.join(' | ')})\n${m.text}`;
              })
              .join('\n\n');

      const directive =
        action === 'tasks'
          ? [
              `Turn the following Council Room decision into concrete, actionable tasks/issues.`,
              `- Use the task tracker connected in this workspace (e.g. Linear, Todoist, or GitHub Issues) if appropriate, or produce a clean ready-to-file task breakdown if no tracker applies.`,
              `- Encode every listed Condition and Blocker as explicit acceptance criteria or prerequisites.`,
              `- If the council ended in a split decision or has unresolved blockers, flag them clearly before creating irreversible items.`,
            ]
          : [
              `Act on the following Council Room decision and get it done.`,
              `- Do NOT just summarize the debate. Execute the chosen direction directly in this workspace (implement changes, run checks, or carry out the concrete next steps).`,
              `- Treat every listed Condition and Blocker as mandatory acceptance criteria.`,
              `- If the council ended in a split decision or an unresolved blocker prevents proceeding safely, ask one brief tie-break question before making irreversible changes.`,
            ];

      return [
        ...directive,
        ``,
        decision.markdown,
        ``,
        `## Supporting Transcript`,
        transcript,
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
        '- `room_start` (topic, workspace, models?, maxRounds?, mode?, options?, accessMode?, sharedContext?): open a multi-model deliberation room in an explicit workspace.',
        '- `room_post` (roomId, message, sender?): post steering context or follow-up questions into an active room.',
        '- `room_round` (roomId): run one round where each seated model responds and states its position.',
        '- `room_read` (roomId?): read the transcript, structured decision summary, and status of a room.',
        '- `room_close` (roomId): close a room once enough signal has been gathered.',
        'Use these tools whenever the user wants multiple models to pressure-test an idea, product decision, or design.',
      ].join('\n')
    );
    if (typeof unregBotPrompt === 'function') unregisterCallbacks.push(unregBotPrompt);

    // --- Agent Tools (mod:council-room) ---
    ctx.tools.register({
      name: 'room_start',
      description: 'Start a new Council Room multi-model deliberation with flexible Werk model seats.',
      inputSchema: {
        type: 'object',
        properties: {
          topic: { type: 'string', description: 'Topic, idea, or decision to discuss.' },
          workspace: {
            type: 'string',
            description: 'Explicit Werk workspace name or ID where seat threads will be created (required; never inferred).',
          },
          models: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional list of 1-6 Werk model IDs. Uses default seats if omitted.',
          },
          maxRounds: { type: 'number', description: 'Maximum number of rounds (1-10).' },
          mode: {
            type: 'string',
            enum: ['decision', 'stress-test', 'ideas', 'open'],
            description: 'Outcome mode (default: decision).',
          },
          options: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional enumerated option labels for decision mode.',
          },
          accessMode: {
            type: 'string',
            enum: ['text-only', 'workspace'],
            description: 'Seat access level (default: text-only).',
          },
          sharedContext: { type: 'string', description: 'Optional shared context included in prompts.' },
        },
        required: ['topic', 'workspace'],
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
      description: 'Run one deliberation round across every seated model in a Council Room.',
      inputSchema: {
        type: 'object',
        properties: {
          roomId: { type: 'string', description: 'Council Room ID.' },
        },
        required: ['roomId'],
      },
      run: async (args: any) => {
        const res = await runRoundInternal(args?.roomId, undefined, false);
        return {
          ok: true,
          roomId: res.room.id,
          round: res.room.round,
          maxRounds: res.room.maxRounds,
          status: res.room.status,
          consensus: res.consensus,
          decision: res.room.decision,
          addedMessages: res.addedMessages,
        };
      },
    });

    ctx.tools.register({
      name: 'room_read',
      description: 'Read a Council Room transcript and decision summary, or list all rooms when roomId is omitted.',
      readOnly: true,
      inputSchema: {
        type: 'object',
        properties: {
          roomId: { type: 'string', description: 'Optional room ID. Omit to list all rooms.' },
        },
      },
      run: async (args: any) => {
        if (args?.roomId) {
          const room = getRoom(args.roomId);
          if (!room) return { ok: false, error: `Room not found: ${args.roomId}` };
          return { ok: true, room };
        }
        return {
          ok: true,
          rooms: listRoomsSorted().map((r) => ({
            id: r.id,
            topic: r.topic,
            mode: r.mode,
            accessMode: r.accessMode,
            status: r.status,
            round: r.round,
            maxRounds: r.maxRounds,
            outcome: r.decision?.outcomeLabel,
            seats: r.seats.map((s) => `${s.label} (${s.modelId})`),
            messageCount: r.messages.length,
            updatedAt: r.updatedAt,
          })),
        };
      },
    });

    ctx.tools.register({
      name: 'room_close',
      description: 'Close a Council Room.',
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

    // --- UI RPC Handlers ---
    ctx.rpc.handle('getState', async () => {
      const settings = getSettings();
      return {
        rooms: listRoomsSorted(),
        settings,
        workspaces: listWorkspaces(),
        defaultSeats: parseDefaultModels(settings.defaultModels),
        presets: getMergedCatalog(),
        werkReady: typeof ctx.threads?.create === 'function',
        maxSeats: MAX_SEATS,
      };
    });

    ctx.rpc.handle('previewContext', async (payload: any) => {
      const cwd = resolveWorkspaceDirById(payload?.workspaceId);
      const prefs = await readPreferences(cwd);
      return {
        workspacePath: cwd || '',
        preferencesFile: prefs.file,
        preferencesFound: prefs.found,
        preferencesText: prefs.text,
      };
    });

    ctx.rpc.handle('createRoom', async (payload: any) => {
      const room = createRoom(payload || {});
      if (payload?.autoRun && payload?.startNow) {
        // Kick off auto-run in background so createRoom returns immediately
        runRoundInternal(room.id, room.workspaceId, true).catch((err) => {
          ctx.log.warn(`Auto-run failed for room ${room.id}:`, err);
        });
      }
      return { room: getRoom(room.id) || room };
    });

    ctx.rpc.handle('postMessage', async (payload: any) => {
      const res = postMessage({
        roomId: payload?.roomId,
        message: payload?.message,
        sender: payload?.sender || 'You',
      });
      if (payload?.runAfter && !activeControllers.has(res.room.id)) {
        const wsId = await ensureRoomWorkspace(res.room.id);
        if (wsId) {
          runRoundInternal(res.room.id, wsId, false).catch((err) => {
            ctx.log.warn(`Post & Run failed for room ${res.room.id}:`, err);
          });
        }
      }
      return res;
    });

    ctx.rpc.handle('extendRounds', async (payload: any) => {
      const roomId = payload?.roomId;
      if (!roomId) throw new Error('roomId is required.');
      const room = extendRounds(roomId, payload?.addRounds ?? 2);
      if (payload?.runNow && !activeControllers.has(room.id)) {
        const wsId = await ensureRoomWorkspace(room.id);
        if (wsId) {
          runRoundInternal(room.id, wsId, Boolean(payload?.autoRun)).catch((err) => {
            ctx.log.warn(`Extend & Run failed for room ${room.id}:`, err);
          });
        }
      }
      return { room: getRoom(room.id) || room };
    });

    ctx.rpc.handle('runRound', async (payload: any) => {
      const roomId = payload?.roomId;
      if (!roomId) throw new Error('roomId is required.');
      const room = getRoom(roomId);
      if (!room) throw new Error(`Room not found: ${roomId}`);
      if (room.status !== 'open') throw new Error('Room is closed. Reopen it before running another round.');
      if (activeControllers.has(roomId)) throw new Error('A round is already running for this room.');

      const wsId = await ensureRoomWorkspace(roomId);
      if (!wsId) return { ok: false, cancelled: true, roomId };

      if (payload?.wait) {
        return await runRoundInternal(roomId, wsId, false);
      }

      runRoundInternal(roomId, wsId, false).catch((err) => {
        ctx.log.warn(`Run round failed for room ${roomId}:`, err);
      });
      return { ok: true, started: true, roomId };
    });

    ctx.rpc.handle('runAuto', async (payload: any) => {
      const roomId = payload?.roomId;
      if (!roomId) throw new Error('roomId is required.');
      const room = getRoom(roomId);
      if (!room) throw new Error(`Room not found: ${roomId}`);
      if (room.status !== 'open') throw new Error('Room is closed. Reopen it before running.');
      if (activeControllers.has(roomId)) throw new Error('A round is already running for this room.');

      const wsId = await ensureRoomWorkspace(roomId);
      if (!wsId) return { ok: false, cancelled: true, roomId };

      runRoundInternal(roomId, wsId, true).catch((err) => {
        ctx.log.warn(`Auto-run failed for room ${roomId}:`, err);
      });
      return { ok: true, started: true, roomId };
    });

    ctx.rpc.handle('retrySeat', async (payload: any) => {
      const roomId = payload?.roomId;
      const messageId = payload?.messageId;
      if (!roomId || !messageId) throw new Error('roomId and messageId are required.');
      const room = getRoom(roomId);
      if (!room) throw new Error(`Room not found: ${roomId}`);
      if (activeControllers.has(roomId)) throw new Error('A round or retry is already running for this room.');

      const wsId = await ensureRoomWorkspace(roomId);
      if (!wsId) return { ok: false, cancelled: true, roomId, messageId };

      if (payload?.wait) {
        return await retrySeatInternal(roomId, messageId, wsId);
      }

      retrySeatInternal(roomId, messageId, wsId).catch((err) => {
        ctx.log.warn(`Retry seat failed for room ${roomId}:`, err);
      });
      return { ok: true, started: true, roomId, messageId };
    });

    ctx.rpc.handle('stopRoom', async (payload: any) => {
      const roomId = payload?.roomId;
      const ctrl = activeControllers.get(roomId);
      if (ctrl) {
        ctrl.aborted = true;
        ctrl.autoRunning = false;
        for (const fn of Array.from(ctrl.cancelers)) {
          try {
            fn();
          } catch {
            // ignore
          }
        }
        emitRoomProgress(roomId);
      }
      return { ok: true, stopped: Boolean(ctrl) };
    });

    ctx.rpc.handle('closeRoom', async (payload: any) => {
      return { room: closeRoom(payload?.roomId) };
    });

    ctx.rpc.handle('reopenRoom', async (payload: any) => {
      return { room: reopenRoom(payload?.roomId) };
    });

    ctx.rpc.handle('deleteRoom', async (payload: any) => {
      return { ok: deleteRoom(payload?.roomId) };
    });

    ctx.rpc.handle('draftPlan', async (payload: any) => {
      const room = getRoom(payload?.roomId);
      if (!room) throw new Error(`Room not found: ${payload?.roomId}`);
      const explicitFromPayload = resolveExplicitWorkspaceId(payload?.workspaceId);
      const targetWorkspaceId =
        explicitFromPayload ||
        (await pickWorkspaceInteractively(
          'Synthesize Brief',
          `Choose which workspace to open the decision brief for "${room.topic}" in:`,
          room.workspaceId
        ));
      if (!targetWorkspaceId) {
        return { ok: false, cancelled: true };
      }
      ctx.threads.draft({
        prompt: buildDraftPrompt(room),
        workspaceId: targetWorkspaceId,
      });
      return { ok: true, workspaceId: targetWorkspaceId };
    });

    ctx.rpc.handle('actOnDecision', async (payload: any) => {
      const room = getRoom(payload?.roomId);
      if (!room) throw new Error(`Room not found: ${payload?.roomId}`);

      const explicitFromPayload = resolveExplicitWorkspaceId(payload?.workspaceId);
      const targetWorkspaceId =
        explicitFromPayload ||
        (await pickWorkspaceInteractively(
          'Act on Decision',
          `Choose which workspace should execute "${room.topic}":`,
          room.workspaceId
        ));
      if (!targetWorkspaceId) {
        return { ok: false, cancelled: true };
      }

      const modePick = await ctx.ui.pick({
        title: 'How should we act on this decision?',
        placeholder: 'Choose draft vs. launch immediately',
        items: [
          {
            id: 'draft-execute',
            label: 'Draft & review: Execute / Implement',
            description: 'Opens a pre-filled execution thread so you can tweak or add a tie-break note before sending',
          },
          {
            id: 'launch-execute',
            label: 'Launch now: Execute / Implement',
            description: 'Starts a new agent thread working on the decision right away (keeps room open)',
          },
          {
            id: 'launch-execute-close',
            label: 'Launch & close room: Execute / Implement',
            description: 'Starts the execution thread right away and marks this Council Room closed',
          },
          {
            id: 'draft-tasks',
            label: 'Draft & review: Break into tasks / issues',
            description: 'Opens a pre-filled draft to turn the decision and conditions into tracked tasks',
          },
          {
            id: 'launch-tasks',
            label: 'Launch now: Break into tasks / issues',
            description: 'Starts an agent thread to create tasks/issues from the decision right away',
          },
        ],
      });

      const chosenId =
        typeof modePick === 'string'
          ? modePick
          : modePick && typeof modePick === 'object' && 'id' in modePick
            ? String((modePick as any).id)
            : null;
      if (!chosenId) {
        return { ok: false, cancelled: true };
      }

      const action: 'execute' | 'tasks' = chosenId.includes('tasks') ? 'tasks' : 'execute';
      const shouldLaunch = chosenId.startsWith('launch-');
      const shouldClose = chosenId.endsWith('-close');
      const prompt = buildActionPrompt(room, action);
      const wsName =
        listWorkspacesSafe().find((w) => w.id === targetWorkspaceId)?.name || targetWorkspaceId;

      if (!shouldLaunch) {
        ctx.threads.draft({
          prompt,
          workspaceId: targetWorkspaceId,
        });
        return { ok: true, mode: 'draft', action, workspaceId: targetWorkspaceId };
      }

      const shortTopic =
        room.topic.length > 48 ? `${room.topic.slice(0, 48).trim()}…` : room.topic;
      const prefix = action === 'tasks' ? 'Tasks' : 'Act';
      const created = await ctx.threads.create({
        title: `${prefix}: ${shortTopic}`,
        workspaceId: targetWorkspaceId,
      });
      const threadId = created?.id || created?.threadId;
      if (!threadId) {
        throw new Error('Could not create execution thread');
      }

      // Deliver without blocking the UI RPC
      Promise.resolve(ctx.threads.deliver(threadId, prompt)).catch((err: any) => {
        ctx.log.warn(`actOnDecision deliver failed for ${threadId}: ${err?.message || err}`);
      });

      const handoff = {
        id: `ho_${Date.now().toString(36)}`,
        action,
        mode: 'launch' as const,
        workspaceId: targetWorkspaceId,
        workspaceName: wsName,
        threadId,
        at: Date.now(),
      };
      if (!Array.isArray(room.handoffs)) room.handoffs = [];
      room.handoffs.push(handoff);
      if (shouldClose) {
        room.status = 'closed';
      }
      room.updatedAt = Date.now();
      saveRooms();
      pushState();

      try {
        ctx.ui.notify({
          title: `Started "${prefix}: ${shortTopic}"`,
          message: `Running in ${wsName}${shouldClose ? ' · Council Room closed' : ''}`,
        });
      } catch {
        // ignore if notify unavailable
      }

      return {
        ok: true,
        mode: 'launch',
        action,
        workspaceId: targetWorkspaceId,
        threadId,
        closed: shouldClose,
      };
    });

    // --- Rail Page & Command (full-page workspace only) ---
    ctx.ui.registerRailPage({
      id: 'council-workspace',
      title: 'Council Room',
      icon: 'messages-square',
      htmlFile: 'panel.html',
    });

    ctx.ui.registerCommand({
      id: 'open-council-workspace',
      title: 'Open Council Room',
      icon: 'messages-square',
      run: async () => {
        ctx.ui.openRailPage('council-workspace');
      },
    });

    ctx.log.info('Council Room mod started');
  },

  onStop() {
    stopped = true;
    for (const ctrl of activeControllers.values()) {
      ctrl.aborted = true;
      ctrl.autoRunning = false;
      for (const fn of Array.from(ctrl.cancelers)) {
        try {
          fn();
        } catch {}
      }
    }
    activeControllers.clear();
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
