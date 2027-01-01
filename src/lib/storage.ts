import type { AppDatabase, BehaviorSignal, VisionAnalysis } from '../types';
import { reconcileAlertsWithLatestReadings } from './rules';

const STORAGE_KEY = 'agriwatch_ai_real_db_v2';
const MAX_PERSISTED_ANALYSES = 25;

export function hashPassword(raw: string): string {
  // Lightweight deterministic hash for client-side localStorage workspace isolation
  let hash = 5381;
  for (let i = 0; i < raw.length; i += 1) {
    hash = (hash * 33) ^ raw.charCodeAt(i);
  }
  return `aw_${(hash >>> 0).toString(16)}`;
}

export function createEmptyDatabase(): AppDatabase {
  return {
    users: [],
    activeUserId: null,
    farms: [],
    activeFarmByUser: {},
    sensorReadings: [],
    analyses: [],
    alerts: [],
    conversations: [],
    offlineQueue: [],
  };
}

export function buildPersistableDatabase(
  db: AppDatabase,
  maxThumbnails = 10
): AppDatabase {
  const sortedAnalyses = [...db.analyses]
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .slice(0, MAX_PERSISTED_ANALYSES)
    .map((analysis, idx): VisionAnalysis => {
      // Never persist duplicate full-resolution base64 arrays inside frames[];
      // keep at most 1 compressed thumbnail per analysis (only on recent entries).
      const keepThumb = idx < maxThumbnails;
      const compactFrames = Array.isArray(analysis.frames)
        ? analysis.frames.map((frame) => ({
            ...frame,
            imageSrc: '',
          }))
        : undefined;
      return {
        ...analysis,
        imageSrc: keepThumb ? analysis.imageSrc : '',
        frames: compactFrames,
      };
    });

  return {
    ...db,
    analyses: sortedAnalyses,
  };
}

function normalizeLoadedFarm(f: AppDatabase['farms'][number]): AppDatabase['farms'][number] {
  return {
    ...f,
    thresholdMode: f.thresholdMode ?? 'auto_age_curve',
    lightState: f.lightState ?? 'lights_on',
    thresholds: {
      minTempWarningC:
        typeof f.thresholds?.minTempWarningC === 'number'
          ? f.thresholds.minTempWarningC
          : f.flockType === 'Layer'
          ? 20.0
          : 22.0,
      maxTempWarningC: f.thresholds?.maxTempWarningC ?? 29.0,
      criticalTempC: f.thresholds?.criticalTempC ?? 32.5,
      maxHumidityWarningPct: f.thresholds?.maxHumidityWarningPct ?? 70,
      lowActivitySensitivity: f.thresholds?.lowActivitySensitivity ?? 'medium',
      alertCooldownMinutes:
        typeof f.thresholds?.alertCooldownMinutes === 'number'
          ? f.thresholds.alertCooldownMinutes
          : 5,
      recoveryDeadbandC:
        typeof f.thresholds?.recoveryDeadbandC === 'number'
          ? f.thresholds.recoveryDeadbandC
          : 1.0,
    },
  };
}

export function resolveLegacyAnalysisStatus(
  a: Partial<VisionAnalysis>
): 'success' | 'unknown' | 'error' {
  if (a.analysisStatus === 'error') return 'error';
  if (a.analysisStatus === 'success') return 'success';
  if (a.analysisStatus === 'unknown') return 'unknown';
  const hasValidCount =
    typeof a.total_detected_chickens === 'number' &&
    Number.isFinite(a.total_detected_chickens) &&
    a.total_detected_chickens >= 0;
  const hasValidDetections = Array.isArray(a.detections);
  return hasValidCount && hasValidDetections ? 'success' : 'unknown';
}

