import {grenadeMapContext, grenadeTokenOrigin, measureGrenadeDistance} from './grenade-map.js';
import {readMeleePosture} from './melee-penalty-techniques.js';
import {mineEscape as esc} from './mine-localization.js';

const labels = {
  Group: ['Взорвать всё', 'Detonate all'],
  Tokens: ['Добавить цель с карты', 'Add token target'],
  Shift: ['Shift + нажатие добавляет все отмеченные цели', 'Shift + click adds all targeted tokens'],
  Actor: ['Персонаж', 'Actor'],
  Add: ['Добавить персонажа', 'Add actor'],
  Remove: ['Убрать цель', 'Remove target'],
  Empty: ['Добавьте цели для расчёта.', 'Add targets to resolve.'],
  NoToken: ['Отметьте цель на карте исходной сцены.', 'Target a token on the source scene.'],
  Distance: ['До взрыва, ярды', 'From blast, yards'],
  Horizontal: ['По горизонтали, ярды', 'Horizontal, yards'],
  Posture: ['Положение тела', 'Posture'],
  Calculate: ['Рассчитать', 'Calculate'],
  Run: ['Рассчитать оставшиеся', 'Calculate remaining'],
  Cancel: ['Отмена', 'Undo'],
  Pending: ['Ожидает расчёта', 'Pending'],
  Running: ['Идёт расчёт', 'Calculating'],
  Done: ['Рассчитано', 'Calculated'],
  Close: ['Закрыть', 'Close'],
  InvalidDistance: ['Укажите неотрицательное расстояние до взрыва.', 'Enter a nonnegative distance from the blast.'],
  Failed: ['Расчёт не завершён.', 'Calculation did not complete.'],
  standing: ['Стоя', 'Standing'],
  crouching: ['Пригнувшись', 'Crouching'],
  kneeling: ['На коленях', 'Kneeling'],
  crawling: ['Ползком', 'Crawling'],
  sitting: ['Сидя', 'Sitting'],
  lying: ['Лёжа', 'Lying']
};
export const blastText = (key, runtime = globalThis) => labels[key][runtime.game?.i18n?.lang === 'en' ? 1 : 0];

const postureKey = key => ({prone:'lying', supine:'lying', kneel:'kneeling', crouch:'crouching', crawl:'crawling', sit:'sitting'})[key] ?? key;
const postures = ['standing', 'crouching', 'kneeling', 'crawling', 'sitting', 'lying'];
export const blastPostureModifier = key => key === 'standing' ? 0 : -2;
export function detectBlastPosture(actor) {
  const state = postureKey(readMeleePosture(actor).value);
  if (state && state !== 'standing') return state;
  const statuses = [...(actor?.statuses ?? [])];
  for (const effect of actor?.appliedEffects ?? actor?.effects ?? []) {
    if (effect.disabled || effect.isSuppressed || effect.active === false) continue;
    statuses.push(...(effect.statuses ?? []));
    if (effect.flags?.gurps?.effect?.type === 'posture') statuses.push(effect.getFlag?.('core', 'statusId'));
  }
  return statuses.map(postureKey).find(key => key !== 'standing' && postures.includes(key)) ?? 'standing';
}

export function blastActor(target, runtime = globalThis) {
  const g = target.geometry;
  if (!g) return runtime.game.actors.get(target.actorId);
  const actor = runtime.game.scenes?.get(g.sceneId)?.tokens.get(g.tokenId)?.actor;
  return actor?.id === target.actorId ? actor : null;
}

export function blastTokenTargets(origin, all, runtime = globalThis) {
  const tokens = [...(runtime.game.user.targets ?? [])].filter(token => {
    const doc = token.document ?? token;
    return doc.actor && doc.parent?.id === origin?.sceneId;
  });
  return (all ? tokens : tokens.slice(0, 1)).map(token => {
    const doc = token.document ?? token;
    return {id: 'token.' + doc.parent.id + '.' + doc.id, actorId: doc.actor.id, name: doc.name,
      img: doc.texture?.src ?? doc.actor.img, geometry: {sceneId: doc.parent.id, tokenId: doc.id}};
  });
}

