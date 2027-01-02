import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeBoxIoU,
  deduplicateDetectionsByIoU,
  detectTightClusterZones,
  extractSseEvents,
  groundVisionFrameCount,
  mergeClusterPassDetections,
  parseVisionInteractionJson,
  resolveAllowedImageMime,
  VisionLruCache,
} from './visionCache.ts';
import { ApiError } from './rateLimit.ts';

test('VisionLruCache returns cached entries, refreshes recency, and evicts oldest past maxEntries', () => {
  const cache = new VisionLruCache<string>(3);
  cache.set('a', 'res-a');
  cache.set('b', 'res-b');
  cache.set('c', 'res-c');
  assert.equal(cache.size, 3);

  // Accessing 'a' makes it most recently used; 'b' becomes oldest
  assert.equal(cache.get('a'), 'res-a');
  cache.set('d', 'res-d');

  assert.equal(cache.size, 3);
  assert.equal(cache.get('b'), undefined);
  assert.equal(cache.get('a'), 'res-a');
  assert.equal(cache.get('c'), 'res-c');
  assert.equal(cache.get('d'), 'res-d');
});

test('VisionLruCache updates existing key without exceeding capacity', () => {
  const cache = new VisionLruCache<number>(2);
  cache.set('x', 1);
  cache.set('y', 2);
  cache.set('x', 10);
  assert.equal(cache.size, 2);
  assert.equal(cache.get('x'), 10);
  assert.equal(cache.get('y'), 2);
});

test('extractSseEvents parses complete SSE chunks and preserves partial trailing buffer', () => {
  const chunk1 =
    'data: {"type":"meta","modelUsed":"gemini-3.5-flash-lite"}\n\n' +
    'data: {"type":"delta","text":"Hello "}\n\n' +
    'data: {"type":"del';
  const first = extractSseEvents(chunk1);
  assert.equal(first.events.length, 2);
  assert.equal(first.events[0].type, 'meta');
  assert.equal(first.events[1].text, 'Hello ');
  assert.equal(first.remainder, 'data: {"type":"del');

  const chunk2 = first.remainder + 'ta","text":"world!"}\n\n' + 'data: {"type":"done","reply":"Hello world!"}\n\n';
  const second = extractSseEvents(chunk2);
  assert.equal(second.events.length, 2);
  assert.equal(second.events[0].text, 'world!');
  assert.equal(second.events[1].reply, 'Hello world!');
  assert.equal(second.remainder, '');
});

test('parseVisionInteractionJson guards MAX_TOKENS, incomplete status, empty output, and truncated JSON', () => {
  const ok = parseVisionInteractionJson(
    { status: 'completed', output_text: '{"chicken_count":6}' },
    1
  );
  assert.equal(ok.chicken_count, 6);

  assert.throws(
    () =>
      parseVisionInteractionJson(
        {
          candidates: [{ finishReason: 'MAX_TOKENS' }],
          output_text: '{"chicken_count":15,"detections":[{"label":"chic',
        },
        1
      ),
    (err: unknown) =>
      err instanceof ApiError && err.code === 'MAX_TOKENS_TRUNCATED' && /truncated/i.test(err.message)
  );

  assert.throws(
    () =>
      parseVisionInteractionJson(
        { status: 'incomplete', output_text: '{"chicken_count":12' },
        2
      ),
    (err: unknown) =>
      err instanceof ApiError && err.code === 'MAX_TOKENS_TRUNCATED' && /Frame 2/.test(err.message)
  );

  assert.throws(
    () =>
      parseVisionInteractionJson(
        { status: 'completed', output_text: '{"chicken_count":15,"detections":[{"label":"chic' },
        1
      ),
    (err: unknown) =>
      err instanceof ApiError && err.code === 'TRUNCATED_JSON' && /incomplete JSON/i.test(err.message)
  );

  assert.throws(
    () => parseVisionInteractionJson({ status: 'completed', output_text: '   ' }, 1),
    (err: unknown) => err instanceof ApiError && err.code === 'EMPTY_RESPONSE'
  );
});

test('parseVisionInteractionJson strips markdown fences and never silently falls back to 0', () => {
  const fenced = parseVisionInteractionJson(
    {
      status: 'completed',
      output_text: '```json\n{"chicken_count":14,"no_poultry_in_frame":false}\n```',
    },
    1
  );
  assert.equal(fenced.chicken_count, 14);

  const proseWrapped = parseVisionInteractionJson(
    {
      status: 'completed',
      output_text: 'Here is the analysis:\n{"chicken_count":9}\nDone.',
    },
    2
  );
  assert.equal(proseWrapped.chicken_count, 9);

  assert.throws(
    () => parseVisionInteractionJson({ status: 'completed', output_text: '```json\n{"bad":\n```' }, 1),
    (err: unknown) => err instanceof ApiError && err.code === 'TRUNCATED_JSON'
  );
});

