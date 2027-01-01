import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ANALYSIS_IMAGE_MAX_WIDTH,
  ANALYSIS_IMAGE_QUALITY,
  computeContainedRect,
  computeEvenSampleTimestamps,
  computeResizedDimensions,
  dataUrlToBlob,
  DEFAULT_FRAME_MAX_WIDTH,
  DEFAULT_JPEG_QUALITY,
  formatFileSize,
  formatWebcamError,
  MAX_UPLOAD_BYTES,
  validateMediaFile,
} from './videoFrames.ts';
import { buildPersistableDatabase, createEmptyDatabase } from './storage.ts';
import type { VisionAnalysis } from '../types.ts';

test('validateMediaFile accepts supported videos and images up to 50MB', () => {
  assert.deepEqual(
    validateMediaFile({ name: 'coop.mp4', type: 'video/mp4', size: 1024 * 1024 }),
    { valid: true, kind: 'video', normalizedMime: 'video/mp4' }
  );
  assert.deepEqual(
    validateMediaFile({ name: 'coop.webm', type: 'video/webm', size: 2048 }),
    { valid: true, kind: 'video', normalizedMime: 'video/webm' }
  );
  assert.deepEqual(
    validateMediaFile({ name: 'coop.mov', type: '', size: 4096 }),
    { valid: true, kind: 'video', normalizedMime: 'video/quicktime' }
  );
  assert.deepEqual(
    validateMediaFile({ name: 'frame.jpg', type: 'image/jpeg', size: 512000 }),
    { valid: true, kind: 'image', normalizedMime: 'image/jpeg' }
  );
  assert.deepEqual(
    validateMediaFile({ name: 'frame.png', type: 'image/png', size: 512000 }),
    { valid: true, kind: 'image', normalizedMime: 'image/png' }
  );
  assert.deepEqual(
    validateMediaFile({ name: 'frame.webp', type: 'image/webp', size: 512000 }),
    { valid: true, kind: 'image', normalizedMime: 'image/webp' }
  );
});

test('validateMediaFile rejects empty, oversized (>50MB), and unsupported files', () => {
  const empty = validateMediaFile({ name: 'empty.mp4', type: 'video/mp4', size: 0 });
  assert.equal(empty.valid, false);

  const oversized = validateMediaFile({
    name: 'huge.mp4',
    type: 'video/mp4',
    size: MAX_UPLOAD_BYTES + 1,
  });
  assert.equal(oversized.valid, false);
  if (!oversized.valid) assert.match(oversized.error, /50 MB/);

  const badType = validateMediaFile({
    name: 'notes.pdf',
    type: 'application/pdf',
    size: 4096,
  });
  assert.equal(badType.valid, false);
  if (!badType.valid) assert.match(badType.error, /Unsupported file type/i);
});

test('computeEvenSampleTimestamps never divides by NaN or 0', () => {
  assert.deepEqual(computeEvenSampleTimestamps(NaN, 4), [0]);
  assert.deepEqual(computeEvenSampleTimestamps(0, 4), [0]);
  assert.deepEqual(computeEvenSampleTimestamps(-10, 4), [0]);
  assert.deepEqual(computeEvenSampleTimestamps(Infinity, 4), [0]);
  const normal = computeEvenSampleTimestamps(20, 4);
  assert.equal(normal.length, 4);
  assert.ok(normal.every((t) => Number.isFinite(t) && t >= 0 && t <= 20));
});

test('formatFileSize formats bytes, KB, and MB cleanly', () => {
  assert.equal(formatFileSize(0), '0 B');
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(2048), '2.0 KB');
  assert.equal(formatFileSize(2 * 1024 * 1024), '2.00 MB');
});

