import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatFarmerBirdsSummary,
  formatVisionForFarmer,
  getFarmerStatusSummary,
  plainSourceLabel,
  simplifyAlertForFarmer,
} from './farmerCopy';
import type { AlertItem, Farm, SensorReading, VisionAnalysis } from '../types';

const baseFarm: Farm = {
  id: 'farm_1',
  userId: 'u_1',
  name: 'House A',
  location: 'Ibadan',
  flockType: 'Broiler',
  flockSize: 500,
  flockAgeDays: 14,
  thresholdMode: 'manual_override',
  lightState: 'lights_on',
  thresholds: {
    minTempWarningC: 26,
    maxTempWarningC: 29,
    criticalTempC: 32,
    maxHumidityWarningPct: 70,
    lowActivitySensitivity: 'medium',
  },
  createdAt: '2027-01-01T00:00:00.000Z',
};

function makeReading(overrides: Partial<SensorReading> = {}): SensorReading {
  return {
    id: 'sr_1',
    farmId: 'farm_1',
    userId: 'u_1',
    temperature: 27.5,
    humidity: 60,
    thi: 75.5,
    source: 'manual_entry',
    status: 'normal',
    sensorHealth: 'ok',
    timestamp: '2027-01-01T10:00:00.000Z',
    ...overrides,
  };
}

test('getFarmerStatusSummary returns plain All Good / Getting Too Hot / Too Hot / Too Cold / Check Thermometer states', () => {
  const empty = getFarmerStatusSummary(undefined, baseFarm);
  assert.equal(empty.tone, 'empty');
  assert.equal(empty.headline, 'Birds are okay');
  assert.equal(empty.hasValidReading, false);

  const ok = getFarmerStatusSummary(makeReading({ temperature: 27, humidity: 60, thi: 75 }), baseFarm);
  assert.equal(ok.tone, 'ok');
  assert.equal(ok.badgeLabel, 'All Good');
  assert.equal(ok.heatText, '27°C');
  assert.equal(ok.humidityText, '60%');

  const warm = getFarmerStatusSummary(makeReading({ temperature: 30.5, humidity: 65, thi: 80.5 }), baseFarm);
  assert.equal(warm.tone, 'warning');
  assert.equal(warm.headline, 'Getting too hot');
  assert.equal(warm.badgeLabel, 'Getting Too Hot');

  const hot = getFarmerStatusSummary(makeReading({ temperature: 35, humidity: 75, thi: 89 }), baseFarm);
  assert.equal(hot.tone, 'critical');
  assert.equal(hot.headline, 'Check birds now');
  assert.equal(hot.badgeLabel, 'Too Hot — Act Now');

  const cold = getFarmerStatusSummary(makeReading({ temperature: 21, humidity: 55, thi: 67 }), baseFarm);
  assert.equal(cold.tone, 'cold');
  assert.equal(cold.headline, 'Too cold');

  const fault = getFarmerStatusSummary(
    makeReading({ temperature: Number.NaN, humidity: -10, sensorHealth: 'nan_invalid' }),
    baseFarm
  );
  assert.equal(fault.tone, 'fault');
  assert.equal(fault.headline, 'Check thermometer');
  assert.equal(fault.hasValidReading, false);
});

test('formatFarmerBirdsSummary gives honest empty state and plain range/hiding notes with no jargon', () => {
  const empty = formatFarmerBirdsSummary(undefined);
  assert.equal(empty.hasScan, false);
  assert.equal(empty.headline, 'No photo yet — snap a photo to count');

  const baseAnalysis: VisionAnalysis = {
    id: 'va_1',
    farmId: 'farm_1',
    userId: 'u_1',
    label: 'Morning Photo',
    imageSrc: '',
    mediaType: 'image',
    total_detected_chickens: 15,
    activity_level: 'moderate',
    behavior_signals: ['normal_active'],
    dropping_anomaly_check: { detected: false, note: '' },
    distribution: {
      counts: { left: 5, center: 5, right: 5 },
      percentages: { left: 33, center: 34, right: 33 },
      dominantZone: 'balanced',
      maxZonePct: 34,
    },
    average_confidence: 0.85,
    observable_indicators: [],
    detections: [],
    source: 'gemini_live',
    timestamp: '2027-01-01T10:00:00.000Z',
    count_reliability: 'low',
    occlusion_level: 'heavy',
    estimated_total_range: '35–42',
  };

  const occluded = formatFarmerBirdsSummary(baseAnalysis);
  assert.equal(occluded.hasScan, true);
  assert.equal(occluded.headline, 'Around 35–42 birds seen');
  assert.equal(occluded.showHidingNote, true);
  assert.equal(occluded.detail, 'Some birds may be hiding.');
  assert.equal(occluded.detail.toLowerCase().includes('occlusion'), false);

  const emptyFrame = formatFarmerBirdsSummary({ ...baseAnalysis, no_poultry_in_frame: true });
  assert.equal(emptyFrame.headline, 'No birds seen');
});