test('resolveAllowedImageMime preserves image/webp and image/png without forcing JPEG', () => {
  assert.equal(resolveAllowedImageMime('image/webp'), 'image/webp');
  assert.equal(resolveAllowedImageMime('IMAGE/WEBP'), 'image/webp');
  assert.equal(resolveAllowedImageMime('image/png'), 'image/png');
  assert.equal(resolveAllowedImageMime('image/jpeg'), 'image/jpeg');
  assert.equal(resolveAllowedImageMime('image/jpg'), 'image/jpeg');
  assert.equal(resolveAllowedImageMime('', 'data:image/webp;base64,UklGR'), 'image/webp');
  assert.equal(resolveAllowedImageMime('application/octet-stream'), 'image/jpeg');
});

test('groundVisionFrameCount forces exact count on clear 6-bird scenes and blocks wild 22-26 jumps', () => {
  const sixBoxes = [
    { label: 'chicken', zone: 'left', box_2d: [200, 50, 400, 200] },
    { label: 'chicken', zone: 'left', box_2d: [500, 100, 700, 250] },
    { label: 'chicken', zone: 'center', box_2d: [300, 380, 500, 520] },
    { label: 'chicken', zone: 'center', box_2d: [520, 480, 720, 620] },
    { label: 'chicken', zone: 'right', box_2d: [280, 700, 480, 840] },
    { label: 'chicken', zone: 'right', box_2d: [540, 760, 740, 900] },
  ];

  const clear = groundVisionFrameCount({
    noPoultryInFrame: false,
    detections: sixBoxes,
    rawChickenCount: 6,
    rawZoneCounts: { left: 8, center: 9, right: 7 },
    rawEstimatedRange: '22-26',
    rawOcclusionLevel: 'minimal',
    rawFlockDensity: 'low',
    rawCountReliability: 'high',
    rawUncertaintyNote: '',
  });
  assert.equal(clear.rawBoxedCount, 6);
  assert.equal(clear.chickenCount, 6);
  assert.equal(clear.estimatedMin, 6);
  assert.equal(clear.estimatedMax, 6);
  assert.equal(clear.estimatedTotalRange, '6');
  assert.deepEqual(clear.zoneCounts, { left: 2, center: 2, right: 2 });

  const moderateInflated = groundVisionFrameCount({
    noPoultryInFrame: false,
    detections: sixBoxes,
    rawChickenCount: 6,
    rawZoneCounts: { left: 8, center: 9, right: 7 },
    rawEstimatedRange: '22-26',
    rawOcclusionLevel: 'moderate',
    rawFlockDensity: 'moderate',
    rawCountReliability: 'medium',
    rawUncertaintyNote: '',
  });
  assert.ok(moderateInflated.estimatedMax <= 9, `expected <= 9, got ${moderateInflated.estimatedMax}`);
  assert.deepEqual(moderateInflated.zoneCounts, { left: 2, center: 2, right: 2 });

  const heavyInflated = groundVisionFrameCount({
    noPoultryInFrame: false,
    detections: sixBoxes,
    rawChickenCount: 6,
    rawZoneCounts: { left: 8, center: 9, right: 7 },
    rawEstimatedRange: '22-26',
    rawOcclusionLevel: 'heavy',
    rawFlockDensity: 'high',
    rawCountReliability: 'low',
    rawUncertaintyNote: 'Some overlap.',
  });
  assert.ok(heavyInflated.estimatedMax <= 10, `expected <= 10, got ${heavyInflated.estimatedMax}`);

  const fifteenBoxes = Array.from({ length: 15 }, (_, i) => ({
    label: 'chicken',
    zone: i < 5 ? 'left' : i < 10 ? 'center' : 'right',
    box_2d: [200, (i % 5) * 180 + 40, 380, (i % 5) * 180 + 160],
  }));
  const capped = groundVisionFrameCount({
    noPoultryInFrame: false,
    detections: fifteenBoxes,
    rawChickenCount: 15,
    rawZoneCounts: { left: 10, center: 11, right: 10 },
    rawEstimatedRange: '28-34',
    rawOcclusionLevel: 'heavy',
    rawFlockDensity: 'very_dense',
    rawCountReliability: 'low',
    rawUncertaintyNote: '15-box cap applied.',
  });
  assert.equal(capped.estimatedMin, 28);
  assert.equal(capped.estimatedMax, 34);
  assert.equal(capped.estimatedTotalRange, '28-34');
  assert.deepEqual(capped.zoneCounts, { left: 10, center: 11, right: 10 });

  const empty = groundVisionFrameCount({
    noPoultryInFrame: true,
    detections: sixBoxes,
    rawChickenCount: 6,
    rawEstimatedRange: '22-26',
    rawOcclusionLevel: 'heavy',
    rawFlockDensity: 'high',
    rawCountReliability: 'low',
    rawUncertaintyNote: '',
  });
  assert.equal(empty.chickenCount, 0);
  assert.equal(empty.estimatedTotalRange, '0');
  assert.deepEqual(empty.zoneCounts, { left: 0, center: 0, right: 0 });
});

