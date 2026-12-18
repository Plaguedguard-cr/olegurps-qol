const MODULE = 'olegurps-qol';
export const LIMB_HP_SETTING = 'limbHpEnabled';
export const LIMB_HP_FLAG_PATH = 'flags.olegurps-qol.limbHp';
const VERSION = 1;
export const LIMB_MEDICAL_TLS = Object.freeze([0, 5, 6, 7]);
const DIVISORS = { arm: 2, leg: 2, hand: 3, foot: 3, eye: 10 };
const ZONES = Object.freeze([
  'Right Arm', 'Left Arm', 'Right Leg', 'Left Leg', 'Hand', 'Foot', 'Eye'
]);
export const LIMB_HP_KEYS = Object.freeze(Object.keys(DIVISORS)
  .flatMap(part => ['left', 'right'].map(side => `${part}-${side}`)));

export function registerLimbHpSetting(runtime = globalThis) {
  runtime.game.settings.register(MODULE, LIMB_HP_SETTING, {
    name: 'OleGURPS.LimbHP.Name',
    hint: 'OleGURPS.LimbHP.Hint',
    scope: 'world',
    config: true,
    type: Boolean,
    default: false
  });
}

function requireInteger(value, name) {
  if (!Number.isSafeInteger(value)) throw new RangeError(name);
}

export function limbMaxHp(actorMaxHp, key) {
  requireInteger(actorMaxHp, 'Invalid maximum actor HP');
  if (actorMaxHp <= 0 || !LIMB_HP_KEYS.includes(key)) throw new RangeError('Invalid limb or maximum actor HP');
  return Math.floor(actorMaxHp / DIVISORS[key.split('-')[0]]) + 1;
}

export function resolveLimbKey(location, side) {
  if (!ZONES.includes(location)) return null;
  const [first, second] = location.toLowerCase().split(' ');
  if (second) return `${second}-${first}`;
  return ['left', 'right'].includes(side) ? `${first}-${side}` : null;
}

export function medicalAdjustment(tl) {
  return tl >= 7 ? -3 : tl === 6 ? -2 : tl === 5 ? -1 : 0;
}

export function adjustLimbRecovery(condition, tl) {
  const roll = condition?.durationHt?.monthRoll;
  if (condition?.duration !== 'lasting' || !Number.isInteger(roll) || roll < 1 || roll > 6
    || !LIMB_MEDICAL_TLS.includes(tl)) return null;
  const medicalModifier = medicalAdjustment(tl);
  return { ...condition, months: Math.max(1, roll + medicalModifier),
    durationHt: { ...condition.durationHt, medicalTL: tl, medicalModifier } };
}

// Missing or unsupported data makes the feature unavailable to the caller.
export function readLimbHp(actor, runtime = globalThis) {
  if (runtime.game?.settings?.get(MODULE, LIMB_HP_SETTING) !== true) return null;
  if (actor?.system?.additionalresources?.bodyplan !== 'humanoid') return null;
  const locations = Object.values(actor.system.hitlocations ?? {});
  if (!ZONES.every(zone => locations.some(location => location?.where === zone))) return null;
  const actorMaxHp = actor.system.HP?.max;
  if (!Number.isSafeInteger(actorMaxHp) || actorMaxHp <= 0) return null;
  const saved = actor.flags?.[MODULE]?.limbHp;
  if (saved != null && saved.version !== VERSION) return null;
  const tokenParts = actor.isToken
    ? actor.token?._source?.delta?.flags?.[MODULE]?.limbHp?.parts
    : null;
  return Object.fromEntries(LIMB_HP_KEYS.map(key => {
    const max = limbMaxHp(actorMaxHp, key);
    const entry = saved?.parts?.[key];
    const injury = entry?.injury ?? 0;
    requireInteger(injury, 'Invalid stored limb injury');
    // Foundry recursively merges base flags into the synthetic actor. A part
    // edited on the token must keep its own condition, including a healthy one.
    const ownPart = tokenParts?.[key];
    const condition = ownPart ? ownPart.condition : entry?.condition;
    return [key, { max, current: max - injury, injury, condition: structuredClone(condition ?? null) }];
  }));
}

function flagPatch(parts, keys, synthetic) {
  const update = { [`${LIMB_HP_FLAG_PATH}.version`]: VERSION };
  for (const key of keys) {
    const { injury, condition } = parts[key];
    const path = `${LIMB_HP_FLAG_PATH}.parts.${key}`;
    update[`${path}.injury`] = injury;
    // Delete the whole condition so Foundry's recursive merge cannot retain old HT data.
    if (condition === null && !synthetic) update[`${path}.-=condition`] = null;
    else update[`${path}.condition`] = condition;
  }
  return update;
}

function updateInjury(part, injury) {
  requireInteger(injury, 'Invalid accumulated limb injury');
  const previous = part.current;
  part.injury = injury;
  part.current = part.max - injury;
  if (previous > -part.max && part.current <= -part.max && part.condition?.kind !== 'destroyed') {
    part.condition = { ...part.condition, kind: 'destroyed', duration: 'permanent', months: null };
    return 'destroyed';
  }
  if (previous > 0 && part.current <= 0 && !part.condition) {
    part.condition = { kind: 'crippled', duration: 'pending', months: null };
    return 'crippled';
  }
  return null;
}

