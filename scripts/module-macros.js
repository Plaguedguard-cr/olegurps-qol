const MODULE_ID = "olegurps-qol";
import { macroLabels } from "./macro-labels.js";
const MACRO_PACK = `${MODULE_ID}.macros`;

const MODULE_MACROS = [
  {
    _id: "OQLuckMacro00001",
    name: macroLabels.OQLuckMacro00001,
    type: "script",
    img: `modules/${MODULE_ID}/assets/luck.webp`,
    command: "game.olegurpsQOL.luck.open();",
    scope: "global",
    ownership: { default: 3 },
    flags: { [MODULE_ID]: { tool: "luck" } }
  },
  {
    _id: "OQDamageMacro001",
    name: macroLabels.OQDamageMacro001,
    type: "script",
    img: `modules/${MODULE_ID}/assets/damage.webp`,
    command: "game.olegurpsQOL.damage.open();",
    scope: "global",
    ownership: { default: 3 },
    flags: { [MODULE_ID]: { tool: "damage" } }
  },
  {
    _id: "OQMeleeAssist001",
    name: macroLabels.OQMeleeAssist001,
    type: "script",
    img: `modules/${MODULE_ID}/assets/melee-assistant.webp`,
    command: "game.olegurpsQOL.melee.open();",
    scope: "global",
    ownership: { default: 3 },
    flags: { [MODULE_ID]: { tool: "melee-assistant" } }
  }
];

function needsUpdate(document, source) {
  return document.name !== source.name ||
    document.type !== source.type ||
    document.img !== source.img ||
    document.command !== source.command ||
    document.scope !== source.scope ||
    document.getFlag(MODULE_ID, "tool") !== source.flags[MODULE_ID].tool;
}

// Only known module-authored default names. User-renamed macros stay unchanged.
export function isLegacyFallingMacro(document) {
  return document.getFlag?.(MODULE_ID, 'tool') === 'falling' &&
    document.command?.trim() === 'game.olegurpsQOL.falling.open();' &&
    /^(?:OleGURPS QOL\s*\p{Dash_Punctuation}\s*)?(?:Falling Damage|Урон от падения|Расчёт урона от падения)$/u.test(document.name);
}

export async function renameLegacyFallingMacros(runtime = globalThis) {
  if (!runtime.game.user?.isGM) return [];
  const changed = [];
  for (const document of runtime.game.macros ?? []) {
    if (!isLegacyFallingMacro(document)) continue;
    await document.update({ name: 'Падения и столкновения' });
    changed.push(document.id);
  }
  return changed;
}

export async function ensureModuleMacros() {
  if (!game.user?.isGM) return;
  if (game.users?.activeGM && game.users.activeGM !== game.user) return;

  const pack = game.packs.get(MACRO_PACK);
  if (!pack) {
    console.warn(`OleGURPS QOL: macro compendium ${MACRO_PACK} not found.`);
    return;
  }

  const wasLocked = pack.locked;
  if (wasLocked) await pack.configure({ locked: false });

  try {
    const index = await pack.getIndex({ fields: ["name", "flags"] });
    for (const source of MODULE_MACROS) {
      const tool = source.flags[MODULE_ID].tool;
      const indexed = index.get(source._id) ?? index.find(entry =>
        entry.name === source.name ||
        (tool === "luck" && entry.name === "\u0423\u0434\u0430\u0447\u0430") ||
        (tool === "damage" && entry.name === "\u0423\u0440\u043e\u043d") ||
        entry.flags?.[MODULE_ID]?.tool === tool
      );
      const document = indexed ? await pack.getDocument(indexed._id) : null;
      if (!document) {
        await Macro.createDocuments([source], { pack: pack.collection, keepId: true });
      } else if (needsUpdate(document, source)) {
        await document.update({
          name: source.name,
          type: source.type,
          img: source.img,
          command: source.command,
          scope: source.scope,
          [`flags.${MODULE_ID}.tool`]: tool
        });
      }
    }
    for (const entry of index) {
      const name = macroLabels[entry._id];
      if (!name || MODULE_MACROS.some(macro => macro._id === entry._id)) continue;
      const document = await pack.getDocument(entry._id);
      if (document && document.name !== name) await document.update({name});
    }
    await renameLegacyFallingMacros();
  } finally {
    if (wasLocked) await pack.configure({ locked: true });
  }
}
