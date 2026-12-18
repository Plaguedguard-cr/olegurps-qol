import { LIMB_HP_SETTING, LIMB_MEDICAL_TLS, adjustLimbRecovery, planLimbEdit, readLimbHp, resolveLimbKey } from './limb-hp.js';
import { htDescription, rollLimbHt } from './limb-hp-ht.js';
import { limbConsequences, syncLimbEffects } from './limb-hp-effects.js';
import { withLimbActorLock } from './limb-hp-apply-lock.js';

const text = key => game.i18n.localize(`OleGURPS.LimbHP.${key}`);
const htText = key => game.i18n.localize(`OleGURPS.LimbHT.${key}`);
const sheets = new Map();
const dialogs = new Map();
const writes = new Map();
const states = ['healthy', 'pending', 'temporary', 'lasting', 'permanent', 'destroyed'];

function node(tag, className, label) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (label != null) element.textContent = label;
  return element;
}

function button(className, label, action) {
  const element = node('button', className);
  element.type = 'button';
  element.title = label;
  element.setAttribute('aria-label', label);
  element.addEventListener('click', event => {
    event.stopPropagation();
    action();
  });
  return element;
}

function canEdit(actor) {
  return actor.canUserModify(game.user, 'update');
}

function stateOf(part) {
  if (!part.condition) return 'healthy';
  if (part.condition.kind === 'destroyed') return 'destroyed';
  return part.condition.duration;
}

function write(actor, edit) {
  const uuid = actor.uuid;
  const pending = (writes.get(uuid) ?? Promise.resolve()).then(() => withLimbActorLock(actor, async assertLease => {
    if (!canEdit(actor)) return;
    const update = planLimbEdit(actor, edit);
    if (update && Object.keys(update).length) {
      assertLease();
      if (await actor.update(update)) await syncLimbEffects(actor);
    }
  })).catch(error => {
    console.error('OleGURPS QOL | Limb HP:', error);
    ui.notifications.error(text('SaveError'));
  });
  writes.set(uuid, pending);
  return pending.finally(() => {
    if (writes.get(uuid) === pending) writes.delete(uuid);
  });
}

export function limbKeysForRow(zone) {
  return ['Hand', 'Foot', 'Eye'].includes(zone)
    ? ['left', 'right'].map(side => resolveLimbKey(zone, side))
    : [resolveLimbKey(zone)].filter(Boolean);
}

function sideLabel(key) {
  return text(key.endsWith('-left') ? 'Left' : 'Right');
}

function locationLabel(zone) {
  const key = `GURPS.hitLocation${zone}`;
  return game.i18n.has(key) ? game.i18n.localize(key) : zone;
}

