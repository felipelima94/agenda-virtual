import { validVersion } from './records.js';

const columns = [
  'versao', 'registro', 'versoes_anteriores', 'tipo', 'data', 'inicio', 'fim',
  'titulo', 'anotacao', 'data_real', 'inicio_real', 'anotacao_real',
];
const columnsWithLinks = [...columns, 'vinculos'];
const separator = ',';
const formula = /^(?:\s*[=+@-]|[\t\r\n])/u;

// A leading apostrophe also needs escaping so imports can recover it verbatim.
const protect = value => value.startsWith("'") || formula.test(value) ? "'" + value : value;
const restore = value => value.startsWith("''") || (value.startsWith("'") && formula.test(value.slice(1)))
  ? value.slice(1) : value;

function cells({ id, item, parents, record }) {
  return [
    id, item, parents.join(' '), record?.type ?? 'deleted', record?.day ?? '',
    record?.start ?? '', record?.end ?? '', protect(record?.title ?? ''),
    protect(record?.notes ?? ''), record?.actual?.day ?? '', record?.actual?.start ?? '',
    protect(record?.actual?.notes ?? ''), (record?.links ?? []).join(' '),
  ];
}

export function exportCsv(versions) {
  const quote = value => '"' + value.replaceAll('"', '""') + '"';
  return '\uFEFF' + [columnsWithLinks, ...Object.values(versions).map(cells)]
    .map(row => row.map(quote).join(separator)).join('\r\n') + '\r\n';
}

function readRows(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let closed = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        field += '"';
        index++;
      } else if (char === '"') {
        quoted = false;
        closed = true;
      } else {
        field += char;
      }
    } else if (char === separator || char === '\r' || char === '\n') {
      row.push(field);
      field = '';
      closed = false;
      if (char !== separator) {
        if (char === '\r' && text[index + 1] === '\n') index++;
        if (row.length !== 1 || row[0] !== '') rows.push(row);
        row = [];
      }
    } else if (!closed && char === '"' && field === '') {
      quoted = true;
    } else if (closed || char === '"') {
      throw new Error('Aspas inválidas na linha ' + (rows.length + 1) + ' do CSV.');
    } else {
      field += char;
    }
  }
  if (quoted) throw new Error('O CSV termina com aspas abertas.');
  if (row.length || field || closed) rows.push([...row, field]);
  return rows;
}

function decode(row, index, width) {
  const [id, item, previous, type, day, start, end, title, notes, actualDay, actualStart, actualNotes,
    links = ''] = row;
  const fail = () => { throw new Error('Dados inválidos na linha ' + index + ' do CSV.'); };
  if (row.length !== width) fail();
  const parents = previous ? previous.split(' ') : [];
  const hasActual = Boolean(actualDay || actualStart || actualNotes);
  let record = null;
  if (type === 'deleted') {
    if (row.slice(4).some(Boolean)) fail();
  } else {
    record = { type, title: restore(title), day, start, notes: restore(notes) };
    if (type === 'event') {
      record.end = end;
      record.actual = hasActual ? { day: actualDay, start: actualStart, notes: restore(actualNotes) } : null;
    } else if (end || hasActual) {
      fail();
    }
    if (links) record.links = links.split(' ');
  }
  const version = { id, item, parents, record };
  if (!validVersion(version) || new Set(parents).size !== parents.length) fail();
  return version;
}

export function parseCsv(text) {
  const [header, ...rows] = readRows(text.replace(/^\uFEFF/, ''));
  if (!header || ![columns, columnsWithLinks].some(names => names.length === header.length &&
      names.every((name, index) => header[index] === name))) {
    throw new Error('O cabeçalho é diferente do formato exportado pela Agenda Virtual.');
  }
  const versions = new Map();
  const descendants = new Map();
  const remaining = new Map();
  const ordered = [];
  rows.forEach((row, index) => {
    const version = decode(row, index + 2, header.length);
    if (versions.has(version.id)) throw new Error('O CSV contém uma versão repetida.');
    versions.set(version.id, version);
    remaining.set(version.id, version.parents.length);
    if (!version.parents.length) ordered.push(version);
  });
  for (const version of versions.values()) {
    for (const id of version.parents) {
      if (versions.get(id)?.item !== version.item) throw new Error('O CSV tem uma versão anterior ausente ou inválida.');
      if (!descendants.has(id)) descendants.set(id, []);
      descendants.get(id).push(version);
    }
  }
  for (const version of ordered) {
    for (const child of descendants.get(version.id) ?? []) {
      const pending = remaining.get(child.id) - 1;
      remaining.set(child.id, pending);
      if (!pending) ordered.push(child);
    }
  }
  if (ordered.length !== versions.size) throw new Error('O histórico do CSV contém referências circulares.');
  return ordered;
}

export function mergeCsv(data, versions) {
  const missing = versions.filter(version => {
    const existing = data.versions[version.id];
    if (!existing) return true;
    if (JSON.stringify(cells(existing)) !== JSON.stringify(cells(version))) {
      throw new Error('Uma versão do CSV tem o mesmo identificador e conteúdo diferente na agenda.');
    }
    return false;
  });
  for (const version of missing) {
    data.versions[version.id] = version;
    data.pending.push(version.id);
  }
  return missing.length;
}
