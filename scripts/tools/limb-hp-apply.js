import { initializeLimbApplyLock, withLimbActorLock } from './limb-hp-apply-lock.js';
import { generateId } from '../random-id.js';
import { notifyExoticDisintegration } from './exotic-beam-damage.js';
import { LIMB_HP_FLAG_PATH, planLimbDamage, readLimbHp, resolveLimbKey } from './limb-hp.js';
import { htDescription, htProfile, resolveLimbChecks } from './limb-hp-ht.js';
import { syncLimbEffects } from './limb-hp-effects.js';

const states = new WeakMap();
const boundRepeats = new WeakSet();
const open = new Set();
const SHARED = ['Eye', 'Hand', 'Foot'];
const LEDGER = `${LIMB_HP_FLAG_PATH}.appliedOperations`;
const applySelector = '#apply-injury-publicly, #apply-injury-secretly, #apply-injury-keep, #apply-injury-secretly-keep';
const t = key => game.i18n.localize(`OleGURPS.LimbApply.${key}`);
const fmt = (key, data) => game.i18n.format(`OleGURPS.LimbApply.${key}`, data);
const htText = key => game.i18n.localize(`OleGURPS.LimbHT.${key}`);
const eligibleZone = zone => SHARED.includes(zone) || resolveLimbKey(zone) !== null;

function active(app) {
  const calc = app._calculator;
  return !app.isSimpleDialog && calc?.resourceType === 'HP' && calc.resource[1] === 'system.HP'
    && eligibleZone(calc.hitLocation) && readLimbHp(app.actor) !== null;
}

function supportedZones(app) {
  return [...new Set(Object.values(app.actor.system.hitlocations).map(entry => entry.where).filter(eligibleZone))];
}

export function calculateLimbHits(calc, selections, times, operationId) {
  const base = calc.hitLocation;
  const count = calc._calculators.length;
  if (!Number.isSafeInteger(times) || times < 1 || times * count > 2000 || selections.length !== count)
    throw new RangeError('Invalid limb damage batch');
  let hits;
  try {
    hits = selections.map(({ zone, side }, index) => {
      const key = resolveLimbKey(zone, side);
      if (!key) throw new RangeError('Missing limb side');
      calc.hitLocation = zone;
      const injury = calc._calculators[index].unmodifiedPointsToApply;
      const nativeCheck = calc._calculators[index].effects?.find(effect =>
        effect.type === 'headvitalshit' || effect.type === 'majorwound');
      return {
        key, injury, zone, nativeCheck, source: {
          damageType: calc.damageType,
          explosion: calc.isExplosion === true || calc.damageModifier === 'ex',
          halfDamage: calc.isRangedHalfDamage === true,
          noBrain: calc.isInjuryTolerance && ['diffuse', 'homogenous'].includes(calc.injuryToleranceType),
          attackerId: calc.attacker ?? null,
          operationId
        }
      };
    });
  } finally { calc.hitLocation = base; }
  return Array.from({ length: times }, () => hits).flat();
}

function append(parent, tag, label) {
  const element = document.createElement(tag);
  if (label != null) element.textContent = label;
  parent.append(element);
  return element;
}

function zoneLabel(zone) {
  const key = `GURPS.hitLocation${zone}`;
  return game.i18n.has(key) ? game.i18n.localize(key) : zone;
}

function limbLabel(key) {
  const [part, side] = key.split('-');
  const zone = part[0].toUpperCase() + part.slice(1);
  const direction = side === 'left' ? 'Left' : 'Right';
  return SHARED.includes(zone) ? `${zoneLabel(zone)} · ${t(direction)}` : zoneLabel(`${direction} ${zone}`);
}

