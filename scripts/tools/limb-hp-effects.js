import { LIMB_HP_SETTING, readLimbHp } from './limb-hp.js';

const MODULE = 'olegurps-qol';
const queue = new Map();
const t = key => game.i18n.localize(`OleGURPS.LimbHT.${key}`);

export function limbConsequences(key, condition) {
  const [part] = key.split('-');
  const description = { hand: 'Hand', arm: 'Arm', foot: 'Foot', leg: 'Leg', eye: 'Eye' }[part];
  if (condition?.kind !== 'destroyed') return [description];
  const hit = condition.destruction;
  return [description, !hit ? 'DestroyedUnknown' : hit.damageType === 'cut' || hit.explosion ? 'Severed' : 'Destroyed'];
}

function owned(actor) {
  return [...actor.effects].filter(effect => effect.flags?.[MODULE]?.limbEffect?.actor === actor.uuid);
}

async function effectData(actor, key, name, sources, status) {
  let data;
  if (status && status !== 'unconscious' && Object.values(CONFIG.statusEffects).some(effect => effect.id === status)) {
    const Effect = CONFIG.ActiveEffect.documentClass;
    const native = await Effect.fromStatusEffect(status, { parent: actor });
    data = native.toObject();
    delete data._id;
  } else {
    data = {
      name, img: status === 'unconscious' ? 'systems/gurps/icons/statuses/dd-condition-unconscious.webp'
        : 'icons/svg/blood.svg'
    };
  }
  data.flags ??= {};
  data.flags[MODULE] = { limbEffect: { actor: actor.uuid, key, sources } };
  return data;
}

async function reconcile(actor, affected) {
  if (!actor.canUserModify(game.user, 'update')) return;
  const effects = owned(actor);
  const parts = readLimbHp(actor);
  if (!parts) {
    const updates = effects.filter(effect => !effect.disabled).map(effect => ({ _id: effect.id, disabled: true }));
    if (updates.length) await actor.updateEmbeddedDocuments('ActiveEffect', updates);
    return;
  }
  const desired = new Map();
  for (const [part, data] of Object.entries(parts)) {
    if (!data.condition) continue;
    const [kind, side] = part.split('-');
    const label = game.i18n.format('OleGURPS.LimbHT.Marker', {
      part: t(kind), side: t(side), state: t(data.condition.kind === 'destroyed' ? 'Destroyed' : 'Crippled')
    });
    const inherited = actor.isToken && [...actor.effects].some(effect => {
      const marker = effect.flags?.[MODULE]?.limbEffect;
      return marker?.key === part && marker.actor !== actor.uuid && !effect.disabled && effect.name === label;
    });
    if (!inherited) desired.set(part, { name: label, sources: [part] });
  }
  if (parts['eye-left'].condition && parts['eye-right'].condition) {
    desired.set('blind', { name: t('Blind'), status: 'blind', sources: ['eye-left', 'eye-right'] });
  }
  // Only maintain transient outcomes that still exist or were just inflicted.
  // A native recovery/removal is not reversed when some other wound is edited.
  for (const status of ['prone', 'stun', 'unconscious']) {
    const old = effects.find(e => e.flags[MODULE].limbEffect.key === status);
    const sources = new Set((old?.flags[MODULE].limbEffect.sources ?? []).filter(key => parts[key]?.condition));
    for (const [part, newStatuses] of Object.entries(affected)) if (newStatuses.has(status)) sources.add(part);
    if (sources.size) desired.set(status, { name: t(status), status, sources: [...sources] });
  }
  const updates = [];
  const deletes = [];
  for (const effect of effects) {
    const key = effect.flags[MODULE].limbEffect.key;
    const record = desired.get(key);
    if (!record) { deletes.push(effect.id); continue; }
    if (effect.disabled || (!record.status && effect.name !== record.name)
      || JSON.stringify(effect.flags[MODULE].limbEffect.sources) !== JSON.stringify(record.sources)) {
      updates.push({
        _id: effect.id, disabled: false, ...(record.status ? {} : { name: record.name }),
        [`flags.${MODULE}.limbEffect.sources`]: record.sources
      });
    }
    desired.delete(key);
  }
  const creates = [];
  for (const [key, record] of desired) {
    if (record.status && [...actor.effects].some(e => !e.disabled && e.statuses.has(record.status))) continue;
    creates.push(await effectData(actor, key, record.name, record.sources, record.status));
  }
  if (deletes.length) await actor.deleteEmbeddedDocuments('ActiveEffect', deletes);
  if (updates.length) await actor.updateEmbeddedDocuments('ActiveEffect', updates);
  if (creates.length) await actor.createEmbeddedDocuments('ActiveEffect', creates);
}

export function syncLimbEffects(actor, affected = {}) {
  const id = actor.uuid;
  const work = (queue.get(id) ?? Promise.resolve()).catch(() => {}).then(() => reconcile(actor, affected));
  queue.set(id, work);
  return work.finally(() => { if (queue.get(id) === work) queue.delete(id); });
}

export function registerLimbEffectHooks() {
  const refreshWorld = async () => {
    if (!game.user.isGM || game.users.activeGM?.id !== game.user.id) return;
    const eligible = actor => actor?.flags?.[MODULE]?.limbHp || (actor && owned(actor).length);
    const actors = [...game.actors].filter(eligible);
    for (const scene of game.scenes) for (const token of scene.tokens) {
      if (!token.actorLink && (token._source.delta?.flags?.[MODULE]?.limbHp || token._source.delta?.effects?.length)
        && eligible(token.actor)) actors.push(token.actor);
    }
    for (const actor of actors) {
      try { await syncLimbEffects(actor); }
      catch (error) { console.error('OleGURPS QOL | Limb status synchronization', error); }
    }
  };
  Hooks.once('ready', () => void refreshWorld());
  Hooks.on('updateSetting', setting => {
    if (setting.key === `${MODULE}.${LIMB_HP_SETTING}`) void refreshWorld();
  });
}
