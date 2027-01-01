import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSampleDemoBundle,
  clampSliderValue,
  computeColdPresetTemp,
  DEMO_FARM_DEFAULTS,
  getNextSimulationStageIndex,
  getStageStatusLabel,
  SIMULATION_STAGES,
} from './simulation.ts';
import { formatAdvisorFailureMessage, isRetryableAdvisorError } from './api.ts';
import { ApiError } from './rateLimit.ts';
import type { Farm, FarmThresholds } from '../types.ts';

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

test('buildSampleDemoBundle produces SIMULATED readings and environmental-only alerts with zero fake vision data', () => {
  const demoFarm: Farm = {
    id: 'farm_demo_test',
    userId: 'user_demo_test',
    name: DEMO_FARM_DEFAULTS.farmName,
    location: DEMO_FARM_DEFAULTS.location,
    flockType: DEMO_FARM_DEFAULTS.flockType,
    flockSize: DEMO_FARM_DEFAULTS.flockSize,
    flockAgeDays: DEMO_FARM_DEFAULTS.flockAgeDays,
    thresholdMode: 'auto_age_curve',
    lightState: 'lights_on',
    thresholds: BROILER_THRESHOLDS,
    createdAt: '2026-01-01T00:00:00.000Z',
  };

  const bundle = buildSampleDemoBundle(demoFarm, demoFarm.userId, 1767225600000);
  assert.equal(bundle.readings.length, 6);
  assert.ok(bundle.readings.every((r) => r.source === 'simulation'));
  assert.equal('analysis' in bundle, false);
  assert.ok(bundle.alerts.length >= 1);
  assert.ok(bundle.alerts.every((a) => a.category === 'environmental'));
  assert.ok(bundle.alerts.every((a) => !a.sourceAnalysisId));
  assert.equal(bundle.alerts[0].readingSource, 'simulation');
  assert.match(bundle.alerts[0].cameraSaw ?? '', /Vision data pending/i);
});

test('isRetryableAdvisorError and formatAdvisorFailureMessage distinguish timeout, rate limit, network, and fatal errors', () => {
  const timeoutErr = new ApiError('raw timeout', 504, 'TIMEOUT');
  const rateLimitErr = new ApiError('raw 429', 429, 'RATE_LIMITED');
  const overloadedErr = new ApiError('raw 503', 503, 'UNAVAILABLE');
  const netErr = new ApiError('fetch failed', 0, 'NETWORK_ERROR');
  const keyInvalidErr = new ApiError('HTTP 400 (API_KEY_INVALID): bad key', 400, 'API_KEY_INVALID');
  const abortedErr = new ApiError('Request cancelled.', 499, 'ABORTED');

  assert.equal(isRetryableAdvisorError(timeoutErr), true);
  assert.equal(isRetryableAdvisorError(rateLimitErr), true);
  assert.equal(isRetryableAdvisorError(overloadedErr), true);
  assert.equal(isRetryableAdvisorError(netErr), false);
  assert.equal(isRetryableAdvisorError(keyInvalidErr), false);
  assert.equal(isRetryableAdvisorError(abortedErr), false);

  assert.match(formatAdvisorFailureMessage(timeoutErr, 20), /Timeout \(HTTP 504\).*20s/i);
  assert.match(formatAdvisorFailureMessage(rateLimitErr, 20), /Rate limit reached \(HTTP 429\)/i);
  assert.match(formatAdvisorFailureMessage(netErr, 20), /Network error/i);
  assert.match(formatAdvisorFailureMessage(overloadedErr, 20), /Service unavailable \(HTTP 503\)/i);
  assert.match(formatAdvisorFailureMessage(keyInvalidErr, 20), /API_KEY_INVALID/);
});

