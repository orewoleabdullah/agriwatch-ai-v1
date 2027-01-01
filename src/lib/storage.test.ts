import assert from 'node:assert/strict';
import test from 'node:test';
import {
  alertRowToAlert,
  alertToAlertRow,
  analysisToVisionScanRow,
  farmToHouseRow,
  houseRowToFarm,
  readingToSensorRow,
  resolveStorageBackendMode,
  sensorRowToReading,
  storageModeLabel,
} from './storage.ts';
import type { AlertItem, Farm, SensorReading, VisionAnalysis } from '../types.ts';

const USER_UUID = '11111111-1111-4111-8111-111111111111';
const HOUSE_UUID = '22222222-2222-4222-8222-222222222222';
const SCAN_UUID = '33333333-3333-4333-8333-333333333333';
const READING_UUID = '44444444-4444-4444-8444-444444444444';
const ALERT_UUID = '55555555-5555-4555-8555-555555555555';

test('resolveStorageBackendMode switches cleanly between Supabase Sync and Local Demo Mode', () => {
  assert.equal(resolveStorageBackendMode(true, true), 'supabase');
  assert.equal(resolveStorageBackendMode(true, false), 'local_demo');
  assert.equal(resolveStorageBackendMode(false, true), 'local_demo');
  assert.equal(resolveStorageBackendMode(false, false), 'local_demo');

  assert.equal(storageModeLabel('supabase'), 'Supabase Sync');
  assert.equal(storageModeLabel('local_demo'), 'Local Demo Mode');
});

test('analysisToVisionScanRow strips base64 imageSrc and accepts only validated Storage image_path', () => {
  const analysis: VisionAnalysis = {
    id: SCAN_UUID,
    farmId: HOUSE_UUID,
    userId: USER_UUID,
    label: 'CAM-01 Frame',
    imageSrc: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ',
    imagePath: 'data:image/jpeg;base64,BAD_SHOULD_BE_DROPPED',
    mediaType: 'image',
    total_detected_chickens: 12,
    activity_level: 'moderate',
    behavior_signals: ['normal_active'],
    dropping_anomaly_check: { detected: false, note: 'Dry litter' },
    distribution: {
      counts: { left: 4, center: 4, right: 4 },
      percentages: { left: 33, center: 34, right: 33 },
      dominantZone: 'balanced',
      maxZonePct: 34,
    },
    average_confidence: 0.91,
    observable_indicators: ['Balanced spacing.'],
    detections: [],
    frames: [
      {
        frameIndex: 0,
        timestampSec: 0,
        label: 'F1',
        imageSrc: 'data:image/jpeg;base64,DUP_FRAME_BASE64',
        total_detected_chickens: 12,
        average_confidence: 0.91,
        activity_level: 'moderate',
        behavior_signals: ['normal_active'],
        dropping_anomaly_check: { detected: false, note: 'Dry litter' },
        distribution: {
          counts: { left: 4, center: 4, right: 4 },
          percentages: { left: 33, center: 34, right: 33 },
          dominantZone: 'balanced',
          maxZonePct: 34,
        },
        detections: [],
        observable_indicators: [],
      },
    ],
    source: 'gemini_vision',
    timestamp: '2026-06-01T12:00:00.000Z',
  };

  const droppedBadPath = analysisToVisionScanRow(analysis);
  assert.equal(droppedBadPath.image_path, null);
  assert.equal('imageSrc' in droppedBadPath, false);
  assert.equal('imageSrc' in (droppedBadPath.frames_metadata?.[0] ?? {}), false);

  const validPath = `${USER_UUID}/${HOUSE_UUID}/${SCAN_UUID}.jpg`;
  const withValidPath = analysisToVisionScanRow(analysis, validPath);
  assert.equal(withValidPath.image_path, validPath);
});

test('house, sensor_reading, and alert row mappers round-trip cleanly including info severity', () => {
  const farm: Farm = {
    id: HOUSE_UUID,
    userId: USER_UUID,
    name: 'GreenField Demo Poultry Farm — Broiler House A',
    location: 'Plot 12, Demo Agricultural Zone',
    flockType: 'Broiler',
    flockSize: 4000,
    flockAgeDays: 14,
    thresholdMode: 'auto_age_curve',
    lightState: 'lights_on',
    thresholds: {
      minTempWarningC: 22,
      maxTempWarningC: 29,
      criticalTempC: 32.5,
      maxHumidityWarningPct: 70,
      lowActivitySensitivity: 'medium',
      alertCooldownMinutes: 5,
      recoveryDeadbandC: 1,
    },
    whatsappEnabled: false,
    whatsappNumber: '',
    whatsappMinSeverity: 'Critical',
    createdAt: '2026-06-01T00:00:00.000Z',
  };
  assert.deepEqual(houseRowToFarm({ ...farmToHouseRow(farm, true), id: HOUSE_UUID }), farm);

  const reading: SensorReading = {
    id: READING_UUID,
    farmId: HOUSE_UUID,
    userId: USER_UUID,
    temperature: 25.4,
    humidity: 58,
    source: 'simulation',
    status: 'normal',
    sensorHealth: 'ok',
    lightState: 'lights_on',
    timestamp: '2026-06-01T12:00:00.000Z',
  };
  const roundTrippedReading = sensorRowToReading({ ...readingToSensorRow(reading), id: READING_UUID });
  assert.equal(roundTrippedReading.temperature, 25.4);
  assert.equal(roundTrippedReading.source, 'simulation');

  const alert: AlertItem = {
    id: ALERT_UUID,
    farmId: HOUSE_UUID,
    userId: USER_UUID,
    severity: 'info',
    category: 'behavioural',
    status: 'active',
    confidenceLevel: 'low',
    title: 'Uneven Distribution',
    message: 'Check feeders and lighting.',
    triggerValue: '20 birds',
    thresholdValue: 'Camera Observation Check',
    sourceAnalysisId: SCAN_UUID,
    sourceReadingId: READING_UUID,
    createdAt: '2026-06-01T12:00:00.000Z',
  };
  const alertRow = alertToAlertRow(alert);
  assert.equal(alertRow.severity, 'info');
  assert.equal(alertRow.source_analysis_id, SCAN_UUID);
  const roundTrippedAlert = alertRowToAlert({ ...alertRow, id: ALERT_UUID });
  assert.equal(roundTrippedAlert.title, 'Uneven Distribution');
  assert.equal(roundTrippedAlert.severity, 'info');
});
