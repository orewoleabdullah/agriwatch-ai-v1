import assert from 'node:assert/strict';
import test from 'node:test';
import { parseWayForwardReply, stripKbCitations } from './advisorFormat.ts';
import { checkDeterministicSafetyRefusal } from './advisorSafety.ts';

test('stripKbCitations removes bracketed and backticked KB references cleanly', () => {
  assert.equal(
    stripKbCitations('Open curtains now. `[KB-VENT-03]` Check water [KB-THERM-01].'),
    'Open curtains now. Check water.'
  );
});

test('parseWayForwardReply separates Right now, Do this next bullets, and optional closing note', () => {
  const sample = [
    'Right now: Your room is getting too hot for 32-day-old birds. `[KB-THERM-01]`',
    '',
    'Do this next:',
    '- Open side curtains to let fresh air in. `[KB-VENT-03]`',
    '- Check drinkers and add cool clean water.',
    '- Watch the birds again in 30 minutes.',
    '',
    'If birds look weak or are panting heavily, call a vet.',
  ].join('\n');

  const simple = parseWayForwardReply(sample, true);
  assert.equal(simple.usedStructuredLayout, true);
  assert.equal(simple.summary, 'Your room is getting too hot for 32-day-old birds.');
  assert.deepEqual(simple.steps, [
    'Open side curtains to let fresh air in.',
    'Check drinkers and add cool clean water.',
    'Watch the birds again in 30 minutes.',
  ]);
  assert.equal(simple.closingNote, 'If birds look weak or are panting heavily, call a vet.');
  assert.ok(!simple.summary.includes('KB-'));
  assert.ok(simple.steps.every((s) => !s.includes('KB-')));
});

test('parseWayForwardReply cleanly formats deterministic safety refusal in Way Forward layout', () => {
  const refused = checkDeterministicSafetyRefusal('Bloody droppings—what medicine and dosage?');
  const parsed = parseWayForwardReply(refused.reply ?? '', true);
  assert.equal(parsed.usedStructuredLayout, true);
  assert.match(parsed.summary, /cannot diagnose/i);
  assert.equal(parsed.steps.length, 3);
  assert.match(parsed.closingNote ?? '', /veterinarian/i);
  assert.ok(!parsed.summary.includes('KB-'));
});
