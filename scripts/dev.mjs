import './build.mjs';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { readFile } from 'node:fs/promises';
const { default: worker } = await import('../dist/server/index.js');

const sqlite = new DatabaseSync(process.env.AGENDA_DEV_DB ?? ':memory:');
const hasTable = table => Boolean(sqlite.prepare(
  'SELECT name FROM sqlite_master WHERE name = ?'
).get(table));
for (const [table, migration] of [['agenda_versions', '0000_agenda'], ['agenda_vaults', '0001_vault']]) {
  if (hasTable(table)) continue;
  const schema = await readFile('drizzle/' + migration + '.sql', 'utf8');
  sqlite.exec('BEGIN');
  try {
    sqlite.exec(schema);
    sqlite.exec('COMMIT');
  } catch (error) {
    sqlite.exec('ROLLBACK');
    throw error;
  }
}
const DB = {
  prepare(sql) {
    return { bind: (...values) => () => ({ results: sqlite.prepare(sql).all(...values) }) };
  },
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
const port = Number(process.env.PORT ?? 4173);
createServer(async (incoming, outgoing) => {
  try {
    const chunks = [];
    for await (const chunk of incoming) chunks.push(chunk);
    const headers = new Headers(incoming.headers);
    headers.set('oai-authenticated-user-id', 'agenda-local');
    const response = await worker.fetch(new Request('http://' + incoming.headers.host + incoming.url, {
      method: incoming.method, headers,
      body: chunks.length ? Buffer.concat(chunks) : undefined,
    }), { DB });
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error(error);
    outgoing.writeHead(500).end();
  }
}).listen(port, '127.0.0.1', () => console.log('http://localhost:' + port));
