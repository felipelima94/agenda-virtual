import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const types = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8', webmanifest: 'application/manifest+json', png: 'image/png',
};
const names = ['index.html', 'styles.css', 'app.js', 'store.js', 'csv.js', 'records.js',
  'sw.js', 'agenda.webmanifest', 'icon-192.png', 'icon-512.png'];
const files = await Promise.all(names.map(name => readFile('public/' + name)));
const hash = createHash('sha256');
for (const file of files) hash.update(file);
const revision = hash.digest('hex').slice(0, 16);
const assets = Object.fromEntries(names.map((name, index) => {
  const content = name === 'sw.js' ?
    Buffer.from(files[index].toString().replace('__AGENDA_REVISION__', revision)) : files[index];
  return [name === 'index.html' ? '/' : '/' + name,
    [types[name.split('.').at(-1)], content.toString('base64')]];
}));
const [entry, api, records] = await Promise.all([
  readFile('worker/index.js', 'utf8'), readFile('worker/api.js', 'utf8'), readFile('public/records.js', 'utf8'),
]);
const source = 'const assets = ' + JSON.stringify(assets) + ';\n' +
  records.replace('export function validVersion', 'function validVersion') + '\n' +
  api.replace(/^import .*\n/gm, '').replace('export async function sync', 'async function sync') + '\n' +
  entry.replace(/^import .*\n/gm, '');
await mkdir('dist/server', { recursive: true });
await writeFile('dist/server/index.js', source);
