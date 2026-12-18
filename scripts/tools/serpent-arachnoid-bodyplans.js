import { BODYPLAN_CONTOURS } from "./serpent-arachnoid-contours.js";

const zone = (id, label, fallbackPenalty, color, precisionOnly = false) => ({
  id, label, fallbackPenalty, color, precisionOnly,
  labelKey: `OleGURPS.HitLocation.${id}`,
  modifierLabel: label,
  ggaDamageLocation: label,
  ggaKeys: [label]
});

const eye = zone("eye", "Eye", -9, "#82032D", true);
const skull = zone("skull", "Skull", -7, "#828282");
const face = zone("face", "Face", -5, "#0878CF");
const neck = zone("neck", "Neck", -5, "#81751F");
const torso = zone("torso", "Torso", 0, "#D49920");
const vitals = zone("vitals", "Vitals", -3, "#E02D28", true);
const wing = zone("wing", "Wing", -2, "#925BAD");
const brain = zone("brain", "Brain", -7, "#828282");
const groin = zone("groin", "Groin", -3, "#02C7B0");
const legs = [
  zone("leg-1-2", "Leg 1-2", -2, "#007DE4"),
  zone("leg-3-4", "Leg 3-4", -2, "#43AD17"),
  zone("leg-5-6", "Leg 5-6", -2, "#F0431D"),
  zone("leg-7-8", "Leg 7-8", -2, "#8526A3")
];

function bodyplan(id, label, ggaBodyplan, locations, imageName = id) {
  const width = 1024;
  const height = 1536;
  return {
    id, label, ggaBodyplan,
    labelKey: `OleGURPS.HitLocation.${id}`,
    image: `modules/olegurps-qol/assets/${imageName}.webp`,
    aspectRatio: `${width} / ${height}`,
    randomTable: Object.fromEntries(locations.map(([entry, roll]) => [
      entry.modifierLabel, { roll, penalty: entry.fallbackPenalty, zoneId: entry.id }
    ])),
    zones: [{
      id: "silhouette", label: "Silhouette / random location",
      labelKey: "OleGURPS.HitLocation.silhouette",
      modifierLabel: "Random Location", penalty: 0, color: "#8A8A8A", random: true
    }, ...locations.map(([entry]) => entry)],
    regions: locations.map(([entry]) => ({
      id: entry.id,
      zoneId: entry.id,
      selectWholeZone: true,
      clipHighlight: true,
      geometry: [{ type: "pixel-contour", path: BODYPLAN_CONTOURS[id][entry.id], width, height }]
    }))
  };
}

export const VERMIFORM_BODYPLAN = bodyplan("vermiform", "Vermiform", "vermiform", [
  [eye, "-"], [skull, "3-4"], [face, "5"], [neck, "6-8"], [torso, "9-18"], [vitals, "-"]
]);

export const WINGED_SERPENT_BODYPLAN = bodyplan("winged-serpent", "Winged Serpent", "vermiformWinged", [
  [eye, "-"], [skull, "3-4"], [face, "5"], [neck, "6-8"], [torso, "9-14"], [wing, "15-18"], [vitals, "-"]
]);

export const ARACHNOID_BODYPLAN = bodyplan("arachnoid", "Arachnoid", "arachnoid", [
  [eye, "-"], [brain, "3-4"], [{ ...face, color: "#19AAEF" }, "6"], [neck, "5"],
  [torso, "9-11"], [vitals, "-"], [groin, "12"],
  [legs[0], "7-8"], [legs[1], "13-14"], [legs[2], "15-16"], [legs[3], "17-18"]
], "arachnoid-fix");
