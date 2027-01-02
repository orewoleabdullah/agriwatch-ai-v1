export type AppPage =
  | 'dashboard'
  | 'monitoring'
  | 'environment'
  | 'alerts'
  | 'assistant'
  | 'settings';

export type ActivityLevel = 'low' | 'moderate' | 'high';
export type FlockDensity = 'low' | 'moderate' | 'high' | 'very_dense';
export type OcclusionLevel = 'minimal' | 'moderate' | 'heavy';
export type CountReliability = 'high' | 'medium' | 'low';
export type AlertSeverity = 'info' | 'warning' | 'critical';
export type AlertStatus = 'active' | 'acknowledged' | 'resolved';
export type AlertCategory = 'environmental' | 'behavioural' | 'correlated' | 'hygiene' | 'sensor_fault';
export type ReadingStatus = 'normal' | 'warning' | 'critical' | 'fault';
export type ConfidenceLevel = 'high' | 'medium' | 'low';
export type DataSourceMode = 'gemini_vision' | 'gemini_live';
export type TelemetrySource = 'simulator' | 'manual' | 'csv_import' | 'hardware_mqtt';
export type SensorHealth = 'ok' | 'offline' | 'out_of_range' | 'frozen_flatline' | 'nan_invalid';
export type LightState = 'lights_on' | 'lights_off' | 'unknown';
export type ThresholdMode = 'auto_age_curve' | 'manual_override';
export type ThiCategory =
  | 'Cold Stress Risk'
  | 'Comfortable'
  | 'Mild Heat Stress'
  | 'Moderate Heat Stress'
  | 'Severe Heat Stress';

export interface CanonicalTelemetryReading {
  reading_id: string;
  farm_id: string;
  house_id: string;
  flock_age_days: number;
  source: TelemetrySource;
  temp_c: number | null;
  rh_pct: number | null;
  nh3_ppm?: number | null;
  light_state?: LightState;
  sensor_health: SensorHealth;
  timestamp: string;
}

export interface ImageQualityMetrics {
  meanBrightness: number; // 0-255
  edgeVariance: number;   // approximate Laplacian variance
  isDark: boolean;
  isBlurry: boolean;
  warning?: string;
}

export type AnalysisStatus =
  | 'idle'
  | 'extracting'
  | 'analyzing'
  | 'success'
  | 'rate_limited'
  | 'error';
export type ReadingSourceLabel =
  | 'Manual Entry'
  | 'CSV Import'
  | 'Simulated Stream'
  | 'Simulated'
  | 'Hardware MQTT';
export type ReadingSource =
  | 'csv_import'
  | 'json_import'
  | 'manual_entry'
  | 'replay_stream'
  | 'live_adjustment'
  | 'simulation'
  | 'hardware_mqtt';

export type BehaviorSignal =
  | 'huddling'
  | 'dispersed'
  | 'panting_or_wing_spreading'
  | 'reduced_movement'
  | 'normal_active';

export type BehaviorPattern =
  | 'normal_dispersed'
  | 'huddling_cluster'
  | 'corner_crowding'
  | 'heat_spread_panting'
  | 'reduced_activity'
  | 'mixed_unclear';

export type DroppingVisibility = 'clear' | 'partial' | 'insufficient';

export interface DroppingCheck {
  visibility: DroppingVisibility;
  anomaly_detected: boolean;
  visual_note: string;
}

export type StreamSourceKind = 'video_loop' | 'webcam' | 'image_upload';

export interface UploadedMediaMeta {
  mediaId?: string;
  name: string;
  sizeBytes: number;
  mimeType: string;
  kind: 'video' | 'image';
  durationSec?: number;
  width?: number;
  height?: number;
}

export interface DroppingAnomalyCheck {
  detected: boolean;
  note: string;
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: string;
  passwordHash: string;
  createdAt: string;
}

export interface FarmThresholds {
  minTempWarningC: number;
  maxTempWarningC: number;
  criticalTempC: number;
  maxHumidityWarningPct: number;
  lowActivitySensitivity: 'low' | 'medium' | 'high';
  alertCooldownMinutes?: number;
  recoveryDeadbandC?: number;
}

export type WhatsAppMinSeverity = 'Warning' | 'Critical';

export interface Farm {
  id: string;
  userId: string;
  name: string;
  location: string;
  flockType: 'Broiler' | 'Layer' | 'Pullet';
  flockSize: number;
  flockAgeDays: number;
  thresholdMode?: ThresholdMode;
  lightState?: LightState;
  thresholds: FarmThresholds;
  whatsappEnabled?: boolean;
  whatsappNumber?: string;
  whatsappMinSeverity?: WhatsAppMinSeverity;
  createdAt: string;
}

export interface SensorReading {
  id: string;
  farmId: string;
  userId: string;
  temperature: number | null;
  humidity: number | null;
  nh3Ppm?: number | null;
  thi?: number | null;
  thiCategory?: ThiCategory;
  lightState?: LightState;
  sensorHealth?: SensorHealth;
  faultReason?: string;
  flockAgeDays?: number;
  telemetrySource?: TelemetrySource;
  canonical?: CanonicalTelemetryReading;
  queuedOffline?: boolean;
  source: ReadingSource;
  status: ReadingStatus;
  timestamp: string;
  note?: string;
}

export interface BoundingDetection {
  box_2d: [number, number, number, number]; // [ymin, xmin, ymax, xmax] normalized 0-1000
  confidence: number;
  label?: 'chicken' | 'dropping_anomaly' | string;
  zone: 'left' | 'center' | 'right';
}

export interface ZoneCounts {
  left: number;
  center: number;
  right: number;
}

