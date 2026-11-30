// Foundry hooks can carry either expanded fields or dotted paths.
export function touchesDocumentPath(changes, path, options) {
  if (!changes || options?.diff === false || options?.recursive === false) return true;
  const keys = Object.keys(changes);
  if (!keys.length) return true;
  const [head, ...tail] = path;
  if (Object.hasOwn(changes, "-=" + head)) return true;
  if (keys.some(key => {
    if (!key.startsWith(head + ".")) return false;
    const fields = key.split(".").slice(1).map(field => field.replace(/^-=/, ""));
    return fields.every((field, index) => index >= tail.length || field === tail[index]);
  })) return true;
  if (!Object.hasOwn(changes, head)) return false;
  const nested = changes[head];
  return !tail.length || !nested || typeof nested !== "object" ||
    touchesDocumentPath(nested, tail, options);
}

const grenadeLedger = new Set(["handGrenades", "grenadeMarkerRequests", "grenadeAreaVisibility"]);
const scope = "olegurps-qol";

export function isGrenadeLedgerOnlyUpdate(changes, options) {
  if (!changes || options?.diff === false || options?.recursive === false) return false;
  const entries = Object.keys(changes).filter(key => key !== "_id" && key !== "_stats");
  function onlyKeys(value, allowed) {
    const keys = Object.keys(value ?? {});
    return keys.length > 0 && keys.every(allowed);
  }
  const isLedger = key => grenadeLedger.has(key.split(".")[0]);
  return entries.length > 0 && entries.every(key => {
    if (key.startsWith(`flags.${scope}.`)) return isLedger(key.slice(`flags.${scope}.`.length));
    return key === "flags" && onlyKeys(changes.flags, flag =>
      flag === scope && onlyKeys(changes.flags[flag], isLedger));
  });
}
