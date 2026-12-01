import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createVault, decryptVersion, encryptVersion, unlockVault } from '../public/crypto.js';
import { sync } from './api.js';

test('migrates history in place, enforces device cookies, and revokes sessions on recovery', async () => {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of ['0000_agenda', '0001_vault']) {
    sqlite.exec(await readFile(new URL('../drizzle/' + file + '.sql', import.meta.url), 'utf8'));
  }
  const db = {
    prepare: sql => ({
      bind: (...args) => () => ({ results: sqlite.prepare(sql).all(...args) }),
    }),
    batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const results = statements.map(statement => statement());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const url = 'https://agenda.test/api/sync';
  const user = 'felipe';
  const get = cookie => sync(new Request(url, { headers: cookie ? { cookie } : {} }), db, user);
  const { owner, configured } = await (await get()).json();
  assert.equal(configured, false);
  const send = (input, cookie, identity = user, origin = new URL(url).origin) => sync(new Request(url, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify({ owner, ...input }),
  }), db, identity);

  const id = crypto.randomUUID();
  const event = { id, item: id, parents: [], record: {
    type: 'note', day: '2026-11-30', start: '14:00', title: 'Texto pessoal', notes: 'Conteúdo confidencial',
  } };
  const removed = { id: crypto.randomUUID(), item: id, parents: [id], record: null };
  const seed = sqlite.prepare('INSERT INTO agenda_versions (owner, id, payload) VALUES (?, ?, ?)');
  seed.run(owner, id, JSON.stringify(event));
  seed.run(owner, removed.id, JSON.stringify(removed));

  const password = 'senha inicial da agenda';
  const { recovery, ...config } = await createVault(owner, password);
  assert.equal((await send({ action: 'setup', ...config })).status, 200);
  assert.equal((await send({ action: 'setup', ...config })).status, 409);
  assert.equal((await send({ versions: [event], cursor: 0 })).status, 403);
  assert.equal((await send({ action: 'enroll', epoch: 1, proof: 'A'.repeat(43) })).status, 403);
  await assert.rejects(unlockVault(owner, 'senha incorreta', config.passwordBox));
  const { key, proof } = await unlockVault(owner, password, config.passwordBox);
  assert.equal(key.extractable, false);
  const cookieFor = response => {
    const cookie = response.headers.get('set-cookie');
    assert.match(cookie, /Max-Age=7776000; Secure; HttpOnly; SameSite=Strict/);
    return cookie.split(';')[0];
  };
  const session = await send({ action: 'enroll', epoch: 1, proof });
  const cookie = cookieFor(session);
  assert.equal((await (await get()).json()).expires, null);
  assert.equal((await (await get(cookie)).json()).epoch, 1);
  assert.equal((await send({ action: 'legacy' }, cookie)).status, 403);
  assert.equal((await send({ action: 'finish', proof }, cookie)).status, 409);

  const firstEnvelope = await encryptVersion(owner, key, event);
  assert.equal((await send({ action: 'migrate', proof, versions: [firstEnvelope] }, cookie)).status, 200);
  const restarted = await (await send({ action: 'legacy', proof }, cookie)).json();
  assert.deepEqual(restarted.versions, [removed]);
  const second = await encryptVersion(owner, key, removed);
  await send({ action: 'migrate', proof, versions: [firstEnvelope, second] }, cookie);
  assert.equal((await send({ action: 'finish', proof }, cookie)).status, 200);

  const table = sqlite.prepare('SELECT seq, payload, sealed FROM agenda_versions ORDER BY seq').all();
  assert.deepEqual(table.map(row => [row.seq, row.sealed]), [[1, 1], [2, 1]]);
  assert.equal(JSON.stringify(table).includes('Conteúdo confidencial'), false);
  assert.equal(JSON.stringify(table).includes('Texto pessoal'), false);
  const storedHash = sqlite.prepare('SELECT token_hash FROM agenda_devices').get().token_hash;
  assert.notEqual(storedHash, cookie.split('=')[1]);
  const request = { action: 'exchange', cursor: 0, versions: [firstEnvelope] };
  assert.equal((await send(request)).status, 403);
  assert.equal((await send(request, cookie, 'outra-conta')).status, 409);
  assert.equal((await send(request, cookie, user, 'https://outra.test')).status, 403);
  assert.equal((await send({ ...request, versions: [event] }, cookie)).status, 400);
  const page = await (await send(request, cookie)).json();
  assert.deepEqual(await Promise.all(page.versions.map(value => decryptVersion(owner, key, value))), [event, removed]);
  assert.equal(page.cursor, 2);
  assert.equal(page.versions.length, 2);
  const changed = { ...firstEnvelope, data: (firstEnvelope.data[0] === 'A' ? 'B' : 'A') + firstEnvelope.data.slice(1) };
  await assert.rejects(decryptVersion(owner, key, changed));
  await assert.rejects(decryptVersion(owner, key, { ...firstEnvelope, id: removed.id }));
  await assert.rejects(decryptVersion('outra-conta', key, firstEnvelope));
  const unrelated = await createVault('outra-conta', password);
  const { key: unrelatedKey } = await unlockVault('outra-conta', password, unrelated.passwordBox);
  await assert.rejects(decryptVersion(owner, unrelatedKey, firstEnvelope));

  const rescue = await unlockVault(owner, recovery, config.recoveryBox, true, 'nova senha da agenda');
  const recovered = await send({ action: 'recover', epoch: 1, proof: rescue.proof, passwordBox: rescue.passwordBox });
  const fresh = cookieFor(recovered);
  assert.equal((await send(request, cookie)).status, 403);
  assert.equal((await (await get(fresh)).json()).epoch, 2);
  const newConfig = (await (await get()).json()).config.password;
  await assert.rejects(unlockVault(owner, password, newConfig));
  const newDevice = await unlockVault(owner, 'nova senha da agenda', newConfig);
  assert.deepEqual(await decryptVersion(owner, newDevice.key, firstEnvelope), event);
  await send({ action: 'forget' }, fresh);
  assert.equal((await send(request, fresh)).status, 403);
  sqlite.close();
});