export function loadDatabase(): AppDatabase {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return createEmptyDatabase();
    }
    const parsed = JSON.parse(raw) as AppDatabase;
    if (!parsed || !Array.isArray(parsed.users) || !Array.isArray(parsed.farms)) {
      return createEmptyDatabase();
    }
    const normalizedFarms = parsed.farms.map(normalizeLoadedFarm);
    const validReadings = Array.isArray(parsed.sensorReadings)
      ? parsed.sensorReadings.filter((r) => r && r.userId && r.farmId)
      : [];
    return {
      users: parsed.users,
      activeUserId: parsed.activeUserId ?? null,
      farms: normalizedFarms,
      activeFarmByUser: parsed.activeFarmByUser ?? {},
      sensorReadings: validReadings,
      analyses: Array.isArray(parsed.analyses)
        ? parsed.analyses
            .filter((a) => a && a.userId && a.farmId)
            .map((a) => {
              const legacySignals: BehaviorSignal[] = Array.isArray(a.behavior_signals)
                ? a.behavior_signals
                : ['normal_active'];
              const legacyDrop = a.dropping_anomaly_check ?? {
                detected: false,
                note: 'No unusual droppings visually spotted in frame (visual check only).',
              };
              return {
                ...a,
                cameraId: a.cameraId ?? 'CAM-01',
                analysisStatus: resolveLegacyAnalysisStatus(a),
                behavior_signals: legacySignals,
                behavior_pattern:
                  a.behavior_pattern ??
                  (legacySignals.includes('huddling')
                    ? 'huddling_cluster'
                    : legacySignals.includes('panting_or_wing_spreading')
                    ? 'heat_spread_panting'
                    : legacySignals.includes('reduced_movement')
                    ? 'reduced_activity'
                    : 'normal_dispersed'),
                huddling_detected:
                  typeof a.huddling_detected === 'boolean'
                    ? a.huddling_detected
                    : legacySignals.includes('huddling'),
                dropping_check: a.dropping_check ?? {
                  visibility: legacyDrop.detected ? 'clear' : 'partial',
                  anomaly_detected: Boolean(legacyDrop.detected),
                  visual_note: legacyDrop.note,
                },
                dropping_anomaly_check: legacyDrop,
              };
            })
        : [],
      alerts: reconcileAlertsWithLatestReadings(
        Array.isArray(parsed.alerts)
          ? parsed.alerts.filter((al) => al && al.userId && al.farmId)
          : [],
        validReadings,
        normalizedFarms
      ),
      conversations: Array.isArray(parsed.conversations)
        ? parsed.conversations.filter((c) => c && c.userId && c.farmId)
        : [],
      offlineQueue: Array.isArray(parsed.offlineQueue)
        ? parsed.offlineQueue.filter((r) => r && r.userId && r.farmId)
        : [],
    };
  } catch (err) {
    console.error('[AgriWatch Storage] Failed to load database from localStorage:', err);
    return createEmptyDatabase();
  }
}

export function saveDatabase(db: AppDatabase): void {
  const thumbnailBudgets = [10, 5, 2, 0];
  for (const budget of thumbnailBudgets) {
    try {
      const compact = buildPersistableDatabase(db, budget);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(compact));
      return;
    } catch (err) {
      console.warn(
        `[AgriWatch Storage] Quota hit saving localStorage with ${budget} thumbnails; retrying more compactly.`,
        err
      );
    }
  }
  console.error('[AgriWatch Storage] Unable to persist database to localStorage after compact retries.');
}

// =============================================================================
// Phase 5: Repository Adapter (Supabase Postgres + Private Storage | localStorage)
// =============================================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import type { AlertItem, ChatMessage, Conversation, Farm, SensorReading } from '../types';
import {
  createSnapshotSignedUrl,
  isValidSnapshotPath,
  uploadSnapshotToStorage,
} from './coopStorage';

export type StorageBackendMode = 'supabase' | 'local_demo';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string | undefined): boolean {
  return Boolean(value && UUID_RE.test(value.trim()));
}

export function resolveStorageBackendMode(
  supabaseConfigured: boolean,
  hasSupabaseSession: boolean
): StorageBackendMode {
  return supabaseConfigured && hasSupabaseSession ? 'supabase' : 'local_demo';
}

export function storageModeLabel(mode: StorageBackendMode): string {
  return mode === 'supabase' ? 'Supabase Sync' : 'Local Demo Mode';
}

