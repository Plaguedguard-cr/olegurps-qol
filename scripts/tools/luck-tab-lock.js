// Web Locks are unavailable on many Foundry installations served over plain HTTP.
// An IndexedDB read/write transaction arbitrates leases across those tabs.
export function createLuckTabLock(runtime) {
  let database;

  async function getDatabase() {
    database ??= new Promise((resolve, reject) => {
      const request = runtime.indexedDB.open("olegurps-luck", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("locks");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try { return await database; }
    catch (error) { database = undefined; throw error; }
  }

  async function changeLease(key, owner, acquire) {
    const db = await getDatabase();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction("locks", "readwrite");
      const store = transaction.objectStore("locks");
      const request = store.get(key);
      let acquired = false;
      request.onsuccess = () => {
        const lease = request.result;
        if (acquire && (!lease || lease.until <= Date.now())) {
          store.put({ owner, until: Date.now() + 60_000 }, key);
          acquired = true;
        } else if (!acquire && lease?.owner === owner) store.delete(key);
      };
      transaction.oncomplete = () => resolve(acquired);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  return async (key, operation) => {
    if (runtime.navigator.locks) return runtime.navigator.locks.request(key, operation);
    const owner = runtime.foundry.utils.randomID();
    const stop = Date.now() + 65_000;
    while (!await changeLease(key, owner, true)) {
      if (Date.now() >= stop) throw new Error("Luck tab lock timed out");
      await new Promise(resolve => runtime.setTimeout(resolve, 250));
    }
    try { return await operation(); }
    finally { await changeLease(key, owner, false); }
  };
}
