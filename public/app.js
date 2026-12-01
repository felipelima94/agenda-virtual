import {
  api, changeAgenda, forgetMemory, getDevice, getLastOwner, groupHeads,
  migrateLocal, readAgenda, readSealed, rememberOwner, setDevice,
} from './store.js';
import { createVault, decryptVersion, encryptVersion, unlockVault } from './crypto.js';
import { exportCsv, mergeCsv, parseCsv } from './csv.js';
import { indexNoteLinks, maxNoteLinks } from './records.js';

const $ = id => document.getElementById(id);
const editor = $('editor');
const decision = $('decision');
const backup = $('backup');
const importForm = $('import-csv');
const form = $('entry-form');
const fields = form.elements;
const vaultDialog = $('vault-dialog');
const vaultForm = $('vault-form');
const vaultFields = vaultForm.elements;
const expandedPreviews = new Set();
const previewObserver = new ResizeObserver(entries => {
  for (const { target } of entries) updatePreview(target);
});
const locale = 'pt-BR';
const format = options => new Intl.DateTimeFormat(locale, options);
const dateLabel = format({ dateStyle: 'full' });
const numericDay = format({ dateStyle: 'short' });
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
let noteIndex = indexNoteLinks([]);
let syncing = false;
let vaultBusy = false;
let vaultMode;
let vaultInfo;
let candidate;
let access;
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
  if (day !== selected) expandedPreviews.clear();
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

function describe(node, record, item) {
  node.append(element('h3', record.title));
  if (record.type === 'event') {
    const prefix = record.actual ? 'Planejado para ' : '';
    const end = record.end ? '–' + record.end : '';
    if (record.actual || record.end) {
      node.append(element('span', prefix + shortDay.format(asDate(record.day)) + ', ' + record.start + end, 'detail'));
    }
  }
  if (!record.notes && !record.actual?.notes) return;
  const text = item ? element('div', '', 'entry-text-content') : node;
  if (record.notes) text.append(element('p', record.notes));
  if (record.actual?.notes) {
    const label = element('span', 'Como foi', 'detail');
    (item && !record.notes ? node : text).append(label);
    text.append(element('p', record.actual.notes));
  }
  if (item) addPreview(node, text, item);
}

function addPreview(node, text, item) {
  const preview = element('div', '', 'entry-text');
  preview.id = entryId(item) + '-texto';
  preview.classList.toggle('expanded', expandedPreviews.has(item));
  preview.append(text);
  const toggle = button('Ver mais', () => {
    if (expandedPreviews.has(item)) expandedPreviews.delete(item);
    else expandedPreviews.add(item);
    preview.classList.toggle('expanded', expandedPreviews.has(item));
    updatePreview(text);
  }, 'entry-text-toggle');
  toggle.id = preview.id + '-alternar';
  toggle.setAttribute('aria-controls', preview.id);
  toggle.hidden = true;
  node.append(preview, toggle);
}

function updatePreview(text) {
  const preview = text.parentElement;
  const toggle = preview.nextElementSibling;
  const lineHeight = Number.parseFloat(getComputedStyle(text).lineHeight);
  toggle.hidden = text.getBoundingClientRect().height <= 3 * lineHeight + 0.5;
  const expanded = preview.classList.contains('expanded');
  toggle.textContent = expanded ? 'Ver menos' : 'Ver mais';
  toggle.setAttribute('aria-expanded', String(expanded));
}

const noteOrder = (a, b) => b.record.day.localeCompare(a.record.day) ||
  b.record.start.localeCompare(a.record.start) || a.record.title.localeCompare(b.record.title, locale);
const noteWhen = record => numericDay.format(asDate(record.day)) + ' · ' + record.start;
const noteLabel = record => record.title + ' · ' + noteWhen(record);
const searchText = value => value.normalize('NFD').replace(/\p{Mark}/gu, '').toLocaleLowerCase(locale);
const entryId = item => 'registro-' + item;

