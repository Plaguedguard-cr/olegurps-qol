import {applyMessageMode} from './chat-message-mode.js';
import {installViewportBounds} from './application-viewport.js';

// Basic Set 4e: B187, B195, B202, B218-219, B223, B345, B347-348, B359.
// These are explanations for the GM, never an NPC or contest resolver.
export const SOCIAL_SKILLS = Object.freeze({
  diplomacy: { name: 'Diplomacy', aliases: ['Дипломатия'], source: 'B187' },
  fastTalk: { name: 'Fast-Talk', aliases: ['Заговаривание'], source: 'B195' },
  intimidation: { name: 'Intimidation', aliases: ['Запугивание'], source: 'B202' },
  savoirFaire: { name: 'Savoir-Faire', aliases: ['Этикет'], source: 'B218' },
  sexAppeal: { name: 'Sex Appeal', aliases: ['Сексапильность', 'Сексуальная привлекательность'], source: 'B219' },
  streetwise: { name: 'Streetwise', aliases: ['Знание улиц', 'Уличное чутьё'], source: 'B223' }
});

const INFLUENCE_TEXT = {
  ru: {
    win: 'Победа в состязании', loss: 'Поражение в состязании',
    good: 'Хорошая реакция.', veryGood: 'Очень хорошая реакция.', bad: 'Плохая реакция.',
    tie: 'Ничья считается поражением.',
    diplomacy: 'Применяется вне боя. Ведущий отдельно бросает обычную реакцию и выбирает лучшую из двух.',
    intimidation: 'При блефе ничья или поражение в предварительном состязании Fast-Talk дают Очень плохую реакцию и срывают попытку. При критическом успехе запугивающего или критическом провале цели требуется проверка страха. Unfazeable исключает запугивание.',
    savoirFaire: 'Только в рамках подходящей субкультуры. Одна попытка на встречу.',
    sexAppeal: 'Только если цель может испытывать влечение. Обычно одна попытка на цель.',
    streetwise: 'При общении в преступной среде или неблагополучном районе.'
  },
  en: {
    win: 'Win the contest', loss: 'Lose the contest',
    good: 'Good reaction.', veryGood: 'Very Good reaction.', bad: 'Bad reaction.',
    tie: 'A tie counts as a loss.',
    diplomacy: 'Applies outside combat. The GM rolls a regular reaction separately and uses the better result.',
    intimidation: 'When bluffing, a tie or loss in the preliminary Fast-Talk contest gives a Very Bad reaction and ends the attempt. A critical success by the intimidator or a critical failure by the subject calls for a Fright Check. Unfazeable prevents intimidation.',
    savoirFaire: 'Only within the relevant subculture. One attempt per encounter.',
    sexAppeal: 'Only if the subject could be attracted to you. Usually one attempt per subject.',
    streetwise: 'Applies in the underworld or in a rough neighborhood.'
  }
};

const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[char]);
const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase()
  .replace(/[\u2010-\u2015]/g, '-').replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
const signed = value => value >= 0 ? `+${value}` : String(value);
export const SOCIAL_MODIFIERS = Object.freeze({reaction: 'Личные модификаторы реакции', skill: 'Поправки выбранного навыка', situation: 'Ситуационные поправки'});

function skillFamily(entry) {
  if (normalize(entry.type) === 'technique') return null;
  for (const value of [entry.originalName, entry.name]) {
    const base = normalize(value).replace(/\s*\([^()]*\)\s*$/, '').replace(/^savoir faire$/, 'savoir-faire');
    for (const [key, skill] of Object.entries(SOCIAL_SKILLS))
      if ([skill.name, ...skill.aliases].some(name => normalize(name) === base)) return key;
  }
  return null;
}