function summarize(container, plan, before) {
  append(container, 'p', fmt('Total', { before, after: before - plan.actorInjury, loss: plan.actorInjury }));
  const list = append(container, 'ol');
  const shown = plan.results.length <= 24 ? plan.results.map((hit, index) => ({ hit, index }))
    : plan.results.flatMap((hit, index) => index < 12 || hit.transition || index === plan.results.length - 1 ? [{ hit, index }] : []);
  for (const { hit, index } of shown) {
    const transition = hit.transition ? ` · ${t(hit.transition)}` : '';
    const row = `${fmt('Result', {
      part: limbLabel(hit.key), injury: hit.injury,
      previous: hit.current + hit.injury, current: hit.current, loss: hit.actorInjury
    })}${transition}`;
    const item = append(list, 'li', row);
    item.value = index + 1;
    if (hit.knockdown) append(item, 'div', `${htText('KnockdownHt')} · ${htDescription(hit.knockdown, htText)}`);
    if (hit.durationCheck) append(item, 'div', `${htText('DurationHt')} · ${htDescription(hit.durationCheck, htText)}`);
    if (hit.duration) append(item, 'div', `${htText(hit.duration)}${hit.months ? ` · ${htText('Months')}: ${hit.months}` : ''}`);
  }
  if (shown.length < plan.results.length) append(container, 'p', fmt('Condensed', { count: plan.results.length }));
}

function injuryCard(actor, plan, before) {
  const card = document.createElement('section');
  card.className = 'og-limb-result og-limb-card';
  append(card, 'strong', actor.name);
  append(card, 'p', fmt('Total', { before, after: before - plan.actorInjury, loss: plan.actorInjury }));
  const parts = readLimbHp(actor);
  function check(section, title, result) {
    if (!result) return;
    const block = append(section, 'section');
    append(block, 'strong', htText(title));
    const line = append(block, 'p');
    append(line, 'span', `HT: ${result.total}/${result.target} — `);
    const outcome = append(line, 'strong', htText(result.outcome));
    outcome.dataset.outcome = /failure/i.test(result.outcome) ? 'failure' : 'success';
    const modifiers = (result.modifiers ?? []).map(mod => `${htText(mod.key)} ${mod.amount > 0 ? '+' : ''}${mod.amount}`);
    if (result.subdue) modifiers.push(`${htText('Subdue')} +${result.subdue}`);
    if (modifiers.length) append(block, 'p', modifiers.join(' · '));
    if (result.consequence) append(block, 'p', htText(result.consequence));
    if (result.monthRoll != null) append(block, 'p', `${htText('OriginalMonths')}: ${result.monthRoll} ${htText('MonthUnit')}`);
  }
  const groups = new Map();
  for (const [index, hit] of plan.results.entries()) {
    if (!groups.has(hit.key)) groups.set(hit.key, []);
    groups.get(hit.key).push([index, hit]);
  }
  let hp = before;
  const totals = plan.results.map(hit => [hp, hp -= hit.actorInjury]);
  for (const [key, entries] of groups) {
    const group = append(card, 'section');
    group.className = 'og-limb-hit-group';
    append(group, 'strong', limbLabel(key));
    for (const [index, hit] of entries) {
      const section = append(group, 'div');
      if (plan.results.length > 1) append(section, 'strong', fmt('Hit', { index: index + 1 }));
      if (plan.results.length > 1)
        append(section, 'p', fmt('Total', { before: totals[index][0], after: totals[index][1], loss: hit.actorInjury }));
      append(section, 'p', fmt('LocalHp', { before: hit.current + hit.injury, after: hit.current, max: parts[key].max }));
      check(section, 'KnockdownHt', hit.knockdown);
      check(section, 'DurationHt', hit.durationCheck);
      if (hit.duration) {
        const block = append(section, 'section');
        append(block, 'strong', hit.transition === 'destroyed' ? t('destroyed') : htText(hit.duration));
        if (hit.months != null) append(block, 'p', `${htText('Recovery')}: ${hit.months} ${htText('MonthUnit')}`);
      }
    }
  }
  return card;
}

function selectField(parent, label, entries, value, change) {
  const wrapper = append(parent, 'label', label);
  const select = append(wrapper, 'select');
  for (const [id, name] of entries) append(select, 'option', name).value = id;
  select.value = value;
  select.addEventListener('change', () => change(select.value));
}

