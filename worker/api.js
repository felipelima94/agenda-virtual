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

function validVersion(version) {
  return version && uuid.test(version.id) && uuid.test(version.item) &&
    Array.isArray(version.parents) && version.parents.length <= 1000 &&
    version.parents.every(parent => uuid.test(parent) && parent !== version.id) &&
    validRecord(version.record);
}

function json(data, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function sync(request, db, user) {
  if (!user) return json({ error: 'login' }, 401);

  const owner = Array.from(new Uint8Array(await crypto.subtle.digest(
    'SHA-256', new TextEncoder().encode(user)
  )), byte => byte.toString(16).padStart(2, '0')).join('');

  if (request.method === 'GET') return json({ owner });
  if (request.method !== 'POST') return json({}, 405);
  if (request.headers.get('origin') !== new URL(request.url).origin ||
      !request.headers.get('content-type')?.startsWith('application/json')) return json({}, 403);

  let input;
  try {
    const body = await request.text();
    if (body.length > 500000) return json({}, 413);
    input = JSON.parse(body);
  } catch {
    return json({}, 400);
  }
  if (!input || input.owner !== owner) return json({ error: 'account' }, 409);
  const { cursor, versions } = input;
  if (!Number.isSafeInteger(cursor) || cursor < 0 || !Array.isArray(versions) ||
      versions.length > 10 || !versions.every(validVersion)) return json({}, 400);

  const query = db.prepare('SELECT seq, payload FROM agenda_versions WHERE owner = ? AND seq > ? ORDER BY seq LIMIT 101')
    .bind(owner, cursor);
  const statements = versions.map(({ id, item, parents, record }) => db.prepare(
    'INSERT INTO agenda_versions (owner, id, payload) VALUES (?, ?, ?) ON CONFLICT (owner, id) DO NOTHING'
  ).bind(owner, id, JSON.stringify({ id, item, parents, record })));
  const results = await db.batch([...statements, query]);
  const rows = results.at(-1).results;
  const page = rows.slice(0, 100);

  return json({
    owner,
    cursor: page.at(-1)?.seq ?? cursor,
    more: rows.length > page.length,
    versions: page.map(row => JSON.parse(row.payload)),
  });
}
