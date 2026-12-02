import { LUCK_LEVELS, luckText, luckTimer, readLuckPreferences } from "./luck-timer.js";

export function luckFields({ level, enabled }, id) {
  const options = Object.entries(LUCK_LEVELS).map(([name, minutes]) =>
    `<option value="${name}" ${name === level ? "selected" : ""}>${name} – ${luckText("Minutes", { minutes })}</option>`
  ).join("");
  return `
    <div class="form-group">
      <label for="${id}-level">${luckText("Level")}</label>
      <div class="form-fields"><select id="${id}-level" name="luckLevel">${options}</select></div>
    </div>
    <div class="form-group">
      <label for="${id}-enabled">${luckText("Enable")}</label>
      <div class="form-fields"><input id="${id}-enabled" name="luckEnabled" type="checkbox" ${enabled ? "checked" : ""}></div>
    </div>`;
}

class LuckSettingsApp extends foundry.applications.api.ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "olegurps-luck-setup",
    classes: ["olegurps-qol", "olegurps-settings"],
    tag: "form",
    position: { width: 380, height: "auto" },
    form: {
      handler: async function(_event, form, formData) {
        const submit = form.querySelector('button[type="submit"]');
        if (submit.disabled) return;
        submit.disabled = true;
        try {
          await luckTimer.savePreferences(formData.object.luckLevel, formData.object.luckEnabled === true, { configure: true });
          await this.onSave();
          await this.close();
        } catch (error) {
          console.error("OleGURPS QOL | Luck setup:", error);
          ui.notifications.error(luckText("SaveError"));
        } finally {
          submit.disabled = false;
        }
      }
    }
  };

  constructor(onSave) {
    super({ window: { title: luckText("Setup") } });
    this.onSave = onSave;
  }

  async _renderHTML() {
    return `<div class="standard-form">
      ${luckFields(readLuckPreferences(), this.id)}
      <p class="hint">${luckText("Hint")}</p>
      <footer class="form-footer"><button type="submit"><i class="fas fa-save"></i>${luckText("Save")}</button></footer>
    </div>`;
  }

  _replaceHTML(result, content) { content.innerHTML = result; }
}

let setup;
export function openLuckSettings(onSave) {
  setup ??= new LuckSettingsApp(onSave);
  return setup.render({ force: true });
}