function render(app, root) {
  const state = states.get(app);
  if (!state || !root) return;
  state.root = root;
  root.querySelector('[data-og-limb-apply]')?.remove();
  const total = root.querySelector('#result-apply-injury');
  if (total?.dataset.ogLimbOriginal !== undefined) {
    total.value = total.dataset.ogLimbOriginal;
    delete total.dataset.ogLimbOriginal;
    total.removeAttribute('aria-label');
  }
  // Only release disabled attributes that this integration previously set.
  for (const button of root.querySelectorAll('[data-og-limb-blocked]')) {
    button.disabled = false;
    button.removeAttribute('aria-disabled');
    delete button.dataset.ogLimbBlocked;
  }
  for (const row of root.querySelectorAll('[data-og-limb-ht-hidden]')) {
    row.hidden = false;
    delete row.dataset.ogLimbHtHidden;
  }
  if (!active(app)) return;
  const calc = app._calculator;
  if (state.zone !== calc.hitLocation || state.selections.length !== calc._calculators.length) {
    state.zone = calc.hitLocation;
    state.selections = calc._calculators.map(() => ({ zone: state.zone, side: '' }));
  }
  const box = document.createElement('fieldset');
  box.className = 'og-limb-apply';
  box.dataset.ogLimbApply = '';
  append(box, 'legend', t('Title'));
  const zones = supportedZones(app);
  for (const [index, selection] of state.selections.entries()) {
    const row = append(box, 'div');
    append(row, 'strong', fmt('Hit', { index: index + 1 }));
    if (state.selections.length > 1) {
      selectField(row, t('Location'), zones.map(zone => [zone, zoneLabel(zone)]), selection.zone, zone => {
        selection.zone = zone;
        selection.side = '';
        render(app, root);
      });
    } else append(row, 'span', zoneLabel(selection.zone));
    if (SHARED.includes(selection.zone)) {
      selectField(row, t('Side'), [['', t('Choose')], ['left', t('Left')], ['right', t('Right')]], selection.side, side => {
        selection.side = side;
        render(app, root);
      });
    }
  }
  let blocked = true;
  let actual = '—';
  try {
    if (state.selections.some(s => !resolveLimbKey(s.zone, s.side))) append(box, 'p', t('ChooseAll'));
    else {
      const hits = calculateLimbHits(calc, state.selections, app.timesToApply, null);
      const plan = planLimbDamage(app.actor, hits);
      summarize(box, plan, app.actor.system.HP.value);
      const transitions = plan.results.filter(hit => hit.transition);
      if (transitions.length) {
        append(box, 'p', htText('Automatic'));
        const projected = append(box, 'ul');
        for (const [index, hit] of plan.results.entries()) {
          if (!hit.transition) continue;
          const target = htProfile(app.actor, hit.key, 'knockdown', hits[index].source).target;
          const permanent = plan.update[`${LIMB_HP_FLAG_PATH}.parts.${hit.key}.condition`]?.kind === 'destroyed';
          append(projected, 'li', `${limbLabel(hit.key)} · ${htText('KnockdownHt')} ${target} · ${permanent ? htText('permanent') : htText('DurationHt')}`);
        }
      }
      const max = app.actor.system.HP.max;
      const independent = plan.results.flatMap((hit, index) => {
        const { nativeCheck, zone } = hits[index];
        if (hit.transition || !nativeCheck) return [];
        if (nativeCheck.type === 'majorwound' && !(hit.actorInjury > max / 2)) return [];
        return [{ nativeCheck, zone }];
      });
      const nativeMajor = independent.some(entry => entry.zone === state.zone && entry.nativeCheck.type === 'majorwound');
      const nativeEye = independent.some(entry => entry.zone === state.zone && entry.nativeCheck.type === 'headvitalshit');
      const hide = ['#test-crippling', ...(!nativeMajor ? ['#test-major'] : []), ...(!nativeEye ? ['#test-vitals'] : [])];
      for (const selector of hide) for (const button of root.querySelectorAll(selector)) {
        const row = button.closest('[name=result-effect]');
        if (row && !row.hidden) {
          row.hidden = true;
          row.dataset.ogLimbHtHidden = '';
        }
      }
      for (const { nativeCheck, zone } of independent) {
        const selector = nativeCheck.type === 'majorwound' ? '#test-major' : '#test-vitals';
        if (zone === state.zone && root.querySelector(`${selector}:not([hidden])`)) continue;
        const modifier = -(nativeCheck.modifier ?? 0);
        const attribute = `HT${modifier > 0 ? '+' : ''}${modifier || ''}`;
        const button = append(box, 'button', `${zoneLabel(zone)} · ${htText('NativeCheck')} ${attribute}`);
        button.type = 'button';
        button.addEventListener('click', event => {
          event.preventDefault();
          event.stopPropagation();
          void app.actor.runOTF(`/r [!${attribute}]`);
        });
      }
      actual = plan.actorInjury;
      blocked = false;
    }
  } catch {
    append(box, 'p', t('Invalid'));
  }
  if (blocked || state.pending) {
    for (const button of root.querySelectorAll(applySelector)) {
      if (button.disabled) continue;
      button.dataset.ogLimbBlocked = '';
      button.disabled = true;
      button.setAttribute('aria-disabled', 'true');
    }
  }
  if (total) {
    total.dataset.ogLimbOriginal = total.value;
    total.value = actual;
    total.setAttribute('aria-label', t('AppliedTotal'));
  }
  const controls = root.querySelector('.apply-results');
  if (controls) controls.prepend(box);
  else (root.querySelector('form') ?? root).append(box);
}

