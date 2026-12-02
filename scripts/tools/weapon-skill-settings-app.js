import { readWeaponSkillTLPolicy, saveWeaponSkillTLPreference } from "./weapon-skill-tl-policy.js";
import { readDamageDiceAddsPolicy, saveDamageDiceAddsPreference } from './damage-dice-adds.js';
import { allowsCinematicTechniqueDefaults, saveCinematicTechniqueDefaults } from './combat-technique-preference.js';
import { luckFields } from "./luck-settings-app.js";
import { luckTimer, readLuckPreferences } from "./luck-timer.js";

import { moduleText } from "../localization.js";
const text = name => moduleText("OleGURPS.WeaponSkillTL." + name);
const escape = value => String(value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

export class WeaponSkillSettingsApp extends foundry.applications.api.ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "olegurps-weapon-skill-settings", classes: ["olegurps-qol", "olegurps-settings"], tag: "form",
    window: { title: text("Title"), resizable: false },
    position: { width: 480, height: "auto" },
    form: { closeOnSubmit: true, handler: async function(_event, _form, formData) {
      await saveWeaponSkillTLPreference(formData.object.ignoreWeaponSkillTLDifferences === true);
      await saveDamageDiceAddsPreference(formData.object.convertDamageAddsToDice === true);
      await saveCinematicTechniqueDefaults(formData.object.cinematicTechniqueDefaults === true);
      const { luckLevel, luckEnabled } = formData.object;
      const luck = readLuckPreferences();
      if (luckLevel && (luckLevel !== luck.level || Boolean(luckEnabled) !== luck.enabled)) {
        await luckTimer.savePreferences(luckLevel, luckEnabled === true);
      }
    } }
  };
  async _prepareContext() { return { ...readWeaponSkillTLPolicy(), diceAdds: readDamageDiceAddsPolicy(),
    cinematicDefaults: allowsCinematicTechniqueDefaults(), luck: readLuckPreferences() }; }
  async _renderHTML(context) {
    return `<div class="standard-form">
      <div class="form-group">
        <label for="olegurps-ignore-weapon-tl">${escape(text("Label"))}</label>
        <div class="form-fields"><input id="olegurps-ignore-weapon-tl" name="ignoreWeaponSkillTLDifferences" type="checkbox" ${context.ignoreWeaponSkillTLDifferences ? "checked" : ""}></div>
        <p class="hint">${escape(text("Hint"))}</p>
      </div>
      <div class="form-group">
        <label for="olegurps-damage-dice-adds">${escape(moduleText("OleGURPS.DamageDiceAdds.Label"))}</label>
        <div class="form-fields"><input id="olegurps-damage-dice-adds" name="convertDamageAddsToDice" type="checkbox" ${context.diceAdds?.enabled !== false ? "checked" : ""}></div>
        <p class="hint">${escape(moduleText("OleGURPS.DamageDiceAdds.Hint"))}</p>
      </div>
      <div class="form-group">
        <label for="olegurps-cinematic-defaults">Кинематографические техники по Default</label>
        <div class="form-fields"><input id="olegurps-cinematic-defaults" name="cinematicTechniqueDefaults" type="checkbox" ${context.cinematicDefaults ? "checked" : ""}></div>
        <p class="hint">Разрешить применение по Default, если это допускает правило техники. Личные настройки.</p>
      </div>
      ${luckFields(context.luck ?? readLuckPreferences(), this.id)}
      <footer class="form-footer"><button type="submit"><i class="fas fa-save"></i>${escape(text("Save"))}</button></footer>
    </div>`;
  }
  _replaceHTML(result, content) { content.innerHTML = result; }
}

export function registerWeaponSkillSettings(runtime = globalThis) {
  runtime.game.settings.registerMenu("olegurps-qol", "weapon-skills", {
    name: text("Title"), label: text("Open"),
    hint: text("MenuHint"), icon: "fas fa-user-gear",
    type: WeaponSkillSettingsApp, restricted: false
  });
  runtime.Hooks.on("updateUser", (user, changes) => {
    if (user.id !== runtime.game.user?.id) return;
    const luck = "flags.olegurps-qol.luckReminder";
    const changedOtherFlag = Object.entries(changes).some(([key, value]) => {
      if (key !== "flags") return key.startsWith("flags.olegurps-qol.") && key !== luck && !key.startsWith(luck + ".");
      const namespaces = Object.keys(value ?? {});
      const moduleFlags = Object.keys(value?.["olegurps-qol"] ?? {});
      return namespaces.length !== 1 || moduleFlags.length !== 1 || moduleFlags[0] !== "luckReminder";
    });
    if (!changedOtherFlag) return;
    for (const app of runtime.foundry.applications.instances.values()) {
      if (app instanceof WeaponSkillSettingsApp) void app.render({ force: true });
      else if (app.attack || app.sourceAttacks?.length) app._onActorUpdate?.(app.actor);
      else if (app.managerState?.weapons?.length) void app.refreshContent?.();
    }
  });
}
