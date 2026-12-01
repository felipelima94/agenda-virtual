const opening = new Promise((resolve, reject) => {
  const request = indexedDB.open('agenda-virtual', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('data');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

async function transaction(mode, key, update) {
  const db = await opening;
  return new Promise((resolve, reject) => {
    const tx = db.transaction('data', mode);
    const store = tx.objectStore('data');
    const request = store.get(key);
    let value;
    request.onsuccess = () => {
      try {
        value = update ? update(request.result) : request.result;
        if (update) store.put(value, key);
      } catch (error) {
        reject(error);
        tx.abort();
      }
    };
    tx.oncomplete = () => resolve(value);
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
}

export const read = key => transaction('readonly', key);

export function change(key, update) {
  return transaction('readwrite', key, data => update(data ?? {
    versions: {}, pending: [], cursor: 0,
  }));
}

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

export async function api(method, input) {
  const response = await fetch('/api/sync', {
    method, cache: 'no-store', redirect: 'manual',
    headers: input ? { 'Content-Type': 'application/json' } : {},
    body: input ? JSON.stringify(input) : undefined,
  });
  if (response.status === 401 || response.type === 'opaqueredirect') throw new Error('login');
  if (response.status === 409) throw new Error('account');
  if (!response.ok) throw new Error('network');
  return response.json();
}
