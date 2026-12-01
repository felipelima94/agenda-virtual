import { validVersion } from '../public/records.js';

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