function hpField(actor, key, part, zone, editable, paired) {
  const element = node('span', 'og-limb-value');
  element.dataset.state = stateOf(part);
  element.title = text(stateOf(part));
  if (paired) element.append(node('span', 'og-limb-side', sideLabel(key)));
  const valueLabel = `${part.current}/${part.max}`;
  if (!editable) {
    element.append(node('span', '', valueLabel));
    return element;
  }
  const label = `${locationLabel(zone)} · ${sideLabel(key)} · HP`;
  const trigger = button('og-limb-hp-value', label, () => {
    if (element.querySelector('input')) return;
    const input = node('input', 'og-limb-current');
    input.type = 'text';
    input.inputMode = 'text';
    input.value = part.current;
    input.setAttribute('aria-label', label);
    let cancelled = false;
    input.addEventListener('keydown', event => {
      if (!['Enter', 'Escape'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      cancelled = event.key === 'Escape';
      input.blur();
      if (trigger.isConnected) trigger.focus();
    });
    input.addEventListener('change', event => event.stopPropagation());
    input.addEventListener('blur', () => {
      const value = input.value.trim();
      const latest = readLimbHp(actor)?.[key];
      input.remove();
      trigger.style.visibility = '';
      if (cancelled || !latest) return;
      if (!/^-?\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) > latest.max) {
        ui.notifications.warn(text('InvalidHp'));
        return;
      }
      if (Number(value) !== latest.current) {
        void write(actor, { type: 'setHp', key, current: Number(value) });
      }
    }, { once: true });
    trigger.style.visibility = 'hidden';
    element.append(input);
    input.focus();
    input.select();
  });
  trigger.textContent = valueLabel;
  element.append(trigger);
  return element;
}

function displayHt(label, result) {
  const value = result ? htDescription(result, htText) : text('NoRoll');
  return node('p', 'og-limb-ht', `${text(label)} · ${value}`);
}

async function manualHt(actor, key, title, check) {
  try {
    await withLimbActorLock(actor, async assertLease => {
      const part = readLimbHp(actor)?.[key];
      if (!canEdit(actor) || !part?.condition || (check === 'duration' && part.condition.kind === 'destroyed')) return;
      const source = part.condition.destruction ?? part.condition.onset;
      const { result, rolls } = await rollLimbHt(actor, key, check, { source });
      if (JSON.stringify(readLimbHp(actor)?.[key]?.condition) !== JSON.stringify(part.condition)) return;
      const update = planLimbEdit(actor, { type: 'recordHt', key, check, ...result });
      assertLease();
      if (!await actor.update(update)) return;
      const statuses = new Set();
      if (result.consequence === 'Knockdown') { statuses.add('prone'); statuses.add('stun'); }
      if (result.consequence === 'Unconscious') { statuses.add('prone'); statuses.add('unconscious'); }
      try { await syncLimbEffects(actor, { [key]: statuses }); }
      catch (error) {
        console.error('OleGURPS QOL | Limb HT effects', error);
        ui.notifications.warn(htText('EffectsFailed'));
      }
      const summary = node('div', 'og-limb-result', `${actor.name} · ${title}`);
      summary.append(displayHt(check === 'knockdown' ? 'KnockdownHt' : 'DurationHt', result));
      if (result.duration) summary.append(node('p', '', `${htText(result.duration)}${result.months ? ` · ${htText('Months')}: ${result.months}` : ''}`));
      try {
        await ChatMessage.create({
          speaker: ChatMessage.getSpeaker({ actor }), content: summary.outerHTML, rolls,
          whisper: actor.getOwners().map(user => user.id)
        });
      } catch (error) {
        console.error('OleGURPS QOL | Limb HT chat', error);
        ui.notifications.warn(game.i18n.localize('OleGURPS.LimbApply.ChatFailed'));
      }
    });
  } catch (error) {
    console.error('OleGURPS QOL | Limb HT', error);
    ui.notifications.error(htText('RollFailed'));
  }
}

function openConditions(actor, zone, keys) {
  const id = JSON.stringify([actor.uuid, zone]);
  const existing = dialogs.get(id);
  if (existing) {
    existing.bringToFront();
    return;
  }
  const App = foundry.applications.api.ApplicationV2;
  class LimbConditionApp extends App {
    static DEFAULT_OPTIONS = {
      classes: ['olegurps-qol', 'og-limb-dialog'],
      position: { width: 360, height: 'auto' }
    };

    async _renderHTML() {
      const content = node('div', 'standard-form');
      const parts = readLimbHp(actor);
      if (!parts) return content;
      const editable = canEdit(actor);
      for (const key of keys) {
        const part = parts[key];
        const section = node('fieldset', 'og-limb-details');
        const title = keys.length > 1 ? sideLabel(key) : locationLabel(zone);
        section.append(node('legend', '', `${title} · ${part.current}/${part.max} HP`));
        section.append(node('p', '', text(stateOf(part))));
        if (part.condition?.duration === 'lasting') {
          const duration = part.condition.durationHt;
          if (adjustLimbRecovery(part.condition, 0)) {
            section.append(node('p', '', `${htText('OriginalMonths')}: ${duration.monthRoll}`));
            const medicalLabel = node('label', 'og-limb-medical', htText('Physician'));
            const medical = node('select');
            for (const tl of LIMB_MEDICAL_TLS) {
              const option = node('option', '', htText(`TL${tl}`));
              option.value = tl;
              medical.append(option);
            }
            medical.value = LIMB_MEDICAL_TLS.includes(duration.medicalTL) ? duration.medicalTL : 0;
            medical.disabled = !editable;
            medical.addEventListener('change', () => void write(actor, { type: 'medicalTL', key, medicalTL: Number(medical.value) }));
            medicalLabel.append(medical);
            section.append(medicalLabel, node('p', '', `${htText('MedicalModifier')}: ${duration.medicalModifier ?? 0}`));
          } else section.append(node('p', '', htText('MissingMonthRoll')));
          section.append(node('p', '', `${htText('Recovery')}: ${part.condition.months} ${htText('MonthUnit')}`));
        }
        section.append(displayHt('KnockdownHt', part.condition?.knockdownHt));
        section.append(displayHt('DurationHt', part.condition?.durationHt));
        if (part.condition) {
          for (const consequence of limbConsequences(key, part.condition))
            section.append(node('p', 'og-limb-consequence', htText(consequence)));
        }
        if (editable) {
          if (part.condition) {
            const actions = node('div', 'og-limb-ht-actions');
            const rollButton = (check, caption) => {
              const control = button('', caption, async () => {
                if (control.disabled) return;
                for (const b of actions.querySelectorAll('button')) b.disabled = true;
                await manualHt(actor, key, `${locationLabel(zone)} · ${sideLabel(key)}`, check);
                for (const b of actions.querySelectorAll('button')) b.disabled = false;
              });
              control.textContent = caption;
              return control;
            };
            actions.append(rollButton('knockdown', htText('RollKnockdown')));
            if (part.condition.kind !== 'destroyed') actions.append(rollButton('duration', htText('RollDuration')));
            section.append(actions);
          }
          const form = node('form', 'og-limb-condition-form');
          const state = node('select');
          state.setAttribute('aria-label', text('Condition'));
          for (const value of states) {
            const option = node('option', '', text(value));
            option.value = value;
            state.append(option);
          }
          state.value = stateOf(part);
          const months = node('input');
          months.type = 'number';
          months.min = '1';
          months.step = '1';
          months.required = true;
          months.setAttribute('aria-label', text('Months'));
          months.title = text('Months');
          months.value = part.condition?.months ?? 1;
          const toggleMonths = () => { months.hidden = months.disabled = state.value !== 'lasting'; };
          state.addEventListener('change', toggleMonths);
          toggleMonths();
          const apply = node('button', '', text('SaveCondition'));
          apply.type = 'submit';
          form.addEventListener('submit', async event => {
            event.preventDefault();
            if (apply.disabled) return;
            apply.disabled = true;
            const change = state.value === 'healthy' ? { type: 'clearCondition', key }
              : { type: 'setCondition', key, state: state.value, months: Number(months.value) };
            await write(actor, change);
            if (apply.isConnected) apply.disabled = false;
          });
          form.append(state, months, apply);
          section.append(form);
        }
        content.append(section);
      }
      return content;
    }

    _replaceHTML(result, content) { content.replaceChildren(result); }
    _onClose(options) {
      dialogs.delete(id);
      super._onClose(options);
    }
  }
  const app = new LimbConditionApp({ window: { title: `${locationLabel(zone)} · ${text('Condition')}` } });
  dialogs.set(id, app);
  app.actor = actor;
  app.render({ force: true });
}

function refreshSheet(sheet, root) {
  root.querySelectorAll('[data-og-limb]').forEach(element => element.remove());
  root.querySelectorAll('.og-limb-grid').forEach(element => element.classList.remove('og-limb-grid'));
  const actor = sheet.actor;
  if (actor?.limited) return;
  const parts = readLimbHp(actor);
  if (!parts) return;
  const editable = sheet.isEditable !== false && canEdit(actor);
  const zones = Object.values(actor.system.hitlocations).map(entry => entry.where);

  for (const table of root.querySelectorAll('#location, .ms-locations-table')) {
    const modern = table.matches('.ms-locations-table');
    const dr = [...table.querySelectorAll(modern ? ':scope > .ms-loc-row > .ms-loc-dr' : ':scope > .dr:not(.header)')];
    const header = table.querySelector(modern ? ':scope > .ms-loc-header > span:last-child' : ':scope > .dr.header');
    const title = modern ? table.parentElement.querySelector(':scope > .ms-section-header') : table.firstElementChild;
    if (!header || !title || dr.length !== zones.length) continue;
    table.classList.add('og-limb-grid');
    const cell = modern ? node('span', 'og-limb-hp-header', 'HP')
      : node('div', 'header og-limb-hp-header', 'HP');
    cell.dataset.ogLimb = '';
    header.before(cell);
    if (editable) {
      const restore = button('og-limb-icon og-limb-restore', text('RestoreAll'),
        () => void write(actor, { type: 'restoreAll' }));
      restore.dataset.ogLimb = '';
      const icon = node('i', 'fa-solid fa-rotate-left');
      icon.setAttribute('aria-hidden', 'true');
      restore.append(icon);
      title.append(restore);
    }
    for (const [index, anchor] of dr.entries()) {
      const zone = zones[index];
      const keys = limbKeysForRow(zone);
      const cell = node('div', 'og-limb-hp-cell');
      cell.dataset.ogLimb = '';
      for (const key of keys) cell.append(hpField(actor, key, parts[key], zone, editable, keys.length > 1));
      if (keys.length) {
        const info = button('og-limb-icon', `${locationLabel(zone)} · ${text('Condition')}`,
          () => openConditions(actor, zone, keys));
        info.textContent = '?';
        cell.append(info);
      }
      anchor.before(cell);
    }
  }
}

export function registerLimbHpSheetHooks() {
  Hooks.on('renderActorSheet', (sheet, html) => {
    const root = html?.[0] ?? html;
    if (!root?.querySelector || !root.querySelector('#location, .ms-locations-table')) return;
    sheets.set(sheet, root);
    refreshSheet(sheet, root);
  });
  Hooks.on('closeActorSheet', sheet => sheets.delete(sheet));
  const refresh = actor => {
    for (const [sheet, root] of sheets) {
      if (!actor || sheet.actor?.uuid === actor.uuid) refreshSheet(sheet, root);
    }
    for (const app of dialogs.values()) {
      if (actor && app.actor.uuid !== actor.uuid) continue;
      if (readLimbHp(app.actor)) app.render();
      else app.close();
    }
  };
  Hooks.on('updateActor', (actor, changes) => {
    if (changes.system || changes.flags || changes.ownership) refresh(actor);
  });
  // Synthetic actor changes can arrive as ActorDelta updates on another client.
  Hooks.on('updateActorDelta', delta => {
    const actor = delta.parent?.actor;
    if (actor) refresh(actor);
  });
  Hooks.on('updateSetting', setting => {
    if (setting.key === `olegurps-qol.${LIMB_HP_SETTING}`) refresh();
  });
}
