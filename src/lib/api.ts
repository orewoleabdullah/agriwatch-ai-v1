import type {
  ActivityLevel,
  AlertItem,
  AnalyzedFrame,
  ChatMessage,
  CorrelationInsight,
  DataSourceMode,
  Farm,
  SensorReading,
  VisionAnalysis,
} from '../types';
import type { ExtractedFrame } from './videoFrames';
import { getSupabaseAccessToken } from './supabase';
import {
  aggregateMultiFrameAnalysis,
  calculateAverageConfidence,
  calculateDistribution,
  calculateDistributionFromZoneCounts,
  deriveBehaviorSignalsFromPattern,
  droppingCheckToLegacy,
  filterChickenDetections,
  normalizeBehaviorPattern,
  normalizeCountReliability,
  normalizeDetections,
  normalizeDroppingCheckV2,
  normalizeEstimatedRange,
  normalizeFlockDensity,
  normalizeOcclusionLevel,
  normalizeZoneCounts,
  resolveEffectiveThresholds,
} from './rules';
import { ApiError, formatRateLimitMessage } from './rateLimit';
import { extractSseEvents } from './visionCache';

export interface HealthStatus {
  geminiConfigured: boolean;
  whatsappConfigured: boolean;
}

export interface WhatsAppDispatchPayload {
  house_id?: string;
  to_phone: string;
  house_name: string;
  severity: 'Warning' | 'Critical' | 'Info';
  alert_type: string;
  summary: string;
  recommendation: string;
  mode?: 'text' | 'template';
  is_test?: boolean;
}

export interface WhatsAppDispatchResult {
  delivered: boolean;
  dry_run: boolean;
  message: string;
  preview?: string;
  messageId?: string;
  cooldownActive?: boolean;
  retryAfterSec?: number;
}

export async function sendWhatsAppNotification(
  payload: WhatsAppDispatchPayload
): Promise<WhatsAppDispatchResult> {
  const accessToken = await getSupabaseAccessToken();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }
  const res = await fetch('/api/notifications/whatsapp', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => null);
  if (res.status === 429) {
    return {
      delivered: false,
      dry_run: false,
      cooldownActive: true,
      retryAfterSec: typeof data?.retryAfterSec === 'number' ? data.retryAfterSec : 300,
      message: data?.error || 'Cooldown active — duplicate WhatsApp alert skipped.',
    };
  }
  if (!res.ok || !data) {
    const errMsg =
      (data && typeof data.error === 'string' && data.error) ||
      `WhatsApp notification failed (HTTP ${res.status}).`;
    throw new Error(errMsg);
  }
  return {
    delivered: Boolean(data.delivered),
    dry_run: Boolean(data.dry_run),
    message: String(data.message || ''),
    preview: typeof data.preview === 'string' ? data.preview : undefined,
    messageId: typeof data.messageId === 'string' ? data.messageId : undefined,
  };
}

async function readApiErrorResponse(res: Response, endpoint: string, label: string): Promise<ApiError> {
  const rawText = await res.text().catch(() => '');
  let errJson: { error?: unknown; code?: unknown; status?: unknown } | null = null;
  if (rawText) {
    try {
      const parsed = JSON.parse(rawText);
      if (parsed && typeof parsed === 'object') {
        errJson = parsed as { error?: unknown; code?: unknown; status?: unknown };
      }
    } catch {
      // Non-JSON response body (e.g., plain text or HTML proxy error); surface snippet below.
    }
  }

  const code =
    res.status === 429
      ? 'RATE_LIMITED'
      : typeof errJson?.code === 'string' && errJson.code.trim()
      ? errJson.code.trim()
      : undefined;
  const serverReason =
    typeof errJson?.error === 'string' && errJson.error.trim()
      ? errJson.error.trim()
      : rawText.trim()
      ? rawText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 260)
      : `${label} returned HTTP ${res.status} (${res.statusText || 'Error'}).`;
  const formattedReason = res.status === 429 && !errJson?.code ? formatRateLimitMessage(serverReason) : serverReason;
  const prefix = code ? `HTTP ${res.status} (${code})` : `HTTP ${res.status}`;
  const fullMessage = formattedReason.startsWith('HTTP ')
    ? formattedReason
    : `${prefix}: ${formattedReason}`;

  console.error(`[AgriWatch ${label}] ${endpoint} error -> ${fullMessage}`);
  return new ApiError(fullMessage, res.status, code);
}

