import { createLuckTabLock } from './luck-tab-lock.js';
import { generateId } from '../random-id.js';

const CHANNEL = 'module.olegurps-qol';
const PROTOCOL = 'limb-apply-lock-v1';
const LEASE_MS = 30_000;
let worldLock;

export function withLimbActorLock(actor, operation) {
  worldLock ??= createLimbApplyLock();
  return worldLock(`olegurps-limb:${game.world.id}:${actor.uuid}`, operation);
}

export function initializeLimbApplyLock() {
  worldLock ??= createLimbApplyLock();
}

// The active GM only grants leases. Each client still writes as itself, with
// Foundry's own authorization. Never accept damage data or document writes here.
export function createLimbApplyLock(runtime = globalThis) {
  const { game } = runtime;
  const local = createLuckTabLock(runtime);
  const leases = new Map();
  const listeners = new Map();
  const gmId = () => game.users.activeGM?.id;
  const emit = data => game.socket.emit(CHANNEL, { protocol: PROTOCOL, ...data });

  function receive(message) {
    if (message?.protocol !== PROTOCOL
      || typeof message.id !== 'string' || message.id.length > 64
      || typeof message.key !== 'string' || message.key.length > 180) return;
    if (message.action === 'grant') {
      listeners.get(message.id)?.(message);
      return;
    }
    if (gmId() !== game.user.id || message.gm !== game.user.id) return;
    const now = Date.now();
    for (const [key, lease] of leases) if (lease.until <= now) leases.delete(key);
    const current = leases.get(message.key);
    if (message.action === 'release') {
      if (current?.id === message.id) leases.delete(message.key);
      return;
    }
    if (message.action !== 'acquire' || !game.users.get(message.user)?.active) return;
    if (current && current.id !== message.id) return;
    if (!current && leases.size >= 100) return;
    const lease = current ?? { id: message.id, until: now + LEASE_MS };
    leases.set(message.key, lease);
    const grant = {
      protocol: PROTOCOL, action: 'grant', key: message.key, gm: game.user.id,
      id: lease.id, remaining: lease.until - now
    };
    if (message.user === game.user.id) receive(grant);
    emit(grant);
  }

  game.socket.on(CHANNEL, receive);

  return (key, operation) => local(key, async () => {
    const gm = gmId();
    const assertConnected = () => {
      if (!game.socket.connected || gmId() !== gm) throw new Error('Limb damage coordinator changed');
    };
    if (!gm) return operation(assertConnected);
    const id = generateId(runtime);
    const message = { protocol: PROTOCOL, id, key, gm, user: game.user.id };
    let until = 0;
    listeners.set(id, grant => {
      if (grant.gm === gm && grant.key === key && grant.remaining > 0 && grant.remaining <= LEASE_MS) {
        until = Date.now() + grant.remaining - 250;
      }
    });
    const send = action => {
      const request = { ...message, action };
      if (gm === game.user.id) receive(request);
      else emit(request);
    };
    try {
      const deadline = Date.now() + LEASE_MS;
      while (until <= Date.now()) {
        assertConnected();
        if (Date.now() >= deadline) throw new Error('Limb damage lease timed out');
        send('acquire');
        if (until <= Date.now()) await new Promise(resolve => runtime.setTimeout(resolve, 220));
      }
      return await operation(() => {
        assertConnected();
        if (until <= Date.now()) throw new Error('Limb damage lease expired');
      });
    } finally {
      listeners.delete(id);
      send('release');
    }
  });
}