test('buildPersistableDatabase strips duplicate frames[].imageSrc and caps thumbnails', () => {
  const db = createEmptyDatabase();
  const makeEntry = (i: number): VisionAnalysis => ({
    id: `va_${i}`,
    farmId: 'farm_1',
    userId: 'user_1',
    label: `Snap ${i}`,
    imageSrc: `data:image/jpeg;base64,thumb_${i}`,
    mediaType: 'video_frame',
    total_detected_chickens: 5,
    activity_level: 'moderate',
    behavior_signals: ['normal_active'],
    dropping_anomaly_check: { detected: false, note: 'Clear' },
    distribution: {
      counts: { left: 2, center: 2, right: 1 },
      percentages: { left: 40, center: 40, right: 20 },
      dominantZone: 'balanced',
      maxZonePct: 40,
    },
    average_confidence: 0.9,
    observable_indicators: ['Balanced.'],
    detections: [],
    source: 'gemini_vision',
    timestamp: new Date(Date.now() - i * 60000).toISOString(),
    frames: [
      {
        frameIndex: 0,
        timestampSec: 1,
        label: 'Frame 1',
        imageSrc: `data:image/jpeg;base64,huge_dup_${i}`,
        total_detected_chickens: 5,
        average_confidence: 0.9,
        activity_level: 'moderate',
        behavior_signals: ['normal_active'],
        dropping_anomaly_check: { detected: false, note: 'Clear' },
        distribution: {
          counts: { left: 2, center: 2, right: 1 },
          percentages: { left: 40, center: 40, right: 20 },
          dominantZone: 'balanced',
          maxZonePct: 40,
        },
        detections: [],
        observable_indicators: ['Balanced.'],
      },
    ],
  });

  db.analyses = Array.from({ length: 30 }, (_, i) => makeEntry(i));
  const compact = buildPersistableDatabase(db, 2);

  assert.equal(compact.analyses.length, 25);
  assert.equal(compact.analyses[0].imageSrc, 'data:image/jpeg;base64,thumb_0');
  assert.equal(compact.analyses[1].imageSrc, 'data:image/jpeg;base64,thumb_1');
  assert.equal(compact.analyses[2].imageSrc, '');
  assert.equal(compact.analyses[0].frames?.[0].imageSrc, '');
  assert.equal(compact.analyses[1].frames?.[0].imageSrc, '');
});

test('computeContainedRect centers letterboxed square/portrait images inside 16:9 canvas', () => {
  const sq = computeContainedRect(960, 540, 800, 800);
  assert.equal(sq.height, 540);
  assert.equal(sq.width, 540);
  assert.equal(sq.x, 210);
  assert.equal(sq.y, 0);

  const exact = computeContainedRect(960, 540, 1280, 720);
  assert.deepEqual(exact, { x: 0, y: 0, width: 960, height: 540 });
});

test('formatWebcamError classifies expected permission/device rejections and preserves unexpected errors', () => {
  const deniedByName = formatWebcamError(
    Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' })
  );
  assert.equal(deniedByName.isExpectedRejection, true);
  assert.match(deniedByName.message, /Upload Media/i);
  assert.match(deniedByName.message, /denied/i);

  const deniedByText = formatWebcamError(new Error('Permission denied'));
  assert.equal(deniedByText.isExpectedRejection, true);

  const missingCam = formatWebcamError(
    Object.assign(new Error('Requested device not found'), { name: 'NotFoundError' })
  );
  assert.equal(missingCam.isExpectedRejection, true);
  assert.match(missingCam.message, /No camera was detected/i);

  const inUse = formatWebcamError(
    Object.assign(new Error('Could not start video source'), { name: 'NotReadableError' })
  );
  assert.equal(inUse.isExpectedRejection, true);
  assert.match(inUse.message, /already in use/i);

  const unexpected = formatWebcamError(new Error('Driver crash'));
  assert.equal(unexpected.isExpectedRejection, false);
  assert.match(unexpected.message, /Driver crash/);
});

test('computeResizedDimensions caps still images at 1024px (0.82) and live-stream frames at 800px (0.75)', () => {
  assert.equal(ANALYSIS_IMAGE_MAX_WIDTH, 1024);
  assert.equal(ANALYSIS_IMAGE_QUALITY, 0.82);
  assert.equal(DEFAULT_FRAME_MAX_WIDTH, 800);
  assert.equal(DEFAULT_JPEG_QUALITY, 0.75);
  assert.deepEqual(computeResizedDimensions(1920, 1080), { width: 1024, height: 576 });
  assert.deepEqual(computeResizedDimensions(1080, 1920), { width: 576, height: 1024 });
  assert.deepEqual(computeResizedDimensions(1920, 1080, DEFAULT_FRAME_MAX_WIDTH), { width: 800, height: 450 });
  assert.deepEqual(computeResizedDimensions(500, 400), { width: 500, height: 400 });

  const blob = dataUrlToBlob('data:image/jpeg;base64,/9j/4AAQ');
  assert.equal(blob.type, 'image/jpeg');
  assert.ok(blob.size > 0);
  assert.throws(() => dataUrlToBlob('not-a-data-url'), /Invalid image data URL/i);
});


