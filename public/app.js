import { api, change, groupHeads, read } from './store.js';
import { exportCsv, mergeCsv, parseCsv } from './csv.js';

const $ = id => document.getElementById(id);
const editor = $('editor');
const decision = $('decision');
const backup = $('backup');
const importForm = $('import-csv');
const form = $('entry-form');
const fields = form.elements;
const locale = 'pt-BR';
const format = options => new Intl.DateTimeFormat(locale, options);
const dateLabel = format({ dateStyle: 'full' });
const monthLabel = format({ month: 'long', year: 'numeric' });
const shortDay = format({ day: 'numeric', month: 'long' });
const weekday = format({ weekday: 'long' });
const pad = number => String(number).padStart(2, '0');
const localDay = (value = new Date()) => [
  String(value.getFullYear()).padStart(4, '0'), pad(value.getMonth() + 1), pad(value.getDate()),
].join('-');
const asDate = value => new Date(value + 'T12:00:00');
function localTime() {
  const now = new Date();
  return pad(now.getHours()) + ':' + pad(now.getMinutes());
}

let selected = localDay();
let month = selected.slice(0, 7);
let owner;
let loadedOwner;
let state;
let syncing = false;
let edit;
let installPrompt;
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('agenda-virtual') : null;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(label, action, className) {
  const node = element('button', label, className);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

function showProblem(message) {
  $('problem').textContent = message;
  $('problem').hidden = !message;
}

function status(message, login = false) {
  $('status').textContent = message;
  $('login').hidden = !login;
}

function choose(day) {
  selected = day;
  month = day.slice(0, 7);
  render();
}
function moveDay(amount) {
  const date = asDate(selected);
  date.setDate(date.getDate() + amount);
  choose(localDay(date));
}
function moveMonth(amount) {
  const date = asDate(month + '-01');
  date.setMonth(date.getMonth() + amount);
  month = localDay(date).slice(0, 7);
  render();
}
function toggleCalendar(open) {
  $('calendar').classList.toggle('open', open);
  $('mobile-date').setAttribute('aria-expanded', String(open));
}

const effective = record => record.actual ?? record;
const displayType = record => record.type === 'note' ? 'Anotação' :
  record.actual ? 'Evento realizado' : 'Evento planejado';

function calendar(records) {
  const dates = $('dates');
  const focused = dates.contains(document.activeElement) ? document.activeElement.dataset.day : null;
  const start = asDate(month + '-01');
  const cursor = new Date(start);
  const marked = new Set(records.map(version => effective(version.record).day));
  cursor.setDate(1 - start.getDay());
  $('month-label').textContent = monthLabel.format(start);
  const cells = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map(day => element('span', day));
  while (true) {
    const day = localDay(cursor);
    if (day >= month + '-01' && cursor.getMonth() !== start.getMonth() && cursor.getDay() === 0) break;
    if (cursor.getMonth() === start.getMonth()) {
      const cell = button(String(cursor.getDate()), () => {
        const wasOpen = $('calendar').classList.contains('open');
        toggleCalendar(false);
        choose(day);
        if (wasOpen) $('mobile-date').focus();
      }, marked.has(day) ? 'marked' : '');
      cell.dataset.day = day;
      cell.setAttribute('aria-label', dateLabel.format(cursor) + (marked.has(day) ? ', com registros' : ''));
      cell.setAttribute('aria-pressed', String(day === selected));
      if (day === localDay()) cell.setAttribute('aria-current', 'date');
      cells.push(cell);
    } else {
      cells.push(element('span'));
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  dates.replaceChildren(...cells);
  if (focused) dates.querySelector('[data-day="' + focused + '"]')?.focus();
}

function describe(node, record) {
  node.append(element('h3', record.title));
  if (record.type === 'event') {
    const prefix = record.actual ? 'Planejado para ' : '';
    const end = record.end ? '–' + record.end : '';
    if (record.actual || record.end) {
      node.append(element('span', prefix + shortDay.format(asDate(record.day)) + ', ' + record.start + end, 'detail'));
    }
  }
  if (record.notes) node.append(element('p', record.notes));
  if (record.actual?.notes) {
    node.append(element('span', 'Como foi', 'detail'), element('p', record.actual.notes));
  }
}

function card(version) {
  const { record } = version;
  const entry = element('article', '', 'entry');
  const time = element('time', effective(record).start);
  time.dateTime = effective(record).day + 'T' + effective(record).start;
  const content = element('div', '', 'card ' + (record.actual ? 'done' : record.type));
  content.append(element('span', displayType(record), 'badge'));
  describe(content, record);
  const actions = element('div', '', 'card-actions');
  if (record.type === 'event') {
    actions.append(button(record.actual ? 'Editar realização' : 'Marcar como realizado',
      () => openEditor('complete', version), record.actual ? '' : 'secondary'));
  }
  actions.append(button('Editar', () => openEditor(record.type, version)),
    button('Excluir', () => openDelete(version)));
  content.append(actions);
  entry.append(time, content);
  return entry;
}

function render() {
  const date = asDate(selected);
  $('weekday').textContent = weekday.format(date) + ' · ' + date.getFullYear();
  $('day-title').textContent = shortDay.format(date);
  $('add-note').disabled = $('add-event').disabled = !owner || !state;
  $('open-backup').disabled = !owner || !state;
  const groups = groupHeads(state?.versions ?? {});
  const conflicts = $('conflicts');
  const entries = $('entries');
  const records = [];
  const conflictButtons = [];
  for (const group of groups.values()) {
    if (group.length > 1) {
      const item = group.find(version => version.record);
      if (item) conflictButtons.push(button('Revisar ' + item.record.title, () => openConflict(group)));
    } else if (group[0].record) {
      records.push(group[0]);
    }
  }
  conflicts.hidden = !conflictButtons.length;
  conflicts.replaceChildren(element('strong', 'Alterações em conflito'), ...conflictButtons);
  calendar(records);
  const daily = records.filter(version => effective(version.record).day === selected)
    .sort((a, b) => effective(a.record).start.localeCompare(effective(b.record).start) ||
      a.record.title.localeCompare(b.record.title, locale) || a.item.localeCompare(b.item));
  if (!daily.length) {
    const empty = element('div', '', 'empty');
    empty.append(element('strong', 'Dia sem registros'),
      element('span', 'Adicione uma anotação ou planeje um evento.'));
    entries.replaceChildren(empty);
    return;
  }
  entries.replaceChildren(...daily.map(card));
}

function openEditor(mode, version) {
  edit = { mode, version, owner };
  const record = version?.record;
  const complete = mode === 'complete';
  const values = complete ? record.actual : record;
  $('editor-title').textContent = complete ? (record.actual ? 'Editar realização' : 'Marcar como realizado') :
    version ? (mode === 'note' ? 'Editar anotação' : 'Editar evento') :
    mode === 'note' ? 'Anotar o que fiz' : 'Planejar evento';
  $('title-field').hidden = fields.title.disabled = complete;
  $('end-field').hidden = fields.end.disabled = mode !== 'event';
  fields.title.value = record?.title ?? '';
  fields.day.value = values?.day ?? (complete ? localDay() : selected);
  fields.start.value = values?.start ?? localTime();
  fields.end.value = record?.end ?? '';
  fields.end.setCustomValidity('');
  fields.title.setCustomValidity('');
  fields.notes.value = values?.notes ?? '';
  editor.showModal();
}

async function save(account, item, parents, record) {
  if (!account || account !== owner) throw new Error('account');
  const id = crypto.randomUUID();
  state = await change(account, data => {
    data.versions[id] = { id, item: item ?? id, parents, record };
    data.pending.push(id);
    return data;
  });
  channel?.postMessage(account);
  showProblem('');
  status('Salvo no aparelho');
  render();
  void synchronize();
}

fields.title.addEventListener('input', () => fields.title.setCustomValidity(''));
for (const input of [fields.start, fields.end]) {
  input.addEventListener('input', () => fields.end.setCustomValidity(''));
}
form.addEventListener('submit', async event => {
  event.preventDefault();
  const { mode, version, owner: account } = edit;
  const title = fields.title.value.trim();
  const day = fields.day.value;
  const start = fields.start.value;
  const notes = fields.notes.value.trim();
  const end = fields.end.value;
  if (mode !== 'complete' && !title) {
    fields.title.setCustomValidity('Informe um título.');
    fields.title.reportValidity();
    return;
  }
  if (mode === 'event' && end && end < start) {
    fields.end.setCustomValidity('O término deve ser no mesmo horário ou depois do início.');
    fields.end.reportValidity();
    return;
  }
  const record = mode === 'complete' ? { ...version.record, actual: { day, start, notes } } :
    mode === 'event' ? { type: 'event', title, day, start, end, notes, actual: version?.record.actual ?? null } :
    { type: 'note', title, day, start, notes };
  const submit = form.querySelector('[type=submit]');
  submit.disabled = true;
  try {
    await save(account, version?.item, version ? [version.id] : [], record);
    editor.close();
    choose(effective(record).day);
  } catch {
    showProblem('Não foi possível salvar. Tente novamente.');
    editor.close();
  } finally {
    submit.disabled = false;
  }
});

async function chooseVersion(account, item, group, record) {
  for (const option of $('decision-content').querySelectorAll('button')) option.disabled = true;
  try {
    await save(account, item, group.map(version => version.id), record);
    decision.close();
  } catch {
    showProblem('Não foi possível salvar. Tente novamente.');
    decision.close();
  }
}
function openDelete(version) {
  const account = owner;
  $('decision-title').textContent = 'Excluir registro?';
  $('decision-content').replaceChildren(element('p', version.record.title),
    button('Excluir registro', () => chooseVersion(account, version.item, [version], null), 'primary'));
  decision.showModal();
}
function openConflict(group) {
  const account = owner;
  $('decision-title').textContent = 'Escolher versão';
  const options = group.map(version => {
    const option = element('div', '', 'option');
    const { record } = version;
    if (record) {
      const value = effective(record);
      option.append(element('span', displayType(record) + ' · ' +
        shortDay.format(asDate(value.day)) + ', ' + value.start, 'detail'));
      describe(option, record);
    } else {
      option.append(element('p', 'Registro excluído'));
    }
    option.append(button(record ? 'Manter esta versão' : 'Manter exclusão',
      () => chooseVersion(account, version.item, group, record)));
    return option;
  });
  $('decision-content').replaceChildren(...options);
  decision.showModal();
}

async function switchAccount(account) {
  const next = await change(account, data => data);
  await change('last-owner', () => account);
  if (owner !== account) {
    editor.close();
    decision.close();
    backup.close();
  }
  owner = loadedOwner = account;
  state = next;
  showProblem('');
  render();
}

async function synchronize() {
  if (syncing) return;
  syncing = true;
  try {
    if (!navigator.onLine) throw new Error('network');
    if (!owner) await switchAccount((await api('GET')).owner);
    const account = owner;
    let more;
    do {
      const current = await read(account);
      const sent = current.pending.slice(0, 10);
      const page = await api('POST', {
        owner: account, cursor: current.cursor, versions: sent.map(id => current.versions[id]),
      });
      const acknowledged = new Set(sent);
      const merged = await change(account, data => {
        for (const version of page.versions) data.versions[version.id] = version;
        data.pending = data.pending.filter(id => !acknowledged.has(id));
        data.cursor = Math.max(data.cursor, page.cursor);
        return data;
      });
      state = merged;
      if (sent.length || page.versions.length) {
        channel?.postMessage(account);
        render();
      }
      more = page.more || merged.pending.length;
    } while (more);
    status('Sincronizado');
  } catch (error) {
    if (error.message === 'account') {
      owner = undefined;
      state = undefined;
      editor.close();
      decision.close();
      backup.close();
      render();
      status('Verificando conta…');
      setTimeout(synchronize, 0);
    } else if (error.message === 'login') {
      status(loadedOwner ? 'Entre para sincronizar' : 'Entre para acessar', true);
    } else {
      if (!owner && loadedOwner) await switchAccount(loadedOwner);
      status(owner ? 'Salvo no aparelho · sem sincronização' : 'Conecte-se para abrir');
    }
  } finally {
    syncing = false;
  }
}

$('previous').onclick = () => moveDay(-1);
$('next').onclick = () => moveDay(1);
$('today').onclick = () => choose(localDay());
$('previous-month').onclick = () => moveMonth(-1);
$('next-month').onclick = () => moveMonth(1);
$('mobile-date').onclick = () => toggleCalendar(!$('calendar').classList.contains('open'));
$('add-note').onclick = () => openEditor('note');
$('add-event').onclick = () => openEditor('event');
$('open-backup').onclick = () => {
  importForm.reset();
  $('backup-status').textContent = '';
  backup.showModal();
};
$('export-csv').onclick = async () => {
  const account = owner;
  try {
    const data = await read(account);
    if (!data || account !== owner) return;
    const file = new Blob([exportCsv(data.versions)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(file);
    const link = element('a');
    link.href = url;
    link.download = 'agenda-virtual-' + localDay() + '.csv';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    $('backup-status').textContent = 'Download solicitado.';
  } catch {
    $('backup-status').textContent = 'Não foi possível exportar a agenda.';
  }
};
importForm.onsubmit = async event => {
  event.preventDefault();
  const account = owner;
  const file = importForm.elements.backup.files[0];
  const submit = importForm.querySelector('[type=submit]');
  if (!account || !file || submit.disabled) return;
  submit.disabled = true;
  $('backup-status').textContent = 'Lendo o arquivo…';
  try {
    const versions = parseCsv(await file.text());
    if (owner !== account) return;
    let imported;
    const merged = await change(account, data => {
      if (owner !== account) throw new Error('A conta mudou durante a importação.');
      imported = mergeCsv(data, versions);
      return data;
    });
    if (owner !== account) return;
    state = merged;
    importForm.reset();
    $('backup-status').textContent = imported
      ? (imported === 1 ? '1 versão importada.' : imported + ' versões importadas.')
      : 'A agenda já tem todas as versões deste arquivo.';
    if (imported) {
      channel?.postMessage(account);
      status('Salvo no aparelho');
      render();
      void synchronize();
    }
  } catch (error) {
    if (owner === account) $('backup-status').textContent = error.message || 'Não foi possível importar o CSV.';
  } finally {
    submit.disabled = false;
  }
};
for (const close of document.querySelectorAll('[data-close]')) {
  close.onclick = () => close.closest('dialog').close();
}

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installPrompt = event;
  $('install').hidden = false;
});
$('install').onclick = async () => {
  await installPrompt?.prompt();
  installPrompt = undefined;
  $('install').hidden = true;
};
window.addEventListener('appinstalled', () => { $('install').hidden = true; });

if (channel) channel.onmessage = async ({ data }) => {
  if (data !== owner) return;
  const account = owner;
  const updated = await read(account);
  if (owner !== account) return;
  state = updated;
  render();
};
window.addEventListener('online', synchronize);
window.addEventListener('offline', () => status(owner ? 'Salvo no aparelho · offline' : 'Offline'));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void synchronize();
});
setInterval(() => {
  if (document.visibilityState === 'visible') void synchronize();
}, 15000);

render();
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {
    showProblem('O modo offline não pôde ser preparado neste navegador.');
  });
}
try {
  loadedOwner = await read('last-owner');
  await synchronize();
} catch {
  showProblem('O navegador não conseguiu abrir o armazenamento da agenda.');
}
