import assert from 'node:assert/strict';
import test from 'node:test';
import { extractSseEvents, parseVisionInteractionJson, VisionLruCache } from './visionCache.ts';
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