export interface HouseRow {
  id?: string;
  user_id: string;
  name: string;
  location: string;
  flock_type: Farm['flockType'];
  flock_size: number;
  flock_age_days: number;
  threshold_mode: NonNullable<Farm['thresholdMode']>;
  light_state: NonNullable<Farm['lightState']>;
  thresholds: Farm['thresholds'];
  is_active: boolean;
  whatsapp_enabled?: boolean;
  whatsapp_number?: string | null;
  whatsapp_min_severity?: 'Warning' | 'Critical';
  created_at: string;
}

export interface SensorReadingRow {
  id?: string;
  house_id: string;
  user_id: string;
  temperature_c: number | null;
  humidity_pct: number | null;
  nh3_ppm: number | null;
  thi: number | null;
  thi_category: SensorReading['thiCategory'] | null;
  light_state: NonNullable<SensorReading['lightState']>;
  sensor_health: NonNullable<SensorReading['sensorHealth']>;
  fault_reason: string | null;
  flock_age_days: number | null;
  telemetry_source: SensorReading['telemetrySource'] | null;
  source: SensorReading['source'];
  status: SensorReading['status'];
  note: string | null;
  recorded_at: string;
}

export interface VisionScanRow {
  id?: string;
  house_id: string;
  user_id: string;
  camera_id: string;
  capture_mode: VisionAnalysis['captureMode'] | null;
  label: string;
  image_path: string | null;
  media_type: VisionAnalysis['mediaType'];
  total_detected_chickens: number;
  average_chicken_count: number | null;
  frame_count: number | null;
  activity_level: VisionAnalysis['activity_level'];
  behavior_pattern: VisionAnalysis['behavior_pattern'] | null;
  huddling_detected: boolean;
  behavior_signals: VisionAnalysis['behavior_signals'];
  dropping_check: NonNullable<VisionAnalysis['dropping_check']>;
  distribution: VisionAnalysis['distribution'];
  zone_counts: VisionAnalysis['zone_counts'] | null;
  average_confidence: number;
  observable_indicators: string[];
  detections: VisionAnalysis['detections'];
  frames_metadata: Array<Omit<NonNullable<VisionAnalysis['frames']>[number], 'imageSrc'>> | null;
  source: VisionAnalysis['source'];
  analysis_status: NonNullable<VisionAnalysis['analysisStatus']>;
  flock_density: VisionAnalysis['flock_density'] | null;
  occlusion_level: VisionAnalysis['occlusion_level'] | null;
  count_reliability: VisionAnalysis['count_reliability'] | null;
  estimated_total_range: string | null;
  count_uncertainty_note: string | null;
  non_poultry_detected: boolean;
  no_poultry_in_frame: boolean;
  image_quality: VisionAnalysis['imageQuality'] | null;
  manual_verified_count: number | null;
  manual_verification_note: string | null;
  manual_verified_at: string | null;
  manual_flagged: boolean;
  recorded_at: string;
}

export interface AlertRow {
  id?: string;
  house_id: string;
  user_id: string;
  severity: AlertItem['severity'];
  category: AlertItem['category'];
  status: AlertItem['status'];
  confidence_level: AlertItem['confidenceLevel'] | null;
  title: string;
  message: string;
  trigger_value: string;
  threshold_value: string;
  camera_saw: string | null;
  sensors_read: string | null;
  combined_recommendation: string | null;
  source_reading_id: string | null;
  source_analysis_id: string | null;
  flock_age_days: number | null;
  thi: number | null;
  thi_category: AlertItem['thiCategory'] | null;
  sensor_health: AlertItem['sensorHealth'] | null;
  reading_source: AlertItem['readingSource'] | null;
  resolution_note: string | null;
  acknowledged_at: string | null;
  resolved_at: string | null;
  created_at: string;
}

export function farmToHouseRow(farm: Farm, isActive = false): HouseRow {
  return {
    ...(isUuid(farm.id) ? { id: farm.id } : {}),
    user_id: farm.userId,
    name: farm.name,
    location: farm.location,
    flock_type: farm.flockType,
    flock_size: farm.flockSize,
    flock_age_days: farm.flockAgeDays,
    threshold_mode: farm.thresholdMode ?? 'auto_age_curve',
    light_state: farm.lightState ?? 'lights_on',
    thresholds: farm.thresholds,
    is_active: isActive,
    whatsapp_enabled: Boolean(farm.whatsappEnabled),
    whatsapp_number: farm.whatsappNumber?.trim() || null,
    whatsapp_min_severity: farm.whatsappMinSeverity === 'Warning' ? 'Warning' : 'Critical',
    created_at: farm.createdAt,
  };
}

