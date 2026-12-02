import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { LUCK_LEVELS, LuckTimerService, readLuckPreferences } from "../scripts/tools/luck-timer.js";
import { LUCK_CHECKPOINT_MS, luckTimerStep, readLuckClock } from "../scripts/tools/luck-clock.js";

const minute = 60_000;

function fixture() {
  let uptime = 200_000;
  let epoch = 900_000;
  let id = 0;
  let clockReads = 0;
  let writes = 0;
  let failCreate = false;
  const messages = new Map();
  const users = new Map();
  let serial = Promise.resolve();
  const locks = new Map();

  class User {
    static database = { get: async (_class, { query }) => [users.get(query._id)] };
    flag = {};
    constructor(id) { this.id = id; users.set(id, this); }
    getFlag() { return this.flag; }
    async update(changes) {
      writes++;
      for (const [path, value] of Object.entries(changes)) this.flag[path.split(".").at(-1)] = value;
    }
  }

  const forUser = user => {
    const runtime = {
      game: { user, world: { id: "qa" }, socket: { connected: true, once() {}, off() {} }, messages },
      foundry: { utils: { randomID: () => String(++id).padStart(16, "0"), getRoute: path => "/" + path } },
      ChatMessage: {
        async create(data, options) {
          assert.deepEqual(options, { keepId: true, chatBubble: false });
          assert.ok(!messages.has(data._id), "no duplicate creates");
          if (failCreate) { failCreate = false; throw new Error("offline"); }
          messages.set(data._id, data);
          return data;
        },
        database: { get: async (_class, { query }) => [messages.get(query._id)] }
      },
      setTimeout: () => Symbol("wake"),
      clearTimeout: () => {}
    };
    return new LuckTimerService(runtime, {
      clock: async () => { clockReads++; return { uptime, epoch }; },
      lock: (key, operation) => {
        const next = (locks.get(key) ?? Promise.resolve()).then(operation);
        locks.set(key, next.catch(() => {}));
        return next;
      }
    });
  };
  const firstUser = new User("first");
  const otherUser = new User("other");
  return {
    firstUser, otherUser, messages,
    first: forUser(firstUser), tab: forUser(firstUser), other: forUser(otherUser),
    get clockReads() { return clockReads; },
    get writes() { return writes; },
    advance: milliseconds => { uptime += milliseconds; },
    restart: () => { epoch += uptime + minute; uptime = 1_000; },
    failCreate: () => { failCreate = true; }
  };
}

test("Foundry status uses uncached uptime and an origin clock, including prefixed routes", async () => {
  const runtime = {
    game: { world: { id: "qa" } },
    foundry: { utils: { getRoute: route => "/foundry/" + route } },
    async fetch(url, { cache, signal }) {
      assert.equal(url, "/foundry/api/status");
      assert.equal(cache, "no-store");
      assert.ok(signal instanceof AbortSignal);
      return Response.json({ active: true, world: "qa", uptime: 10_000 }, {
        headers: { Date: "Wed, 02 Dec 2026 10:00:00 GMT" }
      });
    }
  };
  assert.deepEqual(await readLuckClock(runtime), { uptime: 10_000, epoch: Date.UTC(2026, 11, 2, 9, 59, 50) });
  runtime.fetch = async () => Response.json({ active: true, world: "wrong", uptime: 10_000 });
  await assert.rejects(readLuckClock(runtime), /did not identify/);
});

test("sub-second HTTP Date quantization is compatible with ordinary reconnect", () => {
  const timer = { epoch: 100_000, uptime: 200_000, deadline: 200_000 + 30 * minute };
  assert.deepEqual(luckTimerStep(timer, { epoch: 99_001, uptime: 201_000 }), {
    action: "wait", remaining: 30 * minute - 1_000, checkpoint: false
  });
  assert.deepEqual(luckTimerStep(timer, { epoch: 900_000, uptime: 201_000 }), {
    action: "pause", remaining: 30 * minute
  });
});

test("all three levels take effect on the next use, independently by user", async () => {
  const f = fixture();
  assert.deepEqual(readLuckPreferences(f.firstUser), { level: "Luck", enabled: false, configured: false });
  for (const [level, minutes] of Object.entries(LUCK_LEVELS)) {
    const previous = f.firstUser.flag.timer;
    await f.first.savePreferences(level, true, { configure: true });
    assert.equal(f.firstUser.flag.timer, previous);
    await f.first.start();
    const timer = f.firstUser.flag.timer;
    assert.equal(timer.deadline - timer.uptime, minutes * minute);
    assert.notEqual(timer.id, previous?.id);
  }
  assert.deepEqual(readLuckPreferences(f.otherUser), { level: "Luck", enabled: false, configured: false });
});

test("disabled reminders do no work, cancelling and re-enabling does not start a timer", async () => {
  const f = fixture();
  await f.first.start();
  assert.equal(f.clockReads, 0);
  assert.equal(f.writes, 0);
  await f.first.savePreferences("Luck", true, { configure: true });
  await f.first.start();
  const old = f.firstUser.flag.timer.id;
  await f.first.savePreferences("Luck", false);
  await f.first.savePreferences("Luck", true);
  f.advance(61 * minute);
  await f.tab.reconcile(old);
  assert.equal(f.firstUser.flag.timer, null);
  assert.equal(f.messages.size, 0);
});

