const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

function date(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value);
  return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === value;
}

export const maxNoteLinks = 100;

function validRecord(record, item) {
  if (record === null) return true;
  if (!record || typeof record.title !== 'string' || !record.title.trim() ||
      record.title.length > 150 || typeof record.notes !== 'string' ||
      record.notes.length > 4000 || !date(record.day) || !time.test(record.start)) return false;
  if (record.type === 'note') {
    const { links } = record;
    return links === undefined || (Array.isArray(links) && links.length <= maxNoteLinks &&
      new Set(links).size === links.length && links.every(id => typeof id === 'string' &&
        uuid.test(id) && id.toLowerCase() !== item.toLowerCase()));
  }
  return record.type === 'event' && record.links === undefined &&
    (record.end === '' || (time.test(record.end) && record.end >= record.start)) &&
    (record.actual === null || (date(record.actual?.day) && time.test(record.actual.start) &&
      typeof record.actual.notes === 'string' && record.actual.notes.length <= 4000));
}

export function validVersion(version) {
  return version && uuid.test(version.id) && typeof version.item === 'string' && uuid.test(version.item) &&
    Array.isArray(version.parents) && version.parents.length <= 1000 &&
    version.parents.every(parent => uuid.test(parent) && parent !== version.id) &&
    validRecord(version.record, version.item);
}

// The caller supplies the current, conflict-free versions for this account.
export function indexNoteLinks(records) {
  const notes = new Map(records.filter(({ record }) => record?.type === 'note')
    .map(version => [version.item, version]));
  const related = new Map([...notes.keys()].map(id => [id, new Set()]));
  for (const [id, { record }] of notes) {
    for (const target of record.links ?? []) {
      if (target === id || !notes.has(target)) continue;
      related.get(id).add(target);
      related.get(target).add(id);
    }
  }
  return { notes, related };
}