function openLinkedNote(item) {
  const version = noteIndex.notes.get(item);
  if (!version) return;
  choose(version.record.day);
  const entry = $(entryId(item));
  entry?.focus({ preventScroll: true });
  entry?.scrollIntoView({ block: 'center' });
}

function linkedNotes(item) {
  return [...(noteIndex.related.get(item) ?? [])].map(id => noteIndex.notes.get(id)).sort(noteOrder);
}

function card(version) {
  const { record } = version;
  const entry = element('article', '', 'entry');
  entry.id = entryId(version.item);
  entry.tabIndex = -1;
  const time = element('time', effective(record).start);
  time.dateTime = effective(record).day + 'T' + effective(record).start;
  const content = element('div', '', 'card ' + (record.actual ? 'done' : record.type));
  content.append(element('span', displayType(record), 'badge'));
  describe(content, record, version.item);
  const links = linkedNotes(version.item);
  if (links.length) {
    const section = element('section', '', 'linked-notes');
    const title = element('h4', 'Anotações vinculadas');
    title.id = entry.id + '-vinculos';
    section.setAttribute('aria-labelledby', title.id);
    const list = element('ul', '', 'note-links');
    for (const { item, record: linked } of links) {
      const row = element('li');
      const link = button(linked.title, () => openLinkedNote(item));
      link.append(element('span', noteWhen(linked), 'detail'));
      row.append(link);
      list.append(row);
    }
    section.append(title, list);
    content.append(section);
  }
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
  $('forget-device').hidden = !owner;
  const groups = groupHeads(owner ? state?.versions ?? {} : {});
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
  noteIndex = indexNoteLinks(records);
  if (editor.open && edit?.mode === 'note') renderNotePicker();
  calendar(records);
  const daily = records.filter(version => effective(version.record).day === selected)
    .sort((a, b) => effective(a.record).start.localeCompare(effective(b.record).start) ||
      a.record.title.localeCompare(b.record.title, locale) || a.item.localeCompare(b.item));
  previewObserver.disconnect();
  if (!daily.length) {
    const empty = element('div', '', 'empty');
    empty.append(element('strong', 'Dia sem registros'),
      element('span', 'Adicione uma anotação ou planeje um evento.'));
    entries.replaceChildren(empty);
    return;
  }
  const focused = document.activeElement?.matches('article.entry, .entry-text-toggle') ? document.activeElement.id : '';
  entries.replaceChildren(...daily.map(card));
  for (const text of entries.querySelectorAll('.entry-text-content')) {
    updatePreview(text);
    previewObserver.observe(text);
  }
  if (focused) $(focused)?.focus({ preventScroll: true });
}

function toggleNotePicker(open) {
  $('note-picker').hidden = !open;
  $('toggle-note-picker').setAttribute('aria-expanded', String(open));
  if (open) {
    renderNotePicker();
    $('note-search').focus();
  }
}

function renderNotePicker() {
  const selectedLinks = $('selected-note-links');
  const selectedRows = [];
  for (const id of edit.links) {
    const version = noteIndex.notes.get(id);
    if (!version) continue;
    const label = noteLabel(version.record);
    const row = element('li');
    const remove = button('Remover', () => {
      edit.links.delete(id);
      renderNotePicker();
      $('toggle-note-picker').focus();
    });
    remove.setAttribute('aria-label', 'Remover vínculo com ' + label);
    row.append(element('span', label), remove);
    selectedRows.push(row);
  }
  selectedLinks.hidden = !selectedRows.length;
  selectedLinks.replaceChildren(...selectedRows);

  if ($('note-picker').hidden) return;
  const term = searchText($('note-search').value.trim());
  const linkedFromOtherNotes = new Set(linkedNotes(edit.version?.item)
    .filter(({ record }) => record.links?.includes(edit.version?.item)).map(({ item }) => item));
  const matches = [...noteIndex.notes.values()].filter(({ item, record }) =>
    item !== edit.version?.item && !edit.links.has(item) && !linkedFromOtherNotes.has(item) &&
    searchText([record.title, record.notes, record.day, noteWhen(record),
      dateLabel.format(asDate(record.day))].join(' ')).includes(term)).sort(noteOrder);
  const full = edit.links.size >= maxNoteLinks;
  $('note-picker-status').textContent = full ? 'Limite de ' + maxNoteLinks + ' vínculos atingido.' :
    matches.length ? '' : 'Nenhuma anotação disponível para vincular.';
  $('note-results').replaceChildren(...(full ? [] : matches.map(({ item, record }) => {
    const row = element('li');
    const add = button(record.title, () => {
      edit.links.add(item);
      renderNotePicker();
      $('note-search').focus();
    });
    add.append(element('span', noteWhen(record), 'detail'));
    row.append(add);
    return row;
  })));
}