export function houseRowToFarm(row: HouseRow & { id: string }): Farm {
  return normalizeLoadedFarm({
    id: row.id,
    userId: row.user_id,
    name: row.name,
    location: row.location ?? '',
    flockType: row.flock_type,
    flockSize: Number(row.flock_size) || 1000,
    flockAgeDays: Number(row.flock_age_days) || 14,
    thresholdMode: row.threshold_mode,
    lightState: row.light_state,
    thresholds: row.thresholds,
    whatsappEnabled: Boolean(row.whatsapp_enabled),
    whatsappNumber: row.whatsapp_number ?? '',
    whatsappMinSeverity: row.whatsapp_min_severity === 'Warning' ? 'Warning' : 'Critical',
    createdAt: row.created_at,
  });
}

export function readingToSensorRow(reading: SensorReading): SensorReadingRow {
  return {
    ...(isUuid(reading.id) ? { id: reading.id } : {}),
    house_id: reading.farmId,
    user_id: reading.userId,
    temperature_c: reading.temperature,
    humidity_pct: reading.humidity,
    nh3_ppm: reading.nh3Ppm ?? null,
    thi: reading.thi ?? null,
    thi_category: reading.thiCategory ?? null,
    light_state: reading.lightState ?? 'lights_on',
    sensor_health: reading.sensorHealth ?? 'ok',
    fault_reason: reading.faultReason ?? null,
    flock_age_days: reading.flockAgeDays ?? null,
    telemetry_source: reading.telemetrySource ?? null,
    source: reading.source,
    status: reading.status,
    note: reading.note ?? null,
    recorded_at: reading.timestamp,
  };
}

export function sensorRowToReading(row: SensorReadingRow & { id: string }): SensorReading {
  return {
    id: row.id,
    farmId: row.house_id,
    userId: row.user_id,
    temperature: row.temperature_c === null ? null : Number(row.temperature_c),
    humidity: row.humidity_pct === null ? null : Number(row.humidity_pct),
    nh3Ppm: row.nh3_ppm === null ? null : Number(row.nh3_ppm),
    thi: row.thi === null ? null : Number(row.thi),
    thiCategory: row.thi_category ?? undefined,
    lightState: row.light_state ?? 'lights_on',
    sensorHealth: row.sensor_health ?? 'ok',
    faultReason: row.fault_reason ?? undefined,
    flockAgeDays: row.flock_age_days ?? undefined,
    telemetrySource: row.telemetry_source ?? undefined,
    source: row.source,
    status: row.status,
    timestamp: row.recorded_at,
    note: row.note ?? undefined,
  };
}

/**
 * Serializes a VisionAnalysis into a Postgres row — NEVER stores raw base64 imageSrc
 * at top-level or inside frames_metadata. Stores only a validated Storage `image_path`.
 */
