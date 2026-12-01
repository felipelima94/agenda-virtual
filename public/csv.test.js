import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exportCsv, mergeCsv, parseCsv } from './csv.js';

const root = 'eb6fa459-be6c-4e9e-9a1c-cdebe8c049d3';
const completed = 'b5d2f07e-9950-4d48-b0c4-3df1bfd39f9c';
const deleted = 'd2ef261b-9950-4d48-b0c4-3df1bfd39f9c';
const event = {
  type: 'event', title: 'Café, "planejamento"', notes: 'Primeira linha\r\nSegunda linha',
  day: '2026-12-01', start: '14:00', end: '15:00', actual: null,
};
const planned = { id: root, item: root, parents: [], record: event };
const done = { id: completed, item: root, parents: [root], record: {
  ...event, actual: { day: event.day, start: '14:20', notes: "'=HYPERLINK(\"teste\")" },
} };
const removed = { id: deleted, item: root, parents: [root], record: null };

test('round-trips agenda history including completed events, conflicts, deletions and special characters', () => {
  const noteId = '8a78aca2-bbdf-42b2-80ab-ad80a5307522';
  const note = { id: noteId, item: noteId, parents: [], record: {
    type: 'note', day: event.day, start: '08:10', title: '=1+2', notes: '  + três',
  } };
  const csv = exportCsv([done, removed, planned, note]);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes(`"'=1+2"`));
  assert.deepEqual(parseCsv(csv), [planned, note, done, removed]);
});

test('queues only new revisions and leaves other entries and the synchronization cursor intact', () => {
  const data = { versions: { [root]: planned }, pending: [], cursor: 28 };
  const versions = parseCsv(exportCsv([planned, done, removed]));
  assert.equal(mergeCsv(data, versions), 2);
  assert.equal(mergeCsv(data, versions), 0);
  assert.deepEqual(data.pending, [completed, deleted]);
  assert.equal(data.cursor, 28);
  assert.deepEqual(data.versions, { [root]: planned, [completed]: done, [deleted]: removed });
});

test('rejects malformed backups and refuses to partially merge a conflicting revision ID', () => {
  assert.throws(() => parseCsv('titulo,data\nTeste,2026-12-01'), /cabeçalho/);
  assert.throws(() => parseCsv(exportCsv([done])), /anterior ausente/);
  assert.throws(() => parseCsv(exportCsv([{ ...planned, parents: [completed] }, done])), /circulares/);
  assert.throws(() => parseCsv(exportCsv([planned, planned])), /repetida/);
  assert.throws(() => parseCsv(exportCsv([{ ...planned, record: { ...event, start: '25:00' } }])), /inválidos/);
  assert.throws(() => parseCsv(exportCsv([planned]) + '"aberto'), /aspas abertas/);
  const data = { versions: { [completed]: done }, pending: [], cursor: 0 };
  const rejected = { ...done, record: { ...done.record, title: 'Outro título' } };
  assert.throws(() => mergeCsv(data, [planned, rejected]), /identificador/);
  assert.deepEqual(data, { versions: { [completed]: done }, pending: [], cursor: 0 });
});

test('round-trips linked notes and accepts backups from before the link column', () => {
  const note = { id: root, item: root, parents: [], record: {
    type: 'note', day: '2026-11-26', start: '08:10', title: 'Nota anterior', notes: '',
  } };
  const linked = { id: completed, item: completed, parents: [], record: {
    ...note.record, day: '2026-11-28', title: 'Nota associada', links: [root],
  } };
  const backup = exportCsv([note, linked]);
  assert.deepEqual(parseCsv(backup), [note, linked]);
  const legacy = exportCsv([note]).replace(',"vinculos"\r\n', '\r\n').replace(/,""\r\n$/, '\r\n');
  assert.deepEqual(parseCsv(legacy), [note]);
  assert.throws(() => parseCsv(exportCsv([{ ...linked, record: { ...linked.record, links: [completed] } }])), /inválidos/);
  const data = { versions: { [root]: note }, pending: [], cursor: 2 };
  assert.equal(mergeCsv(data, parseCsv(backup)), 1);
  assert.deepEqual(data.versions[completed].record.links, [root]);
});
