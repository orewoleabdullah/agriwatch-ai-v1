import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import {
  ApiError,
  extractUpstreamError,
  formatRateLimitMessage,
  GEMINI_MODEL_CHAIN,
  isRateLimitError,
  parseRetryDelayMs,
  selectAvailableModels,
} from './src/lib/rateLimit.ts';
import { parseVisionInteractionJson, VisionLruCache } from './src/lib/visionCache.ts';
import {
  checkDeterministicSafetyRefusal,
  extractKbCitations,
  VERSIONED_POULTRY_KB_TEXT,
} from './src/lib/advisorSafety.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';
const modelCooldownUntil = new Map<string, number>();
const visionCache = new VisionLruCache<Record<string, unknown>>(30);

const CHAT_FAST_MODEL_CHAIN = ['gemini-3.5-flash-lite', 'gemini-helium'] as const;
const SERVER_CHAT_TIMEOUT_MS = 18000;

function sanitizeFarmContextForChat(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || value === undefined) return value;
  if (typeof value === 'string') {
    if (value.startsWith('data:image/') || value.startsWith('data:video/') || value.length > 4000) {
      return '[omitted media payload]';
    }
    return value.length > 600 ? `${value.slice(0, 600)}...` : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitizeFarmContextForChat(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === 'imageSrc' || k === 'frames' || k === 'detections' || k === 'rawImage') continue;
      out[k] = sanitizeFarmContextForChat(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(
        new ApiError(
          `${label} timed out after ${Math.round(timeoutMs / 1000)}s.`,
          504,
          'TIMEOUT'
        )
      );
    }, timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function runInteractionWithFallback(
  ai: GoogleGenAI,
  buildRequest: (
    model: string
  ) => Parameters<typeof ai.interactions.create>[0] & { stream?: false },
  modelChain: readonly string[] = GEMINI_MODEL_CHAIN,
  timeoutMs?: number
) {
  const candidates = selectAvailableModels(modelChain, modelCooldownUntil, Date.now());
  if (candidates.length === 0) {
    const soonestExpiry = Math.min(...Array.from(modelCooldownUntil.values()));
    const waitSec = Math.max(1, Math.ceil((soonestExpiry - Date.now()) / 1000));
    const hrs = Math.floor(waitSec / 3600);
    const mins = Math.floor((waitSec % 3600) / 60);
    const secs = waitSec % 60;
    const retryText = hrs > 0 ? `${hrs}h${mins}m${secs}s` : mins > 0 ? `${mins}m${secs}s` : `${secs}s`;
    throw new ApiError(
      formatRateLimitMessage(`Please retry in ${retryText}.`),
      429,
      'RATE_LIMITED'
    );
  }

  let lastRateLimitMsg = '';
  for (const model of candidates) {
    try {
      const reqPromise = ai.interactions.create(buildRequest(model));
      const interaction = timeoutMs
        ? await withTimeout(reqPromise, timeoutMs, `Model "${model}"`)
        : await reqPromise;
      return { interaction, modelUsed: model };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (isRateLimitError(err)) {
        const cooldownMs = parseRetryDelayMs(msg);
        modelCooldownUntil.set(model, Date.now() + cooldownMs);
        lastRateLimitMsg = msg;
        console.warn(
          `[AgriWatch API] Model "${model}" hit rate limit; cooling down for ${Math.round(
            cooldownMs / 1000
          )}s and trying fallback.`
        );
        continue;
      }
      throw err;
    }
  }

  throw new ApiError(formatRateLimitMessage(lastRateLimitMsg), 429, 'RATE_LIMITED');
}

function hashVisionPayload(mimeType: string, cleanBase64: string): string {
  return crypto.createHash('sha256').update(mimeType).update(':').update(cleanBase64).digest('hex');
}

async function runStreamingChatWithFallback(
  ai: GoogleGenAI,
  buildRequest: (
    model: string
  ) => Parameters<typeof ai.interactions.create>[0] & { stream: true },
  onModelSelected: (model: string) => void,
  onDelta: (text: string) => void,
  isAborted: () => boolean,
  modelChain: readonly string[] = CHAT_FAST_MODEL_CHAIN,
  timeoutMs: number = SERVER_CHAT_TIMEOUT_MS
): Promise<{ reply: string; modelUsed: string }> {
  const candidates = selectAvailableModels(modelChain, modelCooldownUntil, Date.now());
  if (candidates.length === 0) {
    const soonestExpiry = Math.min(...Array.from(modelCooldownUntil.values()));
    const waitSec = Math.max(1, Math.ceil((soonestExpiry - Date.now()) / 1000));
    const hrs = Math.floor(waitSec / 3600);
    const mins = Math.floor((waitSec % 3600) / 60);
    const secs = waitSec % 60;
    const retryText = hrs > 0 ? `${hrs}h${mins}m${secs}s` : mins > 0 ? `${mins}m${secs}s` : `${secs}s`;
    throw new ApiError(
      formatRateLimitMessage(`Please retry in ${retryText}.`),
      429,
      'RATE_LIMITED'
    );
  }

  let lastRateLimitMsg = '';
  for (const model of candidates) {
    let accumulated = '';
    const deadline = Date.now() + timeoutMs;
    try {
      const stream = await withTimeout(
        ai.interactions.create(buildRequest(model)),
        Math.max(1000, deadline - Date.now()),
        `AI Advisor (${model})`
      );
      onModelSelected(model);
      for await (const event of stream) {
        if (isAborted()) {
          return { reply: accumulated, modelUsed: model };
        }
        if (Date.now() > deadline) {
          throw new ApiError(
            `AI Advisor (${model}) timed out after ${Math.round(timeoutMs / 1000)}s.`,
            504,
            'TIMEOUT'
          );
        }
        if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
          accumulated += event.delta.text;
          onDelta(event.delta.text);
        }
      }
      return { reply: accumulated, modelUsed: model };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // Only fall back to another model if no tokens have been streamed yet
      if (accumulated.length === 0 && isRateLimitError(err)) {
        const cooldownMs = parseRetryDelayMs(msg);
        modelCooldownUntil.set(model, Date.now() + cooldownMs);
        lastRateLimitMsg = msg;
        console.warn(
          `[AgriWatch API] Streaming model "${model}" hit rate limit; cooling down for ${Math.round(
            cooldownMs / 1000
          )}s and trying fallback.`
        );
        continue;
      }
      throw err;
    }
  }

  throw new ApiError(formatRateLimitMessage(lastRateLimitMsg), 429, 'RATE_LIMITED');
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY' || apiKey.trim().length < 10) {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

const POULTRY_KNOWLEDGE_BASE = VERSIONED_POULTRY_KB_TEXT;

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '12mb' }));

  app.get('/api/health', (_req, res) => {
    const hasKey = Boolean(getGeminiClient());
    res.json({ status: 'ok', geminiConfigured: hasKey });
  });

  app.get('/api/health/ai', async (_req, res) => {
    const pingStart = Date.now();
    const ai = getGeminiClient();
    const primaryModel = GEMINI_MODEL_CHAIN[0];
    const fallbackModels = GEMINI_MODEL_CHAIN.slice(1);

    if (!ai) {
      console.error('[AgriWatch API] /api/health/ai -> 503 API_KEY_MISSING');
      res.status(503).json({
        ok: false,
        key: { present: false },
        primaryModel,
        fallbackModels,
        status: 503,
        code: 'API_KEY_MISSING',
        error: 'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets.',
        latencyMs: Date.now() - pingStart,
      });
      return;
    }

    try {
      const { interaction, modelUsed } = await runInteractionWithFallback(ai, (model) => ({
        model,
        input: 'ping',
        generation_config: {
          thinking_level: model === 'gemini-4-hydrogen' ? 'low' : 'minimal',
          max_output_tokens: 64,
        },
        store: false,
      }));
      const reply = (interaction.output_text ?? '').trim();
      const latencyMs = Date.now() - pingStart;
      console.log(
        `[AgriWatch API] /api/health/ai -> 200 OK (model="${modelUsed}", ${latencyMs}ms)`
      );
      res.json({
        ok: true,
        key: { present: true },
        model: modelUsed,
        primaryModel,
        fallbackModels,
        status: 200,
        reply: reply.slice(0, 120),
        latencyMs,
      });
    } catch (error) {
      const latencyMs = Date.now() - pingStart;
      const info = extractUpstreamError(error, 'Gemini ping failed.');
      console.error(
        `[AgriWatch API] /api/health/ai -> ${info.status} (${info.code ?? 'UNKNOWN'}, ${latencyMs}ms):`,
        info.message
      );
      res.status(info.status).json({
        ok: false,
        key: { present: true },
        primaryModel,
        fallbackModels,
        status: info.status,
        code: info.code ?? 'UPSTREAM_ERROR',
        error: info.message,
        latencyMs,
      });
    }
  });

  const CCTV_VISION_PROMPT = `You are AgriWatch AI, a continuous poultry-house CCTV computer vision analyzer.
Analyze the provided poultry house frame objectively using a systematic full-frame sweep.

Tasks:
1. Systematic 3-Zone Mental Tally (LEFT / CENTER / RIGHT Thirds):
   - Mentally divide the image into 3 vertical thirds: "left" (x: 0-333), "center" (x: 334-666), and "right" (x: 667-1000).
   - Count chickens CONSERVATIVELY in each third BEFORE estimating the total range: tally ONE count per distinct head/comb or clearly separate full body.
   - NEVER double-count overlapping body, wing, or tail segments that could belong to an adjacent already-counted head.
   - NEVER count cropped partial feather/tail/back fragments along the very top, bottom, or side edges (including edges bordering letterbox bars) unless a head/comb or the majority of the bird's body is clearly visible.
   - When unsure whether an occluded patch is a separate bird or part of a neighbor, do NOT count it — prefer a conservative, realistic count over inflating.
   - Do NOT count background blur, shadows, feeders/drinkers, or non-poultry animals (like dogs, cats, or humans).
   - Output those three conservative subtotals in "zone_counts": { "left": N, "center": N, "right": N } representing the FULL visible flock (NOT only the capped bounding boxes).
   - Add those three subtotals together (left + center + right) to compute a realistic, TIGHT "estimated_total_range" centered on that sum (at most a +/-4 to +/-5 bird spread, NEVER a wildly inflated guess).
2. Crowding & Occlusion Handling (Cap at 15 Bounding Boxes): Draw a 2D bounding box in [ymin, xmin, ymax, xmax] format (normalized 0-1000, top-left origin) for AT MOST the 15 clearest, most distinct isolated chickens in the frame (spread across left/center/right when possible). Never count the same bird twice. Do NOT output more than 15 detection entries so the JSON stays compact and never truncates.
3. Dense Flocks (>15 Birds Visible): When more than 15 chickens are visible, keep "detections" capped at 15 clearest birds, populate "zone_counts" with the conservative full-flock subtotal per third, derive a tight "estimated_total_range" from their sum (spread <= +/-5 birds), set "flock_density" to "very_dense" (or "high" if moderately crowded), set "count_reliability" to "low", and state in "count_uncertainty_note" that bounding boxes are capped at the 15 clearest birds.
4. Exclude Non-Poultry Animals & Adversarial Frames: Explicitly ignore dogs, cats, humans, rodents, or other livestock — never label them as chickens and never include them in chicken_count, zone_counts, estimated_total_range, or detections. Set "non_poultry_detected" to true if another non-poultry animal/person is present in the frame and excluded. If NO chickens/poultry appear anywhere in the frame (e.g., empty room, dogs only, humans only, or unrelated object), set "no_poultry_in_frame" to true, "chicken_count" to 0, "detections" to [], "zone_counts" to {"left":0,"center":0,"right":0}, "distribution" to {"left":0,"center":0,"right":0}, "estimated_total_range" to "0", and "observable_indicators" to ["No poultry detected in frame."]. Otherwise set "no_poultry_in_frame" to false.
5. Horizontal Zone Mapping: Assign each detected chicken box to a horizontal zone based on its box center X coordinate: "left" (0-333), "center" (334-666), or "right" (667-1000). Set "distribution" equal to "zone_counts" so Zone A/B/C reflects the full estimated flock distribution.
6. Separate Confidence from Count Completeness:
   - "average_confidence": accuracy of ONLY the bounding boxes you actually drew (0.0 to 1.0). Do NOT treat high box confidence as proof that every bird in the flock was counted.
   - "flock_density": "low" | "moderate" | "high" | "very_dense".
   - "occlusion_level": "minimal" | "moderate" | "heavy".
   - "count_reliability": "high" ONLY when birds are clearly separated and <=15 birds are all boxed; "medium" when some overlap or edge cropping exists; "low" when dense crowding, heavy occlusion, background blur, or >15 visible birds trigger the 15-box cap.
   - "estimated_total_range": an exact string like "6" when every bird is clearly isolated (<=15), OR a tight honest range derived from zone_counts sum with at most +/-5 spread (e.g., "28-34" when the sum is 31).
   - "count_uncertainty_note": one brief factual sentence noting any crowding, overlap, blur, edge cropping, or the 15-box cap.
7. Behavior, Litter & Concise Observations: Assess dominant flock behavior pattern (huddling/tight clustering, corner crowding, heat spread/panting, reduced activity, or normal dispersed) and inspect visible litter/floor ONLY if lighting and angle allow. Keep "observable_indicators" concise (maximum 3 short factual sentences).

Strict Guardrails:
- Report ONLY what is visually observable in this exact frame — avoid overcounting or guessing unseen birds behind walls/equipment.
- Do NOT diagnose any poultry disease or claim certainty about illness.
- Never claim high count certainty on crowded, heavily occluded, or >15-bird scenes.
- If the floor/litter is too far, blurry, or obscured to judge droppings, set "dropping_check.visibility" to "insufficient" and "anomaly_detected" to false.`;

  const CCTV_VISION_SCHEMA = {
    type: 'object',
    properties: {
      chicken_count: {
        type: 'integer',
        description: 'Number of chickens individually boxed in detections.',
      },
      average_confidence: {
        type: 'number',
        description: 'Average detection confidence (0.0-1.0) for the drawn bounding boxes ONLY, not total count completeness.',
      },
      flock_density: {
        type: 'string',
        enum: ['low', 'moderate', 'high', 'very_dense'],
        description: 'Visual density of chickens visible across foreground, midground, and background.',
      },
      occlusion_level: {
        type: 'string',
        enum: ['minimal', 'moderate', 'heavy'],
        description: 'Degree to which birds overlap, hide behind feeders/equipment, or are cropped by frame edges.',
      },
      count_reliability: {
        type: 'string',
        enum: ['high', 'medium', 'low'],
        description: 'Reliability of the boxed count as a total count of visible chickens in the frame.',
      },
      zone_counts: {
        type: 'object',
        description: 'Conservative full visible flock tally counted separately in the left (0-333), center (334-666), and right (667-1000) thirds BEFORE computing estimated_total_range. Count one per distinct head/comb or clearly separate full body; exclude cropped edge fragments, overlapping body segments of neighbors, background blur, and non-poultry animals.',
        properties: {
          left: { type: 'integer' },
          center: { type: 'integer' },
          right: { type: 'integer' },
        },
        required: ['left', 'center', 'right'],
      },
      estimated_total_range: {
        type: 'string',
        description: 'Exact count string like "6" when <=15 isolated birds, OR a tight range around (zone_counts.left + zone_counts.center + zone_counts.right) with at most +/-5 spread.',
      },
      count_uncertainty_note: {
        type: 'string',
        description: 'Brief factual note explaining overlap, midground density, blur, cropped edge birds, or the 15-box cap.',
      },
      non_poultry_detected: {
        type: 'boolean',
        description: 'True if another animal (e.g., dog, cat, human, other livestock) is visible and excluded from chicken detections.',
      },
      no_poultry_in_frame: {
        type: 'boolean',
        description: 'True ONLY if zero chickens/poultry are visible anywhere in the frame (empty room, dogs/humans only, unrelated scene).',
      },
      activity_level: {
        type: 'string',
        enum: ['low', 'moderate', 'high'],
        description: 'Estimated observable activity level based on posture, spacing, and movement cues.',
      },
      behavior_pattern: {
        type: 'string',
        enum: [
          'normal_dispersed',
          'huddling_cluster',
          'corner_crowding',
          'heat_spread_panting',
          'reduced_activity',
          'mixed_unclear',
        ],
        description: 'Dominant observable flock behavior pattern in the frame.',
      },
      huddling_detected: {
        type: 'boolean',
        description: 'True if a notable group of birds are pressed tightly together in one area or corner.',
      },
      distribution: {
        type: 'object',
        properties: {
          left: { type: 'integer' },
          center: { type: 'integer' },
          right: { type: 'integer' },
        },
        required: ['left', 'center', 'right'],
      },
      detections: {
        type: 'array',
        maxItems: 15,
        description: 'At most 15 clearest isolated chickens (plus any visible dropping anomaly). Never return more than 15 items; for crowded scenes estimate the full count in estimated_total_range.',
        items: {
          type: 'object',
          properties: {
            label: {
              type: 'string',
              enum: ['chicken', 'dropping_anomaly'],
            },
            confidence: { type: 'number' },
            zone: {
              type: 'string',
              enum: ['left', 'center', 'right'],
            },
            box_2d: {
              type: 'array',
              items: { type: 'integer' },
              description: '[ymin, xmin, ymax, xmax] normalized to 0-1000.',
            },
          },
          required: ['label', 'confidence', 'zone', 'box_2d'],
        },
      },
      dropping_check: {
        type: 'object',
        properties: {
          visibility: {
            type: 'string',
            enum: ['clear', 'partial', 'insufficient'],
            description: 'Whether the camera angle and lighting allow inspecting the litter/droppings.',
          },
          anomaly_detected: {
            type: 'boolean',
            description: 'True only if visibly unusual discoloration, wetness, or clumping is seen.',
          },
          visual_note: {
            type: 'string',
            description: 'Brief factual note describing what is visible, without diagnosing disease.',
          },
        },
        required: ['visibility', 'anomaly_detected', 'visual_note'],
      },
      observable_indicators: {
        type: 'array',
        maxItems: 3,
        items: { type: 'string' },
        description: 'Max 3 concise, short factual sentences strictly grounded in the frame.',
      },
    },
    required: [
      'chicken_count',
      'average_confidence',
      'flock_density',
      'occlusion_level',
      'count_reliability',
      'zone_counts',
      'estimated_total_range',
      'count_uncertainty_note',
      'non_poultry_detected',
      'no_poultry_in_frame',
      'activity_level',
      'behavior_pattern',
      'huddling_detected',
      'distribution',
      'detections',
      'dropping_check',
      'observable_indicators',
    ],
  };

  app.post('/api/analyze-vision', async (req, res) => {
    const reqStart = Date.now();
    const ai = getGeminiClient();
    if (!ai) {
      console.error('[AgriWatch API] /api/analyze-vision -> 503 API_KEY_MISSING');
      res.status(503).json({
        status: 503,
        code: 'API_KEY_MISSING',
        error: 'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }

    const { frames, imageBase64, mimeType, farmName, flockType, flockAgeDays } = req.body ?? {};

    type IncomingFrame = {
      frameIndex?: number;
      timestampSec?: number;
      imageBase64: string;
      mimeType?: string;
    };

    const incomingFrames: IncomingFrame[] = Array.isArray(frames) && frames.length > 0
      ? frames.slice(0, 5)
      : imageBase64 && typeof imageBase64 === 'string'
      ? [{ frameIndex: 0, timestampSec: 0, imageBase64, mimeType }]
      : [];

    if (incomingFrames.length === 0) {
      res.status(400).json({ error: 'No image or video frame data was provided.' });
      return;
    }

    const contextSuffix = farmName
      ? `\n\nContext: ${farmName} (${flockType || 'broiler'} flock, age ${flockAgeDays ?? 'unknown'} days).`
      : '';

    console.log(
      `[AgriWatch API] /api/analyze-vision request received (farm="${farmName || 'unknown'}", frames=${incomingFrames.length})`
    );

    let cacheHits = 0;
    try {
      const resultFrames = await Promise.all(
        incomingFrames.map(async (frame, idx) => {
          const cleanBase64 = String(frame.imageBase64 || '').replace(/^data:[^;]+;base64,/, '');
          const safeMime =
            typeof frame.mimeType === 'string' && frame.mimeType.startsWith('image/')
              ? frame.mimeType
              : 'image/jpeg';
          const cacheKey = hashVisionPayload(safeMime, cleanBase64);
          const cachedFrame = visionCache.get(cacheKey);
          if (cachedFrame) {
            cacheHits += 1;
            return {
              ...cachedFrame,
              frame_index: Number.isFinite(Number(frame.frameIndex)) ? Number(frame.frameIndex) : idx,
              cached: true,
            };
          }

          // Place image part BEFORE the text prompt as specified
          const { interaction, modelUsed } = await runInteractionWithFallback(ai, (model) => ({
            model,
            input: [
              {
                type: 'image',
                mime_type: safeMime,
                data: cleanBase64,
              },
              {
                type: 'text',
                text: `${CCTV_VISION_PROMPT}${contextSuffix}`,
              },
            ],
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: CCTV_VISION_SCHEMA,
            },
            generation_config: {
              thinking_level: model === 'gemini-4-hydrogen' ? 'low' : 'minimal',
              max_output_tokens: 8192,
            },
            store: false,
          }));

          const parsed = parseVisionInteractionJson(
            interaction as {
              status?: string;
              output_text?: string;
              candidates?: Array<{ finishReason?: string; finish_reason?: string }>;
              stop_reason?: string;
            },
            idx + 1
          );
          if (Array.isArray(parsed.detections) && parsed.detections.length > 15) {
            parsed.detections = parsed.detections.slice(0, 15);
          }
          if (
            Array.isArray(parsed.observable_indicators) &&
            parsed.observable_indicators.length > 3
          ) {
            parsed.observable_indicators = parsed.observable_indicators.slice(0, 3);
          }
          const dropping = (parsed.dropping_check ?? {}) as {
            visibility?: string;
            anomaly_detected?: boolean;
            visual_note?: string;
          };
          const visibility =
            dropping.visibility === 'clear' ||
            dropping.visibility === 'partial' ||
            dropping.visibility === 'insufficient'
              ? dropping.visibility
              : 'insufficient';
          const normalizedDropping = {
            visibility,
            anomaly_detected: visibility === 'insufficient' ? false : Boolean(dropping.anomaly_detected),
            visual_note: String(dropping.visual_note || '').trim(),
          };

          const flockDensity =
            parsed.flock_density === 'low' ||
            parsed.flock_density === 'moderate' ||
            parsed.flock_density === 'high' ||
            parsed.flock_density === 'very_dense'
              ? parsed.flock_density
              : 'moderate';
          const occlusionLevel =
            parsed.occlusion_level === 'minimal' ||
            parsed.occlusion_level === 'moderate' ||
            parsed.occlusion_level === 'heavy'
              ? parsed.occlusion_level
              : 'moderate';
          const countReliability =
            parsed.count_reliability === 'high' ||
            parsed.count_reliability === 'medium' ||
            parsed.count_reliability === 'low'
              ? parsed.count_reliability
              : occlusionLevel === 'heavy' || flockDensity === 'very_dense'
              ? 'low'
              : occlusionLevel === 'moderate' || flockDensity === 'high'
              ? 'medium'
              : 'high';

          const rawZoneCounts = (parsed.zone_counts ?? {}) as {
            left?: unknown;
            center?: unknown;
            right?: unknown;
          };
          const toNonNegInt = (v: unknown) => {
            const n = Number(v);
            return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
          };
          const hasZoneCounts =
            parsed.zone_counts &&
            typeof parsed.zone_counts === 'object' &&
            (Number.isFinite(Number(rawZoneCounts.left)) ||
              Number.isFinite(Number(rawZoneCounts.center)) ||
              Number.isFinite(Number(rawZoneCounts.right)));
          const normalizedZoneCounts = hasZoneCounts
            ? {
                left: toNonNegInt(rawZoneCounts.left),
                center: toNonNegInt(rawZoneCounts.center),
                right: toNonNegInt(rawZoneCounts.right),
              }
            : undefined;

          const noPoultryInFrame = Boolean(parsed.no_poultry_in_frame);
          const normalizedRecord: Record<string, unknown> = {
            ...parsed,
            ...(noPoultryInFrame
              ? {
                  chicken_count: 0,
                  average_confidence: 0,
                  detections: [],
                  zone_counts: { left: 0, center: 0, right: 0 },
                  distribution: { left: 0, center: 0, right: 0 },
                  estimated_total_range: '0',
                  huddling_detected: false,
                  observable_indicators: ['No poultry detected in frame.'],
                }
              : normalizedZoneCounts
              ? { zone_counts: normalizedZoneCounts, distribution: normalizedZoneCounts }
              : {}),
            flock_density: noPoultryInFrame ? 'low' : flockDensity,
            occlusion_level: noPoultryInFrame ? 'minimal' : occlusionLevel,
            count_reliability: noPoultryInFrame ? 'high' : countReliability,
            estimated_total_range: noPoultryInFrame ? '0' : String(parsed.estimated_total_range ?? '').trim(),
            count_uncertainty_note: noPoultryInFrame
              ? 'No chickens or poultry were detected in this frame.'
              : String(parsed.count_uncertainty_note ?? '').trim(),
            non_poultry_detected: Boolean(parsed.non_poultry_detected),
            no_poultry_in_frame: noPoultryInFrame,
            dropping_check: normalizedDropping,
            modelUsed,
          };

          visionCache.set(cacheKey, normalizedRecord);

          return {
            frame_index: Number.isFinite(Number(frame.frameIndex)) ? Number(frame.frameIndex) : idx,
            ...normalizedRecord,
            cached: false,
          };
        })
      );

      if (resultFrames.length === 0) {
        throw new Error('Gemini Vision returned zero frame analysis records.');
      }

      const allCached = cacheHits === resultFrames.length;
      const primaryModelUsed = String((resultFrames[0] as { modelUsed?: unknown }).modelUsed ?? GEMINI_MODEL_CHAIN[0]);
      res.setHeader('X-Vision-Cache', allCached ? 'HIT' : 'MISS');
      console.log(
        `[AgriWatch API] /api/analyze-vision -> 200 OK (model="${primaryModelUsed}", cache=${allCached ? 'HIT' : `MISS(${cacheHits}/${resultFrames.length})`}, cacheSize=${visionCache.size}, ${Date.now() - reqStart}ms)`
      );
      res.json({
        ...resultFrames[0],
        frames: resultFrames,
        source: 'gemini_vision',
        modelUsed: primaryModelUsed,
        cached: allCached,
      });
    } catch (error) {
      const info = extractUpstreamError(error, 'Vision analysis request failed.');
      if (info.status === 429 || isRateLimitError(error)) {
        const message =
          error instanceof ApiError
            ? error.message
            : formatRateLimitMessage(info.message);
        console.warn(
          `[AgriWatch API] /api/analyze-vision -> 429 rate limited (${Date.now() - reqStart}ms):`,
          message
        );
        res.status(429).json({ status: 429, code: 'RATE_LIMITED', error: message });
        return;
      }
      console.error(
        `[AgriWatch API] /api/analyze-vision -> ${info.status} (${info.code ?? 'UPSTREAM_ERROR'}, ${Date.now() - reqStart}ms):`,
        info.message
      );
      res.status(info.status).json({
        status: info.status,
        code: info.code ?? 'UPSTREAM_ERROR',
        error: info.message,
      });
    }
  });

  app.post('/api/chat', async (req, res) => {
    const reqStart = Date.now();

    const { messages, farmContext } = req.body ?? {};
    if (!Array.isArray(messages) || messages.length === 0) {
      console.warn('[AgriWatch API] /api/chat -> 400 Empty messages array');
      res.status(400).json({ error: 'Messages array is required.' });
      return;
    }

    const cleanMessages = messages.filter(
      (m: unknown): m is { role: string; content: string } =>
        Boolean(m) &&
        typeof m === 'object' &&
        typeof (m as { content?: unknown }).content === 'string' &&
        (m as { content: string }).content.trim().length > 0
    );

    if (cleanMessages.length === 0) {
      console.warn('[AgriWatch API] /api/chat -> 400 No valid message content');
      res.status(400).json({ error: 'At least one non-empty message is required.' });
      return;
    }

    const wantsStream =
      req.body?.stream === true ||
      (typeof req.headers.accept === 'string' && req.headers.accept.includes('text/event-stream'));

    const writeSse = (payload: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    const lastUserMessage = [...cleanMessages].reverse().find((m) => m.role === 'user')?.content ?? '';
    const safetyCheck = checkDeterministicSafetyRefusal(lastUserMessage);
    if (safetyCheck.refused && safetyCheck.reply) {
      console.log(
        `[AgriWatch API] /api/chat -> 200 OK (DETERMINISTIC SAFETY REFUSAL: ${safetyCheck.reason}, ${Date.now() - reqStart}ms)`
      );
      if (wantsStream) {
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders?.();
        writeSse({ type: 'meta', modelUsed: 'safety-guardrail-v2', safetyRefusal: true });
        writeSse({ type: 'delta', text: safetyCheck.reply });
        writeSse({
          type: 'done',
          reply: safetyCheck.reply,
          source: 'safety_guardrail',
          modelUsed: 'safety-guardrail-v2',
          safetyRefusal: true,
          citations: safetyCheck.citations ?? ['KB-BIO-05'],
        });
        res.end();
        return;
      }
      res.json({
        reply: safetyCheck.reply,
        source: 'safety_guardrail',
        modelUsed: 'safety-guardrail-v2',
        safetyRefusal: true,
        citations: safetyCheck.citations ?? ['KB-BIO-05'],
      });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      console.error('[AgriWatch API] /api/chat -> 503 API_KEY_MISSING');
      res.status(503).json({
        status: 503,
        code: 'API_KEY_MISSING',
        error: 'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }

    const farmLabel =
      farmContext && typeof farmContext === 'object' && typeof farmContext.farmName === 'string'
        ? farmContext.farmName
        : 'unknown farm';

    let contextJson = '';
    if (farmContext) {
      try {
        const sanitizedContext = sanitizeFarmContextForChat(farmContext);
        contextJson = JSON.stringify(sanitizedContext);
      } catch (serializeErr) {
        console.warn('[AgriWatch API] /api/chat farmContext serialization warning:', serializeErr);
        contextJson = String(farmLabel);
      }
    }

    console.log(
      `[AgriWatch API] /api/chat request received (farm="${farmLabel}", turns=${cleanMessages.length}, ctxBytes=${contextJson.length})`
    );

    const contextBlock = contextJson
      ? `\n\nACTIVE FARM STORED STATE (STRICT SOURCE OF TRUTH — NEVER INVENT MISSING VALUES):\n${contextJson}`
      : '\n\nACTIVE FARM STORED STATE: No farm context provided.';

    const systemInstruction = POULTRY_KNOWLEDGE_BASE + contextBlock;

    let clientAborted = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        clientAborted = true;
      }
    });

    try {
      const historyInput = cleanMessages.slice(-14).map((m) => {
        if (m.role === 'assistant') {
          return {
            type: 'model_output' as const,
            content: [{ type: 'text' as const, text: m.content.slice(0, 2500) }],
          };
        }
        return {
          type: 'user_input' as const,
          content: [{ type: 'text' as const, text: m.content.slice(0, 2000) }],
        };
      });

      if (wantsStream) {
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders?.();

        let sentFirstChunk = false;
        const { reply, modelUsed } = await runStreamingChatWithFallback(
          ai,
          (model) => ({
            model,
            input: historyInput,
            system_instruction: systemInstruction,
            generation_config: {
              thinking_level: 'minimal',
              max_output_tokens: 900,
            },
            stream: true,
            store: false,
          }),
          (model) => {
            writeSse({ type: 'meta', modelUsed: model });
          },
          (delta) => {
            if (!sentFirstChunk) {
              sentFirstChunk = true;
              console.log(
                `[AgriWatch API] /api/chat stream first token (${Date.now() - reqStart}ms)`
              );
            }
            writeSse({ type: 'delta', text: delta });
          },
          () => clientAborted,
          CHAT_FAST_MODEL_CHAIN,
          SERVER_CHAT_TIMEOUT_MS
        );

        if (clientAborted) {
          console.log(`[AgriWatch API] /api/chat stream aborted by client (${Date.now() - reqStart}ms)`);
          res.end();
          return;
        }

        const trimmedReply = reply.trim();
        if (!trimmedReply) {
          console.error(
            `[AgriWatch API] /api/chat stream -> empty response from model="${modelUsed}" (${Date.now() - reqStart}ms)`
          );
          writeSse({
            type: 'error',
            status: 502,
            code: 'EMPTY_RESPONSE',
            error: 'Gemini returned an empty response.',
          });
          res.end();
          return;
        }

        const citations = extractKbCitations(trimmedReply);
        console.log(
          `[AgriWatch API] /api/chat stream -> 200 OK (model="${modelUsed}", chars=${trimmedReply.length}, citations=${citations.length}, ${Date.now() - reqStart}ms)`
        );
        writeSse({
          type: 'done',
          reply: trimmedReply,
          source: 'gemini_live',
          modelUsed,
          citations,
        });
        res.end();
        return;
      }

      const { interaction, modelUsed } = await runInteractionWithFallback(
        ai,
        (model) => ({
          model,
          input: historyInput,
          system_instruction: systemInstruction,
          generation_config: {
            thinking_level: 'minimal',
            max_output_tokens: 900,
          },
          store: false,
        }),
        CHAT_FAST_MODEL_CHAIN,
        SERVER_CHAT_TIMEOUT_MS
      );

      const reply = interaction.output_text?.trim();
      if (!reply) {
        console.error(
          `[AgriWatch API] /api/chat -> 502 Empty response from model="${modelUsed}" (${Date.now() - reqStart}ms)`
        );
        throw new Error('Gemini returned an empty response.');
      }

      const citations = extractKbCitations(reply);
      console.log(
        `[AgriWatch API] /api/chat -> 200 OK (model="${modelUsed}", chars=${reply.length}, citations=${citations.length}, ${Date.now() - reqStart}ms)`
      );
      res.json({ reply, source: 'gemini_live', modelUsed, citations });
    } catch (error) {
      const info = extractUpstreamError(error, 'Assistant request failed.');
      const isLimited = info.status === 429 || isRateLimitError(error);
      const status = isLimited ? 429 : info.status;
      const code = isLimited ? 'RATE_LIMITED' : info.code ?? 'UPSTREAM_ERROR';
      const message = isLimited
        ? error instanceof ApiError
          ? error.message
          : formatRateLimitMessage(info.message)
        : info.message;

      if (isLimited) {
        console.warn(`[AgriWatch API] /api/chat -> 429 rate limited (${Date.now() - reqStart}ms):`, message);
      } else {
        console.error(
          `[AgriWatch API] /api/chat -> ${status} (${code}, ${Date.now() - reqStart}ms):`,
          message
        );
      }

      if (res.headersSent) {
        writeSse({ type: 'error', status, code, error: message });
        res.end();
        return;
      }

      res.status(status).json({ status, code, error: message });
    }
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AgriWatch AI server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