test('simplifyAlertForFarmer converts technical alerts to calm everyday action cards', () => {
  const baseAlert: AlertItem = {
    id: 'al_1',
    farmId: 'farm_1',
    userId: 'u_1',
    severity: 'critical',
    category: 'environmental',
    status: 'active',
    title: 'Severe Heat Stress Risk',
    message: 'THI exceeded 84.0',
    triggerValue: 'THI 86.2',
    thresholdValue: '84.0',
    createdAt: '2027-01-01T10:00:00.000Z',
  };

  const hot = simplifyAlertForFarmer(baseAlert);
  assert.equal(hot.badgeLabel, 'Too Hot — Act Now');
  assert.equal(hot.headline, 'Open curtains & check water');
  assert.equal(hot.shortReason.includes('THI'), false);

  const fault = simplifyAlertForFarmer({
    ...baseAlert,
    category: 'sensor_fault',
    severity: 'warning',
    title: 'Sensor Offline / Out of Range',
  });
  assert.equal(fault.badgeLabel, 'Check Thermometer');

  const cold = simplifyAlertForFarmer({
    ...baseAlert,
    severity: 'warning',
    title: 'Cold Stress Risk',
    message: 'Check brooder heater',
  });
  assert.equal(cold.badgeLabel, 'Too Cold');
});

test('plainSourceLabel maps sources to short honest tags', () => {
  assert.equal(plainSourceLabel(undefined), 'NO DATA');
  assert.equal(plainSourceLabel('simulation'), 'SIMULATED');
  assert.equal(plainSourceLabel('manual_entry'), 'MANUAL');
  assert.equal(plainSourceLabel('hardware_mqtt'), 'HARDWARE');
  assert.equal(plainSourceLabel('csv_import'), 'UPLOADED');
});

test('formatVisionForFarmer never mutates raw VisionAnalysis and formats clean counts', () => {
  const raw: VisionAnalysis = Object.freeze<VisionAnalysis>({
    id: 'va_freeze',
    farmId: 'farm_1',
    userId: 'u_1',
    label: 'Afternoon Photo',
    imageSrc: '',
    mediaType: 'image',
    total_detected_chickens: 11,
    activity_level: 'moderate',
    behavior_signals: ['normal_active'],
    dropping_anomaly_check: { detected: false, note: '' },
    distribution: {
      counts: { left: 4, center: 4, right: 3 },
      percentages: { left: 36, center: 36, right: 28 },
      dominantZone: 'balanced',
      maxZonePct: 36,
    },
    average_confidence: 0.91,
    observable_indicators: ['Birds evenly spread.'],
    detections: [],
    source: 'gemini_vision',
    timestamp: '2027-01-01T14:00:00.000Z',
    count_reliability: 'high',
    occlusion_level: 'minimal',
    estimated_total_range: '11',
  });

  const clearSummary = formatVisionForFarmer(raw);
  assert.equal(clearSummary.headline, '11 birds seen');
  assert.equal(clearSummary.showHidingNote, false);
  assert.equal(clearSummary.droppingNote, 'No unusual droppings clearly seen.');

  const clearSixWithBadRange = formatVisionForFarmer({
    ...raw,
    total_detected_chickens: 6,
    raw_boxed_count: 6,
    occlusion_level: 'minimal',
    count_reliability: 'high',
    estimated_total_range: '22–26',
  });
  assert.equal(clearSixWithBadRange.headline, '6 birds seen');
  assert.equal(clearSixWithBadRange.estimatedMin, 6);
  assert.equal(clearSixWithBadRange.estimatedMax, 6);
  assert.equal(clearSixWithBadRange.showHidingNote, false);
  assert.equal(clearSixWithBadRange.detail, 'Most birds in this photo are clearly visible.');

  const moderateSix = formatVisionForFarmer({
    ...raw,
    total_detected_chickens: 6,
    raw_boxed_count: 6,
    occlusion_level: 'moderate',
    count_reliability: 'medium',
    estimated_total_range: '22–26',
  });
  assert.equal(moderateSix.headline, '6 birds seen');
  assert.equal(moderateSix.showHidingNote, false);

  const heavySixCapped = formatVisionForFarmer({
    ...raw,
    total_detected_chickens: 6,
    raw_boxed_count: 6,
    occlusion_level: 'heavy',
    count_reliability: 'low',
    estimated_total_range: '22–26',
    dropping_check: { visibility: 'clear', anomaly_detected: true, visual_note: 'Wet dark patch.' },
  });
  assert.equal(heavySixCapped.showHidingNote, true);
  assert.ok(heavySixCapped.estimatedMax <= 10, `expected <= 10, got ${heavySixCapped.estimatedMax}`);
  assert.match(heavySixCapped.droppingNote ?? '', /Unusual droppings/);

  const clusteredScene = formatVisionForFarmer({
    ...raw,
    total_detected_chickens: 14,
    raw_boxed_count: 14,
    occlusion_level: 'moderate',
    count_reliability: 'medium',
    cluster_pass_active: true,
    huddling_detected: true,
    estimated_total_range: '14–17',
    estimated_min: 14,
    estimated_max: 17,
  });
  assert.equal(clusteredScene.headline, '14–17 birds seen');
  assert.equal(clusteredScene.detail, 'A few birds are clustered together.');
  assert.equal(clusteredScene.showHidingNote, false);
});