// A caller may commit update together with its own system.HP.value change.
// The individual injuries must already account for DR and wounding modifiers.
export function planLimbDamage(actor, hits, runtime = globalThis) {
  const parts = readLimbHp(actor, runtime);
  if (!parts) return null;
  const results = hits.map(({ key, injury, source }) => {
    if (!Object.hasOwn(parts, key)) throw new RangeError('Invalid limb key');
    requireInteger(injury, 'Invalid hit injury');
    if (injury < 0) throw new RangeError('Negative hit injury');
    const part = parts[key];
    const actorInjury = key.startsWith('eye-') ? injury : Math.min(injury, Math.max(0, part.current));
    const transition = updateInjury(part, part.injury + injury);
    if (transition && source) {
      const event = { ...source, injury };
      if (transition === 'destroyed') part.condition.destruction = event;
      else part.condition.onset = event;
    }
    return { key, injury, actorInjury, current: part.current, transition };
  });
  const actorInjury = results.reduce((sum, hit) => sum + hit.actorInjury, 0);
  requireInteger(actorInjury, 'Invalid total actor injury');
  const changed = new Set(results.filter(hit => hit.injury > 0).map(hit => hit.key));
  return { results, actorInjury, update: changed.size ? flagPatch(parts, changed, actor.isToken) : {} };
}

// Manual edits never roll HT. Restoring HP and clearing the condition are independent.
export function planLimbEdit(actor, edit, runtime = globalThis) {
  const parts = readLimbHp(actor, runtime);
  if (!parts) return null;
  if (edit.type === 'restoreAll') {
    const update = { [`${LIMB_HP_FLAG_PATH}.version`]: VERSION };
    for (const key of LIMB_HP_KEYS) {
      const path = `${LIMB_HP_FLAG_PATH}.parts.${key}`;
      update[`${path}.injury`] = 0;
      if (actor.isToken) update[`${path}.condition`] = parts[key].condition;
    }
    return update;
  }
  const { key } = edit;
  if (!Object.hasOwn(parts, key)) throw new RangeError('Invalid limb key');
  const part = parts[key];
  switch (edit.type) {
    case 'medicalTL': {
      const condition = adjustLimbRecovery(part.condition, edit.medicalTL);
      if (!condition) return {};
      part.condition = condition;
      break;
    }
    case 'setHp':
      requireInteger(edit.current, 'Invalid current limb HP');
      if (edit.current > part.max) throw new RangeError('Current limb HP exceeds its maximum');
      updateInjury(part, part.max - edit.current);
      break;
    case 'clearCondition':
      if (actor.isToken && part.condition) return { [`${LIMB_HP_FLAG_PATH}.parts.${key}.condition`]: null };
      return part.condition ? { [`${LIMB_HP_FLAG_PATH}.parts.${key}.-=condition`]: null } : {};
    case 'setCondition': {
      const { state, months } = edit;
      if (!['pending', 'temporary', 'lasting', 'permanent', 'destroyed'].includes(state))
        throw new RangeError('Invalid limb condition');
      if (state === 'lasting' && (!Number.isSafeInteger(months) || months < 1))
        throw new RangeError('Invalid duration in months');
      const base = `${LIMB_HP_FLAG_PATH}.parts.${key}.condition`;
      return {
        [`${LIMB_HP_FLAG_PATH}.version`]: VERSION,
        [`${base}.kind`]: state === 'destroyed' ? 'destroyed' : 'crippled',
        [`${base}.duration`]: state === 'destroyed' ? 'permanent' : state,
        [`${base}.months`]: state === 'lasting' ? months : null
      };
    }
    case 'recordHt': {
      if (!part.condition) throw new RangeError('No limb condition');
      const { check, target, total, outcome, months } = edit;
      requireInteger(target, 'Invalid HT target');
      requireInteger(total, 'Invalid HT roll');
      if (total < 3 || total > 18 || !['criticalSuccess', 'success', 'failure', 'criticalFailure'].includes(outcome))
        throw new RangeError('Invalid HT result');
      const { modifiers, subdue, base, consequence, monthRoll, medicalModifier, medicalTL } = edit;
      const result = { target, total, outcome, modifiers, subdue, base, consequence, monthRoll, medicalModifier, medicalTL };
      for (const field of Object.keys(result)) if (result[field] === undefined) delete result[field];
      if (check === 'knockdown') part.condition.knockdownHt = result;
      else if (check === 'duration' && part.condition.kind !== 'destroyed') {
        const duration = { criticalSuccess: 'temporary', success: 'temporary', failure: 'lasting', criticalFailure: 'permanent' }[outcome];
        if (duration === 'lasting' && (!Number.isSafeInteger(months) || months < 1 || months > 6))
          throw new RangeError('Invalid duration in months');
        Object.assign(part.condition, { durationHt: result, duration, months: duration === 'lasting' ? months : null });
      } else throw new RangeError('Invalid HT check for this condition');
      break;
    }
    default:
      throw new RangeError('Invalid limb edit');
  }
  return flagPatch(parts, [key], actor.isToken);
}
