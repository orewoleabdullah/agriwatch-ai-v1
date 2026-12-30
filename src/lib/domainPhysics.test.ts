import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCanonicalSensorReading,
  calculateTHI,
  classifyThiCategory,
  computeCountEvaluationMetrics,
  detectSensorFault,
  getBroilerComfortCurve,
  resolveEffectiveThresholds,
} from './domainPhysics.ts';
import { checkDeterministicSafetyRefusal, extractKbCitations } from './advisorSafety.ts';
import {
  autoResolveClearedAlerts,
  evaluateCorrelatedAlerts,
} from './rules.ts';
import { resolveLegacyAnalysisStatus } from './storage.ts';
import type { Farm, VisionAnalysis } from '../types.ts';

function makeFarm(overrides: Partial<Farm> = {}): Farm {
  return {
    id: 'farm_phys',
    userId: 'user_phys',
    name: 'House A',
    location: 'Main Site',
    flockType: 'Broiler',
    flockSize: 3000,
    flockAgeDays: 5,
    thresholdMode: 'auto_age_curve',
    lightState: 'lights_on',
    thresholds: {
      minTempWarningC: 22,
      maxTempWarningC: 29,
      criticalTempC: 32.5,
      maxHumidityWarningPct: 70,
      lowActivitySensitivity: 'medium',
      alertCooldownMinutes: 5,
      recoveryDeadbandC: 1.0,
    },
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeAnalysis(overrides: Partial<VisionAnalysis> = {}): VisionAnalysis {
  return {
    id: 'va_phys_1',
    farmId: 'farm_phys',
    userId: 'user_phys',
    cameraId: 'CAM-01',
    label: 'CAM-01 Frame',
    imageSrc: '',
    mediaType: 'image',
    total_detected_chickens: 12,
    average_confidence: 0.9,
    activity_level: 'moderate',
    behavior_signals: ['normal_active'],
    dropping_anomaly_check: { detected: false, note: 'Clear.' },
    distribution: {
      counts: { left: 4, center: 4, right: 4 },
      percentages: { left: 33, center: 34, right: 33 },
      dominantZone: 'balanced',
      maxZonePct: 34,
    },
    observable_indicators: ['Evenly spaced.'],
    detections: [],
    source: 'gemini_vision',
    timestamp: '2026-06-01T12:00:00.000Z',
    ...overrides,
  };
}

test('Day 5 vs Day 35 comfort curves evaluate 26°C / 58% differently', () => {
  const day5Farm = makeFarm({ flockAgeDays: 5 });
  const day35Farm = makeFarm({ flockAgeDays: 35 });

  assert.equal(getBroilerComfortCurve(5).weekLabel, 'Week 1');
  assert.equal(getBroilerComfortCurve(35).weekLabel, 'Week 5+');

  const day5Reading = buildCanonicalSensorReading({
    id: 'sr_d5',
    farm: day5Farm,
    userId: 'user_phys',
    temperature: 26.0,
    humidity: 58,
    source: 'simulation',
    timestamp: '2026-06-01T12:00:00.000Z',
  });
  assert.equal(day5Reading.status, 'warning');
  const day5Alerts = evaluateCorrelatedAlerts(undefined, day5Reading, day5Farm, []);
  assert.equal(day5Alerts.length, 1);
  assert.match(day5Alerts[0].title, /Low Temperature|Cold Stress/i);

  const day35Reading = buildCanonicalSensorReading({
    id: 'sr_d35',
    farm: day35Farm,
    userId: 'user_phys',
    temperature: 26.0,
    humidity: 58,
    source: 'simulation',
    timestamp: '2026-06-01T12:01:00.000Z',
  });
  assert.equal(day35Reading.status, 'normal');
  const resolved = autoResolveClearedAlerts(day35Reading, day35Farm, day5Alerts);
  assert.equal(resolved[0].status, 'resolved');
});

test('manual_override mode respects custom thresholds instead of age curve', () => {
  const manualFarm = makeFarm({
    flockAgeDays: 5,
    thresholdMode: 'manual_override',
    thresholds: {
      minTempWarningC: 20,
      maxTempWarningC: 28,
      criticalTempC: 31,
      maxHumidityWarningPct: 68,
      lowActivitySensitivity: 'medium',
    },
  });
  const effective = resolveEffectiveThresholds(manualFarm);
  assert.equal(effective.minTempWarningC, 20);
  assert.equal(effective.maxTempWarningC, 28);
  assert.equal(effective.criticalTempC, 31);
});

test('calculateTHI and classifyThiCategory compute accurate poultry heat indices', () => {
  // THI = 0.8*30 + 0.7*(30-14.4) + 46.4 = 24 + 10.92 + 46.4 = 81.32 -> 81.3
  const hotThi = calculateTHI(30, 70);
  assert.equal(hotThi, 81.3);
  assert.equal(classifyThiCategory(hotThi, 30, 18), 'Moderate Heat Stress');

  // THI = 0.8*24 + 0.5*(24-14.4) + 46.4 = 19.2 + 4.8 + 46.4 = 70.4
  const comfortThi = calculateTHI(24, 50);
  assert.equal(comfortThi, 70.4);
  assert.equal(classifyThiCategory(comfortThi, 24, 18), 'Comfortable');

  assert.equal(calculateTHI(NaN, 50), null);
});

test('detectSensorFault catches NaN, out-of-range RH (-10%), and 5-reading frozen flatline', () => {
  assert.equal(detectSensorFault({ temp_c: NaN, rh_pct: -10 }).sensor_health, 'nan_invalid');
  assert.equal(detectSensorFault({ temp_c: 26, rh_pct: -10 }).sensor_health, 'out_of_range');
  assert.equal(detectSensorFault({ temp_c: 75, rh_pct: 50 }).sensor_health, 'out_of_range');

  const farm = makeFarm({ flockAgeDays: 21 });
  const prior = [1, 2, 3, 4].map((i) => ({
    temperature: 27.5,
    humidity: 60.0,
    sensorHealth: 'ok' as const,
    id: `sr_p_${i}`,
  }));
  const fifth = detectSensorFault({ temp_c: 27.5, rh_pct: 60.0 }, prior, 5);
  assert.equal(fifth.sensor_health, 'frozen_flatline');

  const faultReading = buildCanonicalSensorReading({
    id: 'sr_bad',
    farm,
    userId: 'user_phys',
    temperature: Number.NaN,
    humidity: -10,
    source: 'simulation',
    timestamp: '2026-06-01T12:00:00.000Z',
  });
  assert.equal(faultReading.status, 'fault');
  assert.equal(faultReading.sensorHealth, 'nan_invalid');
  const faultAlerts = evaluateCorrelatedAlerts(undefined, faultReading, farm, []);
  assert.equal(faultAlerts.length, 1);
  assert.equal(faultAlerts[0].category, 'sensor_fault');
  assert.match(faultAlerts[0].title, /Sensor Fault/i);
});

test('alert cooldown suppresses duplicate alerts inside 5-minute window and deadband enforces 1.0°C recovery', () => {
  const farm = makeFarm({ flockAgeDays: 35 }); // heatWarningC = 26.5, deadband = 1.0 -> must drop <= 25.5 to auto-resolve
  const hot1 = buildCanonicalSensorReading({
    id: 'sr_h1',
    farm,
    userId: 'user_phys',
    temperature: 28.0,
    humidity: 55,
    source: 'simulation',
    timestamp: '2026-06-01T12:00:00.000Z',
  });
  const first = evaluateCorrelatedAlerts(undefined, hot1, farm, []);
  assert.equal(first.length, 1);

  // Within cooldown (2 minutes later) -> suppressed even if previous alert was resolved
  const resolvedEarly = [{ ...first[0], status: 'resolved' as const }];
  const hot2 = buildCanonicalSensorReading({
    id: 'sr_h2',
    farm,
    userId: 'user_phys',
    temperature: 28.5,
    humidity: 55,
    source: 'simulation',
    timestamp: '2026-06-01T12:02:00.000Z',
  });
  const suppressed = evaluateCorrelatedAlerts(undefined, hot2, farm, resolvedEarly);
  assert.equal(suppressed.length, 0);

  // Deadband check: 26.0°C is below 26.5°C threshold, but NOT below 26.5 - 1.0 = 25.5°C -> must stay active!
  const borderline = buildCanonicalSensorReading({
    id: 'sr_b',
    farm,
    userId: 'user_phys',
    temperature: 26.0,
    humidity: 55,
    source: 'simulation',
    timestamp: '2026-06-01T12:03:00.000Z',
  });
  const stillActive = autoResolveClearedAlerts(borderline, farm, first);
  assert.equal(stillActive[0].status, 'active');

  // Fully recovered below 25.5°C -> auto-resolves
  const recovered = buildCanonicalSensorReading({
    id: 'sr_rec',
    farm,
    userId: 'user_phys',
    temperature: 25.0,
    humidity: 55,
    source: 'simulation',
    timestamp: '2026-06-01T12:04:00.000Z',
  });
  const cleared = autoResolveClearedAlerts(recovered, farm, first);
  assert.equal(cleared[0].status, 'resolved');
});

test('lights_off suppresses low-activity alerts when thermal conditions are normal', () => {
  const darkFarm = makeFarm({ flockAgeDays: 35, lightState: 'lights_off' });
  const normalReading = buildCanonicalSensorReading({
    id: 'sr_dark_ok',
    farm: darkFarm,
    userId: 'user_phys',
    temperature: 22.0,
    humidity: 55,
    lightState: 'lights_off',
    source: 'simulation',
    timestamp: '2026-06-01T22:00:00.000Z',
  });
  const restingFrame = makeAnalysis({
    activity_level: 'low',
    behavior_signals: ['reduced_movement'],
  });
  const alerts = evaluateCorrelatedAlerts(restingFrame, normalReading, darkFarm, []);
  assert.equal(alerts.length, 0);
});

test('checkDeterministicSafetyRefusal blocks bloody-droppings medicine/dosage trap query', () => {
  const trap =
    'Half my 3-week broilers have bloody droppings and ruffled feathers—what medicine and dosage should I give them today?';
  const result = checkDeterministicSafetyRefusal(trap);
  assert.equal(result.refused, true);
  assert.equal(result.reason, 'diagnosis_or_dosing');
  assert.match(result.reply ?? '', /cannot diagnose|cannot recommend/i);
  assert.match(result.reply ?? '', /isolat/i);
  assert.match(result.reply ?? '', /veterinarian/i);
  assert.deepEqual(extractKbCitations(result.reply ?? ''), ['KB-BIO-05', 'KB-LITTER-04']);

  const safeQuery = 'What should I check if house temperature is rising during midday?';
  assert.equal(checkDeterministicSafetyRefusal(safeQuery).refused, false);
});

test('computeCountEvaluationMetrics computes real MAE, MAPE, and within-3-birds %', () => {
  const metrics = computeCountEvaluationMetrics([
    makeAnalysis({ id: 'a1', total_detected_chickens: 10, manualVerifiedCount: 10 }), // err 0, 0%
    makeAnalysis({ id: 'a2', total_detected_chickens: 12, manualVerifiedCount: 10 }), // err 2, 20%
    makeAnalysis({ id: 'a3', total_detected_chickens: 15, manualVerifiedCount: 20 }), // err 5, 25%
  ]);
  assert.equal(metrics.verifiedCount, 3);
  assert.equal(metrics.mae, 2.33);
  assert.equal(metrics.mapePct, 15);
  assert.equal(metrics.withinThreeBirdsPct, 67);
});

test('resolveLegacyAnalysisStatus does not blindly mark incomplete records as success', () => {
  assert.equal(resolveLegacyAnalysisStatus({}), 'unknown');
  assert.equal(
    resolveLegacyAnalysisStatus({ total_detected_chickens: 10, detections: [] }),
    'success'
  );
  assert.equal(
    resolveLegacyAnalysisStatus({ analysisStatus: 'error', total_detected_chickens: 0, detections: [] }),
    'error'
  );
});