export interface ZoneDistribution {
  counts: ZoneCounts;
  percentages: ZoneCounts;
  dominantZone: 'left' | 'center' | 'right' | 'balanced';
  maxZonePct: number;
}

export interface AnalyzedFrame {
  frameIndex: number;
  timestampSec: number;
  label: string;
  imageSrc: string;
  total_detected_chickens: number;
  average_confidence: number;
  activity_level: ActivityLevel;
  behavior_pattern?: BehaviorPattern;
  huddling_detected?: boolean;
  behavior_signals: BehaviorSignal[];
  dropping_check?: DroppingCheck;
  dropping_anomaly_check: DroppingAnomalyCheck;
  distribution: ZoneDistribution;
  zone_counts?: ZoneCounts;
  detections: BoundingDetection[];
  observable_indicators: string[];
  flock_density?: FlockDensity;
  occlusion_level?: OcclusionLevel;
  count_reliability?: CountReliability;
  estimated_total_range?: string;
  estimated_min?: number;
  estimated_max?: number;
  raw_boxed_count?: number;
  vision_source?: string;
  count_uncertainty_note?: string;
  non_poultry_detected?: boolean;
  no_poultry_in_frame?: boolean;
  cluster_pass_active?: boolean;
  cluster_zones?: Array<'left' | 'center' | 'right'>;
  overlay_boxes_count?: number;
  deduped_removed_count?: number;
}

export interface VisionAnalysis {
  id: string;
  farmId: string;
  userId: string;
  cameraId?: string;
  captureMode?: 'live_cctv_snapshot' | 'manual_inspect' | 'uploaded_media';
  mediaId?: string;
  mediaName?: string;
  label: string;
  imageSrc: string;
  imagePath?: string;
  mediaType: 'image' | 'video_frame';
  total_detected_chickens: number;
  average_chicken_count?: number;
  frame_count?: number;
  frames?: AnalyzedFrame[];
  activity_level: ActivityLevel;
  behavior_pattern?: BehaviorPattern;
  huddling_detected?: boolean;
  behavior_signals: BehaviorSignal[];
  dropping_check?: DroppingCheck;
  dropping_anomaly_check: DroppingAnomalyCheck;
  distribution: ZoneDistribution;
  zone_counts?: ZoneCounts;
  average_confidence: number;
  observable_indicators: string[];
  detections: BoundingDetection[];
  source: DataSourceMode;
  timestamp: string;
  analysisStatus?: 'success' | 'unknown' | 'error';
  manualVerifiedCount?: number;
  manualVerificationNote?: string;
  manualVerifiedAt?: string;
  manualFlagged?: boolean;
  flock_density?: FlockDensity;
  occlusion_level?: OcclusionLevel;
  count_reliability?: CountReliability;
  estimated_total_range?: string;
  estimated_min?: number;
  estimated_max?: number;
  raw_boxed_count?: number;
  vision_source?: string;
  count_uncertainty_note?: string;
  non_poultry_detected?: boolean;
  no_poultry_in_frame?: boolean;
  cluster_pass_active?: boolean;
  cluster_zones?: Array<'left' | 'center' | 'right'>;
  overlay_boxes_count?: number;
  deduped_removed_count?: number;
  imageQuality?: ImageQualityMetrics;
}

export interface CorrelationInsight {
  farmId: string;
  timestamp: string;
  title: string;
  severity: 'normal' | 'info' | 'warning' | 'critical';
  confidenceLevel: ConfidenceLevel;
  fusionActive: boolean;
  missingInputs: Array<'vision' | 'sensor'>;
  readingSource?: ReadingSource;
  sensorHealth?: SensorHealth;
  thi?: number | null;
  thiCategory?: ThiCategory;
  flockAgeDays?: number;
  lightState?: LightState;
  cameraSaw: string;
  sensorsRead: string;
  recommendation: string;
  nonDiagnosticNote: string;
  sourceAnalysisId?: string;
  sourceReadingId?: string;
  countReliability?: CountReliability;
  estimatedTotalRange?: string;
  occlusionLevel?: OcclusionLevel;
  flockDensity?: FlockDensity;
  countUncertaintyNote?: string;
  nonPoultryDetected?: boolean;
  noPoultryInFrame?: boolean;
}

export interface AlertItem {
  id: string;
  farmId: string;
  userId: string;
  severity: AlertSeverity;
  category: AlertCategory;
  status: AlertStatus;
  confidenceLevel?: ConfidenceLevel;
  title: string;
  message: string;
  triggerValue: string;
  thresholdValue: string;
  cameraSaw?: string;
  sensorsRead?: string;
  combinedRecommendation?: string;
  sourceReadingId?: string;
  sourceAnalysisId?: string;
  flockAgeDays?: number;
  thi?: number | null;
  thiCategory?: ThiCategory;
  sensorHealth?: SensorHealth;
  readingSource?: ReadingSource;
  createdAt: string;
  acknowledgedAt?: string;
  resolvedAt?: string;
  resolutionNote?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  source?: DataSourceMode;
  safetyRefusal?: boolean;
  citations?: string[];
  error?: string;
}

export interface Conversation {
  id: string;
  farmId: string;
  userId: string;
  title: string;
  messages: ChatMessage[];
  updatedAt: string;
}

export interface ParsedReadingRow {
  timestamp: string;
  temperature: number;
  humidity: number;
}

export interface ParseResult {
  valid: ParsedReadingRow[];
  skipped: number;
  errors: string[];
}

export interface AppDatabase {
  users: User[];
  activeUserId: string | null;
  farms: Farm[];
  activeFarmByUser: Record<string, string>;
  sensorReadings: SensorReading[];
  analyses: VisionAnalysis[];
  alerts: AlertItem[];
  conversations: Conversation[];
  offlineQueue?: SensorReading[];
}