export async function fetchApiHealth(): Promise<HealthStatus> {
  try {
    const res = await fetch('/api/health');
    if (!res.ok) {
      console.warn(`[AgriWatch API] /api/health returned HTTP ${res.status}`);
      return { geminiConfigured: false, whatsappConfigured: false };
    }
    const data = await res.json();
    return {
      geminiConfigured: Boolean(data.geminiConfigured),
      whatsappConfigured: Boolean(data.whatsappConfigured),
    };
  } catch (err) {
    console.warn('[AgriWatch API] /api/health check failed:', err);
    return { geminiConfigured: false, whatsappConfigured: false };
  }
}

export async function analyzeRealMediaFrames(params: {
  extractedFrames: ExtractedFrame[];
  label: string;
  mediaType: 'image' | 'video_frame';
  captureMode?: 'live_cctv_snapshot' | 'manual_inspect' | 'uploaded_media';
  cameraId?: string;
  farm: Farm;
  signal?: AbortSignal;
}): Promise<Omit<VisionAnalysis, 'id' | 'farmId' | 'userId' | 'timestamp'>> {
  const {
    extractedFrames,
    label,
    mediaType,
    captureMode = 'live_cctv_snapshot',
    cameraId = 'CAM-01',
    farm,
    signal,
  } = params;
  if (extractedFrames.length === 0) {
    throw new Error('No frames could be captured from the camera feed.');
  }

  const controller = new AbortController();
  const timeoutMs = 45000;
  let timedOut = false;
  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      throw new ApiError('Analysis cancelled.', 499, 'ABORTED');
    }
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const startMs = Date.now();

  console.info(
    `[AgriWatch Vision] POST /api/analyze-vision (farm="${farm.name}", frames=${extractedFrames.length}, mime=${extractedFrames.map((f) => f.mimeType).join(',')})`
  );

  let res: Response;
  try {
    const accessToken = await getSupabaseAccessToken();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (accessToken) {
      headers.Authorization = `Bearer ${accessToken}`;
    }
    res = await fetch('/api/analyze-vision', {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        frames: extractedFrames.map((f) => ({
          frameIndex: f.frameIndex,
          timestampSec: f.timestampSec,
          imageBase64: f.base64,
          mimeType: f.mimeType,
        })),
        farmName: farm.name,
        flockType: farm.flockType,
        flockAgeDays: farm.flockAgeDays,
      }),
    });
  } catch (err) {
    window.clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
    const elapsed = Date.now() - startMs;
    if (err instanceof DOMException && err.name === 'AbortError') {
      if (timedOut) {
        console.error(`[AgriWatch Vision] /api/analyze-vision timed out after ${elapsed}ms`);
        throw new ApiError(
          `HTTP 504 (TIMEOUT): Gemini Vision request timed out after ${Math.round(timeoutMs / 1000)}s. Please retry.`,
          504,
          'TIMEOUT'
        );
      }
      console.info(`[AgriWatch Vision] /api/analyze-vision cancelled by user (${elapsed}ms)`);
      throw new ApiError('Analysis cancelled.', 499, 'ABORTED');
    }
    const netMsg = err instanceof Error ? err.message : 'Network error';
    console.error(`[AgriWatch Vision] /api/analyze-vision network failure (${elapsed}ms):`, netMsg);
    throw new ApiError(
      `Network error connecting to /api/analyze-vision (${netMsg}). Please check your connection and retry.`,
      0,
      'NETWORK_ERROR'
    );
  }
  window.clearTimeout(timer);
  signal?.removeEventListener('abort', onExternalAbort);

  const elapsed = Date.now() - startMs;
  const cacheHeader = res.headers.get('X-Vision-Cache') ?? 'MISS';
  console.info(
    `[AgriWatch Vision] /api/analyze-vision -> HTTP ${res.status} (cache=${cacheHeader}, ${elapsed}ms)`
  );

  if (!res.ok) {
    throw await readApiErrorResponse(res, '/api/analyze-vision', 'Vision');
  }

  const data = await res.json().catch(() => null);
  if (!data || typeof data !== 'object') {
    throw new Error(
      'Gemini Vision returned invalid JSON. Previous valid results are preserved.'
    );
  }
  const apiFrames: Array<Record<string, unknown>> = Array.isArray(data.frames) ? data.frames : [];
  if (apiFrames.length === 0) {
    throw new Error(
      'Gemini Vision returned no analyzed frame results. Previous valid results are preserved.'
    );
  }

  const analyzedFrames: AnalyzedFrame[] = extractedFrames.map((srcFrame, idx) => {
    const matched =
      apiFrames.find((af) => Number(af.frame_index) === idx) ?? apiFrames[idx] ?? apiFrames[0];
    if (!matched || typeof matched !== 'object') {
      throw new Error(
        `Gemini Vision returned an incomplete payload for frame ${idx + 1}. Previous valid results are preserved.`
      );
    }
    const rawCountField = matched.chicken_count ?? matched.total_detected_chickens;
    if (
      rawCountField === undefined ||
      rawCountField === null ||
      rawCountField === '' ||
      !Number.isFinite(Number(rawCountField)) ||
      Number(rawCountField) < 0
    ) {
      throw new Error(
        'Gemini Vision response is missing a valid chicken_count. Previous valid results are preserved.'
      );
    }
    const rawActCheck = String(matched.activity_level ?? '').trim();
    if (rawActCheck !== 'low' && rawActCheck !== 'moderate' && rawActCheck !== 'high') {
      throw new Error(
        'Gemini Vision response is missing a valid activity_level. Previous valid results are preserved.'
      );
    }
    if (!Array.isArray(matched.detections)) {
      throw new Error(
        'Gemini Vision response is missing a detections array. Previous valid results are preserved.'
      );
    }
    if (!Array.isArray(matched.observable_indicators) || matched.observable_indicators.length === 0) {
      throw new Error(
        'Gemini Vision response is missing observable_indicators. Previous valid results are preserved.'
      );
    }

    const rawDetections = matched.detections as Array<{
      box_2d: number[];
      confidence: number;
      label?: string;
    }>;
    const detections = normalizeDetections(rawDetections);
    const birdDetections = filterChickenDetections(detections);
    const zone_counts = normalizeZoneCounts(matched.zone_counts);
    const distribution =
      zone_counts && zone_counts.left + zone_counts.center + zone_counts.right > 0
        ? calculateDistributionFromZoneCounts(zone_counts)
        : calculateDistribution(birdDetections);
    const rawAct = String(matched.activity_level || 'moderate');
    const activity_level: ActivityLevel =
      rawAct === 'low' || rawAct === 'moderate' || rawAct === 'high' ? rawAct : 'moderate';
    const behavior_pattern = normalizeBehaviorPattern(matched.behavior_pattern);
    const huddling_detected =
      typeof matched.huddling_detected === 'boolean'
        ? matched.huddling_detected
        : behavior_pattern === 'huddling_cluster' || behavior_pattern === 'corner_crowding';
    const behavior_signals = deriveBehaviorSignalsFromPattern(behavior_pattern, huddling_detected);
    const dropping_check = normalizeDroppingCheckV2(
      matched.dropping_check ?? matched.dropping_anomaly_check
    );
    const dropping_anomaly_check = droppingCheckToLegacy(dropping_check);

    const rawCount = Number(matched.chicken_count ?? matched.total_detected_chickens);
    const totalCount =
      birdDetections.length > 0
        ? birdDetections.length
        : Number.isFinite(rawCount) && rawCount >= 0
        ? Math.round(rawCount)
        : 0;
    const rawConf = Number(matched.average_confidence);
    const avgConf =
      birdDetections.length > 0
        ? calculateAverageConfidence(birdDetections)
        : Number.isFinite(rawConf) && rawConf >= 0
        ? Number(Math.min(1, rawConf).toFixed(2))
        : 0;
    const indicators =
      Array.isArray(matched.observable_indicators) && matched.observable_indicators.length > 0
        ? matched.observable_indicators.slice(0, 4).map(String)
        : ['No additional visual indicators reported for this frame.'];

    const flock_density = normalizeFlockDensity(matched.flock_density);
    const occlusion_level = normalizeOcclusionLevel(matched.occlusion_level);
    const count_reliability = normalizeCountReliability(
      matched.count_reliability,
      flock_density,
      occlusion_level
    );
    const estimated_total_range = normalizeEstimatedRange(
      matched.estimated_total_range,
      totalCount
    );
    const count_uncertainty_note = String(matched.count_uncertainty_note ?? '').trim();
    const non_poultry_detected = Boolean(matched.non_poultry_detected);
    const no_poultry_in_frame = Boolean(matched.no_poultry_in_frame);

    const raw_boxed_count = Number.isFinite(Number(matched.raw_boxed_count))
      ? Math.max(0, Math.round(Number(matched.raw_boxed_count)))
      : no_poultry_in_frame
      ? 0
      : totalCount;
    const parsedBounds = (estimated_total_range.match(/\d+/g) ?? []).map(Number).filter(Number.isFinite);
    const estimated_min = Number.isFinite(Number(matched.estimated_min))
      ? Math.max(0, Math.round(Number(matched.estimated_min)))
      : parsedBounds.length > 0
      ? Math.round(Math.min(...parsedBounds))
      : totalCount;
    const estimated_max = Number.isFinite(Number(matched.estimated_max))
      ? Math.max(estimated_min, Math.round(Number(matched.estimated_max)))
      : parsedBounds.length > 0
      ? Math.round(Math.max(...parsedBounds))
      : totalCount;
    const vision_source =
      typeof matched.vision_source === 'string' && matched.vision_source.trim()
        ? matched.vision_source.trim()
        : 'LIVE GEMINI';

    const cluster_pass_active = Boolean(matched.cluster_pass_active);
    const cluster_zones = Array.isArray(matched.cluster_zones)
      ? (matched.cluster_zones.filter(
          (z): z is 'left' | 'center' | 'right' => z === 'left' || z === 'center' || z === 'right'
        ) as Array<'left' | 'center' | 'right'>)
      : [];
    const overlay_boxes_count = Number.isFinite(Number(matched.overlay_boxes_count))
      ? Math.max(0, Math.round(Number(matched.overlay_boxes_count)))
      : no_poultry_in_frame
      ? 0
      : detections.length;
    const deduped_removed_count = Number.isFinite(Number(matched.deduped_removed_count))
      ? Math.max(0, Math.round(Number(matched.deduped_removed_count)))
      : 0;

    return {
      frameIndex: idx,
      timestampSec: srcFrame.timestampSec,
      label: srcFrame.label,
      imageSrc: srcFrame.dataUrl,
      total_detected_chickens: no_poultry_in_frame ? 0 : totalCount,
      average_confidence: no_poultry_in_frame ? 0 : avgConf,
      activity_level,
      behavior_pattern,
      huddling_detected: no_poultry_in_frame ? false : huddling_detected,
      behavior_signals: no_poultry_in_frame ? ['normal_active'] : behavior_signals,
      dropping_check,
      dropping_anomaly_check,
      distribution: no_poultry_in_frame
        ? { counts: { left: 0, center: 0, right: 0 }, percentages: { left: 0, center: 0, right: 0 }, dominantZone: 'balanced', maxZonePct: 0 }
        : distribution,
      ...(zone_counts ? { zone_counts: no_poultry_in_frame ? { left: 0, center: 0, right: 0 } : zone_counts } : {}),
      detections: no_poultry_in_frame ? [] : detections,
      observable_indicators: no_poultry_in_frame ? ['No poultry detected in frame.'] : indicators,
      flock_density: no_poultry_in_frame ? 'low' : flock_density,
      occlusion_level: no_poultry_in_frame ? 'minimal' : occlusion_level,
      count_reliability: no_poultry_in_frame ? 'high' : count_reliability,
      estimated_total_range: no_poultry_in_frame ? '0' : estimated_total_range,
      estimated_min: no_poultry_in_frame ? 0 : estimated_min,
      estimated_max: no_poultry_in_frame ? 0 : estimated_max,
      raw_boxed_count: no_poultry_in_frame ? 0 : raw_boxed_count,
      vision_source,
      count_uncertainty_note: no_poultry_in_frame
        ? 'No chickens or poultry detected in frame.'
        : count_uncertainty_note,
      non_poultry_detected,
      no_poultry_in_frame,
      cluster_pass_active: no_poultry_in_frame ? false : cluster_pass_active,
      cluster_zones: no_poultry_in_frame ? [] : cluster_zones,
      overlay_boxes_count,
      deduped_removed_count,
    };
  });

  const aggregated = aggregateMultiFrameAnalysis(analyzedFrames);
  const imageQuality = extractedFrames.find((f) => f.imageQuality?.warning)?.imageQuality ?? extractedFrames[0]?.imageQuality;

  return {
    cameraId,
    captureMode,
    label,
    imageSrc: aggregated.primaryFrame.imageSrc,
    mediaType,
    total_detected_chickens: aggregated.total_detected_chickens,
    average_chicken_count: aggregated.average_chicken_count,
    frame_count: analyzedFrames.length,
    frames: analyzedFrames,
    activity_level: aggregated.activity_level,
    behavior_pattern: aggregated.behavior_pattern,
    huddling_detected: aggregated.huddling_detected,
    behavior_signals: aggregated.behavior_signals,
    dropping_check: aggregated.dropping_check,
    dropping_anomaly_check: aggregated.dropping_anomaly_check,
    distribution: aggregated.distribution,
    ...(aggregated.zone_counts ? { zone_counts: aggregated.zone_counts } : {}),
    average_confidence: aggregated.average_confidence,
    observable_indicators: aggregated.observable_indicators,
    detections: aggregated.primaryFrame.detections,
    flock_density: aggregated.flock_density,
    occlusion_level: aggregated.occlusion_level,
    count_reliability: aggregated.count_reliability,
    estimated_total_range: aggregated.estimated_total_range,
    estimated_min: aggregated.primaryFrame.estimated_min ?? aggregated.total_detected_chickens,
    estimated_max: aggregated.primaryFrame.estimated_max ?? aggregated.total_detected_chickens,
    raw_boxed_count: aggregated.primaryFrame.raw_boxed_count ?? aggregated.total_detected_chickens,
    vision_source: aggregated.primaryFrame.vision_source ?? 'LIVE GEMINI',
    count_uncertainty_note: aggregated.count_uncertainty_note,
    non_poultry_detected: aggregated.non_poultry_detected,
    no_poultry_in_frame: aggregated.no_poultry_in_frame,
    cluster_pass_active: Boolean(aggregated.primaryFrame.cluster_pass_active),
    cluster_zones: aggregated.primaryFrame.cluster_zones ?? [],
    overlay_boxes_count:
      aggregated.primaryFrame.overlay_boxes_count ?? aggregated.primaryFrame.detections.length,
    deduped_removed_count: aggregated.primaryFrame.deduped_removed_count ?? 0,
    ...(imageQuality ? { imageQuality } : {}),
    source: 'gemini_vision',
    analysisStatus: 'success',
  };
}

