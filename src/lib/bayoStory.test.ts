import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateTHI } from './rules.ts';
import {
  BAYO_HOUSE,
  compareWeek1VsWeek5,
  interpolateNightReading,
  NIGHT_TIMELINE_STOPS,
  STORY_CHAPTERS,
} from './bayoStory.ts';

test('interpolateNightReading follows Freytag curve peaking at 2:15 AM (33.2°C) and resolving calm at 6:00 AM', () => {
  const start = interpolateNightReading(0);
  assert.equal(start.timeLabel, '10:00 PM');
  assert.equal(start.tempC, 27.0);
  assert.equal(start.rhPct, 60);
  assert.equal(start.thi, calculateTHI(27.0, 60));
  assert.equal(start.alertFired, false);
  assert.equal(start.severity, 'calm');
  assert.equal(BAYO_HOUSE.flockAgeDays, 32);

  const climax = interpolateNightReading(50);
  assert.equal(climax.timeLabel, '2:15 AM');
  assert.equal(climax.tempC, 33.2);
  assert.equal(climax.rhPct, 76);
  assert.equal(climax.thi, calculateTHI(33.2, 76));
  assert.equal(climax.alertFired, true);
  assert.equal(climax.severity, 'severe');
  assert.equal(climax.birdState, 'panting');
  assert.equal(climax.heatTrapLevel, 1);

  const end = interpolateNightReading(100);
  assert.equal(end.timeLabel, '6:00 AM');
  assert.equal(end.tempC, 26.8);
  assert.equal(end.rhPct, 61);
  assert.equal(end.thi, calculateTHI(26.8, 61));
  assert.equal(end.alertFired, false);
  assert.equal(end.severity, 'calm');
  assert.equal(end.birdState, 'resting');
  assert.equal(NIGHT_TIMELINE_STOPS.length, 5);
  assert.equal(STORY_CHAPTERS.length, 5);
});

test('interpolateNightReading rises to peak then falls cleanly and clamps out-of-range inputs', () => {
  const t0 = interpolateNightReading(0).tempC;
  const t25 = interpolateNightReading(25).tempC;
  const t50 = interpolateNightReading(50).tempC;
  const t75 = interpolateNightReading(75).tempC;
  const t100 = interpolateNightReading(100).tempC;

  assert.ok(t0 < t25 && t25 < t50, 'temperature should rise toward 2:15 AM climax');
  assert.ok(t50 > t75 && t75 > t100, 'temperature should fall toward 6:00 AM resolution');

  assert.equal(interpolateNightReading(-25).pct, 0);
  assert.equal(interpolateNightReading(250).pct, 100);
});

test('compareWeek1VsWeek5 proves same 26°C room is too cold for chicks and too hot for grown birds', () => {
  const [w1, w5] = compareWeek1VsWeek5(26.0, 58);
  assert.equal(w1.key, 'week1');
  assert.equal(w1.feeling, 'too_cold');
  assert.equal(w5.key, 'week5');
  assert.equal(w5.feeling, 'too_warm');
});
