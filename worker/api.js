const MAX_AGE = 90 * 24 * 60 * 60;
const COOKIE = '__Host-agenda-device';
const idPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const encoded = (value, size) => typeof value === 'string' && value.length === size && /^[\w-]+$/.test(value);
const envelope = value => value && encoded(value.iv, 16) && encoded(value.data, 107);
const passwordBox = value => envelope(value) && encoded(value.salt, 22);
const cleanBox = ({ iv, data }) => ({ iv, data });
const cleanPasswordBox = value => ({ salt: value.salt, ...cleanBox(value) });
const cleanRevision = value => ({ id: value.id, v: 1, ...cleanBox(value) });
const revision = value => value && typeof value.id === 'string' && idPattern.test(value.id) &&
  value.v === 1 && encoded(value.iv, 16) && typeof value.data === 'string' &&
  value.data.length >= 22 && value.data.length <= 140000 && /^[\w-]+$/.test(value.data);

async function digest(value) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function token() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function proofDigest(value) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function json(data, status = 200, cookie) {
  const headers = { 'Cache-Control': 'no-store' };
  if (cookie) headers['Set-Cookie'] = cookie;
  return Response.json(data, { status, headers });
}

function deviceCookie(value, seconds = MAX_AGE) {
  return COOKIE + '=' + value + '; Path=/; Max-Age=' + seconds + '; Secure; HttpOnly; SameSite=Strict';
}

const deviceGuard = `EXISTS (SELECT 1 FROM agenda_devices d JOIN agenda_vaults v ON d.owner = v.owner
  AND d.epoch = v.epoch WHERE d.owner = ? AND d.token_hash = ? AND d.expires > ?)`;

