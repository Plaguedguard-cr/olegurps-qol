import { moduleText } from "../localization.js";
import { LUCK_CHECKPOINT_MS, luckTimerStep, readLuckClock } from "./luck-clock.js";
import { createLuckTabLock } from "./luck-tab-lock.js";

const MODULE = "olegurps-qol";
const FLAG = "luckReminder";
const PATH = `flags.${MODULE}.${FLAG}`;
const CHOICE = "luckResume";
const BUTTON = "button[data-og-luck-choice]";

export const LUCK_LEVELS = Object.freeze({ Luck: 60, "Extraordinary Luck": 30, "Ridiculous Luck": 10 });

export function luckText(key, values = {}, runtime = globalThis) {
  const fullKey = `OleGURPS.Luck.${key}`;
  if (!runtime.game?.i18n?.has?.(fullKey)) return moduleText(fullKey, values);
  return runtime.game.i18n.format(fullKey, values);
}

export function readLuckPreferences(user = globalThis.game?.user) {
  const flag = user?.getFlag(MODULE, FLAG);
  return {
    configured: flag?.configured === true,
    level: Object.hasOwn(LUCK_LEVELS, flag?.level) ? flag.level : "Luck",
    enabled: flag?.enabled === true
  };
}

const getTimer = user => user?.getFlag(MODULE, FLAG)?.timer;

export class LuckTimerService {
  constructor(runtime = globalThis, { clock = () => readLuckClock(runtime), lock = createLuckTabLock(runtime) } = {}) {
    this.runtime = runtime;
    this.clock = clock;
    this.lock = lock;
    this.wake = undefined;
    this.installed = false;
  }

  get user() { return this.runtime.game.user; }
  get socket() { return this.runtime.game.socket; }

  async request(operation) {
    const socket = this.socket;
    if (!socket.connected) throw new Error("Foundry is disconnected");
    let timeout;
    let disconnect;
    const interrupted = new Promise((_, reject) => {
      disconnect = () => reject(new Error("Foundry disconnected during the Luck operation"));
      socket.once("disconnect", disconnect);
      timeout = this.runtime.setTimeout(() => reject(new Error("Luck request timed out")), 15_000);
    });
    try { return await Promise.race([operation(), interrupted]); }
    finally {
      this.runtime.clearTimeout(timeout);
      socket.off("disconnect", disconnect);
    }
  }

  async transact(operation) {
    const user = this.user;
    const key = `${MODULE}.luck.${this.runtime.game.world.id}.${user.id}`;
    return this.lock(key, async () => {
      const { constructor: User } = user;
      const [current] = await this.request(() => User.database.get(User, { query: { _id: user.id } }));
      if (!current) throw new Error("Foundry did not return the current User");
      return operation(current);
    });
  }

  async savePreferences(level, enabled, { configure = false } = {}) {
    return this.transact(user => {
      const previous = readLuckPreferences(user);
      const safeLevel = Object.hasOwn(LUCK_LEVELS, level) ? level : "Luck";
      const changes = {};
      if (safeLevel !== previous.level) changes[`${PATH}.level`] = safeLevel;
      if (enabled !== previous.enabled) changes[`${PATH}.enabled`] = enabled;
      if (configure && !previous.configured) changes[`${PATH}.configured`] = true;
      if (!enabled && getTimer(user)) changes[`${PATH}.timer`] = null;
      if (Object.keys(changes).length) return this.request(() => this.user.update(changes));
    });
  }

  async start() {
    await this.transact(async user => {
      const { level, enabled } = readLuckPreferences(user);
      if (!enabled) return;
      const clock = await this.request(this.clock);
      await this.writeTimer(this.runningTimer(clock, LUCK_LEVELS[level] * 60_000));
    });
  }

  runningTimer({ uptime, epoch }, remaining) {
    return {
      id: this.runtime.foundry.utils.randomID(), phase: "running",
      promptId: this.runtime.foundry.utils.randomID(),
      epoch, uptime, deadline: uptime + remaining, remaining: null
    };
  }

  writeTimer(timer) { return this.request(() => this.user.update({ [`${PATH}.timer`]: timer })); }

  async reconcile(expectedId) {
    if (!this.socket.connected) return;
    const local = getTimer(this.user);
    if (!local || !readLuckPreferences(this.user).enabled) return;
    if (expectedId && local.id !== expectedId) return;
    await this.transact(async user => {
      const timer = getTimer(user);
      if (!timer || !readLuckPreferences(user).enabled) return;
      if (expectedId && timer.id !== expectedId) return;
      if (timer.phase === "paused") {
        await this.post(timer, true);
        return;
      }

      const clock = await this.request(this.clock);
      const step = luckTimerStep(timer, clock);
      if (step.action === "pause") {
        if (await this.findMessage(timer.id)) {
          await this.writeTimer(null);
          return;
        }
        const paused = {
          ...timer, id: timer.promptId, phase: "paused", remaining: step.remaining
        };
        await this.writeTimer(paused);
        this.setWake();
        await this.post(paused, true);
      } else if (step.action === "remind") {
        await this.post(timer, false);
        await this.writeTimer(null);
      } else {
        if (step.checkpoint) await this.writeTimer({ ...timer, uptime: clock.uptime });
        const untilCheckpoint = step.checkpoint ? LUCK_CHECKPOINT_MS : timer.uptime + LUCK_CHECKPOINT_MS - clock.uptime;
        this.setWake(Math.min(step.remaining, untilCheckpoint), timer.id);
      }
    });
  }

