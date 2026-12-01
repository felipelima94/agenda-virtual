const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

function date(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value);
  return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === value;
}

function validRecord(record) {
  if (record === null) return true;
  if (!record || typeof record.title !== 'string' || !record.title.trim() ||
      record.title.length > 150 || typeof record.notes !== 'string' ||
      record.notes.length > 4000 || !date(record.day) || !time.test(record.start)) return false;
  if (record.type === 'note') return true;
  return record.type === 'event' &&
    (record.end === '' || (time.test(record.end) && record.end >= record.start)) &&
    (record.actual === null || (date(record.actual?.day) && time.test(record.actual.start) &&
      typeof record.actual.notes === 'string' && record.actual.notes.length <= 4000));
}

export function validVersion(version) {
  return version && uuid.test(version.id) && uuid.test(version.item) &&
    Array.isArray(version.parents) && version.parents.length <= 1000 &&
    version.parents.every(parent => uuid.test(parent) && parent !== version.id) &&
    validRecord(version.record);
}