export function analysisToVisionScanRow(
  analysis: VisionAnalysis,
  explicitImagePath?: string | null
): VisionScanRow {
  const candidatePath = explicitImagePath ?? analysis.imagePath ?? null;
  const safeImagePath =
    candidatePath && isValidSnapshotPath(candidatePath, analysis.userId)
      ? candidatePath
      : null;

  const framesMetadata = Array.isArray(analysis.frames)
    ? analysis.frames.map(({ imageSrc: _omitted, ...meta }) => meta)
    : null;

  return {
    ...(isUuid(analysis.id) ? { id: analysis.id } : {}),
    house_id: analysis.farmId,
    user_id: analysis.userId,
    camera_id: analysis.cameraId ?? 'CAM-01',
    capture_mode: analysis.captureMode ?? null,
    label: analysis.label,
    image_path: safeImagePath,
    media_type: analysis.mediaType,
    total_detected_chickens: Math.max(0, Math.round(analysis.total_detected_chickens || 0)),
    average_chicken_count:
      typeof analysis.average_chicken_count === 'number'
        ? analysis.average_chicken_count
        : null,
    frame_count:
      typeof analysis.frame_count === 'number' ? analysis.frame_count : null,
    activity_level: analysis.activity_level,
    behavior_pattern: analysis.behavior_pattern ?? null,
    huddling_detected: Boolean(analysis.huddling_detected),
    behavior_signals: Array.isArray(analysis.behavior_signals)
      ? analysis.behavior_signals
      : ['normal_active'],
    dropping_check: analysis.dropping_check ?? {
      visibility: analysis.dropping_anomaly_check?.detected ? 'clear' : 'insufficient',
      anomaly_detected: Boolean(analysis.dropping_anomaly_check?.detected),
      visual_note: analysis.dropping_anomaly_check?.note ?? '',
    },
    distribution: analysis.distribution,
    zone_counts: analysis.zone_counts ?? null,
    average_confidence: Math.min(1, Math.max(0, Number(analysis.average_confidence) || 0)),
    observable_indicators: Array.isArray(analysis.observable_indicators)
      ? analysis.observable_indicators
      : [],
    detections: Array.isArray(analysis.detections) ? analysis.detections : [],
    frames_metadata: framesMetadata,
    source: analysis.source,
    analysis_status: analysis.analysisStatus ?? 'success',
    flock_density: analysis.flock_density ?? null,
    occlusion_level: analysis.occlusion_level ?? null,
    count_reliability: analysis.count_reliability ?? null,
    estimated_total_range: analysis.estimated_total_range ?? null,
    count_uncertainty_note: analysis.count_uncertainty_note ?? null,
    non_poultry_detected: Boolean(analysis.non_poultry_detected),
    no_poultry_in_frame: Boolean(analysis.no_poultry_in_frame),
    image_quality: analysis.imageQuality ?? null,
    manual_verified_count:
      typeof analysis.manualVerifiedCount === 'number'
        ? analysis.manualVerifiedCount
        : null,
    manual_verification_note: analysis.manualVerificationNote ?? null,
    manual_verified_at: analysis.manualVerifiedAt ?? null,
    manual_flagged: Boolean(analysis.manualFlagged),
    recorded_at: analysis.timestamp,
  };
}

export function alertToAlertRow(alert: AlertItem): AlertRow {
  return {
    ...(isUuid(alert.id) ? { id: alert.id } : {}),
    house_id: alert.farmId,
    user_id: alert.userId,
    severity: alert.severity,
    category: alert.category,
    status: alert.status,
    confidence_level: alert.confidenceLevel ?? null,
    title: alert.title,
    message: alert.message,
    trigger_value: alert.triggerValue,
    threshold_value: alert.thresholdValue,
    camera_saw: alert.cameraSaw ?? null,
    sensors_read: alert.sensorsRead ?? null,
    combined_recommendation: alert.combinedRecommendation ?? null,
    source_reading_id: isUuid(alert.sourceReadingId) ? alert.sourceReadingId! : null,
    source_analysis_id: isUuid(alert.sourceAnalysisId) ? alert.sourceAnalysisId! : null,
    flock_age_days: alert.flockAgeDays ?? null,
    thi: alert.thi ?? null,
    thi_category: alert.thiCategory ?? null,
    sensor_health: alert.sensorHealth ?? null,
    reading_source: alert.readingSource ?? null,
    resolution_note: alert.resolutionNote ?? null,
    acknowledged_at: alert.acknowledgedAt ?? null,
    resolved_at: alert.resolvedAt ?? null,
    created_at: alert.createdAt,
  };
}

export function alertRowToAlert(row: AlertRow & { id: string }): AlertItem {
  return {
    id: row.id,
    farmId: row.house_id,
    userId: row.user_id,
    severity: row.severity,
    category: row.category,
    status: row.status,
    confidenceLevel: row.confidence_level ?? undefined,
    title: row.title,
    message: row.message,
    triggerValue: row.trigger_value,
    thresholdValue: row.threshold_value,
    cameraSaw: row.camera_saw ?? undefined,
    sensorsRead: row.sensors_read ?? undefined,
    combinedRecommendation: row.combined_recommendation ?? undefined,
    sourceReadingId: row.source_reading_id ?? undefined,
    sourceAnalysisId: row.source_analysis_id ?? undefined,
    flockAgeDays: row.flock_age_days ?? undefined,
    thi: row.thi === null ? null : Number(row.thi),
    thiCategory: row.thi_category ?? undefined,
    sensorHealth: row.sensor_health ?? undefined,
    readingSource: row.reading_source ?? undefined,
    resolutionNote: row.resolution_note ?? undefined,
    acknowledgedAt: row.acknowledged_at ?? undefined,
    resolvedAt: row.resolved_at ?? undefined,
    createdAt: row.created_at,
  };
}

