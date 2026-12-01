import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { sync } from './api.js';

test('synchronizes retries, preserves concurrent edit and deletion, and isolates accounts', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(await readFile(new URL('../drizzle/0000_agenda.sql', import.meta.url), 'utf8'));
  const db = {
    prepare: sql => ({
      bind: (...args) => () => ({ results: sqlite.prepare(sql).all(...args) }),
    }),
    batch: statements => statements.map(statement => statement()),
  };
  const url = 'https://agenda.test/api/sync';
  const who = async user => (await (await sync(new Request(url), db, user)).json()).owner;
  const owner = await who('felipe');
  const other = await who('other');
  const send = (versions, cursor = 0, account = owner, user = 'felipe') => sync(new Request(url, {
    method: 'POST',
    headers: { origin: 'https://agenda.test', 'content-type': 'application/json' },
    body: JSON.stringify({ owner: account, cursor, versions }),
  }), db, user);
  const id = crypto.randomUUID();
  const event = { type: 'event', day: '2026-11-30', start: '14:00', end: '', title: 'Reunião', notes: '', actual: null };
  const planned = { id, item: id, parents: [], record: event };
  const created = await (await send([planned])).json();
  assert.deepEqual((await (await send([planned])).json()).versions, [planned]);

  const complete = { id: crypto.randomUUID(), item: id, parents: [id], record: {
    ...event, actual: { day: event.day, start: '14:20', notes: 'Concluída' },
  } };
  const removed = { id: crypto.randomUUID(), item: id, parents: [id], record: null };
  await send([complete], created.cursor);
  const conflict = await (await send([removed], created.cursor)).json();
  assert.deepEqual(conflict.versions, [complete, removed]);
  const resolution = { ...complete, id: crypto.randomUUID(), parents: [complete.id, removed.id] };
  assert.deepEqual((await (await send([resolution], conflict.cursor)).json()).versions, [resolution]);
  assert.equal((await send([], 0, owner, 'other')).status, 409);
  assert.deepEqual((await (await send([], 0, other, 'other')).json()).versions, []);
  assert.equal((await sync(new Request(url), db)).status, 401);
  sqlite.close();
});