export async function sync(request, db, user) {
  if (!user) return json({ error: 'login' }, 401);
  const owner = await digest(user);
  const now = Math.floor(Date.now() / 1000);
  const prepare = (sql, ...values) => db.prepare(sql).bind(...values);
  const execute = async (...statements) => (await db.batch(statements)).at(-1).results;
  const [vault] = await execute(prepare('SELECT config, proof_hash, epoch, ready FROM agenda_vaults WHERE owner = ?', owner));
  const raw = request.headers.get('cookie')?.split(/;\s*/).find(part => part.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
  const deviceHash = raw && /^[\da-f]{64}$/.test(raw) ? await digest(raw) : '';
  const guardValues = [owner, deviceHash, now];
  const [device] = deviceHash ? await execute(prepare(
    `SELECT expires FROM agenda_devices WHERE owner = ? AND token_hash = ? AND ${deviceGuard}`,
    owner, deviceHash, ...guardValues)) : [];

  if (request.method === 'GET') {
    if (!vault) return json({ owner, configured: false });
    return json({ owner, configured: true, config: JSON.parse(vault.config), ready: Boolean(vault.ready),
      epoch: vault.epoch, expires: device?.expires ?? null });
  }
  if (request.method !== 'POST') return json({}, 405);
  if (request.headers.get('origin') !== new URL(request.url).origin ||
      !request.headers.get('content-type')?.startsWith('application/json')) return json({}, 403);
  let input;
  try {
    const body = await request.text();
    if (body.length > 1500000) return json({}, 413);
    input = JSON.parse(body);
  } catch {
    return json({}, 400);
  }
  if (input?.owner !== owner) return json({ error: 'account' }, 409);
  const { action } = input;

  if (action === 'setup') {
    if (!passwordBox(input.passwordBox) || !envelope(input.recoveryBox) ||
        !encoded(input.proofHash, 43)) return json({ error: 'invalid' }, 400);
    const config = JSON.stringify({ password: cleanPasswordBox(input.passwordBox), recovery: cleanBox(input.recoveryBox) });
    const added = await execute(prepare(
      'INSERT INTO agenda_vaults (owner, config, proof_hash) VALUES (?, ?, ?) ON CONFLICT DO NOTHING RETURNING epoch',
      owner, config, input.proofHash));
    return added.length ? json({ configured: true }) : json({ error: 'changed' }, 409);
  }

  if (action === 'enroll' || action === 'recover') {
    if (!vault || input.epoch !== vault.epoch) return json({ error: 'changed' }, 409);
    if (!encoded(input.proof, 43) || await proofDigest(input.proof) !== vault.proof_hash) {
      return json({ error: 'proof' }, 403);
    }
    const nextToken = token();
    const nextHash = await digest(nextToken);
    const expires = now + MAX_AGE;
    const statements = [prepare('DELETE FROM agenda_devices WHERE owner = ? AND expires <= ?', owner, now)];
    let epoch = vault.epoch;
    if (action === 'recover') {
      if (!passwordBox(input.passwordBox)) return json({ error: 'invalid' }, 400);
      epoch++;
      const config = JSON.stringify({ ...JSON.parse(vault.config), password: cleanPasswordBox(input.passwordBox) });
      // Insert authorization only if this recovery wins the epoch comparison.
      statements.push(prepare(`INSERT INTO agenda_devices (token_hash, owner, epoch, expires)
        SELECT ?, owner, ?, ? FROM agenda_vaults WHERE owner = ? AND epoch = ?`,
      nextHash, epoch, expires, owner, vault.epoch));
      statements.push(prepare(`UPDATE agenda_vaults SET config = ?, epoch = ?
        WHERE owner = ? AND epoch = ? AND EXISTS (SELECT 1 FROM agenda_devices WHERE token_hash = ?)`,
      config, epoch, owner, vault.epoch, nextHash));
      statements.push(prepare(`DELETE FROM agenda_devices WHERE owner = ? AND epoch < ?
        AND EXISTS (SELECT 1 FROM agenda_devices WHERE token_hash = ?)`, owner, epoch, nextHash));
    } else {
      statements.push(prepare(`INSERT INTO agenda_devices (token_hash, owner, epoch, expires)
        SELECT ?, owner, epoch, ? FROM agenda_vaults WHERE owner = ? AND epoch = ?`,
      nextHash, expires, owner, epoch));
      if (deviceHash) statements.push(prepare(`DELETE FROM agenda_devices WHERE owner = ? AND token_hash = ?
        AND EXISTS (SELECT 1 FROM agenda_devices WHERE token_hash = ?)`, owner, deviceHash, nextHash));
    }
    const issued = await execute(...statements, prepare(
      'SELECT token_hash FROM agenda_devices WHERE token_hash = ? AND owner = ?', nextHash, owner));
    return issued.length ? json({ epoch, expires }, 200, deviceCookie(nextToken)) : json({ error: 'changed' }, 409);
  }

  if (action === 'forget') {
    if (deviceHash) await execute(prepare('DELETE FROM agenda_devices WHERE owner = ? AND token_hash = ?', owner, deviceHash));
    return json({}, 200, deviceCookie('', 0));
  }
  if (!device || !vault) return json({ error: 'locked' }, 403);
  if (['legacy', 'migrate', 'finish'].includes(action) &&
      (!encoded(input.proof, 43) || await proofDigest(input.proof) !== vault.proof_hash)) {
    return json({ error: 'proof' }, 403);
  }
  if (action === 'legacy') {
    if (vault.ready) return json({ versions: [] });
    const rows = await execute(prepare(`SELECT payload FROM agenda_versions WHERE owner = ? AND sealed = 0
      AND ${deviceGuard} ORDER BY seq LIMIT 8`, owner, ...guardValues));
    return json({ versions: rows.map(row => JSON.parse(row.payload)) });
  }
  if (action === 'migrate') {
    if (!Array.isArray(input.versions) || !input.versions.length || input.versions.length > 8 ||
        !input.versions.every(revision)) return json({ error: 'invalid' }, 400);
    await execute(...input.versions.map(value => prepare(
      `UPDATE agenda_versions SET payload = ?, sealed = 1 WHERE owner = ? AND id = ? AND sealed = 0
        AND ${deviceGuard}`, JSON.stringify(cleanRevision(value)), owner, value.id, ...guardValues)));
    return json({});
  }
  if (action === 'finish') {
    const rows = await execute(prepare(`UPDATE agenda_vaults SET ready = 1 WHERE owner = ?
      AND NOT EXISTS (SELECT 1 FROM agenda_versions WHERE owner = ? AND sealed = 0)
      AND ${deviceGuard} RETURNING ready`, owner, owner, ...guardValues));
    return rows.length ? json({ ready: true }) : json({ error: 'migration' }, 409);
  }
  if (action !== 'exchange' || !vault.ready) return json({ error: 'upgrade' }, 409);
  const { cursor, versions } = input;
  if (!Number.isSafeInteger(cursor) || cursor < 0 || !Array.isArray(versions) ||
      versions.length > 8 || !versions.every(revision)) return json({ error: 'invalid' }, 400);

  const writes = versions.map(value => prepare(`INSERT INTO agenda_versions (owner, id, payload, sealed)
    SELECT ?, ?, ?, 1 WHERE ${deviceGuard} ON CONFLICT (owner, id) DO NOTHING`,
  owner, value.id, JSON.stringify(cleanRevision(value)), ...guardValues));
  const expires = now + MAX_AGE;
  const renew = device.expires - now < MAX_AGE - 86400;
  if (renew) writes.push(prepare(`UPDATE agenda_devices SET expires = ? WHERE owner = ? AND token_hash = ?
    AND ${deviceGuard}`, expires, owner, deviceHash, ...guardValues));
  const [session, page] = (await db.batch([...writes,
    prepare(`SELECT expires FROM agenda_devices WHERE token_hash = ? AND ${deviceGuard}`, deviceHash, ...guardValues),
    prepare(`SELECT seq, payload FROM agenda_versions WHERE owner = ? AND sealed = 1 AND seq > ?
      AND ${deviceGuard} ORDER BY seq LIMIT 33`, owner, cursor, ...guardValues),
  ])).slice(-2).map(result => result.results);
  if (!session.length) return json({ error: 'locked' }, 403);
  const rows = page.slice(0, 32);
  return json({ owner, epoch: vault.epoch, expires: session[0].expires, cursor: rows.at(-1)?.seq ?? cursor,
    more: page.length > rows.length, versions: rows.map(row => JSON.parse(row.payload)) },
  200, renew ? deviceCookie(raw) : undefined);
}
