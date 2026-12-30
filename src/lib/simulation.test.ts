import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampSliderValue,
  computeColdPresetTemp,
  getNextSimulationStageIndex,
  getStageStatusLabel,
  SIMULATION_STAGES,
} from './simulation.ts';
import type { FarmThresholds } from '../types.ts';

const BROILER_THRESHOLDS: FarmThresholds = {
  minTempWarningC: 22,
  maxTempWarningC: 29,
  criticalTempC: 32.5,
  maxHumidityWarningPct: 70,
  lowActivitySensitivity: 'medium',
};

test('SIMULATION_STAGES defines the exact 4-stage cycle', () => {
  assert.equal(SIMULATION_STAGES.length, 4);
  assert.deepEqual(
    SIMULATION_STAGES.map((s) => ({
      id: s.id,
      temperature: s.temperature,
      humidity: s.humidity,
    })),
    [
      { id: 'normal', temperature: 26, humidity: 58 },
      { id: 'elevated', temperature: 30, humidity: 68 },
      { id: 'critical', temperature: 34.5, humidity: 74 },
      { id: 'recovery', temperature: 26, humidity: 58 },
    ]
  );
});

test('getNextSimulationStageIndex loops cleanly through 0..3', () => {
  assert.equal(getNextSimulationStageIndex(0), 1);
  assert.equal(getNextSimulationStageIndex(1), 2);
  assert.equal(getNextSimulationStageIndex(2), 3);
  assert.equal(getNextSimulationStageIndex(3), 0);
});

test('getStageStatusLabel evaluates each stage against configured farm thresholds', () => {
  assert.equal(getStageStatusLabel(SIMULATION_STAGES[0], BROILER_THRESHOLDS), 'normal');
  assert.equal(getStageStatusLabel(SIMULATION_STAGES[1], BROILER_THRESHOLDS), 'warning');
  assert.equal(getStageStatusLabel(SIMULATION_STAGES[2], BROILER_THRESHOLDS), 'critical');
  assert.equal(getStageStatusLabel(SIMULATION_STAGES[3], BROILER_THRESHOLDS), 'normal');

  // 30°C / 68% RH has THI 81.0 (Moderate Heat Stress >= 78), so THI physics still flags warning
  const warmerFarm: FarmThresholds = { ...BROILER_THRESHOLDS, maxTempWarningC: 31 };
  assert.equal(getStageStatusLabel(SIMULATION_STAGES[1], warmerFarm), 'warning');
  assert.equal(
    getStageStatusLabel(
      { ...SIMULATION_STAGES[1], temperature: 28, humidity: 50 },
      warmerFarm
    ),
    'normal'
  );
});

test('computeColdPresetTemp guarantees a value below active farm minimum threshold', () => {
  assert.equal(computeColdPresetTemp(22), 18);
  assert.equal(computeColdPresetTemp(20), 18);
  assert.equal(computeColdPresetTemp(16), 14);
  assert.equal(computeColdPresetTemp(11), 10);
});

test('clampSliderValue clamps out-of-range and non-finite inputs', () => {
  assert.equal(clampSliderValue(5, 10, 45), 10);
  assert.equal(clampSliderValue(50, 10, 45), 45);
  assert.equal(clampSliderValue(26.5, 10, 45), 26.5);
  assert.equal(clampSliderValue(Number.NaN, 10, 45), 10);
});