function openEditor(mode, version) {
  const record = version?.record;
  edit = { mode, version, owner, links: new Set(record?.links ?? []) };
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
  $('note-links-field').hidden = mode !== 'note';
  toggleNotePicker(false);
  $('note-search').value = '';
  if (mode === 'note') renderNotePicker();
  editor.showModal();
}

async function save(account, item, parents, record) {
  if (!account || account !== owner) throw new Error('account');
  const next = await changeAgenda(account, access.key, data => {
    const append = (target, previous, value) => {
      const id = crypto.randomUUID();
      data.versions[id] = { id, item: target ?? id, parents: previous, record: value };
      data.pending.push(id);
    };
    const previousLinks = data.versions[parents[0]]?.record?.links ?? [];
    if (record?.type === 'note' && parents.length === 1 && previousLinks.length) {
      const removed = previousLinks.filter(target => !record.links?.includes(target));
      if (removed.length) {
        const groups = groupHeads(data.versions);
        // Two offline clients can independently link the same pair in opposite directions.
        if (groups.get(item)?.length === 1 && groups.get(item)[0].id === parents[0]) {
          for (const target of removed) {
            const group = groups.get(target);
            const reverse = group?.[0];
            if (group?.length !== 1 || !reverse.record?.links?.includes(item)) continue;
            append(target, [reverse.id], {
              ...reverse.record, links: reverse.record.links.filter(id => id !== item),
            });
          }
        }
      }
    }
    append(item, parents, record);
    return data;
  });
  if (account !== owner) return;
  state = next;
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
  const { mode, version, owner: account, links } = edit;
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
    { type: 'note', title, day, start, notes, ...(links.size ? { links: [...links] } : {}) };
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
      if (record.type === 'note' && group.some(candidate => candidate.record?.links?.length)) {
        const labels = (record.links ?? []).map(id => noteIndex.notes.get(id))
          .filter(Boolean).sort(noteOrder).map(({ record: linked }) => noteLabel(linked));
        if (labels.length) {
          const list = element('ul');
          for (const label of labels) list.append(element('li', label));
          option.append(element('strong', 'Anotações vinculadas'), list);
        }
        if ((record.links?.length ?? 0) > labels.length) {
          option.append(element('p', 'Vínculos com anotações indisponíveis: ' + (record.links.length - labels.length)));
        } else if (!labels.length) {
          option.append(element('p', 'Sem anotações vinculadas'));
        }
      }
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

const now = () => Math.floor(Date.now() / 1000);

function lockAgenda() {
  expandedPreviews.clear();
  forgetMemory(access?.key);
  access = owner = state = edit = undefined;
  editor.close();
  decision.close();
  backup.close();
  form.reset();
  $('decision-content').replaceChildren();
  $('selected-note-links').replaceChildren();
  $('note-results').replaceChildren();
  $('note-search').value = '';
  importForm.reset();
  render();
}

function showVault(info, mode = info.configured ? 'unlock' : 'setup') {
  vaultInfo = info;
  vaultMode = mode;
  candidate = undefined;
  vaultForm.reset();
  $('vault-message').textContent = '';
  $('vault-code').textContent = '';
  $('vault-title').textContent = {
    setup: 'Proteja sua agenda', unlock: 'Desbloquear agenda', recover: 'Recuperar acesso',
  }[mode];
  $('vault-description').textContent = {
    setup: 'Crie uma senha para criptografar sua agenda. Cópias históricas do provedor podem conter dados anteriores até o fim da retenção.',
    unlock: 'Digite a senha da agenda para autorizar este navegador.',
    recover: 'Digite sua chave de recuperação e escolha uma nova senha. Os outros navegadores perderão a autorização online.',
  }[mode];
  setVaultField('password', true);
  setVaultField('confirmation', mode !== 'unlock');
  setVaultField('recovery', mode === 'recover');
  setVaultField('saved', false);
  $('vault-code-field').hidden = true;
  vaultFields.password.minLength = mode === 'unlock' ? 0 : 12;
  vaultFields.password.autocomplete = mode === 'unlock' ? 'current-password' : 'new-password';
  $('vault-alternate').hidden = mode === 'setup';
  $('vault-alternate').textContent = mode === 'recover' ? 'Usar a senha' : 'Esqueci a senha';
  $('vault-submit').textContent = mode === 'setup' ? 'Gerar chave de recuperação' :
    mode === 'recover' ? 'Definir nova senha' : 'Desbloquear';
  if (!vaultDialog.open) vaultDialog.showModal();
}

function setVaultField(name, visible) {
  vaultFields[name].disabled = !visible;
  vaultFields[name].required = visible;
  vaultFields[name].closest('label').hidden = !visible;
}

async function resumeMigration(info, key, proof) {
  status('Protegendo os dados…');
  await migrateLocal(info.owner, key);
  if (info.ready) return;
  for (;;) {
    const batch = await api('legacy', { owner: info.owner, proof });
    if (!batch.versions.length) break;
    const versions = await Promise.all(batch.versions.map(version => encryptVersion(info.owner, key, version)));
    await api('migrate', { owner: info.owner, proof, versions });
  }
  await api('finish', { owner: info.owner, proof });
}

async function startAgenda(account, device) {
  const next = await readAgenda(account, device.key);
  access = device;
  owner = loadedOwner = account;
  state = next;
  candidate = undefined;
  vaultForm.reset();
  $('vault-code').textContent = '';
  vaultDialog.close();
  showProblem('');
  render();
}

vaultDialog.addEventListener('cancel', event => event.preventDefault());
$('vault-alternate').onclick = () => showVault(vaultInfo, vaultMode === 'unlock' ? 'recover' : 'unlock');
vaultForm.onsubmit = async event => {
  event.preventDefault();
  if (vaultBusy) return;
  vaultBusy = true;
  const submit = $('vault-submit');
  submit.disabled = true;
  $('vault-alternate').disabled = true;
  $('vault-message').textContent = '';
  const info = vaultInfo;
  const account = info.owner;
  const mode = vaultMode;
  try {
    const password = vaultFields.password.value;
    if (mode !== 'unlock' && !candidate &&
        (password.length < 12 || password !== vaultFields.confirmation.value)) {
      $('vault-message').textContent = 'Use pelo menos 12 caracteres e confirme a mesma senha.';
      return;
    }
    if (mode === 'setup' && !candidate) {
      const generated = await createVault(account, password);
      const unlocked = await unlockVault(account, password, generated.passwordBox);
      candidate = { generated, unlocked };
      $('vault-code').textContent = generated.recovery;
      $('vault-code-field').hidden = false;
      vaultFields.password.value = vaultFields.confirmation.value = '';
      setVaultField('password', false);
      setVaultField('confirmation', false);
      setVaultField('saved', true);
      submit.textContent = 'Ativar criptografia';
      return;
    }
    let unlocked;
    let epoch = info.epoch;
    if (mode === 'setup') {
      const { generated } = candidate;
      unlocked = candidate.unlocked;
      const { passwordBox, recoveryBox, proofHash } = generated;
      try {
        await api('setup', { owner: account, passwordBox, recoveryBox, proofHash });
      } catch (error) {
        if (error.message !== 'changed') throw error;
      }
      const updated = await api('status');
      if (updated.owner !== account || updated.config?.password.data !== passwordBox.data) {
        showVault(updated);
        return;
      }
      epoch = updated.epoch;
    } else {
      const recovery = mode === 'recover';
      try {
        unlocked = await unlockVault(account, recovery ? vaultFields.recovery.value : password,
          recovery ? info.config.recovery : info.config.password, recovery, recovery ? password : undefined);
      } catch {
        $('vault-message').textContent = recovery ? 'Chave de recuperação incorreta.' : 'Senha incorreta.';
        return;
      }
    }
    const session = await api(mode === 'recover' ? 'recover' : 'enroll', {
      owner: account, epoch, proof: unlocked.proof, passwordBox: unlocked.passwordBox,
    });
    const active = await api('status');
    if (active.owner !== account || active.epoch !== session.epoch || !active.expires) {
      throw new Error('cookie');
    }
    await resumeMigration(active, unlocked.key, unlocked.proof);
    const device = { key: unlocked.key, ...session };
    await setDevice(account, device);
    await rememberOwner(account);
    await startAgenda(account, device);
    channel?.postMessage({ account, epoch: session.epoch });
  } catch (error) {
    if (error.message === 'changed' || error.message === 'account') {
      const updated = await api('status').catch(() => null);
      if (updated) showVault(updated);
    }
    $('vault-message').textContent = error.message === 'cookie'
      ? 'O navegador bloqueou o cookie. Abra a agenda diretamente em uma aba e tente novamente.'
      : 'Não foi possível concluir. Verifique a conexão e tente novamente.';
  } finally {
    vaultBusy = false;
    submit.disabled = false;
    $('vault-alternate').disabled = false;
    if (owner) void synchronize();
  }
};

async function synchronize() {
  if (syncing || vaultBusy) return;
  syncing = true;
  try {
    if (!navigator.onLine) throw new Error('network');
    if (!owner) {
      const info = await api('status');
      const stored = await getDevice(info.owner);
      if (stored?.forget) {
        await api('forget', { owner: info.owner });
        await setDevice(info.owner, null);
        info.expires = null;
      }
      if (!info.ready || !info.expires || stored?.epoch !== info.epoch || !stored?.key) {
        if (!vaultDialog.open || vaultInfo.owner !== info.owner || vaultInfo.epoch !== info.epoch) showVault(info);
        return;
      }
      const device = { ...stored, expires: info.expires };
      await setDevice(info.owner, device);
      await rememberOwner(info.owner);
      await startAgenda(info.owner, device);
    }
    const account = owner;
    const active = access;
    let more;
    do {
      const current = await readSealed(account);
      const sent = current.pending.slice(0, 8);
      const page = await api('exchange', {
        owner: account, cursor: current.cursor, versions: sent.map(id => current.versions[id]),
      });
      if (owner !== account || access !== active) return;
      if (page.epoch !== active.epoch) throw new Error('locked');
      const incoming = await Promise.all(page.versions.map(version => decryptVersion(account, active.key, version)));
      if (owner !== account || access !== active) return;
      const acknowledged = new Set(sent);
      const merged = await changeAgenda(account, active.key, data => {
        for (const version of incoming) data.versions[version.id] = version;
        data.pending = data.pending.filter(id => !acknowledged.has(id));
        data.cursor = Math.max(data.cursor, page.cursor);
        return data;
      }, page.versions);
      if (owner !== account || access !== active) return;
      if (active.expires !== page.expires) {
        active.expires = page.expires;
        const remembered = await getDevice(account);
        if (remembered?.epoch === active.epoch && owner === account) await setDevice(account, active);
      }
      state = merged;
      if (sent.length || incoming.length) {
        channel?.postMessage(account);
        render();
      }
      more = page.more || merged.pending.length;
    } while (more);
    status('Sincronizado');
  } catch (error) {
    if (error.message === 'account' || error.message === 'locked' || error.message === 'upgrade') {
      const account = owner;
      lockAgenda();
      if (account) await setDevice(account, null);
      setTimeout(synchronize, 0);
    } else if (error.message === 'login') {
      lockAgenda();
      vaultDialog.close();
      status('Entre para acessar', true);
    } else if (error.message === 'network') {
      if (!owner && loadedOwner && !vaultDialog.open) {
        const stored = await getDevice(loadedOwner);
        if (stored?.key && stored.expires > now()) await startAgenda(loadedOwner, stored);
      }
      if (owner && access.expires <= now()) lockAgenda();
      status(owner ? 'Salvo no aparelho · sem sincronização' : 'Conecte-se para abrir');
    } else {
      status('Falha ao sincronizar');
      showProblem('Não foi possível ler ou sincronizar a agenda protegida.');
    }
  } finally {
    syncing = false;
  }
}

$('forget-device').onclick = () => {
  const account = owner;
  const active = access;
  $('decision-title').textContent = 'Esquecer este dispositivo?';
  $('decision-content').replaceChildren(element('p', 'Você precisará da senha para abrir a agenda neste navegador.'),
    button('Esquecer dispositivo', async () => {
      if (!account || owner !== account || access !== active) return;
      vaultBusy = true;
      lockAgenda();
      try {
        await setDevice(account, { forget: true });
        channel?.postMessage({ account, forget: true });
        await api('forget', { owner: account });
        await setDevice(account, null);
      } catch {
        status('Agenda bloqueada');
      } finally {
        vaultBusy = false;
        void synchronize();
      }
    }, 'primary'));
  decision.showModal();
};

$('previous').onclick = () => moveDay(-1);
$('next').onclick = () => moveDay(1);
$('today').onclick = () => choose(localDay());
$('previous-month').onclick = () => moveMonth(-1);
$('next-month').onclick = () => moveMonth(1);
$('mobile-date').onclick = () => toggleCalendar(!$('calendar').classList.contains('open'));
$('add-note').onclick = () => openEditor('note');
$('add-event').onclick = () => openEditor('event');
$('toggle-note-picker').onclick = () => toggleNotePicker($('note-picker').hidden);
$('note-search').oninput = renderNotePicker;
$('note-search').onkeydown = event => {
  if (event.key === 'Enter') event.preventDefault();
};
$('open-backup').onclick = () => {
  importForm.reset();
  $('backup-status').textContent = '';
  $('csv-confirm').checked = false;
  $('export-csv').disabled = true;
  backup.showModal();
};
$('csv-confirm').onchange = () => { $('export-csv').disabled = !$('csv-confirm').checked; };
$('export-csv').onclick = async () => {
  const account = owner;
  try {
    if (!account || !$('csv-confirm').checked) return;
    const data = await readAgenda(account, access.key);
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
    const merged = await changeAgenda(account, access.key, data => {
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
  if (data?.account === owner && (data.forget || data.epoch !== access?.epoch)) {
    lockAgenda();
    void synchronize();
    return;
  }
  if (data !== owner) return;
  const account = owner;
  const updated = await readAgenda(account, access.key);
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

document.addEventListener('agenda-storage-blocked', () => {
  status('Feche as outras abas da agenda e reabra esta página para concluir a atualização.');
});
render();
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {
    showProblem('O modo offline não pôde ser preparado neste navegador.');
  });
}
try {
  loadedOwner = await getLastOwner();
  await synchronize();
} catch {
  showProblem('O navegador não conseguiu abrir o armazenamento da agenda.');
}