export interface ProfileRow {
  id: string;
  full_name: string;
  email: string;
  role: string;
  is_demo?: boolean;
  created_at?: string;
}

export interface ChatThreadRow {
  id: string;
  house_id: string;
  user_id: string;
  title: string;
  created_at?: string;
  updated_at: string;
}

export interface ChatMessageRow {
  id?: string;
  thread_id: string;
  user_id: string;
  role: 'user' | 'assistant';
  content: string;
  source?: ChatMessage['source'] | null;
  safety_refusal?: boolean;
  citations?: string[] | null;
  error_message?: string | null;
  created_at: string;
}

export function profileRowToUserSummary(row: ProfileRow): {
  id: string;
  name: string;
  email: string;
  role: string;
} {
  return {
    id: row.id,
    name: String(row.full_name || 'Farm Manager').trim() || 'Farm Manager',
    email: String(row.email || '').trim().toLowerCase(),
    role: String(row.role || 'Farm Manager').trim() || 'Farm Manager',
  };
}

export function chatRowsToConversations(
  threads: ChatThreadRow[],
  messages: Array<ChatMessageRow & { id: string }>
): Conversation[] {
  const messagesByThread = new Map<string, ChatMessage[]>();
  for (const row of messages) {
    const list = messagesByThread.get(row.thread_id) ?? [];
    list.push({
      id: row.id,
      role: row.role,
      content: row.content,
      timestamp: row.created_at,
      ...(row.source ? { source: row.source } : {}),
      ...(row.safety_refusal ? { safetyRefusal: true } : {}),
      ...(Array.isArray(row.citations) && row.citations.length > 0 ? { citations: row.citations } : {}),
      ...(row.error_message ? { error: row.error_message } : {}),
    });
    messagesByThread.set(row.thread_id, list);
  }

  return threads.map((thread) => {
    const threadMsgs = (messagesByThread.get(thread.id) ?? []).sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    );
    return {
      id: thread.id,
      farmId: thread.house_id,
      userId: thread.user_id,
      title: thread.title,
      messages: threadMsgs,
      updatedAt: thread.updated_at,
    };
  });
}

export function chatMessageToRow(
  message: ChatMessage,
  threadId: string,
  userId: string
): ChatMessageRow {
  return {
    ...(isUuid(message.id) ? { id: message.id } : {}),
    thread_id: threadId,
    user_id: userId,
    role: message.role,
    content: message.content.slice(0, 20000),
    source: message.source === 'gemini_vision' || message.source === 'gemini_live' ? message.source : null,
    safety_refusal: Boolean(message.safetyRefusal),
    citations: Array.isArray(message.citations) ? message.citations : [],
    error_message: message.error ? message.error.slice(0, 1000) : null,
    created_at: message.timestamp,
  };
}

export interface StorageRepository {
  mode: StorageBackendMode;
  loadUserWorkspace: (userId: string) => Promise<{
    profile: { id: string; name: string; email: string; role: string } | null;
    farms: Farm[];
    sensorReadings: SensorReading[];
    analyses: VisionAnalysis[];
    alerts: AlertItem[];
    conversations: Conversation[];
  } | null>;
  syncHouse: (farm: Farm) => Promise<void>;
  syncReading: (reading: SensorReading) => Promise<void>;
  syncVisionScan: (analysis: VisionAnalysis, snapshotBlob?: Blob | null) => Promise<string | null>;
  syncAlert: (alert: AlertItem) => Promise<void>;
  ensureChatThread: (params: {
    houseId: string;
    userId: string;
    title: string;
  }) => Promise<string | null>;
  syncChatMessage: (threadId: string, userId: string, message: ChatMessage) => Promise<void>;
}

