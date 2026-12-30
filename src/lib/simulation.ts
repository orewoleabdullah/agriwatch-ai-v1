import type { FarmThresholds, ReadingStatus } from '../types';
import { classifyReadingStatus } from './rules';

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
