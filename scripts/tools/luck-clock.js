export const LUCK_CHECKPOINT_MS = 5 * 60_000;

// Foundry reports the active world's uptime. HTTP Date identifies the epoch
// across clients, independently of their clocks, at HTTP's one-second resolution.
export async function readLuckClock(runtime = globalThis) {
  const { game, foundry } = runtime;
  const response = await runtime.fetch(foundry.utils.getRoute("api/status"), {
    cache: "no-store", signal: AbortSignal.timeout(10_000)
  });
  if (!response.ok) throw new Error(`Foundry status: HTTP ${response.status}`);
  const { active, world, uptime } = await response.json();
  const serverDate = Date.parse(response.headers.get("Date"));
  if (!active || world !== game.world.id || !Number.isFinite(uptime) || uptime < 0 || !Number.isFinite(serverDate)) {
    throw new Error("Foundry status did not identify this world and its clock");
  }
  return { uptime, epoch: serverDate - uptime };
}

export function luckTimerStep(timer, clock) {
  const sameRun = Math.abs(timer.epoch - clock.epoch) < 1_500 && clock.uptime >= timer.uptime;
  if (!sameRun) return { action: "pause", remaining: timer.deadline - timer.uptime };

  const remaining = timer.deadline - clock.uptime;
  if (remaining <= 0) return { action: "remind" };
  return { action: "wait", remaining, checkpoint: clock.uptime - timer.uptime >= LUCK_CHECKPOINT_MS };
}