export interface ChatResponse {
  reply: string;
  source: DataSourceMode;
  safetyRefusal?: boolean;
  citations?: string[];
}

const CHAT_REQUEST_TIMEOUT_MS = 20000;
const CHAT_RETRY_BACKOFF_MS = 1000;

function sanitizeChatText(value: unknown, maxLen = 280): string {
  if (typeof value !== 'string') return '';
  if (value.startsWith('data:image/') || value.startsWith('data:video/')) {
    return '[omitted media payload]';
  }
  const compact = value.replace(/\s+/g, ' ').trim();
  return compact.length > maxLen ? `${compact.slice(0, maxLen)}...` : compact;
}

export function isRetryableAdvisorError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  if (err instanceof ApiError) {
    if (err.code === 'ABORTED' || err.code === 'API_KEY_MISSING' || err.code === 'API_KEY_INVALID') {
      return false;
    }
    if (err.code === 'TIMEOUT' || err.status === 504 || err.status === 408) return true;
    if (err.code === 'RATE_LIMITED' || err.status === 429) return true;
    if (err.status === 503) return true;
  }
  return false;
}

export function formatAdvisorFailureMessage(err: unknown, timeoutSec = 20): string {
  if (err instanceof ApiError) {
    if (err.code === 'ABORTED') return err.message;
    if (err.code === 'TIMEOUT' || err.status === 504 || err.status === 408) {
      return `Timeout (HTTP 504): The AI Advisor took longer than ${timeoutSec}s to respond. Please tap Retry.`;
    }
    if (err.code === 'RATE_LIMITED' || err.status === 429) {
      return `Rate limit reached (HTTP 429): Too many requests right now. Please wait briefly and tap Retry.`;
    }
    if (err.code === 'NETWORK_ERROR' || err.status === 0) {
      return `Network error: Unable to reach the AI Advisor server. Check your internet connection and tap Retry.`;
    }
    if (err.code === 'API_KEY_MISSING') {
      return err.message;
    }
    if (err.status === 503) {
      return `Service unavailable (HTTP 503): The AI Advisor is temporarily overloaded. Please tap Retry.`;
    }
    return err.message;
  }
  return err instanceof Error && err.message
    ? err.message
    : 'Unable to reach AI Advisor endpoint. Please tap Retry.';
}