export function blastActorTarget(actor) {
  return {id: 'actor.' + actor.id, actorId: actor.id, name: actor.name, img: actor.img};
}

export function mergeBlastTargets(list, additions) {
  for (const row of additions) {
    if (!list.some(target => target.id === row.id ||
      (row.geometry && target.geometry?.sceneId === row.geometry.sceneId && target.geometry.tokenId === row.geometry.tokenId) ||
      (row.actorId && target.actorId === row.actorId && (!row.geometry || !target.geometry)))) list.push(row);
  }
  return list;
}

export function snapshotBlastTarget(row, origin, runtime = globalThis) {
  if(row.progress?.values)return row;
  const actor = blastActor(row, runtime);
  const context = origin && row.geometry ? grenadeMapContext(runtime) : null;
  const doc = row.geometry && runtime.game.scenes.get(row.geometry.sceneId)?.tokens.get(row.geometry.tokenId);
  const point = doc && origin?.sceneId === context?.sceneId ? grenadeTokenOrigin(doc, runtime) : null;
  const automatic = row.automatic ??= {};
  const update = (key,value) => {
    if(row[key]==null||row[key]===automatic[key])row[key]=value;
    automatic[key]=value;
  };
  if (point) {
    row.geometry.point = point;
    update('distance',measureGrenadeDistance(origin, point, runtime));
    update('elevationFeet',Number(doc.elevation ?? 0) * context.yardsPerUnit * 3 - Number(origin.groundElevationFeet ?? 0));
    row.bearing = (Math.atan2(point.x - origin.x, origin.y - point.y) * 180 / Math.PI + 360) % 360;
  }
  if(!row.processed)update('posture',row.postureModifier === -2 && !row.posture ? 'lying' : detectBlastPosture(actor));
  row.postureModifier = blastPostureModifier(row.posture);
  row.sm ??= Math.trunc(Number(actor?.system?.traits?.sizemod) || 0);
  row.img ??= actor?.img;
  return row;
}

export function blastTargetControls(origin, runtime = globalThis) {
  const t = key => esc(blastText(key, runtime));
  const actors = runtime.game.actors.filter(actor => actor.visible ?? actor.isOwner);
  return `<div class="og-blast-add">
    ${origin ? `<button type="button" data-blast-add="tokens" title="${t('Shift')}">${t('Tokens')}</button>` : ''}
    <select data-blast-actor aria-label="${t('Actor')}"><option value="">${t('Actor')}</option>
    ${actors.map(actor => `<option value="${esc(actor.id)}">${esc(actor.name)}</option>`).join('')}</select>
    <button type="button" data-blast-add="actor">${t('Add')}</button></div>`;
}

export function targetsFromControl(button, root, origin, shiftKey, runtime = globalThis) {
  if (button.dataset.blastAdd === 'tokens') {
    const rows = blastTokenTargets(origin, shiftKey, runtime);
    if (!rows.length) throw Error(blastText('NoToken', runtime));
    return rows;
  }
  const actor = runtime.game.actors.get(root.querySelector('[data-blast-actor]').value);
  return actor ? [blastActorTarget(actor)] : [];
}

export function pendingBlastTargets(rows, single = null) {
  return rows.filter(row => !row.processed && (!single || row === single));
}

