import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calculateLimbHits } from '../scripts/tools/limb-hp-apply.js';
import { createLimbApplyLock } from '../scripts/tools/limb-hp-apply-lock.js';
import { planLimbDamage, planLimbEdit, readLimbHp } from '../scripts/tools/limb-hp.js';

function calculator() {
  const calc = { hitLocation: 'Hand', damageType: 'cut', isExplosion: false, attacker: 'source' };
  calc._calculators = [5, 9].map(base => ({
    get unmodifiedPointsToApply() { return base - (calc.hitLocation === 'Foot' ? 3 : 1); },
    get pointsToApply() { throw new Error('Already capped by GGA'); }
  }));
  return calc;
}

test('one GGA calculator per hit, with its selected zone, and repeats in native order', () => {
  const calc = calculator();
  const hits = calculateLimbHits(calc, [{ zone: 'Hand', side: 'left' }, { zone: 'Foot', side: 'right' }], 2, 'op');
  assert.deepEqual(hits.map(({ key, injury }) => [key, injury]), [
    ['hand-left', 4], ['foot-right', 6], ['hand-left', 4], ['foot-right', 6]
  ]);
  assert.equal(calc.hitLocation, 'Hand');
  assert.equal(hits[0].source.operationId, 'op');
});

test('undetermined sides and calculator failures restore the native location', () => {
  const calc = calculator();
  assert.throws(() => calculateLimbHits(calc, [{ zone: 'Foot', side: 'right' }, { zone: 'Eye' }], 1, 'op'));
  assert.equal(calc.hitLocation, 'Hand');
  Object.defineProperty(calc._calculators[1], 'unmodifiedPointsToApply', { get() { throw Error('fixture'); } });
  assert.throws(() => calculateLimbHits(calc, [{ zone: 'Left Arm' }, { zone: 'Right Arm' }], 1, 'op'), /fixture/);
  assert.equal(calc.hitLocation, 'Hand');
});

test('transition payload records the threshold hit for future HT and destruction decisions', () => {
  const actor = {
    system: {
      HP: { max: 10, value: 10 }, additionalresources: { bodyplan: 'humanoid' },
      hitlocations: ['Eye', 'Hand', 'Foot', 'Left Arm', 'Right Arm', 'Left Leg', 'Right Leg'].map(where => ({ where }))
    }
  };
  const runtime = { game: { settings: { get: () => true } } };
  const source = { damageType: 'cut', explosion: false, operationId: 'op' };
  const plan = planLimbDamage(actor, [6, 6, 3].map(injury => ({ key: 'arm-left', injury, source })), runtime);
  assert.deepEqual(plan.results.map(hit => [hit.current, hit.actorInjury, hit.transition]), [
    [0, 6, 'crippled'], [-6, 0, 'destroyed'], [-9, 0, null]
  ]);
  const condition = plan.update['flags.olegurps-qol.limbHp.parts.arm-left.condition'];
  assert.deepEqual(condition.onset, { injury: 6, ...source });
  assert.deepEqual(condition.destruction, { injury: 6, ...source });
});

test('a locally wounded synthetic limb does not inherit later base-actor crippling', () => {
  const flag = 'olegurps-qol';
  const tokenPart = { injury: 4 };
  const actor = {
    isToken: true,
    token: { _source: { delta: { flags: { [flag]: { limbHp: { parts: { 'arm-right': tokenPart } } } } } } },
    system: {
      HP: { max: 10, value: 6 }, additionalresources: { bodyplan: 'humanoid' },
      hitlocations: ['Eye', 'Hand', 'Foot', 'Left Arm', 'Right Arm', 'Left Leg', 'Right Leg'].map(where => ({ where }))
    },
    flags: { [flag]: { limbHp: { version: 1, parts: {
      'arm-right': { injury: 4, condition: { kind: 'crippled', duration: 'pending' } }
    } } } }
  };
  const runtime = { game: { settings: { get: () => true } } };
  assert.equal(readLimbHp(actor, runtime)['arm-right'].condition, null);
  const plan = planLimbDamage(actor, [{ key: 'arm-right', injury: 1 }], runtime);
  assert.equal(plan.update['flags.olegurps-qol.limbHp.parts.arm-right.condition'], null);
  tokenPart.condition = { kind: 'crippled', duration: 'pending' };
  const restored = planLimbEdit(actor, { type: 'restoreAll' }, runtime);
  assert.deepEqual(restored['flags.olegurps-qol.limbHp.parts.arm-right.condition'], tokenPart.condition);
});

test('active GM serializes same actor across browser contexts without performing either write', async () => {
  const gm = { id: 'gm', active: true };
  const owner = { id: 'owner', active: true };
  const receive = new Map();
  const runtime = user => ({
    crypto: globalThis.crypto,
    setTimeout,
    navigator: { locks: { request: async (_key, fn) => fn() } },
    game: {
      user, users: { activeGM: gm, get: id => id === gm.id ? gm : owner },
      socket: {
        connected: true,
        on: (_channel, listener) => receive.set(user.id, listener),
        emit: (_channel, message) => {
          for (const [id, listener] of receive) if (id !== user.id) queueMicrotask(() => listener(message));
        }
      }
    }
  });
  const gmLock = createLimbApplyLock(runtime(gm));
  const ownerLock = createLimbApplyLock(runtime(owner));
  const writes = [];
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const first = gmLock('actor', async valid => {
    valid();
    writes.push('gm start');
    await pending;
    writes.push('gm finish');
  });
  const second = ownerLock('actor', async valid => {
    valid();
    writes.push('owner');
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(writes, ['gm start']);
  release();
  await Promise.all([first, second]);
  assert.deepEqual(writes, ['gm start', 'gm finish', 'owner']);
});