  async findMessage(id) {
    const { game, ChatMessage } = this.runtime;
    const message = game.messages.get(id);
    if (message) return message;
    const [existing] = await this.request(() => ChatMessage.database.get(ChatMessage, { query: { _id: id } }));
    if (existing?.author?.id === this.user.id && existing.whisper.includes(this.user.id)) return existing;
  }

  async post(timer, paused) {
    const { game, foundry, ChatMessage } = this.runtime;
    if (game.messages.has(timer.id)) return;
    const text = (key, values) => luckText(key, values, this.runtime);
    const seconds = Math.ceil(timer.remaining / 1000);
    const remaining = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
    const content = paused ? `
      <div>${text("Restarted")}</div>
      <div>${text("Remaining", { time: remaining })}</div>
      <div class="olegurps-luck-choices">
        <button type="button" data-og-luck-choice="resume" disabled>${text("Resume")}</button>
        <button type="button" data-og-luck-choice="reset" disabled>${text("Reset")}</button>
      </div>` : `<div>${text("Available")}</div>`;
    const icon = foundry.utils.getRoute(`modules/${MODULE}/assets/luck.webp`);
    try {
      const created = await this.request(() => ChatMessage.create({
        _id: timer.id, author: this.user.id, speaker: { alias: text("Title") },
        whisper: [this.user.id],
        flags: paused ? { [MODULE]: { [CHOICE]: this.user.id } } : {},
        content: `<div class="olegurps-luck-notice"><img src="${icon}" width="28" height="28" alt=""><div>${content}</div></div>`
      }, { keepId: true, chatBubble: false }));
      if (!created) throw new Error("Luck chat creation did not return a message");
    } catch (error) {
      // The first create may have reached Foundry before the tab reloaded.
      if (!await this.findMessage(timer.id)) throw error;
    }
  }

  async answer(id, choice) {
    await this.transact(async user => {
      const timer = getTimer(user);
      if (!readLuckPreferences(user).enabled || timer?.phase !== "paused" || timer.id !== id) return;
      if (choice === "reset") await this.writeTimer(null);
      if (choice === "resume") {
        const clock = await this.request(this.clock);
        await this.writeTimer(this.runningTimer(clock, timer.remaining));
      }
    });
  }

  setWake(delay, id) {
    this.runtime.clearTimeout(this.wake);
    this.wake = delay === undefined ? undefined : this.runtime.setTimeout(() => {
      this.wake = undefined;
      this.refresh(id);
    }, Math.max(100, delay));
  }

  refresh(expectedId) {
    void this.reconcile(expectedId).catch(error => {
      console.warn("OleGURPS QOL | Luck timer:", error);
      const timer = getTimer(this.user);
      if (timer && this.socket.connected && (!expectedId || timer.id === expectedId)) {
        this.setWake(LUCK_CHECKPOINT_MS, timer.id);
      }
    });
  }

  syncButtons(root = this.runtime.document) {
    const timer = getTimer(this.user);
    for (const button of root.querySelectorAll(BUTTON)) {
      const id = button.closest("[data-message-id]")?.dataset.messageId;
      button.disabled = timer?.phase !== "paused" || timer.id !== id;
    }
  }

  install() {
    if (this.installed) return;
    this.installed = true;
    const { Hooks, document, window } = this.runtime;
    Hooks.on("updateUser", (user, changes) => {
      if (user.id !== this.user.id) return;
      const keys = Object.keys(changes);
      if (!keys.some(key => key === "flags" || key.startsWith(PATH))) return;
      this.syncButtons();
      // A new timer or a pending question needs reconciliation. A routine
      // checkpoint already has a scheduled wake for the same generation.
      const timer = getTimer(user);
      if (!timer) this.setWake();
      else if (timer.id !== this.observedId) {
        this.setWake();
        this.refresh(timer.id);
      }
      this.observedId = timer?.id;
    });
    Hooks.on("renderChatMessageHTML", (message, html) => {
      if (!html || message.getFlag(MODULE, CHOICE) !== this.user.id) return;
      this.syncButtons(html);
    });
    document.addEventListener("click", event => {
      const button = event.target.closest?.(BUTTON);
      if (!button || button.disabled) return;
      const id = button.closest("[data-message-id]")?.dataset.messageId;
      if (this.runtime.game.messages.get(id)?.getFlag(MODULE, CHOICE) !== this.user.id) return;
      const group = button.closest(".olegurps-luck-choices");
      for (const choice of group.querySelectorAll(BUTTON)) choice.disabled = true;
      void this.answer(id, button.dataset.ogLuckChoice).catch(error => {
        console.warn("OleGURPS QOL | Luck timer:", error);
        this.runtime.ui.notifications.error(luckText("TimerError", {}, this.runtime));
      }).finally(() => this.syncButtons(group));
    });
    this.socket.on("disconnect", () => this.setWake());
    this.socket.on("connect", () => this.refresh());
    window.addEventListener("pageshow", event => { if (event.persisted) this.refresh(); });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) this.refresh(); });
    this.observedId = getTimer(this.user)?.id;
    this.syncButtons();
    this.refresh();
  }
}

export const luckTimer = new LuckTimerService();
