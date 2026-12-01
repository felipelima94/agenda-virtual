import { decryptVersion, encryptVersion } from './crypto.js';

const opening = new Promise((resolve, reject) => {
  const request = indexedDB.open('agenda-virtual', 2);
  request.onupgradeneeded = () => {
    if (!request.result.objectStoreNames.contains('data')) request.result.createObjectStore('data');
    request.result.createObjectStore('vault');
  };
  request.onsuccess = () => {
    request.result.onversionchange = () => request.result.close();
    resolve(request.result);
  };
  request.onerror = () => reject(request.error);
  request.onblocked = () => document.dispatchEvent(new Event('agenda-storage-blocked'));
});

const empty = () => ({ versions: {}, pending: [], cursor: 0 });
const common = 'data';
const protectedStore = 'vault';

async function transaction(stores, mode, run) {
  const db = await opening;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    let value;
    const finish = result => { value = result; };
    tx.oncomplete = () => resolve(value);
    tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('storage'));
    run(tx, finish);
  });
}

function get(store, key) {
  return transaction([store], 'readonly', (tx, finish) => {
    const request = tx.objectStore(store).get(key);
    request.onsuccess = () => finish(request.result);
  });
}

function put(store, key, value) {
  return transaction([store], 'readwrite', tx => tx.objectStore(store).put(value, key));
}

export const getLastOwner = () => get(common, 'last-owner');
export const rememberOwner = owner => put(common, 'last-owner', owner);
const deviceId = owner => 'device:' + owner;
export const getDevice = owner => get(protectedStore, deviceId(owner));
export const setDevice = (owner, value) => put(protectedStore, deviceId(owner), value);

export async function migrateLocal(owner, key) {
  if (await get(protectedStore, owner)) return;
  const old = await get(common, owner) ?? empty();
  const sealed = await Promise.all(Object.values(old.versions).map(version => encryptVersion(owner, key, version)));
  const snapshot = { cursor: 0, pending: old.pending, revision: 0,
    versions: Object.fromEntries(sealed.map(value => [value.id, value])) };
  await transaction([common, protectedStore], 'readwrite', tx => {
    const store = tx.objectStore(protectedStore);
    const check = store.get(owner);
    check.onsuccess = () => {
      if (!check.result) store.add(snapshot, owner);
      tx.objectStore(common).delete(owner);
    };
  });
}

const cache = new WeakMap();
async function decoded(owner, key, raw) {
  if (!raw) return empty();
  if (!cache.has(key)) cache.set(key, new Map());
  const remembered = cache.get(key);
  const versions = await Promise.all(Object.values(raw.versions).map(async envelope => {
    const entry = remembered.get(envelope.id);
    if (entry?.iv === envelope.iv && entry.data === envelope.data) return entry.version;
    const version = await decryptVersion(owner, key, envelope);
    remembered.set(envelope.id, { ...envelope, version });
    return version;
  }));
  return { versions: Object.fromEntries(versions.map(version => [version.id, version])),
    pending: raw.pending, cursor: raw.cursor };
}

export const forgetMemory = key => { if (key) cache.delete(key); };

export async function readAgenda(owner, key) {
  return decoded(owner, key, await get(protectedStore, owner));
}

export async function changeAgenda(owner, key, update, incoming = []) {
  const remote = new Map(incoming.map(value => [value.id, value]));
  for (;;) {
    const raw = await get(protectedStore, owner);
    if (!raw) throw new Error('storage');
    const current = await decoded(owner, key, raw);
    const before = { ...current.versions };
    const changed = update(current);
    const versions = await Promise.all(Object.values(changed.versions).map(async version => {
      return remote.get(version.id) ?? (before[version.id] === version ? raw.versions[version.id]
        : encryptVersion(owner, key, version));
    }));
    const saved = await transaction([protectedStore], 'readwrite', (tx, finish) => {
      const store = tx.objectStore(protectedStore);
      const check = store.get(owner);
      check.onsuccess = () => {
        if (check.result?.revision !== raw.revision) return finish(false);
        store.put({ versions: Object.fromEntries(versions.map(value => [value.id, value])),
          pending: changed.pending, cursor: changed.cursor, revision: raw.revision + 1 }, owner);
        finish(true);
      };
    });
    if (saved) return changed;
  }
}

export const readSealed = owner => get(protectedStore, owner);

export function groupHeads(versions) {
  const children = new Set();
  for (const version of Object.values(versions)) {
    for (const parent of version.parents) children.add(parent);
  }
  const groups = new Map();
  for (const version of Object.values(versions)) {
    if (children.has(version.id)) continue;
    const group = groups.get(version.item) ?? [];
    group.push(version);
    groups.set(version.item, group);
  }
  return groups;
}

export async function api(action, input = {}) {
  let response;
  try {
    response = await fetch('/api/sync', {
      method: action === 'status' ? 'GET' : 'POST', cache: 'no-store', redirect: 'manual',
      headers: action === 'status' ? {} : { 'Content-Type': 'application/json' },
      body: action === 'status' ? undefined : JSON.stringify({ ...input, action }),
    });
  } catch {
    throw new Error('network');
  }
  if (response.status === 401 || response.type === 'opaqueredirect') throw new Error('login');
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'service');
  return result;
}
