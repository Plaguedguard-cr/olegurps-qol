import {moduleText} from '../localization.js';
import {withSceneLessDamageLayer} from './gga-scene-less-damage.js';

const scope = 'olegurps-qol';

export async function createExplosionDamageCard({source, speaker, rows, target = null, flags = {}}, runtime = globalThis) {
  const builder = new runtime.GURPS.DamageChat();
  const payload = [];
  for (const row of rows) {
    const diceText = String(row.value ?? row.formula) + (row.divisor !== 1 ? '(' + row.divisor + ')' : '');
    const dice = builder._getDiceData(diceText, row.type, [], null, row.nativeModifier ?? null);
    if (!dice) throw Error(moduleText('OleGURPS.Grenade.InvalidFormula'));
    payload.push(await builder._createDraggableSection(source, dice, row.targetName ?? '', [], row.location ?? null));
  }
  const first = rows[0];
  const content = await runtime.renderTemplate('systems/gurps/templates/damage-message.hbs', {
    draggableData: payload, rolled: first.value === undefined, dice: String(first.value ?? first.formula), loaded: false,
    damageTypeText: first.type + (first.nativeModifier ? ' ' + first.nativeModifier : ''), modifiers: [],
    userTarget: null, hitlocation: first.location, numtimes: ''
  });
  return runtime.ChatMessage.create({
    speaker, content, rolls: payload.map(row => row.roll),
    flags: {
      gurps: {transfer: {type: 'damageItem', payload, userTarget: null}},
      [scope]: {...flags, ...(target ? {explosionDamageTarget: target} : {})}
    }
  });
}

export function installExplosionDamageApplication(runtime = globalThis) {
  const bind = (message, html) => {
    const root = html?.querySelector ? html : html?.[0];
    const card = root?.querySelector('.damage-chat-message');
    const flags = message.flags?.[scope];
    const target = flags?.explosionDamageTarget;
    const chooseActor = !target && !runtime.canvas?.tokens && flags?.damageLink?.status === 'linked';
    const transfer = message.flags?.gurps?.transfer;
    if (!card || !(target || chooseActor) || !message.isContentVisible || transfer?.type !== 'damageItem' ||
        card.querySelector('[data-olegurps-explosion-apply]')) return;
    let selector;
    if (chooseActor) {
      const actors = runtime.game.actors.filter(actor => actor.isOwner);
      if (!actors.length) return;
      selector = runtime.document.createElement('select');
      const label = moduleText('OleGURPS.Grenade.ChooseDamageTarget');
      selector.setAttribute('aria-label', label);
      for (const [id, name] of [['', label], ...actors.map(actor => [actor.id, actor.name])]) {
        const option = runtime.document.createElement('option');
        option.value = id;
        option.textContent = name;
        selector.append(option);
      }
      card.append(selector);
    }
    const findActor = () => {
      if (selector) return runtime.game.actors.get(selector.value);
      if (!target.tokenId) return runtime.game.actors.get(target.actorId);
      const token = runtime.game.scenes.get(target.sceneId)?.tokens.get(target.tokenId);
      return token?.actor?.id === target.actorId ? token.actor : null;
    };
    if (!chooseActor && !findActor()?.isOwner) return;
    const button = runtime.document.createElement('button');
    button.type = 'button';
    button.dataset.olegurpsExplosionApply = 'true';
    button.textContent = moduleText('OleGURPS.Grenade.OpenNativeDamage');
    if (selector) {
      button.disabled = true;
      selector.addEventListener('change', () => { button.disabled = !findActor()?.isOwner; });
    }
    button.addEventListener('click', async event => {
      event.preventDefault();
      const actor = findActor();
      if (!actor?.isOwner) return;
      try {
        await withSceneLessDamageLayer(runtime, () => actor.handleDamageDrop(transfer.payload));
      } catch (error) {
        runtime.ui.notifications.error(error.message);
      }
    });
    card.append(button);
  };
  for (const hook of ['renderChatMessageHTML', 'renderChatMessage']) runtime.Hooks.on(hook, bind);
  for (const root of runtime.document?.querySelectorAll('[data-message-id]') ?? []) {
    const message = runtime.game.messages.get(root.dataset.messageId);
    if (message) bind(message, root);
  }
}
