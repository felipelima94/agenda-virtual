import assert from 'node:assert/strict';
import { test } from 'node:test';
import { indexNoteLinks, validVersion } from './records.js';

const firstId = '5c0310b9-5696-4eec-b043-afbddfd50a97';
const secondId = '5882c26e-937e-4d90-9670-cb5914b774a0';
const note = (item, day, title, links) => ({
  id: item, item, parents: [], record: { type: 'note', day, start: '14:00', title, notes: '', links },
});

test('shows one association on each side and reads the current note details', () => {
  const first = note(firstId, '2026-11-26', 'Fiz alguma coisa');
  const second = note(secondId, '2026-11-28', 'Acompanhamento', [firstId]);
  const oneWay = indexNoteLinks([first, second]);
  assert.deepEqual([...oneWay.related.get(firstId)], [secondId]);
  assert.deepEqual([...oneWay.related.get(secondId)], [firstId]);

  const renamed = note(firstId, '2026-11-27', 'Nota renomeada', [secondId]);
  const twoWay = indexNoteLinks([renamed, second]);
  assert.deepEqual([...twoWay.related.get(firstId)], [secondId]);
  assert.deepEqual([...twoWay.related.get(secondId)], [firstId]);
  assert.equal(twoWay.notes.get(firstId).record.title, 'Nota renomeada');
  assert.equal(twoWay.notes.get(firstId).record.day, '2026-11-27');

  assert.equal(indexNoteLinks([second]).related.get(secondId).size, 0);
  assert.equal(indexNoteLinks([first, second]).related.get(secondId).size, 1);
  assert.equal(indexNoteLinks([first, { ...second, record: { ...second.record, links: [] } }])
    .related.get(secondId).size, 0);
});

test('validates links while accepting older notes', () => {
  assert.equal(validVersion(note(firstId, '2026-11-26', 'Legado')), true);
  assert.equal(validVersion(note(firstId, '2026-11-26', 'Vinculada', [secondId])), true);
  for (const links of [[firstId], [secondId, secondId], ['inválido'], secondId]) {
    assert.equal(validVersion(note(firstId, '2026-11-26', 'Vínculo inválido', links)), false);
  }
});
