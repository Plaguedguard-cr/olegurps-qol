import assert from 'node:assert/strict';
import { test } from 'node:test';
import { limbMaxHp, readLimbHp, planLimbDamage, planLimbEdit, resolveLimbKey, registerLimbHpSetting } from '../scripts/tools/limb-hp.js';
import { limbKeysForRow } from '../scripts/tools/limb-hp-sheet.js';

function fixture() {
  const actor = {
    system: {
      HP: { max: 10, value: 10 },
      additionalresources: { bodyplan: 'humanoid' },
      hitlocations: ['Eye', 'Hand', 'Foot', 'Left Arm', 'Right Arm', 'Left Leg', 'Right Leg'].map(where => ({ where }))
    },
    flags: {}
  };
  let enabled = true;
  const runtime = { game: { settings: { get: () => enabled } } };
  const read = () => readLimbHp(actor, runtime);
  const damage = hits => planLimbDamage(actor, hits, runtime);
  const edit = changes => planLimbEdit(actor, changes, runtime);
  function commit(update) {
    for (const [path, value] of Object.entries(update)) {
      const keys = path.split('.');
      const last = keys.pop();
      const parent = keys.reduce((object, key) => object[key] ??= {}, actor);
      if (last.startsWith('-=')) delete parent[last.slice(2)];
      else parent[last] = value;
    }
  }
  return { actor, runtime, read, damage, edit, commit, disable: () => { enabled = false; }, enable: () => { enabled = true; } };
}

test('strict integer thresholds and independent side keys', () => {
  for (const [hp, arm, foot, eye] of [[1, 1, 1, 1], [9, 5, 4, 1], [10, 6, 4, 2], [12, 7, 5, 2], [20, 11, 7, 3]]) {
    assert.deepEqual(['arm-left', 'foot-right', 'eye-left'].map(key => limbMaxHp(hp, key)), [arm, foot, eye]);
  }
  assert.equal(resolveLimbKey('Right Arm'), 'arm-right');
  assert.equal(resolveLimbKey('Hand'), null);
  assert.equal(resolveLimbKey('Hand', 'left'), 'hand-left');
});

test('sequential injury, negative HP and general HP cap match the control example', () => {
  const f = fixture();
  const plan = f.damage([4, 4, 4, 2].map(injury => ({ key: 'arm-right', injury })));
  assert.deepEqual(plan.results.map(hit => [hit.current, hit.actorInjury, hit.transition]), [
    [2, 4, null], [-2, 2, 'crippled'], [-6, 0, 'destroyed'], [-8, 0, null]
  ]);
  assert.equal(plan.actorInjury, 6);
  assert.equal(f.read()['arm-right'].current, 6);
  f.commit(plan.update);
  assert.equal(f.read()['arm-right'].current, -8);
  assert.equal(f.read()['arm-left'].current, 6);
  assert.equal(f.actor.system.HP.value, 10);
});

test('exact boundaries and eye exception', () => {
  const f = fixture();
  const plan = f.damage([2, 1, 1, 3].map(injury => ({ key: 'eye-left', injury })));
  assert.deepEqual(plan.results.map(hit => [hit.current, hit.actorInjury, hit.transition]), [
    [0, 2, 'crippled'], [-1, 1, null], [-2, 1, 'destroyed'], [-5, 3, null]
  ]);
  assert.equal(f.damage([{ key: 'foot-right', injury: 4 }]).results[0].transition, 'crippled');
});

test('maximum HP changes preserve injury without changing the saved condition', () => {
  const f = fixture();
  f.commit(f.damage([{ key: 'leg-left', injury: 5 }]).update);
  f.actor.system.HP.max = 6;
  f.actor.system.HP.value = -2;
  assert.deepEqual(f.read()['leg-left'], { max: 4, current: -1, injury: 5, condition: null });
  f.actor.system.HP.max = 20;
  assert.equal(f.read()['leg-left'].current, 6);
});

test('HT results, manual HP editing, healing and clearing are independent', () => {
  const f = fixture();
  const key = 'hand-right';
  f.commit(f.edit({ type: 'setHp', key, current: -1 }));
  f.commit(f.edit({ type: 'recordHt', key, check: 'knockdown', target: 12, total: 10, outcome: 'success' }));
  f.commit(f.edit({ type: 'recordHt', key, check: 'duration', target: 12, total: 13, outcome: 'failure', months: 2 }));
  f.commit(f.edit({ type: 'restoreAll' }));
  assert.deepEqual(f.read()[key], {
    max: 4, current: 4, injury: 0,
    condition: {
      kind: 'crippled', duration: 'lasting', months: 2,
      knockdownHt: { target: 12, total: 10, outcome: 'success' },
      durationHt: { target: 12, total: 13, outcome: 'failure' }
    }
  });
  f.commit(f.edit({ type: 'setHp', key, current: -2 }));
  f.commit(f.edit({ type: 'clearCondition', key }));
  assert.equal(f.read()[key].current, -2);
  assert.equal(f.read()[key].condition, null);
});

test('world setting defaults off, disabling preserves flags, other anatomies are excluded', () => {
  const f = fixture();
  registerLimbHpSetting({ game: { settings: { register(module, key, data) {
    assert.equal(module, 'olegurps-qol');
    assert.equal(key, 'limbHpEnabled');
    assert.equal(data.scope, 'world');
    assert.equal(data.config, true);
    assert.equal(data.default, false);
  } } } });
  f.commit(f.damage([{ key: 'arm-left', injury: 6 }]).update);
  const saved = structuredClone(f.actor.flags);
  f.disable();
  assert.equal(f.read(), null);
  assert.equal(f.damage([{ key: 'arm-left', injury: 10 }]), null);
  assert.equal(f.edit({ type: 'restoreAll' }), null);
  assert.deepEqual(f.actor.flags, saved);
  f.enable();
  assert.equal(f.read()['arm-left'].condition.kind, 'crippled');
  f.actor.system.additionalresources.bodyplan = 'tailed humanoid';
  assert.equal(f.read(), null);
});

test('sheet maps shared zones and manual conditions preserve injury', () => {
  const f = fixture();
  const key = 'eye-right';
  assert.deepEqual(limbKeysForRow('Eye'), ['eye-left', key]);
  assert.deepEqual(limbKeysForRow('Left Leg'), ['leg-left']);
  assert.deepEqual(limbKeysForRow('Torso'), []);
  assert.deepEqual(f.edit({ type: 'clearCondition', key }), {});
  f.commit(f.edit({ type: 'setCondition', key, state: 'lasting', months: 3 }));
  assert.deepEqual(f.read()[key], {
    max: 2, current: 2, injury: 0, condition: { kind: 'crippled', duration: 'lasting', months: 3 }
  });
  f.commit(f.edit({ type: 'setCondition', key, state: 'destroyed' }));
  assert.equal(f.read()[key].condition.duration, 'permanent');
  f.commit(f.edit({ type: 'clearCondition', key }));
  assert.equal(f.read()[key].condition, null);
});