function fingerprint(actor) {
  return JSON.stringify([actor.system.HP, actor.flags?.['olegurps-qol']?.limbHp]);
}

async function freshSource(doc) {
  const [fresh] = await doc.constructor.database.get(doc.constructor, {
    query: { _id: doc.id }, parent: doc.parent ?? undefined
  });
  if (!fresh) throw new Error(t('Conflict'));
  return fresh;
}

async function verifyFresh(actor) {
  // Query the server without overwriting the live Foundry document. Token delta
  // and base actor must both agree with this client's prepared synthetic actor.
  if (actor.isToken) {
    const token = actor.token;
    const base = game.actors.get(token.actorId);
    const [remoteToken, remoteBase] = await Promise.all([freshSource(token), freshSource(base)]);
    if (fingerprint(base) !== fingerprint(remoteBase)
      || JSON.stringify(token._source.delta) !== JSON.stringify(remoteToken._source.delta)) {
      throw new Error(t('Conflict'));
    }
  } else if (fingerprint(actor) !== fingerprint(await freshSource(actor))) {
    throw new Error(t('Conflict'));
  }
}

async function apply(app, state, keepOpen, publicly, request, assertLease) {
  const actor = app.actor;
  if (state.cancelled || !active(app)) return;
  if (!actor.canUserModify(game.user, 'update')) throw new Error(t('Permission'));
  const prior = actor.flags?.['olegurps-qol']?.limbHp?.appliedOperations ?? [];
  if (prior.includes(request.id)) return;
  const before = actor.system.HP.value;
  const snapshot = fingerprint(actor);
  const plan = planLimbDamage(actor, request.hits);
  const after = before - plan.actorInjury;
  if (!Number.isSafeInteger(after)) throw new Error(t('Invalid'));
  const data = {
    id: request.id, injury: plan.actorInjury, defender: actor.name, current: before,
    location: request.location, type: 'HP', resultsTable: null
  };
  const checks = await resolveLimbChecks(actor, plan, request.hits, 0);
  const summary = injuryCard(actor, plan, before);
  await verifyFresh(actor);
  if (state.cancelled || !active(app)) return;
  if (snapshot !== fingerprint(actor)) throw new Error(t('Conflict'));
  try { assertLease(); }
  catch { throw new Error(t('Conflict')); }
  const update = {
    ...plan.update, 'system.HP.value': after,
    [`${LIMB_HP_FLAG_PATH}.version`]: 1,
    [LEDGER]: [...prior.slice(-31), request.id]
  };
  const updated = await actor.update(update);
  if (!updated) throw new Error(t('Cancelled'));
  try { await syncLimbEffects(actor, checks.affected); }
  catch (error) {
    console.error('OleGURPS QOL | Limb injury effects', error);
    ui.notifications.warn(htText('EffectsFailed'));
  }
  // A chat failure must not invite the user to retry injury already committed.
  try {
    notifyExoticDisintegration(app);
    const attacker = game.actors.get(request.attacker);
    const message = await ChatMessage.create({
      user: game.user.id,
      speaker: ChatMessage.getSpeaker(attacker ? { actor: attacker } : { user: game.user }),
      content: summary.outerHTML,
      rolls: checks.rolls,
      ...(publicly ? {} : { whisper: actor.getOwners().map(user => user.id) })
    });
    if (message) {
      GURPS.lastInjuryRoll = data;
      GURPS.lastInjuryRolls[actor.id] = data;
      GURPS.lastInjuryRolls[message.id] = data;
    }
  } catch (error) {
    console.error('OleGURPS QOL | Limb damage chat', error);
    ui.notifications.warn(t('ChatFailed'));
  }
  if (!keepOpen) await app.close();
}

