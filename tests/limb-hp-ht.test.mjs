import assert from 'node:assert/strict';
import { test } from 'node:test';
import { htProfile, rollOutcome, rollLimbHt, resolveLimbChecks } from '../scripts/tools/limb-hp-ht.js';
import { LIMB_HP_FLAG_PATH, adjustLimbRecovery } from '../scripts/tools/limb-hp.js';
import { limbConsequences } from '../scripts/tools/limb-hp-effects.js';

const actor = (...names) => ({ system: { attributes: { HT: { value: 10 } }, ads: names.map(name => ({ name })) } });
test('legacy wound adjustment always uses the original die and leaves manual duration intact', () => {
  let wound = { duration: 'lasting', months: 2, durationHt: { monthRoll: 5, medicalTL: 7, medicalModifier: -3 } };
  for (const [tl, months] of [[5, 4], [0, 5], [7, 2]]) {
    wound = adjustLimbRecovery(wound, tl);
    assert.equal(wound.months, months);
    assert.equal(wound.durationHt.monthRoll, 5);
  }
  assert.equal(adjustLimbRecovery({ duration: 'lasting', months: 4 }, 7), null);
});
const dice = (...totals) => async formula => {
  assert(totals.length, `Unexpected roll: ${formula}`);
  return { total: totals.shift() };
};

test('eye, pain thresholds, No Brain, GGA half damage and Hard to Subdue', () => {
  assert.equal(htProfile(actor('High Pain Threshold'), 'eye-left', 'knockdown').target, 3);
  assert.equal(htProfile(actor('Low Pain Threshold'), 'arm-left', 'knockdown').target, 6);
  assert.equal(htProfile(actor('Injury Tolerance (No Brain)'), 'eye-left', 'knockdown', { halfDamage: true }).target, 13);
  assert.equal(htProfile(actor('High Pain Threshold'), 'eye-left', 'duration').target, 10);
  assert.equal(htProfile(actor('Hard to Subdue 2'), 'arm-left', 'knockdown').subdue, 2);
});

test('B355 outcomes and B420 unconsciousness distinguish ordinary failure and critical failure', async () => {
  assert.equal(rollOutcome(5, 15), 'criticalSuccess');
  assert.equal(rollOutcome(17, 15), 'criticalFailure');
  assert.equal(rollOutcome(17, 16), 'failure');
  assert.equal((await rollLimbHt(actor(), 'arm-left', 'knockdown', { evaluate: dice(15) })).result.consequence, 'Unconscious');
  assert.equal((await rollLimbHt(actor('Hard to Subdue 2'), 'arm-left', 'knockdown', { evaluate: dice(15) })).result.consequence, 'Knockdown');
});

test('B422 recovery and physician adjustment with minimum one month', async () => {
  assert.equal((await rollLimbHt(actor(), 'hand-left', 'duration', { evaluate: dice(10) })).result.duration, 'temporary');
  assert.equal((await rollLimbHt(actor(), 'hand-left', 'duration', { evaluate: dice(18) })).result.duration, 'permanent');
  for (const [tl, die, expected] of [[0, 4, 4], [5, 4, 3], [6, 4, 2], [7, 4, 1], [7, 1, 1]]) {
    const { result, rolls } = await rollLimbHt(actor(), 'hand-left', 'duration', { medicalTL: tl, evaluate: dice(12, die) });
    assert.equal(result.duration, 'lasting');
    assert.equal(result.months, expected);
    assert.equal(rolls.length, 2);
  }
});

test('two threshold transitions, no extra checks after destruction, independent side results', async () => {
  const left = { kind: 'destroyed', duration: 'permanent' };
  const right = { kind: 'crippled', duration: 'pending' };
  const hits = [
    { key: 'foot-left', transition: 'crippled' },
    { key: 'foot-right', transition: 'crippled' },
    { key: 'foot-left', transition: 'destroyed' },
    { key: 'foot-left', transition: null }
  ];
  const plan = { results: hits, update: {
    [`${LIMB_HP_FLAG_PATH}.parts.foot-left.condition`]: left,
    [`${LIMB_HP_FLAG_PATH}.parts.foot-right.condition`]: right
  } };
  const result = await resolveLimbChecks(actor(), plan, hits.map(() => ({})), 6, dice(10, 12, 12, 5, 18));
  assert.equal(result.rolls.length, 5);
  assert.equal(left.durationHt, undefined);
  assert.equal(left.htEvents.length, 2);
  assert.equal(right.months, 3);
  assert.equal(right.knockdownHt.consequence, 'Knockdown');
  assert.deepEqual([...result.affected['foot-left']], ['prone', 'unconscious']);
});

test('B421 distinguishes unspecified destruction, severing, and other destruction', () => {
  assert.deepEqual(limbConsequences('hand-right', { kind: 'destroyed', destruction: { damageType: 'cut' } }), ['Hand', 'Severed']);
  assert.deepEqual(limbConsequences('eye-right', { kind: 'destroyed', destruction: { damageType: 'cr' } }), ['Eye', 'Destroyed']);
  assert.deepEqual(limbConsequences('foot-left', { kind: 'destroyed' }), ['Foot', 'DestroyedUnknown']);
});
