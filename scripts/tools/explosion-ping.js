const channel = 'module.olegurps-qol';
const protocol = 'explosion-ping-v1';
const installed = new WeakSet();

function showPing({sceneId, x, y, userId}, runtime) {
  const {canvas, game} = runtime;
  const user = game.users?.get?.(userId);
  if (!canvas?.ready || canvas.scene?.id !== sceneId || !user ||
      !Number.isFinite(x) || !Number.isFinite(y) || !canvas.dimensions?.rect?.contains(x, y)) return;
  Promise.resolve(canvas.controls.handlePing(user, {x, y}, {scene: sceneId, style: 'pulse', pull: false}))
    .catch(error => console.warn('OleGURPS | Explosion ping', error));
}

export function installExplosionPings(runtime = globalThis) {
  const socket = runtime.game.socket;
  if (!socket || installed.has(socket)) return;
  installed.add(socket);
  socket.on(channel, data => { if (data?.protocol === protocol) showPing(data, runtime); });
}

export function pingExplosion(map, point = map, runtime = globalThis) {
  if (!map?.sceneId || !point || !Number.isFinite(map.pixelsPerYard) ||
      !Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
  const data = {protocol, sceneId: map.sceneId, x: point.x * map.pixelsPerYard,
    y: point.y * map.pixelsPerYard, userId: runtime.game.user.id};
  try {
    showPing(data, runtime);
    runtime.game.socket?.emit(channel, data);
  } catch (error) {
    console.warn('OleGURPS | Explosion ping', error);
  }
}
