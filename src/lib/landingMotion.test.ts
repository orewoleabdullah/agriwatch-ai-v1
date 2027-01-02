import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getRevealTransition,
  HERO_PHRASE_ENTER_DURATION,
  HERO_PHRASE_EXIT_DURATION,
  HERO_ROTATE_INTERVAL_MS,
  HERO_ROTATING_PHRASES,
  LANDING_EASE,
  LANDING_EASE_CSS,
  LANDING_INTERACTION_DURATION,
  LANDING_REVEAL_DURATION,
  LANDING_SCROLL_SPRING,
  LANDING_STAGGER_DELAY,
} from './landingMotion';

test('landing motion uses unified ease-in-out curve and durations', () => {
  assert.deepEqual(LANDING_EASE, [0.4, 0, 0.2, 1]);
  assert.equal(LANDING_EASE_CSS, 'cubic-bezier(0.4, 0, 0.2, 1)');
  assert.equal(LANDING_REVEAL_DURATION, 0.65);
  assert.equal(LANDING_STAGGER_DELAY, 0.08);
  assert.equal(LANDING_INTERACTION_DURATION, 0.35);
  assert.deepEqual(LANDING_SCROLL_SPRING, { stiffness: 100, damping: 24, mass: 0.5 });
});

test('hero phrase cycling is rapid, readable, and lists all five phrases in order', () => {
  assert.deepEqual(HERO_ROTATING_PHRASES, [
    'at 2:00 a.m.',
    'during heatwaves.',
    'in crowded pens.',
    'when power cuts.',
    'on cold nights.',
  ]);
  assert.equal(HERO_ROTATE_INTERVAL_MS, 1350);
  assert.equal(HERO_PHRASE_ENTER_DURATION, 0.24);
  assert.equal(HERO_PHRASE_EXIT_DURATION, 0.18);
  assert.ok(
    (HERO_PHRASE_ENTER_DURATION + HERO_PHRASE_EXIT_DURATION) * 1000 < HERO_ROTATE_INTERVAL_MS * 0.5,
    'swap transition should leave comfortable dwell time per phrase'
  );
});

test('getRevealTransition staggers siblings cleanly and respects reduced motion', () => {
  const first = getRevealTransition(0, false);
  const second = getRevealTransition(1, false);
  const third = getRevealTransition(2, false);

  assert.equal(first.duration, 0.65);
  assert.equal(first.delay, 0);
  assert.equal(second.delay, 0.08);
  assert.ok(Math.abs(third.delay - 0.16) < 1e-9);
  assert.deepEqual(getRevealTransition(2, true), { duration: 0, delay: 0 });
});
