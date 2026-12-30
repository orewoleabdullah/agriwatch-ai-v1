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
