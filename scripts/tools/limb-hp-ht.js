import { LIMB_HP_FLAG_PATH, medicalAdjustment } from './limb-hp.js';
export { medicalAdjustment };

const traitNames = {
  highPain: /^(high pain threshold|высокий болевой порог)\b|^высокий болевой порог/iu,
  lowPain: /^(low pain threshold|низкий болевой порог)\b|^низкий болевой порог/iu,
  noBrain: /no brain|без мозга|нет мозга|отсутствие мозга|homogen[e]?ous|diffuse|однородн|диффузн/iu,
  hardToSubdue: /^(hard to subdue|трудно оглушить|трудно вырубить|трудно лишить сознания)(?:\s|$|\()/iu
};

function traits(entries) {
  return Object.values(entries ?? {}).flatMap(entry =>
    [entry, ...traits(entry.contains), ...traits(entry.collapsed)]);
}

export function rollOutcome(total, target) {
  if (total >= 18 || (total === 17 && target <= 15) || (target > 0 && total - target >= 10)) return 'criticalFailure';
  if (total <= 4 || (total === 5 && target >= 15) || (total === 6 && target >= 16)) return 'criticalSuccess';
  return total >= 17 || total > target ? 'failure' : 'success';
}

export function htProfile(actor, key, check, source = {}) {
  const base = Number(actor.system.attributes?.HT?.value ?? actor.system.attributes?.HT?.import);
  if (!Number.isSafeInteger(base) || base < 1) throw new RangeError('Actor has no valid HT');
  const ads = traits(actor.system.ads);
  const find = id => ads.find(adv => traitNames[id].test(id === 'noBrain'
    ? `${adv.name ?? ''} ${adv.notes ?? ''}` : adv.name ?? ''));
  const modifiers = [];
  let subdue = 0;
  if (check === 'knockdown') {
    if (key.startsWith('eye-') && !source.noBrain && !find('noBrain')) modifiers.push({ key: 'EyeMajor', amount: -10 });
    if (find('highPain')) modifiers.push({ key: 'HighPain', amount: 3 });
    if (find('lowPain')) modifiers.push({ key: 'LowPain', amount: -4 });
    if (source.halfDamage) modifiers.push({ key: 'HalfDamage', amount: 3 });
    const hard = find('hardToSubdue');
    if (hard) {
      const n = Number(hard.level ?? hard.levels ?? /(?:\s|\()([0-9]+)\)?\s*$/.exec(hard.name)?.[1]);
      subdue = Number.isSafeInteger(n) && n > 0 ? n : 1;
    }
  }
  return { base, target: base + modifiers.reduce((sum, mod) => sum + mod.amount, 0), modifiers, subdue };
}

export async function rollLimbHt(actor, key, check, { source, medicalTL = 0, evaluate = formula => new Roll(formula).evaluate() } = {}) {
  const profile = htProfile(actor, key, check, source);
  const roll = await evaluate('3d6');
  const total = roll.total;
  const outcome = rollOutcome(total, profile.target);
  const result = { ...profile, total, outcome };
  const rolls = [roll];
  if (check === 'knockdown') {
    const consciousnessTarget = profile.target + profile.subdue;
    const failed = outcome === 'failure' || outcome === 'criticalFailure';
    const unconscious = failed && (rollOutcome(total, consciousnessTarget) === 'criticalFailure' || total - consciousnessTarget >= 5);
    result.consequence = unconscious ? 'Unconscious' : failed ? 'Knockdown' : 'NoKnockdown';
  } else {
    result.duration = outcome === 'criticalFailure' ? 'permanent' : outcome === 'failure' ? 'lasting' : 'temporary';
    if (result.duration === 'lasting') {
      const months = await evaluate('1d6');
      rolls.push(months);
      result.medicalTL = medicalTL;
      result.monthRoll = months.total;
      result.medicalModifier = medicalAdjustment(medicalTL);
      result.months = Math.max(1, months.total + result.medicalModifier);
    }
  }
  return { result, rolls };
}

// Keep one knockdown check per new transition. If the same batch destroys the
// part, there is no recovery-duration roll for its transient crippled state.
export async function resolveLimbChecks(actor, plan, hits, medicalTL, evaluate) {
  const rolls = [];
  const affected = {};
  for (const [index, hit] of plan.results.entries()) {
    if (!hit.transition) continue;
    const path = `${LIMB_HP_FLAG_PATH}.parts.${hit.key}.condition`;
    const condition = plan.update[path];
    const source = hits[index].source;
    const knockdown = await rollLimbHt(actor, hit.key, 'knockdown', { source, evaluate });
    rolls.push(...knockdown.rolls);
    hit.knockdown = condition.knockdownHt = knockdown.result;
    const status = affected[hit.key] ??= new Set();
    if (knockdown.result.consequence === 'Unconscious') {
      status.add('prone');
      status.add('unconscious');
    } else if (knockdown.result.consequence === 'Knockdown') {
      status.add('prone');
      status.add('stun');
    }
    if (/^(leg|foot)-/.test(hit.key)) status.add('prone');
    if (condition.kind === 'destroyed') hit.duration = 'permanent';
    else {
      const duration = await rollLimbHt(actor, hit.key, 'duration', { medicalTL, evaluate });
      rolls.push(...duration.rolls);
      hit.durationCheck = condition.durationHt = duration.result;
      hit.duration = condition.duration = duration.result.duration;
      hit.months = condition.months = duration.result.months ?? null;
    }
    condition.htEvents = [...(condition.htEvents ?? []).slice(-7), {
      transition: hit.transition, knockdown: hit.knockdown, duration: hit.durationCheck ?? null
    }];
  }
  return { rolls, affected };
}

export function htDescription(result, localize) {
  if (!result) return '';
  const modifiers = (result.modifiers ?? []).map(mod => `${localize(mod.key)} ${mod.amount > 0 ? '+' : ''}${mod.amount}`);
  if (result.subdue) modifiers.push(`${localize('Subdue')} +${result.subdue}`);
  if (result.monthRoll != null) modifiers.push(`${localize('MonthDie')} ${result.monthRoll} ${result.medicalModifier}`);
  if (result.consequence) modifiers.push(localize(result.consequence));
  const note = modifiers.length ? ` (${modifiers.join(' · ')})` : '';
  return `${result.total} / ${result.target} · ${localize(result.outcome)}${note}`;
}
