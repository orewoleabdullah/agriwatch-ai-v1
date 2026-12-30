import { ApiError } from './rateLimit.ts';

export class VisionLruCache<T> {
  private readonly maxEntries: number;
  private readonly map = new Map<string, T>();

  constructor(maxEntries = 30) {
    this.maxEntries = Math.max(1, Math.floor(maxEntries));
  }

  get(key: string): T | undefined {
    const entry = this.map.get(key);
    if (entry === undefined) return undefined;
    // Refresh recency (move key to end of Map iteration order)
    this.map.delete(key);
    this.map.set(key, entry);
    return entry;
  }

  set(key: string, value: T): void {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) {
        this.map.delete(oldestKey);
      }
    }
    this.map.set(key, value);
  }

  get size(): number {
    return this.map.size;
  }

  clear(): void {
    this.map.clear();
  }
}

export interface SseEvent {
  type: 'meta' | 'delta' | 'done' | 'error';
  text?: string;
  reply?: string;
  source?: string;
  modelUsed?: string;
  safetyRefusal?: boolean;
  citations?: string[];
  status?: number;
  code?: string;
  error?: string;
}

export function extractSseEvents(buffer: string): {
  events: SseEvent[];
  remainder: string;
} {
  const normalized = buffer.replace(/\r\n/g, '\n');
  const blocks = normalized.split('\n\n');
  const remainder = blocks.pop() ?? '';
  const events: SseEvent[] = [];

  for (const block of blocks) {
    const dataLines = block
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart());
    if (dataLines.length === 0) continue;
    const raw = dataLines.join('\n').trim();
    if (!raw || raw === '[DONE]') continue;
    try {
      const parsed = JSON.parse(raw) as SseEvent;
      if (parsed && typeof parsed === 'object' && typeof parsed.type === 'string') {
        events.push(parsed);
      }
    } catch {
      // Ignore malformed/partial SSE frame safely
    }
  }

  return { events, remainder };
}

export interface VisionInteractionLike {
  status?: string;
  output_text?: string;
  candidates?: Array<{ finishReason?: string; finish_reason?: string }>;
  stop_reason?: string;
  incomplete_reason?: string;
}

export function parseVisionInteractionJson(
  interaction: VisionInteractionLike,
  frameNumber: number
): Record<string, unknown> {
  const candidateFinish =
    interaction.candidates?.[0]?.finishReason ?? interaction.candidates?.[0]?.finish_reason;
  const normalizedFinish = String(candidateFinish ?? interaction.stop_reason ?? '').toUpperCase();
  const statusLower = String(interaction.status ?? '').toLowerCase();

  if (
    normalizedFinish === 'MAX_TOKENS' ||
    normalizedFinish === 'MAX_OUTPUT_TOKENS' ||
    statusLower === 'incomplete'
  ) {
    throw new ApiError(
      `Frame ${frameNumber} response was truncated before finishing (token limit reached). Try a less crowded crop or retry.`,
      502,
      'MAX_TOKENS_TRUNCATED'
    );
  }

  const raw = interaction.output_text?.trim();
  if (!raw) {
    throw new ApiError(
      `Gemini Vision returned an empty response for frame ${frameNumber}.`,
      502,
      'EMPTY_RESPONSE'
    );
  }

  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new ApiError(
        `Gemini Vision returned an unexpected JSON format for frame ${frameNumber}. Please retry.`,
        502,
        'INVALID_JSON'
      );
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(
      `Gemini Vision returned incomplete JSON for frame ${frameNumber} (the scene may be too dense). Please retry or upload a clearer crop.`,
      502,
      'TRUNCATED_JSON'
    );
  }
}