/**
 * Unified repository adapter:
 * - Uses Supabase Postgres + private `coop-snapshots` Storage when authenticated with Supabase.
 * - Falls back cleanly to `localStorage` ("Local Demo Mode") otherwise.
 */
export function createStorageRepository(
  client: SupabaseClient | null,
  hasSupabaseSession: boolean
): StorageRepository {
  const mode = resolveStorageBackendMode(Boolean(client), hasSupabaseSession);

  if (mode !== 'supabase' || !client) {
    return {
      mode: 'local_demo',
      loadUserWorkspace: async () => null,
      syncHouse: async () => undefined,
      syncReading: async () => undefined,
      syncVisionScan: async () => null,
      syncAlert: async () => undefined,
      ensureChatThread: async () => null,
      syncChatMessage: async () => undefined,
    };
  }

  return {
    mode: 'supabase',
    async loadUserWorkspace(userId: string) {
      const [profileRes, housesRes, readingsRes, scansRes, alertsRes, threadsRes, messagesRes] =
        await Promise.all([
          client.from('profiles').select('id, full_name, email, role, is_demo, created_at').eq('id', userId).maybeSingle(),
          client.from('houses').select('*').eq('user_id', userId).order('created_at', { ascending: true }),
          client.from('sensor_readings').select('*').eq('user_id', userId).order('recorded_at', { ascending: true }).limit(200),
          client.from('vision_scans').select('*').eq('user_id', userId).order('recorded_at', { ascending: false }).limit(25),
          client.from('alerts').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(100),
          client.from('chat_threads').select('*').eq('user_id', userId).order('updated_at', { ascending: false }).limit(30),
          client.from('chat_messages').select('*').eq('user_id', userId).order('created_at', { ascending: true }).limit(400),
        ]);

      if (housesRes.error) {
        console.warn('[AgriWatch Supabase] Failed loading houses:', housesRes.error.message);
        return null;
      }

      const profile =
        profileRes.data && !profileRes.error
          ? profileRowToUserSummary(profileRes.data as ProfileRow)
          : null;
      const farms = (housesRes.data ?? []).map((row) => houseRowToFarm(row as HouseRow & { id: string }));
      const sensorReadings = (readingsRes.data ?? []).map((row) =>
        sensorRowToReading(row as SensorReadingRow & { id: string })
      );
      const alerts = (alertsRes.data ?? []).map((row) => alertRowToAlert(row as AlertRow & { id: string }));
      const conversations = chatRowsToConversations(
        (threadsRes.data ?? []) as ChatThreadRow[],
        (messagesRes.data ?? []) as Array<ChatMessageRow & { id: string }>
      );

      const analyses: VisionAnalysis[] = await Promise.all(
        (scansRes.data ?? []).map(async (rawRow) => {
          const row = rawRow as VisionScanRow & { id: string };
          let signedUrl = '';
          if (row.image_path && isValidSnapshotPath(row.image_path, userId)) {
            try {
              signedUrl = await createSnapshotSignedUrl(client, row.image_path);
            } catch {
              signedUrl = '';
            }
          }
          const dropCheck = row.dropping_check ?? {
            visibility: 'insufficient' as const,
            anomaly_detected: false,
            visual_note: '',
          };
          return {
            id: row.id,
            farmId: row.house_id,
            userId: row.user_id,
            cameraId: row.camera_id,
            captureMode: row.capture_mode ?? undefined,
            label: row.label,
            imageSrc: signedUrl,
            imagePath: row.image_path ?? undefined,
            mediaType: row.media_type,
            total_detected_chickens: row.total_detected_chickens,
            average_chicken_count:
              row.average_chicken_count === null ? undefined : Number(row.average_chicken_count),
            frame_count: row.frame_count ?? undefined,
            activity_level: row.activity_level,
            behavior_pattern: row.behavior_pattern ?? undefined,
            huddling_detected: row.huddling_detected,
            behavior_signals: row.behavior_signals,
            dropping_check: dropCheck,
            dropping_anomaly_check: {
              detected: dropCheck.visibility !== 'insufficient' && dropCheck.anomaly_detected,
              note: dropCheck.visual_note,
            },
            distribution: row.distribution,
            zone_counts: row.zone_counts ?? undefined,
            average_confidence: Number(row.average_confidence) || 0,
            observable_indicators: row.observable_indicators ?? [],
            detections: row.detections ?? [],
            source: row.source,
            timestamp: row.recorded_at,
            analysisStatus: row.analysis_status,
            flock_density: row.flock_density ?? undefined,
            occlusion_level: row.occlusion_level ?? undefined,
            count_reliability: row.count_reliability ?? undefined,
            estimated_total_range: row.estimated_total_range ?? undefined,
            count_uncertainty_note: row.count_uncertainty_note ?? undefined,
            non_poultry_detected: row.non_poultry_detected,
            no_poultry_in_frame: row.no_poultry_in_frame,
            imageQuality: row.image_quality ?? undefined,
            manualVerifiedCount: row.manual_verified_count ?? undefined,
            manualVerificationNote: row.manual_verification_note ?? undefined,
            manualVerifiedAt: row.manual_verified_at ?? undefined,
            manualFlagged: row.manual_flagged,
          };
        })
      );

      return { profile, farms, sensorReadings, analyses, alerts, conversations };
    },

    async syncHouse(farm: Farm) {
      if (!isUuid(farm.id) || !isUuid(farm.userId)) return;
      const { error } = await client.from('houses').upsert(farmToHouseRow(farm, false));
      if (error) {
        console.warn('[AgriWatch Supabase] syncHouse failed:', error.message);
      }
    },

    async syncReading(reading: SensorReading) {
      if (!isUuid(reading.farmId)) return;
      const { error } = await client.from('sensor_readings').insert(readingToSensorRow(reading));
      if (error) {
        console.warn('[AgriWatch Supabase] syncReading failed:', error.message);
      }
    },

    async syncVisionScan(analysis: VisionAnalysis, snapshotBlob?: Blob | null) {
      if (!isUuid(analysis.farmId)) return null;
      let uploadedPath: string | null = null;
      if (snapshotBlob) {
        try {
          const uploaded = await uploadSnapshotToStorage(client, {
            userId: analysis.userId,
            houseId: analysis.farmId,
            scanId: analysis.id,
            blob: snapshotBlob,
          });
          uploadedPath = uploaded.imagePath;
        } catch (err) {
          console.warn('[AgriWatch Storage] Snapshot upload skipped:', err);
        }
      }
      const row = analysisToVisionScanRow(analysis, uploadedPath);
      const { error } = await client.from('vision_scans').insert(row);
      if (error) {
        console.warn('[AgriWatch Supabase] syncVisionScan failed:', error.message);
      }
      return uploadedPath;
    },

    async syncAlert(alert: AlertItem) {
      if (!isUuid(alert.farmId)) return;
      const { error } = await client.from('alerts').insert(alertToAlertRow(alert));
      if (error) {
        console.warn('[AgriWatch Supabase] syncAlert failed:', error.message);
      }
    },

    async ensureChatThread({ houseId, userId, title }) {
      if (!isUuid(houseId) || !isUuid(userId)) return null;
      const { data: existing, error: selectErr } = await client
        .from('chat_threads')
        .select('id')
        .eq('house_id', houseId)
        .eq('user_id', userId)
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!selectErr && existing?.id) return String(existing.id);

      const { data: inserted, error: insertErr } = await client
        .from('chat_threads')
        .insert({
          house_id: houseId,
          user_id: userId,
          title: (title || 'AI Advisor Session').trim().slice(0, 160),
        })
        .select('id')
        .single();
      if (insertErr) {
        console.warn('[AgriWatch Supabase] ensureChatThread failed:', insertErr.message);
        return null;
      }
      return inserted?.id ? String(inserted.id) : null;
    },

    async syncChatMessage(threadId: string, userId: string, message: ChatMessage) {
      if (!isUuid(threadId) || !isUuid(userId)) return;
      const { error } = await client
        .from('chat_messages')
        .insert(chatMessageToRow(message, threadId, userId));
      if (error) {
        console.warn('[AgriWatch Supabase] syncChatMessage failed:', error.message);
      }
    },
  };
}