export function listSocialSkills(actor) {
  const result = [], seen = new WeakSet();
  const visit = (tree, parent) => {
    if (!tree || typeof tree !== 'object' || seen.has(tree)) return;
    seen.add(tree);
    for (const [index, entry] of Object.entries(tree)) {
      if (!entry || typeof entry !== 'object') continue;
      const path = `${parent}.${index}`, family = skillFamily(entry);
      const raw = entry.level?.value ?? entry.level, level = typeof raw === 'string' && !raw.trim() ? NaN : Number(raw);
      if (family && Number.isSafeInteger(level) && level > 0) result.push({path, family, level,
        name: String(entry.name || entry.originalName), uuid: String(entry.uuid ?? entry.id ?? '')});
      visit(entry.contains, path + '.contains'); visit(entry.collapsed, path + '.collapsed');
    }
  };
  visit(actor?.system?.skills, 'system.skills');
  return result;
}

export function classifySocialRoll(total, effectiveSkill) {
  if (!Number.isInteger(total) || total < 3 || total > 18 || !Number.isSafeInteger(effectiveSkill) || effectiveSkill < 3)
    throw Error('Некорректный бросок или итоговый уровень навыка (B345).');
  const margin = effectiveSkill - total;
  const criticalSuccess = total <= 4 || total === 5 && effectiveSkill >= 15 || total === 6 && effectiveSkill >= 16;
  const criticalFailure = !criticalSuccess && (total === 18 || total === 17 && effectiveSkill <= 15 || total - effectiveSkill >= 10);
  const success = criticalSuccess || !criticalFailure && total < 17 && margin >= 0;
  const outcome = criticalSuccess ? 'criticalSuccess' : criticalFailure ? 'criticalFailure' : success ? 'success' : 'failure';
  const label = {success: 'Успех', failure: 'Провал', criticalFailure: 'Критический провал', criticalSuccess: 'Критический успех'}[outcome];
  const degree = success && margin >= 0 ? `Степень успеха: ${margin}` : !success && margin <= 0 ? `Степень провала: ${-margin}` :
    `Автоматический ${success ? 'успех' : 'провал'} по B347–348. Разность уровня и броска: ${signed(margin)}.`;
  return {total, effectiveSkill, margin, criticalSuccess, criticalFailure, success, outcome, label, degree};
}

export function socialOutcomeHTML(family, language = 'ru') {
  const skill = SOCIAL_SKILLS[family];
  const text = INFLUENCE_TEXT[language] ?? INFLUENCE_TEXT.ru;
  return `<div class="oq-social-outcomes">
    <p data-social-outcome="win"><strong>${text.win}:</strong> ${family === 'sexAppeal' ? text.veryGood : text.good}</p>
    <p data-social-outcome="loss"><strong>${text.loss}:</strong> ${text.bad}</p>
    <p>${text.tie} ${text[family] ?? ''} (B359, ${skill.source})</p>
  </div>`;
}