test("a replacement ignores stale wakeups and delivers each user's private reminder once", async () => {
  const f = fixture();
  await Promise.all([f.first.savePreferences("Ridiculous Luck", true), f.other.savePreferences("Ridiculous Luck", true)]);
  await Promise.all([f.first.start(), f.other.start()]);
  const old = f.firstUser.flag.timer.id;
  const other = f.otherUser.flag.timer.id;
  f.advance(2 * minute);
  await f.first.start();
  const current = f.firstUser.flag.timer.id;
  f.advance(8 * minute);
  await Promise.all([f.first.reconcile(old), f.other.reconcile()]);
  assert.equal(f.firstUser.flag.timer.id, current);
  f.advance(2 * minute);
  await Promise.all([f.first.reconcile(current), f.tab.reconcile(current)]);
  assert.equal(f.firstUser.flag.timer, null);
  assert.deepEqual([...f.messages.keys()], [other, current]);
  assert.deepEqual(f.messages.get(current).whisper, ["first"]);
  assert.deepEqual(f.messages.get(other).whisper, ["other"]);
});

test("checkpoint writes are sparse and a failed notification is retried once by another tab", async () => {
  const f = fixture();
  await f.first.savePreferences("Ridiculous Luck", true);
  await f.first.start();
  const oldWrites = f.writes;
  f.advance(LUCK_CHECKPOINT_MS - 1);
  await f.first.reconcile();
  assert.equal(f.writes, oldWrites);
  f.advance(1);
  await Promise.all([f.first.reconcile(), f.tab.reconcile()]);
  assert.equal(f.writes, oldWrites + 1);
  f.advance(LUCK_CHECKPOINT_MS);
  f.failCreate();
  await assert.rejects(f.first.reconcile(), /offline/);
  await Promise.all([f.tab.reconcile(), f.first.reconcile()]);
  assert.equal(f.messages.size, 1);
  assert.equal(f.firstUser.flag.timer, null);
});

test("restart freezes the saved remainder, resume is idempotent and reset cancels", async () => {
  const f = fixture();
  await f.first.savePreferences("Ridiculous Luck", true);
  await f.first.start();
  f.advance(6 * minute);
  await f.first.reconcile();
  f.restart();
  await Promise.all([f.first.reconcile(), f.tab.reconcile()]);
  const question = f.firstUser.flag.timer;
  assert.equal(question.phase, "paused");
  assert.equal(question.remaining, 4 * minute);
  assert.equal(f.messages.size, 1);
  assert.deepEqual(f.messages.get(question.id).whisper, ["first"]);
  f.advance(20 * minute);
  await f.tab.reconcile();
  assert.equal(f.firstUser.flag.timer.id, question.id);
  await Promise.all([f.first.answer(question.id, "resume"), f.tab.answer(question.id, "resume")]);
  const resumed = f.firstUser.flag.timer;
  assert.equal(resumed.deadline - resumed.uptime, 4 * minute);
  f.restart();
  await f.first.reconcile();
  const secondQuestion = f.firstUser.flag.timer;
  await f.tab.answer(secondQuestion.id, "reset");
  await f.first.answer(secondQuestion.id, "resume");
  assert.equal(f.firstUser.flag.timer, null);
});

test("a new use invalidates an unanswered question", async () => {
  const f = fixture();
  await f.first.savePreferences("Luck", true);
  await f.first.start();
  f.restart();
  await f.first.reconcile();
  const question = f.firstUser.flag.timer.id;
  await f.first.start();
  const started = f.firstUser.flag.timer;
  await f.tab.answer(question, "reset");
  assert.equal(f.firstUser.flag.timer, started);
  assert.equal(started.deadline - started.uptime, 60 * minute);
});

test("installation updates buttons already rendered when Foundry fires ready", () => {
  const f = fixture();
  f.firstUser.flag.timer = { id: "current", phase: "paused" };
  const button = id => ({ disabled: true, closest: () => ({ dataset: { messageId: id } }) });
  const [current, old] = [button("current"), button("old")];
  const listeners = [];
  const runtime = f.first.runtime;
  runtime.document = {
    querySelectorAll: () => [current, old],
    addEventListener: event => listeners.push(event)
  };
  runtime.window = { addEventListener: event => listeners.push(event) };
  runtime.Hooks = { on: event => listeners.push(event) };
  runtime.game.socket = { connected: false, on: event => listeners.push(event) };
  f.first.install();
  assert.equal(current.disabled, false);
  assert.equal(old.disabled, true);
  const count = listeners.length;
  f.first.install();
  assert.equal(listeners.length, count);
});

test("a disconnect during a request releases the lock and its listener", async () => {
  const f = fixture();
  const socket = Object.assign(new EventEmitter(), { connected: true });
  f.first.runtime.game.socket = socket;
  await f.first.savePreferences("Luck", true);
  const clock = f.first.clock;
  const pending = Promise.withResolvers();
  f.first.clock = () => {
    pending.resolve();
    return new Promise(() => {});
  };
  const first = f.first.start();
  await pending.promise;
  socket.connected = false;
  socket.emit("disconnect");
  await assert.rejects(first, /Foundry disconnected/);
  assert.equal(socket.listenerCount("disconnect"), 0);
  assert.equal(f.firstUser.flag.timer, undefined);
  socket.connected = true;
  f.first.clock = clock;
  await f.first.start();
  assert.equal(f.firstUser.flag.timer.phase, "running");
});

test("reconciliation replaces its wake and clears temporary request timeouts", async () => {
  const f = fixture();
  const timeouts = new Map();
  f.first.runtime.setTimeout = (_callback, delay) => {
    const handle = Symbol("timeout");
    timeouts.set(handle, delay);
    return handle;
  };
  f.first.runtime.clearTimeout = handle => timeouts.delete(handle);
  await f.first.savePreferences("Luck", true);
  await f.first.start();
  assert.equal(timeouts.size, 0);
  await f.first.reconcile();
  await f.first.reconcile();
  await f.first.reconcile();
  assert.deepEqual([...timeouts.values()], [LUCK_CHECKPOINT_MS]);
  f.first.setWake();
  assert.equal(timeouts.size, 0);
});