export async function openBlastTargets({name, rows, origin, initialize, calculate, details, capture, onChange, range,
  horizontal = false, runtime = globalThis}) {
  const t = key => esc(blastText(key, runtime));
  const dialog = new runtime.foundry.applications.api.DialogV2({
    classes: ['olegurps-qol'], window: {title: blastText('Group', runtime) + ' – ' + name, minimizable: true},
    position: {width: 620}, modal: false, content: '<div class="og-blast-group"></div>',
    buttons: [{action: 'close', label: blastText('Close', runtime)}]
  });
  await dialog.render({force: true});
  const root = dialog.element.querySelector('.og-blast-group');
  let busy = false;
  const calculating = new Set();
  for (const row of rows) if(!row.processed)initialize(row);
  const render = () => {
    const disabled = busy ? 'disabled' : '';
    root.innerHTML = blastTargetControls(origin, runtime) + `<div class="og-blast-list">${rows.map((row, i) => `
      <section class="og-blast-target ${row.processed ? 'og-blast-done' : ''}" data-blast-row="${i}">
        <div class="og-blast-line">
          <div class="og-blast-name">${row.img ? `<img alt="" src="${esc(row.img)}">` : ''}<strong>${esc(row.name)}</strong></div>
          <label>${t(horizontal ? 'Horizontal' : 'Distance')}<input data-blast-distance type="number" min="0" step="any"
            value="${esc(row.distance ?? '')}" ${busy || row.processed || row.progress?.values ? 'disabled' : ''}></label>
          <label>${t('Posture')}<select data-blast-posture ${busy || row.processed || row.progress?.values ? 'disabled' : ''}>
            ${postures.map(key => `<option value="${key}" ${key === row.posture ? 'selected' : ''}>${t(key)}</option>`).join('')}
          </select></label>
          <div class="og-blast-status"><span>${t(row.processed ? 'Done' : calculating.has(row) ? 'Running' : row.error ? 'Failed' : 'Pending')}</span>
            <button type="button" data-blast-action="${row.processed ? 'undo' : 'one'}" ${disabled}>${t(row.processed ? 'Cancel' : 'Calculate')}</button></div>
          <button type="button" data-blast-action="remove" title="${t('Remove')}" aria-label="${t('Remove')}" ${disabled}>×</button>
        </div>${range ? `<p class="og-blast-range">${t('Distance')} <output>${esc(range(row))}</output></p>` : ''}
        ${row.error ? `<p class="og-blast-error" role="status">${esc(row.error)}</p>` : ''}
        ${!busy && !row.processed && details ? details(row, i) : ''}
      </section>`).join('') || `<p>${t('Empty')}</p>`}</div>
      <button type="button" data-blast-action="all" ${busy || !pendingBlastTargets(rows).length ? 'disabled' : ''}>${t('Run')}</button>`;
  };
  function read() {
    for (const element of root.querySelectorAll('[data-blast-row]')) {
      const row = rows[Number(element.dataset.blastRow)];
      if (row.processed) continue;
      const distance = element.querySelector('[data-blast-distance]').valueAsNumber;
      row.distance = Number.isFinite(distance) ? distance : '';
      row.posture = element.querySelector('[data-blast-posture]').value;
      row.postureModifier = blastPostureModifier(row.posture);
      capture?.(element, row);
      if(range)element.querySelector('output').value=range(row);
    }
  }
  root.addEventListener('change', () => { if (!busy) {read(); onChange?.();} });
  root.addEventListener('click', async event => {
    const button = event.target.closest('[data-blast-add],[data-blast-action]');
    if (!button || busy) return;
    event.preventDefault();
    read();
    const row = rows[Number(button.closest('[data-blast-row]')?.dataset.blastRow)];
    const action = button.dataset.blastAction;
    try {
      if (button.dataset.blastAdd) {
        mergeBlastTargets(rows, targetsFromControl(button, root, origin, event.shiftKey, runtime).map(initialize));
      } else if (action === 'remove') {
        rows.splice(rows.indexOf(row), 1);
      } else if (action === 'undo') {
        row.processed = false;
        delete row.progress;
        delete row.error;
      } else {
        const pending = pendingBlastTargets(rows, action === 'one' ? row : null);
        if (pending.some(target => !Number.isFinite(target.distance) || target.distance < 0))
          throw Error(blastText('InvalidDistance', runtime));
        busy = true;
        for(const target of pending)calculating.add(target);
        render();
        await calculate(pending);
      }
    } catch (error) {
      runtime.ui.notifications.error(error.message || blastText('Failed', runtime));
    } finally {
      busy = false;
      calculating.clear();
      if (root.isConnected) render();
      onChange?.();
    }
  });
  render();
  return dialog;
}
