import assert from "node:assert/strict";
import test from "node:test";
import { isGrenadeLedgerOnlyUpdate, touchesDocumentPath } from "../scripts/tools/document-changes.js";
import { GrenadeService } from "../scripts/tools/grenade-service.js";
import { processMineRequests } from "../scripts/tools/mine-service.js";

const scope = "olegurps-qol";

test("the grenade clock diff does not invalidate events, and replacing a parent still does", () => {
  const path = ["flags", scope, "handGrenades", "events"];
  assert.equal(touchesDocumentPath({ flags: { [scope]: { handGrenades: { clock: {} } } } }, path), false);
  assert.equal(touchesDocumentPath({ [`flags.${scope}.handGrenades.clock`]: {} }, path), false);
  assert.equal(touchesDocumentPath({ [`flags.${scope}.handGrenades.-=events`]: null }, path), true);
  assert.equal(touchesDocumentPath({ flags: { [scope]: { "-=handGrenades": null } } }, path), true);
  assert.equal(touchesDocumentPath({ flags: {} }, path, { recursive: false }), true);
  assert.equal(isGrenadeLedgerOnlyUpdate({ [`flags.${scope}.handGrenades.clock`]: {}, _stats: {} }), true);
  assert.equal(isGrenadeLedgerOnlyUpdate({ flags: { [scope]: { handGrenades: {}, campaignTL: 8 } } }), false);
  assert.equal(isGrenadeLedgerOnlyUpdate({ flags: { [scope]: { handGrenades: {} } } }, { diff: false }), false);
});

test("clock reconciliation updates only the clock and persists a due detonation once", async () => {
  let saved = { version: 1, clock: { elapsed: 0, world: 10, combat: null, round: 0 }, events: [
    { id: "old", state: "detonated", history: [{ state: "detonated" }] },
    { id: "live", state: "waiting", dueAt: 3, history: [], profile: {} }
  ] };
  const writes = [];
  const actor = {
    isOwner: true,
    getFlag: () => saved,
    async update(patch) {
      writes.push(Object.keys(patch));
      saved.clock = patch[`flags.${scope}.handGrenades.clock`];
    },
    async setFlag(_scope, key, state) {
      writes.push([key]);
      saved = state;
    }
  };
  const game = { time: { worldTime: 10 } };
  const service = new GrenadeService(actor, { runtime: { game } });
  await service.reconcileClock();
  assert.deepEqual(writes, []);
  game.time.worldTime = 11;
  await service.reconcileClock();
  assert.deepEqual(writes, [[`flags.${scope}.handGrenades.clock`]]);
  game.time.worldTime = 13;
  await Promise.all([service.reconcileClock(), service.reconcileClock()]);
  assert.deepEqual(writes.at(-1), ["handGrenades"]);
  assert.equal(writes.length, 2);
  assert.deepEqual(saved.events[0], { id: "old", state: "detonated", history: [{ state: "detonated" }] });
  assert.deepEqual(saved.events[1].history, [{ state: "detonated", at: 3, reason: "time" }]);
});

test("a changed mine requester is drained once without reading other users' queues", async () => {
  const reads = [], writes = [];
  const gm = { id: "gm", active: true, isGM: true, getFlag() { reads.push("gm"); } };
  const rows = { request: { id: "request", eventId: "mine", operation: "bad", state: "pending", input: {} } };
  const owner = {
    id: "owner",
    getFlag() { reads.push("owner"); return rows; },
    async update(patch) {
      const [path, value] = Object.entries(patch)[0];
      if (path.endsWith(".state")) rows.request.state = value;
      else rows.request = value;
      writes.push(rows.request.state);
    }
  };
  const runtime = { game: { user: gm, users: [gm, owner], settings: { get: () => ({ events: [] }) } } };
  await Promise.all([processMineRequests(runtime, owner), processMineRequests(runtime, owner)]);
  assert.deepEqual(reads, ["owner", "owner"]);
  assert.deepEqual(writes, ["processing", "error"]);
});

test("one card build shares its weight while another build reads current resources", async () => {
  const { weaponWeightCardLookup } = await import("../scripts/tools/weapon-weight.js");
  const actor = {
    system: {},
    getFlag(_scope, key) {
      if (key === "standaloneWeapons") { calculations++; return { weapons: [] }; }
      if (key === "weaponWeight") return {};
    }
  };
  let calculations = 0;
  const game = globalThis.game;
  globalThis.game = { settings: { get: () => true } };
  try {
    const first = weaponWeightCardLookup(actor);
    first("a"); first("b");
    assert.equal(calculations, 1);
    weaponWeightCardLookup(actor)("a");
    assert.equal(calculations, 2);
  } finally {
    globalThis.game = game;
  }
});