export function registerLimbHpApplyDamage() {
  Hooks.once('ready', initializeLimbApplyLock);
  Hooks.on('renderApplyDamageDialog', (app, html) => {
    const root = html?.[0] ?? html;
    if (typeof app.submitInjuryApply !== 'function' || !app._calculator?._calculators?.length) return;
    if (!states.has(app)) {
      const state = { zone: null, selections: [], pending: false, cancelled: false };
      states.set(app, state);
      const close = app.close;
      app.close = function (...args) {
        state.cancelled = true;
        return close.apply(this, args);
      };
      const original = app.submitInjuryApply;
      app.submitInjuryApply = async function (event, keepOpen, publicly) {
        if (state.pending) return;
        if (!active(this)) return original.call(this, event, keepOpen, publicly);
        if (event?.detail > 1) return;
        try {
          if (!supportedZones(this).includes(this._calculator.hitLocation)
            || state.zone !== this._calculator.hitLocation
            || state.selections.some(s => !resolveLimbKey(s.zone, s.side))) {
            ui.notifications.warn(t('ChooseAll'));
            return;
          }
          const id = generateId();
          const request = {
            id, location: state.selections.every(s => s.zone === state.selections[0].zone)
              ? state.selections[0].zone : null,
            attacker: this._calculator.attacker,
            hits: calculateLimbHits(this._calculator, state.selections, this.timesToApply, id)
          };
          state.pending = true;
          render(this, state.root);
          await withLimbActorLock(this.actor,
            assertLease => apply(this, state, keepOpen, publicly, request, assertLease));
        } catch (error) {
          console.error('OleGURPS QOL | Limb damage', error);
          ui.notifications.error(error.message || t('Invalid'));
        } finally {
          state.pending = false;
          if (!state.cancelled) render(this, state.root);
        }
      };
    }
    const state = states.get(app);
    state.cancelled = false;
    open.add(app);
    const repeat = root.querySelector('#apply-multiple');
    if (repeat && !boundRepeats.has(repeat)) {
      boundRepeats.add(repeat);
      repeat.addEventListener('change', () => queueMicrotask(() => render(app, root)));
    }
    render(app, root);
  });
  Hooks.on('closeApplyDamageDialog', app => {
    const state = states.get(app);
    if (state) state.cancelled = true;
    open.delete(app);
  });
  const refresh = actor => {
    for (const app of open) if (!actor || app.actor.uuid === actor.uuid) render(app, states.get(app).root);
  };
  Hooks.on('updateActor', actor => refresh(actor));
  Hooks.on('updateActorDelta', delta => { if (delta.parent?.actor) refresh(delta.parent.actor); });
  Hooks.on('updateSetting', setting => {
    if (setting.key === 'olegurps-qol.limbHpEnabled') refresh();
  });
}