function waitMs(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ApiError('Request cancelled.', 499, 'ABORTED'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new ApiError('Request cancelled.', 499, 'ABORTED'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function sendAssistantMessage(params: {
  messages: ChatMessage[];
  farm: Farm;
  recentReadings: SensorReading[];
  analysesHistory: VisionAnalysis[];
  correlationInsight: CorrelationInsight;
  activeAlerts: AlertItem[];
  signal?: AbortSignal;
  onChunk?: (accumulated: string, delta: string) => void;
}): Promise<ChatResponse> {
  const {
    messages,
    farm,
    recentReadings,
    analysesHistory,
    correlationInsight,
    activeAlerts,
    signal,
    onChunk,
  } = params;
  const latestReading = recentReadings[recentReadings.length - 1];
  const latestAnalysis = analysesHistory[0];

  const effectiveThresholds = resolveEffectiveThresholds(farm);
  const farmContext = {
    farm_id: farm.id,
    farmName: sanitizeChatText(farm.name, 100),
    location: sanitizeChatText(farm.location, 120),
    flockType: farm.flockType,
    flockSize: farm.flockSize,
    flock_age_days: farm.flockAgeDays,
    threshold_mode: farm.thresholdMode ?? 'auto_age_curve',
    effective_thresholds: effectiveThresholds,
    light_state: latestReading?.lightState ?? farm.lightState ?? 'lights_on',
    sensor_health: latestReading?.sensorHealth ?? 'ok',
    thi: latestReading?.thi ?? correlationInsight.thi ?? null,
    thi_category: latestReading?.thiCategory ?? correlationInsight.thiCategory ?? null,
    currentSensorFusionInsight: {
      title: sanitizeChatText(correlationInsight.title, 120),
      severity: correlationInsight.severity,
      confidenceLevel: correlationInsight.confidenceLevel,
      cameraSaw: sanitizeChatText(correlationInsight.cameraSaw, 240),
      sensorsRead: sanitizeChatText(correlationInsight.sensorsRead, 200),
      recommendation: sanitizeChatText(correlationInsight.recommendation, 260),
      nonDiagnosticNote: sanitizeChatText(correlationInsight.nonDiagnosticNote, 180),
    },
    latestReading: latestReading
      ? {
          totalReadingsCount: recentReadings.length,
          temperatureC: latestReading.temperature,
          humidityPct: latestReading.humidity,
          nh3Ppm: latestReading.nh3Ppm ?? null,
          thi: latestReading.thi ?? null,
          thiCategory: latestReading.thiCategory ?? null,
          sensor_health: latestReading.sensorHealth ?? 'ok',
          faultReason: sanitizeChatText(latestReading.faultReason, 120) || null,
          light_state: latestReading.lightState ?? farm.lightState ?? 'lights_on',
          status: latestReading.status,
          source: latestReading.source,
          timestamp: latestReading.timestamp,
        }
      : 'No environmental readings recorded yet',
    latestVisionSummary: latestAnalysis
      ? {
          totalSnapshotsCount: analysesHistory.length,
          cameraId: latestAnalysis.cameraId ?? 'CAM-01',
          label: sanitizeChatText(latestAnalysis.label, 80),
          boxed_detections: latestAnalysis.average_chicken_count ?? latestAnalysis.total_detected_chickens,
          estimated_total_range: sanitizeChatText(latestAnalysis.estimated_total_range, 40) || undefined,
          count_reliability: latestAnalysis.count_reliability,
          activity_level: latestAnalysis.activity_level,
          behavior_pattern: latestAnalysis.behavior_pattern,
          distribution_percentages: latestAnalysis.distribution?.percentages ?? { left: 0, center: 0, right: 0 },
          dropping_check: {
            visibility: latestAnalysis.dropping_check?.visibility ?? (latestAnalysis.dropping_anomaly_check ? 'partial' : 'insufficient'),
            anomaly_detected: Boolean(
              latestAnalysis.dropping_check?.anomaly_detected ?? latestAnalysis.dropping_anomaly_check?.detected
            ),
            visual_note: sanitizeChatText(
              latestAnalysis.dropping_check?.visual_note ?? latestAnalysis.dropping_anomaly_check?.note,
              120
            ),
          },
          observable_indicators: Array.isArray(latestAnalysis.observable_indicators)
            ? latestAnalysis.observable_indicators.slice(0, 2).map((s) => sanitizeChatText(s, 120))
            : [],
          timestamp: latestAnalysis.timestamp,
        }
      : 'No vision scans uploaded yet',
    activeCorrelatedAlerts:
      activeAlerts.length > 0
        ? activeAlerts.slice(0, 5).map((a) => ({
            severity: a.severity,
            title: sanitizeChatText(a.title, 100),
            triggerValue: sanitizeChatText(a.triggerValue, 60),
            cameraSaw: sanitizeChatText(a.cameraSaw, 140),
            sensorsRead: sanitizeChatText(a.sensorsRead, 140),
            timestamp: a.createdAt,
          }))
        : [],
  };

  const payloadMessages = messages
    .filter((m) => !m.error && typeof m.content === 'string' && m.content.trim().length > 0)
    .slice(-12)
    .map((m) => ({ role: m.role, content: sanitizeChatText(m.content, 2000) }));

  if (payloadMessages.length === 0) {
    throw new Error('Cannot send an empty message to the AI Advisor.');
  }

  const wantsStream = Boolean(onChunk);
  const timeoutSec = Math.round(CHAT_REQUEST_TIMEOUT_MS / 1000);
  const maxAttempts = 2; // 1 initial attempt + 1 automatic retry on transient timeout/429/503

  let lastErr: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (signal?.aborted) {
      throw new ApiError('Request cancelled.', 499, 'ABORTED');
    }

    const controller = new AbortController();
    let timedOut = false;
    let emittedAnyChunk = false;
    const onExternalAbort = () => controller.abort();
    signal?.addEventListener('abort', onExternalAbort, { once: true });

    const timer = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, CHAT_REQUEST_TIMEOUT_MS);
    const startMs = Date.now();

    console.info(
      `[AgriWatch Advisor] POST /api/chat (attempt=${attempt}/${maxAttempts}, stream=${wantsStream}, farm="${farm.name}", turns=${payloadMessages.length})`
    );

    try {
      let res: Response;
      try {
        const accessToken = await getSupabaseAccessToken();
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          ...(wantsStream ? { Accept: 'text/event-stream' } : {}),
        };
        if (accessToken) {
          headers.Authorization = `Bearer ${accessToken}`;
        }
        res = await fetch('/api/chat', {
          method: 'POST',
          headers,
          signal: controller.signal,
          body: JSON.stringify({
            messages: payloadMessages,
            farmContext,
            stream: wantsStream,
          }),
        });
      } catch (fetchErr) {
        const elapsed = Date.now() - startMs;
        if (fetchErr instanceof DOMException && fetchErr.name === 'AbortError') {
          if (timedOut) {
            console.error(`[AgriWatch Advisor] /api/chat timed out after ${elapsed}ms`);
            throw new ApiError(
              `Timeout (HTTP 504): The AI Advisor took longer than ${timeoutSec}s to respond. Please tap Retry.`,
              504,
              'TIMEOUT'
            );
          }
          throw new ApiError('Request cancelled.', 499, 'ABORTED');
        }
        const netMsg = fetchErr instanceof Error ? fetchErr.message : 'Network error';
        console.error(`[AgriWatch Advisor] /api/chat network failure (${elapsed}ms):`, netMsg);
        throw new ApiError(
          `Network error: Unable to reach the AI Advisor server (${netMsg}). Check your internet connection and tap Retry.`,
          0,
          'NETWORK_ERROR'
        );
      }

      const elapsed = Date.now() - startMs;
      const contentType = res.headers.get('content-type') ?? '';
      console.info(
        `[AgriWatch Advisor] /api/chat -> HTTP ${res.status} (${contentType.includes('event-stream') ? 'SSE' : 'JSON'}, ${elapsed}ms)`
      );

      if (!res.ok) {
        throw await readApiErrorResponse(res, '/api/chat', 'Advisor');
      }

      if (wantsStream && contentType.includes('text/event-stream') && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let accumulated = '';
        let finalReply = '';
        let safetyRefusal = false;
        let citations: string[] | undefined;

        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const { events, remainder } = extractSseEvents(buffer);
            buffer = remainder;

            for (const ev of events) {
              if (ev.type === 'meta' && ev.safetyRefusal) {
                safetyRefusal = true;
              } else if (ev.type === 'delta' && ev.text) {
                emittedAnyChunk = true;
                accumulated += ev.text;
                onChunk?.(accumulated, ev.text);
              } else if (ev.type === 'done' && typeof ev.reply === 'string') {
                finalReply = ev.reply;
                if (ev.safetyRefusal) safetyRefusal = true;
                if (Array.isArray(ev.citations)) citations = ev.citations;
              } else if (ev.type === 'error') {
                const status = typeof ev.status === 'number' ? ev.status : 502;
                const code = typeof ev.code === 'string' ? ev.code : undefined;
                const errText = ev.error || 'AI Advisor streaming error.';
                const prefix = code ? `HTTP ${status} (${code})` : `HTTP ${status}`;
                throw new ApiError(`${prefix}: ${errText}`, status, code);
              }
            }
          }
          if (buffer.trim()) {
            const { events } = extractSseEvents(`${buffer}\n\n`);
            for (const ev of events) {
              if (ev.type === 'meta' && ev.safetyRefusal) {
                safetyRefusal = true;
              } else if (ev.type === 'delta' && ev.text) {
                emittedAnyChunk = true;
                accumulated += ev.text;
                onChunk?.(accumulated, ev.text);
              } else if (ev.type === 'done' && typeof ev.reply === 'string') {
                finalReply = ev.reply;
                if (ev.safetyRefusal) safetyRefusal = true;
                if (Array.isArray(ev.citations)) citations = ev.citations;
              } else if (ev.type === 'error') {
                const status = typeof ev.status === 'number' ? ev.status : 502;
                const code = typeof ev.code === 'string' ? ev.code : undefined;
                const errText = ev.error || 'AI Advisor streaming error.';
                const prefix = code ? `HTTP ${status} (${code})` : `HTTP ${status}`;
                throw new ApiError(`${prefix}: ${errText}`, status, code);
              }
            }
          }
        } catch (streamErr) {
          if (streamErr instanceof ApiError) throw streamErr;
          if (streamErr instanceof DOMException && streamErr.name === 'AbortError') {
            if (timedOut) {
              throw new ApiError(
                `Timeout (HTTP 504): The AI Advisor stream took longer than ${timeoutSec}s. Please tap Retry.`,
                504,
                'TIMEOUT'
              );
            }
            throw new ApiError('Request cancelled.', 499, 'ABORTED');
          }
          const msg = streamErr instanceof Error ? streamErr.message : 'Stream interrupted.';
          throw new ApiError(`HTTP 502 (STREAM_ERROR): ${msg}`, 502, 'STREAM_ERROR');
        } finally {
          reader.releaseLock();
        }

        const reply = (finalReply || accumulated).trim();
        if (!reply) {
          throw new ApiError(
            `HTTP ${res.status}: AI Advisor returned an empty response. Please tap Retry.`,
            502,
            'EMPTY_RESPONSE'
          );
        }

        return {
          reply,
          source: 'gemini_live',
          ...(safetyRefusal ? { safetyRefusal: true } : {}),
          ...(citations && citations.length > 0 ? { citations } : {}),
        };
      }

      const data = await res.json().catch(() => null);
      if (!data || typeof data.reply !== 'string' || !data.reply.trim()) {
        console.error('[AgriWatch Advisor] /api/chat returned empty or invalid JSON:', data);
        throw new ApiError(
          `HTTP ${res.status}: AI Advisor returned an empty response. Please tap Retry.`,
          502,
          'EMPTY_RESPONSE'
        );
      }

      return {
        reply: data.reply.trim(),
        source: 'gemini_live',
        ...(data.safetyRefusal ? { safetyRefusal: true } : {}),
        ...(Array.isArray(data.citations) && data.citations.length > 0 ? { citations: data.citations } : {}),
      };
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts && !emittedAnyChunk && isRetryableAdvisorError(err)) {
        console.warn(
          `[AgriWatch Advisor] Transient error on attempt ${attempt} (${err instanceof ApiError ? err.status : 'unknown'}); retrying once in ${CHAT_RETRY_BACKOFF_MS}ms...`
        );
        window.clearTimeout(timer);
        signal?.removeEventListener('abort', onExternalAbort);
        await waitMs(CHAT_RETRY_BACKOFF_MS, signal);
        continue;
      }
      throw new ApiError(
        formatAdvisorFailureMessage(err, timeoutSec),
        err instanceof ApiError ? err.status : 502,
        err instanceof ApiError ? err.code : undefined
      );
    } finally {
      window.clearTimeout(timer);
      signal?.removeEventListener('abort', onExternalAbort);
    }
  }

  throw new ApiError(
    formatAdvisorFailureMessage(lastErr, timeoutSec),
    lastErr instanceof ApiError ? lastErr.status : 502,
    lastErr instanceof ApiError ? lastErr.code : undefined
  );
}
