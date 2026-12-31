import type {
  AlertItem,
  Farm,
  FarmThresholds,
  ReadingStatus,
  SensorReading,
  VisionAnalysis,
} from '../types';
import { buildCanonicalSensorReading } from './domainPhysics';
import { classifyReadingStatus, evaluateCorrelatedAlerts } from './rules';

export const DEMO_FARM_DEFAULTS = {
  userName: 'Demo Farm Manager',
  userEmail: 'demo@agriwatch-example.test',
  farmName: 'GreenField Demo Poultry Farm — Broiler House A',
  location: 'Plot 12, Demo Agricultural Zone',
  flockType: 'Broiler' as const,
  flockSize: 4000,
  flockAgeDays: 18,
} as const;

export function buildSampleDemoBundle(
  farm: Farm,
  userId: string,
  nowMs = Date.now()
): {
  readings: SensorReading[];
  analysis: VisionAnalysis;
  alerts: AlertItem[];
} {
  const samplePoints = [
    { offsetMin: -50, temp: 25.4, hum: 55, note: 'SIMULATED baseline comfort reading' },
    { offsetMin: -40, temp: 26.2, hum: 57, note: 'SIMULATED mid-morning drift' },
    { offsetMin: -30, temp: 27.6, hum: 61, note: 'SIMULATED warming trend' },
    { offsetMin: -20, temp: 29.1, hum: 65, note: 'SIMULATED upper comfort edge' },
    { offsetMin: -10, temp: 30.8, hum: 70, note: 'SIMULATED elevated heat & humidity' },
    { offsetMin: 0, temp: 32.4, hum: 74, note: 'SIMULATED active heat-stress sample reading' },
  ];

  const readings: SensorReading[] = [];
  for (let i = 0; i < samplePoints.length; i += 1) {
    const pt = samplePoints[i];
    const ts = new Date(nowMs + pt.offsetMin * 60_000).toISOString();
    readings.push(
      buildCanonicalSensorReading({
        id: `sr_demo_${nowMs}_${i}`,
        farm,
        userId,
        temperature: pt.temp,
        humidity: pt.hum,
        lightState: 'lights_on',
        source: 'simulation',
        timestamp: ts,
        note: pt.note,
        recentReadings: readings,
      })
    );
  }

  const latestReading = readings[readings.length - 1];
  const analysis: VisionAnalysis = {
    id: `va_demo_${nowMs}`,
    farmId: farm.id,
    userId,
    cameraId: 'CAM-01',
    label: 'SIMULATED Sample Observation (CAM-01)',
    imageSrc: '',
    mediaType: 'video_frame',
    captureMode: 'manual_inspect',
    analysisStatus: 'success',
    total_detected_chickens: 15,
    average_chicken_count: 15,
    average_confidence: 0.89,
    flock_density: 'moderate',
    occlusion_level: 'moderate',
    count_reliability: 'medium',
    estimated_total_range: '30-36',
    count_uncertainty_note:
      'SIMULATED demo observation illustrating sensor-fusion heat stress correlation without requiring a live camera upload.',
    non_poultry_detected: false,
    no_poultry_in_frame: false,
    activity_level: 'low',
    behavior_pattern: 'heat_spread_panting',
    huddling_detected: false,
    behavior_signals: ['panting_or_wing_spreading', 'dispersed', 'reduced_movement'],
    dropping_check: {
      visibility: 'partial',
      anomaly_detected: false,
      visual_note: 'SIMULATED sample — dry litter visible in sampled walkway.',
    },
    dropping_anomaly_check: {
      detected: false,
      note: 'SIMULATED sample — dry litter visible in sampled walkway.',
    },
    zone_counts: { left: 10, center: 12, right: 11 },
    distribution: {
      counts: { left: 10, center: 12, right: 11 },
      percentages: { left: 30, center: 37, right: 33 },
      dominantZone: 'balanced',
      maxZonePct: 37,
    },
    observable_indicators: [
      'SIMULATED: Birds spread evenly away from center brooder lane.',
      'SIMULATED: Open-wing posture noted alongside elevated THI reading.',
    ],
    detections: [],
    source: 'gemini_vision',
    timestamp: new Date(nowMs).toISOString(),
  };

  const alerts = evaluateCorrelatedAlerts(analysis, latestReading, farm, []);
  return { readings, analysis, alerts };
}

export type SimulationStageId = 'normal' | 'elevated' | 'critical' | 'recovery';

export interface SimulationStage {
  id: SimulationStageId;
  label: string;
  temperature: number;
  humidity: number;
  description: string;
}

export const SIMULATION_INTERVAL_OPTIONS = [5, 8, 15, 30] as const;
export type SimulationIntervalSec = (typeof SIMULATION_INTERVAL_OPTIONS)[number];

export const SIMULATION_STAGES: readonly SimulationStage[] = [
  {
    id: 'normal',
    label: 'Normal',
    temperature: 26,
    humidity: 58,
    description: 'Baseline comfort band',
  },
  {
    id: 'elevated',
    label: 'Elevated',
    temperature: 30,
    humidity: 68,
    description: 'Warm warning range',
  },
  {
    id: 'critical',
    label: 'Critical',
    temperature: 34.5,
    humidity: 74,
    description: 'Critical heat & humidity spike',
  },
  {
    id: 'recovery',
    label: 'Recovery',
    temperature: 26,
    humidity: 58,
    description: 'Return to comfort & alert resolution',
  },
] as const;

export const PRESENTER_PRESETS = {
  normal: { label: 'Normal', temperature: 26, humidity: 58 },
  heat: { label: 'Heat', temperature: 34.5, humidity: 74 },
  coldHumidity: 55,
} as const;

/**
 * Picks a Cold test preset guaranteed to sit below the active farm's cold threshold.
 * Uses 18°C whenever the farm's minimum warning threshold is above 18°C.
 */
export function computeColdPresetTemp(minTempWarningC: number): number {
  if (minTempWarningC > 18) return 18;
  return Math.max(10, Math.floor((minTempWarningC - 2) * 2) / 2);
}

export function getNextSimulationStageIndex(currentIndex: number): number {
  const len = SIMULATION_STAGES.length;
  const safe = Number.isFinite(currentIndex) && currentIndex >= 0 ? Math.floor(currentIndex) : 0;
  return (safe + 1) % len;
}

export function getStageStatusLabel(
  stage: SimulationStage,
  thresholds: FarmThresholds
): ReadingStatus {
  return classifyReadingStatus(stage.temperature, stage.humidity, thresholds);
}

export function clampSliderValue(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}
