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

  // Strip optional markdown code fences (```json ... ```) returned by some model variants
  let candidateJson = raw;
  const fencedMatch = candidateJson.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fencedMatch?.[1]) {
    candidateJson = fencedMatch[1].trim();
  } else if (candidateJson.includes('```')) {
    const innerFence = candidateJson.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    if (innerFence?.[1]) {
      candidateJson = innerFence[1].trim();
    }
  }

  // If brief surrounding prose appears around a single JSON object, isolate the outermost braces
  if (!candidateJson.startsWith('{') && !candidateJson.startsWith('[')) {
    const firstBrace = candidateJson.indexOf('{');
    const lastBrace = candidateJson.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      candidateJson = candidateJson.slice(firstBrace, lastBrace + 1).trim();
    }
  }

  try {
    const parsed = JSON.parse(candidateJson);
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

export type AllowedVisionImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

export function resolveAllowedImageMime(
  mimeType: unknown,
  dataUrlOrBase64?: string
): AllowedVisionImageMime {
  const normalized = String(mimeType ?? '').trim().toLowerCase();
  if (normalized === 'image/webp') return 'image/webp';
  if (normalized === 'image/png') return 'image/png';
  if (normalized === 'image/jpeg' || normalized === 'image/jpg') return 'image/jpeg';

  if (typeof dataUrlOrBase64 === 'string') {
    const match = dataUrlOrBase64.match(/^data:(image\/(?:webp|png|jpe?g));base64,/i);
    if (match?.[1]) {
      const extracted = match[1].toLowerCase();
      if (extracted === 'image/webp') return 'image/webp';
      if (extracted === 'image/png') return 'image/png';
      return 'image/jpeg';
    }
  }
  return 'image/jpeg';
}

export function parseEstimatedRangeBounds(
  rawRange: unknown,
  fallbackCount: number
): { min: number; max: number } {
  const safeFallback = Math.max(0, Math.round(Number.isFinite(fallbackCount) ? fallbackCount : 0));
  const text = String(rawRange ?? '').trim();
  const nums = text.match(/\d+/g)?.map(Number).filter((n) => Number.isFinite(n) && n >= 0) ?? [];
  if (nums.length === 0) {
    return { min: safeFallback, max: safeFallback };
  }
  if (nums.length === 1) {
    const val = Math.round(nums[0]);
    return { min: val, max: val };
  }
  const min = Math.round(Math.min(nums[0], nums[1]));
  const max = Math.round(Math.max(nums[0], nums[1]));
  return { min, max };
}

export interface GroundedVisionCounts {
  rawBoxedCount: number;
  chickenCount: number;
  estimatedMin: number;
  estimatedMax: number;
  estimatedTotalRange: string;
  occlusionLevel: 'minimal' | 'moderate' | 'heavy';
  countReliability: 'high' | 'medium' | 'low';
  zoneCounts: { left: number; center: number; right: number };
  countUncertaintyNote: string;
}

function assignDetectionZone(box: unknown): 'left' | 'center' | 'right' {
  if (!Array.isArray(box) || box.length !== 4) return 'center';
  const x0 = Number(box[1]);
  const x1 = Number(box[3]);
  if (!Number.isFinite(x0) || !Number.isFinite(x1)) return 'center';
  const cx = (x0 + x1) / 2;
  if (cx < 333) return 'left';
  if (cx <= 666) return 'center';
  return 'right';
}

export interface VisionBoxDetection {
  label?: unknown;
  confidence?: unknown;
  zone?: unknown;
  box_2d?: unknown;
}

function parseNormalizedBox(box: unknown): [number, number, number, number] | null {
  if (!Array.isArray(box) || box.length !== 4) return null;
  const ymin = Number(box[0]);
  const xmin = Number(box[1]);
  const ymax = Number(box[2]);
  const xmax = Number(box[3]);
  if (
    !Number.isFinite(ymin) ||
    !Number.isFinite(xmin) ||
    !Number.isFinite(ymax) ||
    !Number.isFinite(xmax)
  ) {
    return null;
  }
  const y0 = Math.max(0, Math.min(1000, Math.min(ymin, ymax)));
  const y1 = Math.max(0, Math.min(1000, Math.max(ymin, ymax)));
  const x0 = Math.max(0, Math.min(1000, Math.min(xmin, xmax)));
  const x1 = Math.max(0, Math.min(1000, Math.max(xmin, xmax)));
  if (y1 <= y0 || x1 <= x0) return null;
  return [y0, x0, y1, x1];
}

/**
 * Computes Intersection-over-Union (0..1) for two [ymin, xmin, ymax, xmax] normalized boxes.
 */
export function computeBoxIoU(boxA: unknown, boxB: unknown): number {
  const a = parseNormalizedBox(boxA);
  const b = parseNormalizedBox(boxB);
  if (!a || !b) return 0;

  const interY0 = Math.max(a[0], b[0]);
  const interX0 = Math.max(a[1], b[1]);
  const interY1 = Math.min(a[2], b[2]);
  const interX1 = Math.min(a[3], b[3]);
  const interW = Math.max(0, interX1 - interX0);
  const interH = Math.max(0, interY1 - interY0);
  const interArea = interW * interH;
  if (interArea <= 0) return 0;

  const areaA = (a[2] - a[0]) * (a[3] - a[1]);
  const areaB = (b[2] - b[0]) * (b[3] - b[1]);
  const unionArea = areaA + areaB - interArea;
  if (unionArea <= 0) return 0;
  return interArea / unionArea;
}

/**
 * Deduplicates overlapping chicken detections using IoU > threshold (default 0.65),
 * keeping the highest-confidence box and leaving dropping_anomaly boxes untouched.
 */
export function deduplicateDetectionsByIoU<T extends VisionBoxDetection>(
  detections: readonly T[],
  iouThreshold = 0.65
): { kept: T[]; removedCount: number } {
  const chickenItems: T[] = [];
  const otherItems: T[] = [];
  for (const det of detections) {
    if (String(det?.label ?? 'chicken') === 'dropping_anomaly') {
      otherItems.push(det);
    } else {
      chickenItems.push(det);
    }
  }

  const sorted = [...chickenItems].sort((a, b) => {
    const confA = Number.isFinite(Number(a.confidence)) ? Number(a.confidence) : 0;
    const confB = Number.isFinite(Number(b.confidence)) ? Number(b.confidence) : 0;
    return confB - confA;
  });

  const keptChickens: T[] = [];
  let removedCount = 0;
  for (const candidate of sorted) {
    const isDup = keptChickens.some(
      (existing) => computeBoxIoU(existing.box_2d, candidate.box_2d) > iouThreshold
    );
    if (isDup) {
      removedCount += 1;
    } else {
      keptChickens.push(candidate);
    }
  }

  return { kept: [...keptChickens, ...otherItems], removedCount };
}

/**
 * Identifies horizontal zones (left/center/right) containing tight clusters of >=3
 * overlapping or closely adjacent chicken detections.
 */
export function detectTightClusterZones(
  detections: readonly VisionBoxDetection[]
): Array<'left' | 'center' | 'right'> {
  const chickens = detections
    .filter((d) => String(d?.label ?? 'chicken') !== 'dropping_anomaly')
    .map((d) => {
      const box = parseNormalizedBox(d.box_2d);
      if (!box) return null;
      const cx = (box[1] + box[3]) / 2;
      const cy = (box[0] + box[2]) / 2;
      const w = box[3] - box[1];
      const h = box[2] - box[0];
      const zone: 'left' | 'center' | 'right' =
        cx < 333 ? 'left' : cx <= 666 ? 'center' : 'right';
      return { box, cx, cy, size: Math.max(w, h), zone };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  if (chickens.length < 3) return [];

  const n = chickens.length;
  const adj: number[][] = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const iou = computeBoxIoU(chickens[i].box, chickens[j].box);
      const dist = Math.hypot(chickens[i].cx - chickens[j].cx, chickens[i].cy - chickens[j].cy);
      const avgSize = (chickens[i].size + chickens[j].size) / 2;
      if (iou > 0.08 || dist < avgSize * 1.15) {
        adj[i].push(j);
        adj[j].push(i);
      }
    }
  }

  const visited = new Set<number>();
  const clusterZoneSet = new Set<'left' | 'center' | 'right'>();
  for (let i = 0; i < n; i += 1) {
    if (visited.has(i)) continue;
    const queue = [i];
    const component: number[] = [];
    visited.add(i);
    while (queue.length > 0) {
      const curr = queue.shift()!;
      component.push(curr);
      for (const next of adj[curr]) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
    if (component.length >= 3) {
      for (const idx of component) {
        clusterZoneSet.add(chickens[idx].zone);
      }
    }
  }

  const ordered: Array<'left' | 'center' | 'right'> = ['left', 'center', 'right'];
  return ordered.filter((z) => clusterZoneSet.has(z));
}

/**
 * Merges second-pass cluster-focused chicken boxes into the first pass for target zones
 * and deduplicates overlapping boxes with IoU > threshold (default 0.65).
 */
export function mergeClusterPassDetections<T extends VisionBoxDetection>(
  firstPass: readonly T[],
  secondPass: readonly T[],
  clusterZones: readonly ('left' | 'center' | 'right')[],
  iouThreshold = 0.65,
  maxMergedBoxes = 25
): { detections: T[]; removedCount: number } {
  const zoneSet = new Set(clusterZones);
  const nonClusterBoxes: T[] = [];
  const firstPassClusterBoxes: T[] = [];

  for (const det of firstPass) {
    if (String(det?.label ?? 'chicken') === 'dropping_anomaly') {
      nonClusterBoxes.push(det);
      continue;
    }
    const z = Array.isArray(det.box_2d) && det.box_2d.length === 4
      ? assignDetectionZone(det.box_2d)
      : det.zone === 'left' || det.zone === 'center' || det.zone === 'right'
      ? det.zone
      : 'center';
    if (zoneSet.size === 0 || zoneSet.has(z)) {
      firstPassClusterBoxes.push(det);
    } else {
      nonClusterBoxes.push(det);
    }
  }

  const secondPassClusterBoxes = secondPass.filter((det) => {
    if (String(det?.label ?? 'chicken') === 'dropping_anomaly') return false;
    if (zoneSet.size === 0) return true;
    const z = Array.isArray(det.box_2d) && det.box_2d.length === 4
      ? assignDetectionZone(det.box_2d)
      : det.zone === 'left' || det.zone === 'center' || det.zone === 'right'
      ? det.zone
      : 'center';
    return zoneSet.has(z);
  });

  // Deduplicate combined cluster detections (prefer second-pass refined boxes on ties via higher confidence / order)
  const { kept: mergedAll, removedCount } = deduplicateDetectionsByIoU(
    [...nonClusterBoxes, ...secondPassClusterBoxes, ...firstPassClusterBoxes],
    iouThreshold
  );

  // Enforce box cap while keeping dropping anomalies
  const chickens = mergedAll.filter((d) => String(d?.label ?? 'chicken') !== 'dropping_anomaly');
  const others = mergedAll.filter((d) => String(d?.label ?? 'chicken') === 'dropping_anomaly');
  const normalizedZones = chickens.slice(0, maxMergedBoxes).map((d) => ({
    ...d,
    zone: Array.isArray(d.box_2d) && d.box_2d.length === 4 ? assignDetectionZone(d.box_2d) : d.zone ?? 'center',
  })) as T[];

  return {
    detections: [...normalizedZones, ...others],
    removedCount,
  };
}

/**
 * Deterministically grounds Gemini Vision counts against actual drawn chicken bounding boxes.
 * - Minimal/low occlusion: NEVER emits an inflated range (min = max = boxedCount, zone_counts = box centers).
 * - Moderate occlusion: NEVER allows a wild multiplier jump above the visible boxed count.
 * - Heavy occlusion: preserves grounded ranges when >= 15 boxes hit the cap; caps wild jumps on small counts.
 */
export function groundVisionFrameCount(params: {
  noPoultryInFrame: boolean;
  detections: unknown;
  rawChickenCount: unknown;
  rawZoneCounts?: unknown;
  rawEstimatedRange: unknown;
  rawOcclusionLevel: unknown;
  rawFlockDensity: unknown;
  rawCountReliability: unknown;
  rawUncertaintyNote: unknown;
  clusterPassActive?: boolean;
}): GroundedVisionCounts {
  if (params.noPoultryInFrame) {
    return {
      rawBoxedCount: 0,
      chickenCount: 0,
      estimatedMin: 0,
      estimatedMax: 0,
      estimatedTotalRange: '0',
      occlusionLevel: 'minimal',
      countReliability: 'high',
      zoneCounts: { left: 0, center: 0, right: 0 },
      countUncertaintyNote: 'No chickens or poultry were detected in this frame.',
    };
  }

  const detList = Array.isArray(params.detections)
    ? (params.detections as Array<{ label?: unknown; zone?: unknown; box_2d?: unknown }>)
    : [];
  const chickenBoxes = detList.filter((d) => String(d?.label ?? 'chicken') !== 'dropping_anomaly');

  const boxZoneCounts = { left: 0, center: 0, right: 0 };
  for (const det of chickenBoxes) {
    const z = Array.isArray(det.box_2d) && det.box_2d.length === 4
      ? assignDetectionZone(det.box_2d)
      : det.zone === 'left' || det.zone === 'center' || det.zone === 'right'
      ? det.zone
      : 'center';
    boxZoneCounts[z] += 1;
  }

  const rawCountNum = Number(params.rawChickenCount);
  const rawBoxedCount =
    chickenBoxes.length > 0
      ? chickenBoxes.length
      : Number.isFinite(rawCountNum) && rawCountNum >= 0
      ? Math.round(rawCountNum)
      : 0;

  const occlusionLevel: 'minimal' | 'moderate' | 'heavy' =
    params.rawOcclusionLevel === 'minimal' ||
    params.rawOcclusionLevel === 'moderate' ||
    params.rawOcclusionLevel === 'heavy'
      ? params.rawOcclusionLevel
      : 'moderate';

  const flockDensity =
    params.rawFlockDensity === 'low' ||
    params.rawFlockDensity === 'moderate' ||
    params.rawFlockDensity === 'high' ||
    params.rawFlockDensity === 'very_dense'
      ? params.rawFlockDensity
      : 'moderate';

  const rawReliability = params.rawCountReliability;
  let countReliability: 'high' | 'medium' | 'low' =
    rawReliability === 'high' || rawReliability === 'medium' || rawReliability === 'low'
      ? rawReliability
      : occlusionLevel === 'heavy' || flockDensity === 'very_dense'
      ? 'low'
      : occlusionLevel === 'moderate' || flockDensity === 'high'
      ? 'medium'
      : 'high';

  const toNonNegInt = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
  };
  const zObj = (params.rawZoneCounts ?? {}) as { left?: unknown; center?: unknown; right?: unknown };
  const hasRawZones =
    params.rawZoneCounts &&
    typeof params.rawZoneCounts === 'object' &&
    (Number.isFinite(Number(zObj.left)) ||
      Number.isFinite(Number(zObj.center)) ||
      Number.isFinite(Number(zObj.right)));
  const modelZones = hasRawZones
    ? {
        left: toNonNegInt(zObj.left),
        center: toNonNegInt(zObj.center),
        right: toNonNegInt(zObj.right),
      }
    : boxZoneCounts;

  const parsedRange = parseEstimatedRangeBounds(params.rawEstimatedRange, rawBoxedCount);
  const hitBoxCap = rawBoxedCount >= 15 && !params.clusterPassActive;

  // Low/minimal occlusion: report exact boxed count and matching zone centers.
  if (occlusionLevel === 'minimal' && !hitBoxCap) {
    return {
      rawBoxedCount,
      chickenCount: rawBoxedCount,
      estimatedMin: rawBoxedCount,
      estimatedMax: rawBoxedCount,
      estimatedTotalRange: String(rawBoxedCount),
      occlusionLevel: 'minimal',
      countReliability: countReliability === 'low' ? 'medium' : countReliability,
      zoneCounts: chickenBoxes.length > 0 ? boxZoneCounts : modelZones,
      countUncertaintyNote: String(params.rawUncertaintyNote ?? '').trim(),
    };
  }

  // Moderate occlusion: ground strictly so a clear small scene cannot jump 3x-4x (e.g., 6 -> 22-26).
  if (occlusionLevel === 'moderate' && !hitBoxCap) {
    const maxAllowedBuffer = Math.max(2, Math.ceil(rawBoxedCount * 0.4));
    const maxAllowed = rawBoxedCount + maxAllowedBuffer;
    const clampedMin = Math.max(rawBoxedCount, Math.min(parsedRange.min, maxAllowed));
    const clampedMax = Math.max(clampedMin, Math.min(parsedRange.max, maxAllowed));
    const exactMatch = clampedMin === clampedMax;
    const modelZoneSum = modelZones.left + modelZones.center + modelZones.right;
    const useModelZones =
      !params.clusterPassActive &&
      hasRawZones &&
      modelZoneSum <= maxAllowed &&
      modelZoneSum >= rawBoxedCount;
    return {
      rawBoxedCount,
      chickenCount: rawBoxedCount,
      estimatedMin: clampedMin,
      estimatedMax: clampedMax,
      estimatedTotalRange: exactMatch ? String(clampedMin) : `${clampedMin}-${clampedMax}`,
      occlusionLevel: 'moderate',
      countReliability: countReliability === 'high' ? 'medium' : countReliability,
      zoneCounts: useModelZones ? modelZones : chickenBoxes.length > 0 ? boxZoneCounts : modelZones,
      countUncertaintyNote: String(params.rawUncertaintyNote ?? '').trim(),
    };
  }

  // Heavy occlusion (or >=15-box capped scene)
  if (!hitBoxCap && rawBoxedCount > 0) {
    const maxAllowedBuffer = Math.max(3, Math.ceil(rawBoxedCount * (params.clusterPassActive ? 0.35 : 0.6)));
    const maxAllowed = rawBoxedCount + maxAllowedBuffer;
    const clampedMin = Math.max(rawBoxedCount, Math.min(parsedRange.min, maxAllowed));
    const clampedMax = Math.max(clampedMin, Math.min(parsedRange.max, maxAllowed));
    const modelZoneSum = modelZones.left + modelZones.center + modelZones.right;
    const useModelZones =
      !params.clusterPassActive &&
      hasRawZones &&
      modelZoneSum <= maxAllowed &&
      modelZoneSum >= rawBoxedCount;
    const exactMatch = clampedMin === clampedMax;
    return {
      rawBoxedCount,
      chickenCount: rawBoxedCount,
      estimatedMin: clampedMin,
      estimatedMax: clampedMax,
      estimatedTotalRange: exactMatch ? String(clampedMin) : `${clampedMin}-${clampedMax}`,
      occlusionLevel: 'heavy',
      countReliability: 'low',
      zoneCounts: useModelZones ? modelZones : chickenBoxes.length > 0 ? boxZoneCounts : modelZones,
      countUncertaintyNote: String(params.rawUncertaintyNote ?? '').trim(),
    };
  }

  // Hit 15-box cap on a genuinely crowded frame: preserve the model's grounded estimate.
  const minVal = Math.max(rawBoxedCount, parsedRange.min);
  const maxVal = Math.max(minVal, parsedRange.max);
  return {
    rawBoxedCount,
    chickenCount: rawBoxedCount,
    estimatedMin: minVal,
    estimatedMax: maxVal,
    estimatedTotalRange: minVal === maxVal ? String(minVal) : `${minVal}-${maxVal}`,
    occlusionLevel,
    countReliability: occlusionLevel === 'heavy' ? 'low' : countReliability,
    zoneCounts: hasRawZones ? modelZones : boxZoneCounts,
    countUncertaintyNote: String(params.rawUncertaintyNote ?? '').trim(),
  };
}