export async function rollSocialSkill({actor, skillPath, expectedSkill, modifiers = {}, note = ''}, runtime = globalThis) {
  if (!actor?.isOwner) throw Error('Выберите своего персонажа: нужны права владельца.');
  const skill = listSocialSkills(actor).find(entry => entry.path === skillPath);
  if (!skill || expectedSkill && (skill.uuid !== expectedSkill.uuid || skill.name !== expectedSkill.name || skill.family !== expectedSkill.family))
    throw Error('Выбранный навык изменился или недоступен. Откройте окно заново.');
  const values = Object.fromEntries(Object.keys(SOCIAL_MODIFIERS).map(key => {
    const raw = String(modifiers[key] ?? '').trim(), value = raw ? Number(raw.replace(',', '.')) : 0;
    if (!Number.isSafeInteger(value)) throw Error('Модификаторы должны быть целыми числами.');
    return [key, value];
  }));
  const modifier = Object.values(values).reduce((sum, value) => sum + value, 0), effectiveSkill = skill.level + modifier;
  if (!Number.isSafeInteger(effectiveSkill) || effectiveSkill < 3) throw Error('При итоговом уровне ниже 3 проверка навыка не допускается (B345).');
  const snapshot = {version: 1, actorId: actor.id, actorName: actor.name, skill: structuredClone(skill),
    modifiers: values, modifier, effectiveSkill, note: String(note)};
  const roll = await new runtime.Roll('3d6').evaluate();
  Object.assign(snapshot, classifySocialRoll(Number(roll.total), effectiveSkill));
  const content = `<div class="oq-social-reaction"><h3>Социальный навык</h3><p><strong>${escape(snapshot.actorName)}</strong> · ${escape(skill.name)}</p>
    <p>Итоговый уровень: <strong>${effectiveSkill}</strong></p>
    <details class="olegurps-chat-details"><summary>Модификаторы: ${signed(modifier)}</summary><p>Уровень из чарника: ${skill.level}</p>${Object.entries(values).map(([key, value]) => `<p>${SOCIAL_MODIFIERS[key]}: ${signed(value)}</p>`).join('')}${snapshot.note ? `<p>${escape(snapshot.note)}</p>` : ''}</details>
    ${await roll.render()}<p><strong>Фактический исход проверки: ${snapshot.label}</strong></p><p>${snapshot.degree}</p>
    ${socialOutcomeHTML(skill.family, runtime.game.i18n?.lang)}</div>`;
  const data = {user: runtime.game.user.id, speaker: runtime.ChatMessage.getSpeaker({actor}), rolls: [roll], content,
    sound: runtime.CONFIG?.sounds?.dice, flags: {'olegurps-qol': {socialSkillRoll: snapshot}}};
  applyMessageMode(runtime.ChatMessage, data, runtime.game);
  return runtime.ChatMessage.create(data);
}

export async function openSocialReaction(runtime = globalThis) {
  const controlled = runtime.canvas?.tokens?.controlled ?? [];
  if (controlled.length > 1) return runtime.ui.notifications.error('Выделите только своего персонажа.');
  const actor = controlled[0]?.actor ?? runtime.game.user.character;
  if (!actor?.isOwner) return runtime.ui.notifications.error('Выберите своего персонажа: нужны права владельца.');
  const skills = listSocialSkills(actor);
  if (!skills.length) return runtime.ui.notifications.warn('В чарнике нет доступных социальных навыков с числовым уровнем.');
  const content = `<div class="standard-form oq-social-form"><p>Персонаж: <strong>${escape(actor.name)}</strong></p>
    <div class="form-group"><label for="oq-social-skill">Навык из чарника</label><div class="form-fields"><select id="oq-social-skill" name="skillPath">${skills.map(skill => `<option value="${escape(skill.path)}">${escape(skill.name)} – ${skill.level}</option>`).join('')}</select></div></div>
    ${Object.entries(SOCIAL_MODIFIERS).map(([key, label]) => `<div class="form-group"><label for="oq-social-${key}">${label}</label><div class="form-fields"><input id="oq-social-${key}" type="number" name="${key}" value="0" step="1"></div></div>`).join('')}
    <div class="form-group"><label for="oq-social-note">Комментарий к поправкам</label><div class="form-fields"><input id="oq-social-note" type="text" name="note"></div></div>
    </div>`;
  const data = await runtime.foundry.applications.api.DialogV2.input({classes: ["olegurps-qol"], window: {minimizable: true, title: 'Социальный навык'}, position: {width: 580}, content,
    ok: {label: 'Бросить 3к6', icon: 'fa-solid fa-dice'}, rejectClose: false, modal: false,
    render: (_event, dialog) => {
      installViewportBounds(dialog);
    }});
  if (!data) return;
  const values = data.object ?? data;
  try {return await rollSocialSkill({actor, skillPath: values.skillPath, expectedSkill: skills.find(skill => skill.path === values.skillPath),
    modifiers: values, note: values.note ?? ''}, runtime);}
  catch (error) {runtime.ui.notifications.error(error.message);}
}