test('computeBoxIoU and deduplicateDetectionsByIoU remove overlapping duplicates (>0.65) while keeping separate clustered birds', () => {
  const a = [200, 100, 400, 300];
  const nearDup = [208, 108, 406, 306];
  const adjacent = [200, 260, 400, 460];

  assert.ok(computeBoxIoU(a, nearDup) > 0.65);
  assert.ok(computeBoxIoU(a, adjacent) < 0.2);
  assert.equal(computeBoxIoU([100, 100, 100, 200], a), 0);

  const { kept, removedCount } = deduplicateDetectionsByIoU(
    [
      { label: 'chicken', confidence: 0.72, zone: 'left', box_2d: nearDup },
      { label: 'chicken', confidence: 0.94, zone: 'left', box_2d: a },
      { label: 'chicken', confidence: 0.89, zone: 'center', box_2d: adjacent },
      { label: 'dropping_anomaly', confidence: 0.8, zone: 'left', box_2d: a },
    ],
    0.65
  );
  assert.equal(removedCount, 1);
  assert.equal(kept.length, 3);
  assert.equal(kept[0].confidence, 0.94);
  assert.ok(kept.some((d) => d.label === 'dropping_anomaly'));
});

test('detectTightClusterZones identifies zones with >=3 huddled birds and ignores separated flocks', () => {
  const separated = [
    { label: 'chicken', zone: 'left', box_2d: [100, 20, 240, 140] },
    { label: 'chicken', zone: 'center', box_2d: [400, 420, 540, 540] },
    { label: 'chicken', zone: 'right', box_2d: [680, 820, 820, 940] },
  ];
  assert.deepEqual(detectTightClusterZones(separated), []);

  const huddledLeft = [
    { label: 'chicken', zone: 'left', box_2d: [300, 40, 460, 180] },
    { label: 'chicken', zone: 'left', box_2d: [320, 120, 480, 260] },
    { label: 'chicken', zone: 'left', box_2d: [380, 90, 540, 230] },
    { label: 'chicken', zone: 'right', box_2d: [200, 800, 360, 940] },
  ];
  assert.deepEqual(detectTightClusterZones(huddledLeft), ['left']);
});

test('mergeClusterPassDetections preserves non-cluster zones, merges newly separated cluster birds, and deduplicates IoU > 0.65', () => {
  const firstPass = [
    { label: 'chicken', confidence: 0.88, zone: 'left', box_2d: [300, 50, 450, 180] },
    { label: 'chicken', confidence: 0.91, zone: 'right', box_2d: [250, 780, 400, 920] },
  ];
  const secondPass = [
    // Duplicate of first-pass left bird (lower confidence, should dedupe)
    { label: 'chicken', confidence: 0.80, zone: 'left', box_2d: [305, 55, 452, 182] },
    // Newly separated birds in left cluster
    { label: 'chicken', confidence: 0.86, zone: 'left', box_2d: [330, 150, 480, 270] },
    { label: 'chicken', confidence: 0.84, zone: 'left', box_2d: [420, 80, 560, 210] },
    // Out-of-zone box from 2nd pass should be ignored
    { label: 'chicken', confidence: 0.77, zone: 'right', box_2d: [600, 780, 750, 920] },
  ];
  const merged = mergeClusterPassDetections(firstPass, secondPass, ['left'], 0.65);
  assert.equal(merged.removedCount, 1);
  assert.equal(merged.detections.length, 4);

  const grounded = groundVisionFrameCount({
    noPoultryInFrame: false,
    detections: merged.detections,
    rawChickenCount: merged.detections.length,
    rawEstimatedRange: '4-6',
    rawOcclusionLevel: 'moderate',
    rawFlockDensity: 'high',
    rawCountReliability: 'medium',
    rawUncertaintyNote: 'Tight cluster refined.',
    clusterPassActive: true,
  });
  assert.equal(grounded.rawBoxedCount, 4);
  assert.equal(grounded.estimatedMin, 4);
  assert.equal(grounded.estimatedMax, 6);
  assert.equal(grounded.estimatedTotalRange, '4-6');
  assert.deepEqual(grounded.zoneCounts, { left: 3, center: 0, right: 1 });
});



