/* global XLSX */
import {
  FIELDS, EXPORT_COLUMNS, ALL_FIELD_COLUMNS, HEADER_ALIASES,
  detectHeader, rowToRecord, isEmptyRow, formatDateTime,
} from '../lib/fields.js';
import {
  getAllCandidates, deleteCandidates, upsertBatch, createSession, updateSession,
  getSessions, getFailures, clearFailures, getStats, deleteAllData,
} from '../lib/db.js';

const $ = (id) => document.getElementById(id);
const BATCH = 500;
const FIELD_LABEL = Object.fromEntries(FIELDS.map((f) => [f.key, f.label]));

const state = {
  all: [],          // every candidate in the DB
  filtered: [],     // after search/filters/sort
  selected: new Set(),
  page: 1,
  pageSize: 50,
  sortKey: 'collectedAt',
  sortDir: 'desc',
  busy: false,
  drawerId: null,
};

// ---------------------------------------------------------------- utils
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = (n) => Number(n || 0).toLocaleString();
const tick = () => new Promise((r) => setTimeout(r, 0));
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

function toast(text, kind = 'info', ms = 4000) {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = text;
  $('toasts').appendChild(el);
  setTimeout(() => el.remove(), ms);
}

function progress(label, pct) {
  $('progress').classList.remove('hidden');
  $('progressLabel').textContent = label;
  const p = Math.max(0, Math.min(100, Math.round(pct)));
  $('progressPct').textContent = `${p}%`;
  $('progressBar').style.width = `${p}%`;
}
const progressDone = () => setTimeout(() => $('progress').classList.add('hidden'), 600);

function confirmDialog(title, text, okLabel = 'Delete') {
  return new Promise((resolve) => {
    const dlg = $('confirm');
    $('confirmTitle').textContent = title;
    $('confirmText').textContent = text;
    $('confirmOk').textContent = okLabel;
    dlg.returnValue = '';
    dlg.addEventListener('close', () => resolve(dlg.returnValue === 'ok'), { once: true });
    dlg.showModal();
  });
}

const send = (type) => chrome.runtime.sendMessage({ type });
const notifyOthers = () => send('NOTIFY_CHANGED').catch(() => {});

// ---------------------------------------------------------------- data loading
async function loadAll() {
  const rows = await getAllCandidates();
  for (const r of rows) {
    r._hay = [r.name, r.email, r.mobile, r.designation, r.company, r.skills, r.currentLocation, r.preferredLocation, r.education, r.profileId]
      .join(' \u0001 ').toLowerCase();
  }
  state.all = rows;
  const ids = new Set(rows.map((r) => r.id));
  for (const id of state.selected) if (!ids.has(id)) state.selected.delete(id);
  fillLocationFilter();
  applyFilters(false);
}

async function refreshStats() {
  const s = await getStats();
  $('statTotal').textContent = fmt(s.total);
  $('statDup').textContent = fmt(s.duplicates);
  $('statFail').textContent = fmt(s.failed);
  $('statSessions').textContent = fmt(s.sessions);
}

async function refreshCollection() {
  const res = await send('GET_STATE');
  if (!res || !res.ok) return;
  const st = res.collection.status;
  $('collStatus').className = `pill ${st}`;
  $('collStatusText').textContent = { running: 'Collecting', paused: 'Paused', idle: 'Idle' }[st];
  $('btnStart').disabled = st !== 'idle';
  $('btnPause').disabled = st !== 'running';
  $('btnResume').disabled = st !== 'paused';
  $('btnStop').disabled = st === 'idle';
}

async function refreshAll() {
  await Promise.all([loadAll(), refreshStats(), refreshCollection()]);
  if (!$('tab-history').classList.contains('hidden')) renderHistory();
  if (!$('tab-failures').classList.contains('hidden')) renderFailures();
}

// ---------------------------------------------------------------- filters + table
function fillLocationFilter() {
  const sel = $('filterLocation');
  const current = sel.value;
  const counts = new Map();
  for (const r of state.all) {
    const loc = (r.currentLocation || '').trim();
    if (loc) counts.set(loc, (counts.get(loc) || 0) + 1);
  }
  const locs = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 300);
  sel.innerHTML = '<option value="">All locations</option>' +
    locs.map(([l, n]) => `<option value="${esc(l)}">${esc(l)} (${n})</option>`).join('');
  if (counts.has(current)) sel.value = current;
}

function applyFilters(resetPage = true) {
  const q = $('search').value.trim().toLowerCase();
  const terms = q ? q.split(/\s+/) : [];
  const loc = $('filterLocation').value;
  const skill = $('filterSkill').value.trim().toLowerCase();
  const source = $('filterSource').value;

  let list = state.all.filter((r) =>
    (!terms.length || terms.every((t) => r._hay.includes(t))) &&
    (!loc || r.currentLocation === loc) &&
    (!skill || (r.skills || '').toLowerCase().includes(skill)) &&
    (!source || (source === 'capture' ? r.source === 'capture' : r.source === source)));

  const { sortKey: k, sortDir } = state;
  const dir = sortDir === 'asc' ? 1 : -1;
  list.sort((a, b) => {
    const av = a[k] || '';
    const bv = b[k] || '';
    if (!av && bv) return 1;   // blanks last
    if (av && !bv) return -1;
    return av.localeCompare(bv, undefined, { numeric: true, sensitivity: 'base' }) * dir;
  });

  state.filtered = list;
  if (resetPage) state.page = 1;
  renderTable();
}

function isFiltered() {
  return Boolean($('search').value.trim() || $('filterLocation').value || $('filterSkill').value.trim() || $('filterSource').value);
}

function renderTable() {
  const total = state.filtered.length;
  const pages = Math.max(1, Math.ceil(total / state.pageSize));
  state.page = Math.min(state.page, pages);
  const start = (state.page - 1) * state.pageSize;
  const pageRows = state.filtered.slice(start, start + state.pageSize);

  $('rows').innerHTML = pageRows.map((r) => `
    <tr data-id="${esc(r.id)}" class="${state.selected.has(r.id) ? 'selected' : ''}">
      <td class="chk"><input type="checkbox" class="rowchk" ${state.selected.has(r.id) ? 'checked' : ''} aria-label="Select" /></td>
      <td><span class="cname" data-action="view">${esc(r.name || '(no name)')}</span><div class="sub2"><span class="tag ${esc(r.source)}">${r.source === 'import' ? 'Import' : 'Capture'}</span> ${r.profileId ? `ID ${esc(r.profileId)}` : ''}</div></td>
      <td>${esc(r.designation)}<div class="sub2">${esc(r.company)}</div></td>
      <td>${esc(r.totalExperience)}</td>
      <td>${esc(r.currentLocation)}</td>
      <td><div class="skills" title="${esc(r.skills)}">${esc(r.skills)}</div></td>
      <td>${esc(r.currentCtc)}${r.expectedCtc ? `<div class="sub2">Exp: ${esc(r.expectedCtc)}</div>` : ''}</td>
      <td>${esc(r.noticePeriod)}</td>
      <td>${esc(r.mobile)}<div class="sub2">${esc(r.email)}</div></td>
      <td class="sub2">${esc(formatDateTime(r.collectedAt))}</td>
      <td><div class="row-actions"><button class="view" data-action="view" title="View details">👁</button><button data-action="delete" title="Delete candidate">🗑</button></div></td>
    </tr>`).join('');

  $('empty').classList.toggle('hidden', total > 0);
  if (!total && state.all.length) {
    $('empty').innerHTML = '<h3>No matching candidates</h3><p>Try a different search or clear the filters.</p>';
  } else if (!total) {
    $('empty').innerHTML = '<h3>No candidates yet</h3><p>Import an Excel/CSV file exported from Resdex, or click <b>Start Collection</b> and open candidate profiles in Resdex.</p>';
  }
  $('pageInfo').textContent = total
    ? `Showing ${fmt(start + 1)}–${fmt(start + pageRows.length)} of ${fmt(total)}${isFiltered() ? ` (filtered from ${fmt(state.all.length)})` : ''}`
    : '';
  $('pageNum').textContent = `Page ${state.page} / ${pages}`;
  $('btnPrev').disabled = state.page <= 1;
  $('btnNext').disabled = state.page >= pages;

  const pageIds = pageRows.map((r) => r.id);
  const chk = $('chkPage');
  const selOnPage = pageIds.filter((id) => state.selected.has(id)).length;
  chk.checked = pageIds.length > 0 && selOnPage === pageIds.length;
  chk.indeterminate = selOnPage > 0 && selOnPage < pageIds.length;

  document.querySelectorAll('th[data-sort]').forEach((th) => {
    th.classList.toggle('sorted', th.dataset.sort === state.sortKey);
    th.classList.toggle('desc', th.dataset.sort === state.sortKey && state.sortDir === 'desc');
  });
  renderSelection();
}

function renderSelection() {
  const n = state.selected.size;
  $('selectionBar').classList.toggle('hidden', n === 0);
  $('selectionText').textContent = `${fmt(n)} selected`;
  $('btnSelectAllMatching').textContent = `Select all ${fmt(state.filtered.length)} matching`;
  $('btnSelectAllMatching').classList.toggle('hidden', n >= state.filtered.length);
  const scope = exportTargets();
  $('exportScope').textContent = scope.rows.length ? `Exports ${scope.label}` : 'Nothing to export yet';
  $('btnExportXlsx').disabled = $('btnExportCsv').disabled = !scope.rows.length || state.busy;
}

// ---------------------------------------------------------------- details drawer
function openDrawer(id) {
  const r = state.all.find((x) => x.id === id);
  if (!r) return;
  state.drawerId = id;
  $('drawerTitle').textContent = r.name || '(no name)';
  $('drawerBody').innerHTML = FIELDS.map((f) => {
    const v = f.key === 'collectedAt' ? formatDateTime(r.collectedAt) : r[f.key];
    return `<dt>${esc(f.label)}</dt><dd class="${v ? '' : 'blank'}">${v ? esc(v) : '—'}</dd>`;
  }).join('') +
    `<dt>Source</dt><dd>${esc(r.source === 'import' ? `Imported: ${r.sourceFile || 'file'}` : 'Browser capture')}</dd>` +
    `<dt>Last updated</dt><dd>${esc(formatDateTime(r.updatedAt))}</dd>`;
  const link = $('drawerLink');
  if (r.profileUrl) { link.href = r.profileUrl; link.classList.remove('hidden'); } else { link.classList.add('hidden'); }
  $('drawer').classList.remove('hidden');
}
const closeDrawer = () => { $('drawer').classList.add('hidden'); state.drawerId = null; };

async function deleteIds(ids, label) {
  if (!ids.length) return;
  const ok = await confirmDialog('Delete candidates?', `${label} will be permanently removed from your local database.`);
  if (!ok) return;
  await deleteCandidates(ids);
  ids.forEach((id) => state.selected.delete(id));
  toast(`Deleted ${fmt(ids.length)} candidate${ids.length === 1 ? '' : 's'}.`, 'success');
  closeDrawer();
  await refreshAll();
  notifyOthers();
}

// ---------------------------------------------------------------- import
async function readWorkbook(file) {
  if (/\.csv$/i.test(file.name)) {
    const text = await file.text();
    return XLSX.read(text.replace(/^﻿/, ''), { type: 'string', cellDates: true, raw: false });
  }
  const buf = await file.arrayBuffer();
  return XLSX.read(buf, { type: 'array', cellDates: true });
}

async function importFile(file, index, count) {
  const prefix = count > 1 ? `[${index + 1}/${count}] ` : '';
  progress(`${prefix}Reading ${file.name}…`, 2);
  await tick();

  let wb;
  try {
    wb = await readWorkbook(file);
  } catch {
    throw new Error(`${file.name}: could not read the file. Is it a valid Excel/CSV export?`);
  }

  const items = [];
  const reports = [];
  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    if (!ws || !ws['!ref']) continue;
    const firstRow = XLSX.utils.decode_range(ws['!ref']).s.r; // so row numbers match Excel
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '', blankrows: true });
    const hdr = detectHeader(rows);
    if (!hdr) continue;
    let n = 0;
    for (let r = hdr.headerRow + 1; r < rows.length; r++) {
      if (isEmptyRow(rows[r])) continue;
      items.push({ record: rowToRecord(rows[r], hdr.map), rowNumber: firstRow + r + 1, sheet: sheetName });
      n++;
    }
    reports.push({ sheetName, rows: n, matched: hdr.matched, ignored: hdr.ignored });
  }
  if (!items.length) {
    const known = Object.keys(HEADER_ALIASES).filter((k) => !k.startsWith('_')).length;
    throw new Error(`${file.name}: no candidate columns recognised. Expected headers such as “Name”, “Email”, “Mobile”, “Current Company” (${known} fields supported).`);
  }

  const session = await createSession({ type: 'import', label: file.name, status: 'running' });
  const totals = { added: 0, duplicates: 0, failed: 0, updated: 0 };
  try {
    for (let i = 0; i < items.length; i += BATCH) {
      const res = await upsertBatch(items.slice(i, i + BATCH), { sessionId: session.id, source: 'import', sourceFile: file.name });
      for (const k of Object.keys(totals)) totals[k] += res[k];
      progress(`${prefix}Importing ${file.name}: ${fmt(Math.min(i + BATCH, items.length))} / ${fmt(items.length)} rows`, ((i + BATCH) / items.length) * 100);
      await tick(); // keep the UI responsive on large files
    }
    await updateSession(session.id, { status: 'completed', endedAt: new Date().toISOString() });
  } catch (err) {
    await updateSession(session.id, { status: 'failed', endedAt: new Date().toISOString() });
    throw err;
  }
  return { file: file.name, totals, reports };
}

function showImportReport(results) {
  const el = $('importReport');
  el.innerHTML = '<button class="icon close" title="Dismiss">✕</button>' + results.map(({ file, totals, reports }) => `
    <h4>${esc(file)}</h4>
    <p><b>${fmt(totals.added)}</b> added · <b>${fmt(totals.duplicates)}</b> duplicates merged (${fmt(totals.updated)} gained new details) · <b>${fmt(totals.failed)}</b> failed</p>
    ${reports.map((r) => `<p class="muted">Sheet “${esc(r.sheetName)}”: ${fmt(r.rows)} rows · Mapped: ${r.matched.map((m) => `${esc(m.header)} → ${esc(FIELD_LABEL[m.field] || m.field.replace(/^_/, ''))}`).join(', ')}${r.ignored.length ? ` · Not used: ${r.ignored.map(esc).join(', ')}` : ''}</p>`).join('')}
  `).join('');
  el.classList.remove('hidden');
  el.querySelector('.close').addEventListener('click', () => el.classList.add('hidden'));
}

async function handleFiles(files) {
  if (state.busy || !files.length) return;
  state.busy = true;
  renderSelection();
  const results = [];
  try {
    for (let i = 0; i < files.length; i++) {
      try {
        results.push(await importFile(files[i], i, files.length));
      } catch (err) {
        toast(err.message, 'error', 8000);
      }
    }
    if (results.length) {
      const sum = results.reduce((a, r) => ({ added: a.added + r.totals.added, duplicates: a.duplicates + r.totals.duplicates, failed: a.failed + r.totals.failed }), { added: 0, duplicates: 0, failed: 0 });
      toast(`Import complete: ${fmt(sum.added)} added, ${fmt(sum.duplicates)} duplicates, ${fmt(sum.failed)} failed.`, sum.failed ? 'info' : 'success', 6000);
      showImportReport(results);
    }
  } finally {
    state.busy = false;
    progress('Done', 100);
    progressDone();
    await refreshAll();
    notifyOthers();
  }
}

// ---------------------------------------------------------------- export
function exportTargets() {
  if (state.selected.size) {
    const rows = state.all.filter((r) => state.selected.has(r.id));
    return { rows, label: `${fmt(rows.length)} selected candidate${rows.length === 1 ? '' : 's'}` };
  }
  if (isFiltered()) return { rows: state.filtered, label: `${fmt(state.filtered.length)} filtered candidates` };
  return { rows: state.all, label: `all ${fmt(state.all.length)} candidates` };
}

const toAoa = (rows, cols) => [cols.map((c) => c[0]), ...rows.map((r) => cols.map(([, get]) => get(r) ?? ''))];
const stamp = () => formatDateTime(new Date().toISOString()).replace(/[: ]/g, '-');

async function exportExcel() {
  const { rows, label } = exportTargets();
  if (!rows.length) return toast('Nothing to export.', 'error');
  progress(`Building Excel file for ${label}…`, 30);
  await tick();
  try {
    const wb = XLSX.utils.book_new();
    const main = XLSX.utils.aoa_to_sheet(toAoa(rows, EXPORT_COLUMNS));
    main['!cols'] = EXPORT_COLUMNS.map(([h]) => ({ wch: { 'Candidate Name': 24, Email: 30, Skills: 40, 'Profile URL': 40, Designation: 24, Company: 24 }[h] || 16 }));
    main['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: EXPORT_COLUMNS.length - 1 } }) };
    // Keep mobile numbers as text so Excel does not turn them into 9.87E+09.
    for (let r = 1; r <= rows.length; r++) {
      const cell = main[XLSX.utils.encode_cell({ r, c: 1 })];
      if (cell) { cell.t = 's'; cell.z = '@'; }
    }
    XLSX.utils.book_append_sheet(wb, main, 'Candidates');
    const all = XLSX.utils.aoa_to_sheet(toAoa(rows, ALL_FIELD_COLUMNS));
    XLSX.utils.book_append_sheet(wb, all, 'All Fields');
    progress('Saving…', 80);
    await tick();
    XLSX.writeFile(wb, `resdex-candidates-${stamp()}.xlsx`, { compression: true });
    toast(`Exported ${label} to Excel.`, 'success');
  } catch (err) {
    toast(`Excel export failed: ${err.message}`, 'error');
  } finally {
    progress('Done', 100);
    progressDone();
  }
}

function csvCell(v) {
  let s = String(v ?? '');
  // Neutralise spreadsheet formula injection (=, +, -, @ at the start of a cell).
  if (/^[=+\-@\t\r]/.test(s) && !/^[+-]?\d[\d\s-]*$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

async function exportCsv() {
  const { rows, label } = exportTargets();
  if (!rows.length) return toast('Nothing to export.', 'error');
  progress(`Building CSV for ${label}…`, 40);
  await tick();
  const lines = toAoa(rows, EXPORT_COLUMNS).map((row) => row.map(csvCell).join(','));
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: `resdex-candidates-${stamp()}.csv` });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  progress('Done', 100);
  progressDone();
  toast(`Exported ${label} to CSV.`, 'success');
}

// ---------------------------------------------------------------- history + failures
const TYPE_LABEL = { import: 'File import', capture: 'Browser collection', manual: 'Manual capture' };

async function renderHistory() {
  const sessions = await getSessions();
  $('historyRows').innerHTML = sessions.map((s) => `
    <tr>
      <td>${esc(formatDateTime(s.startedAt))}</td>
      <td><span class="tag ${esc(s.type)}">${esc(TYPE_LABEL[s.type] || s.type)}</span></td>
      <td>${esc(s.label)}</td>
      <td><span class="tag ${esc(s.status)}">${esc(s.status)}</span></td>
      <td>${fmt(s.added)}</td><td>${fmt(s.duplicates)}</td><td>${fmt(s.failed)}</td>
      <td class="sub2">${esc(formatDateTime(s.endedAt || s.lastActivityAt))}</td>
    </tr>`).join('');
  $('historyEmpty').classList.toggle('hidden', sessions.length > 0);
}

async function renderFailures() {
  const list = await getFailures();
  $('failureRows').innerHTML = list.slice(0, 2000).map((f) => `
    <tr>
      <td>${esc(formatDateTime(f.at))}</td>
      <td>${esc(f.source === 'import' ? 'File import' : 'Browser capture')}</td>
      <td>${esc(f.sourceFile)}${f.sheet ? ` <span class="sub2">/ ${esc(f.sheet)}</span>` : ''}</td>
      <td>${f.rowNumber ?? '—'}</td>
      <td>${esc(f.reason)}</td>
    </tr>`).join('');
  $('failuresEmpty').classList.toggle('hidden', list.length > 0);
}

// ---------------------------------------------------------------- events
function bind() {
  for (const [id, type, msg] of [
    ['btnStart', 'START', 'Collection started. Open candidate profiles in Resdex; each one you view is saved.'],
    ['btnPause', 'PAUSE', 'Collection paused.'],
    ['btnResume', 'RESUME', 'Collection resumed.'],
    ['btnStop', 'STOP', 'Collection stopped.'],
  ]) {
    $(id).addEventListener('click', async () => {
      const res = await send(type);
      res && res.ok ? toast(msg, 'success') : toast((res && res.error) || 'Action failed.', 'error');
      refreshCollection();
      refreshStats();
    });
  }

  $('fileInput').addEventListener('change', (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    handleFiles(files);
  });
  document.addEventListener('dragover', (e) => e.preventDefault());
  document.addEventListener('drop', (e) => {
    e.preventDefault();
    const files = [...e.dataTransfer.files].filter((f) => /\.(xlsx|xls|csv)$/i.test(f.name));
    if (files.length) handleFiles(files);
  });

  $('btnExportXlsx').addEventListener('click', exportExcel);
  $('btnExportCsv').addEventListener('click', exportCsv);

  const onFilter = debounce(() => applyFilters(), 200);
  $('search').addEventListener('input', onFilter);
  $('filterSkill').addEventListener('input', onFilter);
  $('filterLocation').addEventListener('change', () => applyFilters());
  $('filterSource').addEventListener('change', () => applyFilters());
  $('btnClearFilters').addEventListener('click', () => {
    $('search').value = ''; $('filterSkill').value = ''; $('filterLocation').value = ''; $('filterSource').value = '';
    applyFilters();
  });

  document.querySelectorAll('th[data-sort]').forEach((th) => th.addEventListener('click', () => {
    const k = th.dataset.sort;
    if (state.sortKey === k) state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
    else { state.sortKey = k; state.sortDir = k === 'collectedAt' ? 'desc' : 'asc'; }
    applyFilters(false);
  }));

  $('pageSize').addEventListener('change', (e) => { state.pageSize = Number(e.target.value); state.page = 1; renderTable(); });
  $('btnPrev').addEventListener('click', () => { state.page--; renderTable(); });
  $('btnNext').addEventListener('click', () => { state.page++; renderTable(); });

  $('rows').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-id]');
    if (!tr) return;
    const id = tr.dataset.id;
    if (e.target.classList.contains('rowchk')) {
      e.target.checked ? state.selected.add(id) : state.selected.delete(id);
      tr.classList.toggle('selected', e.target.checked);
      renderTable();
      return;
    }
    const action = e.target.closest('[data-action]')?.dataset.action;
    if (action === 'view') openDrawer(id);
    if (action === 'delete') {
      const r = state.all.find((x) => x.id === id);
      deleteIds([id], r && r.name ? `“${r.name}”` : 'This candidate');
    }
  });
  $('chkPage').addEventListener('change', (e) => {
    const start = (state.page - 1) * state.pageSize;
    for (const r of state.filtered.slice(start, start + state.pageSize)) e.target.checked ? state.selected.add(r.id) : state.selected.delete(r.id);
    renderTable();
  });
  $('btnSelectAllMatching').addEventListener('click', () => { state.filtered.forEach((r) => state.selected.add(r.id)); renderTable(); });
  $('btnClearSelection').addEventListener('click', () => { state.selected.clear(); renderTable(); });
  $('btnDeleteSelected').addEventListener('click', () => deleteIds([...state.selected], `${fmt(state.selected.size)} selected candidate(s)`));

  $('drawer').addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeDrawer(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawer(); });
  $('drawerDelete').addEventListener('click', () => {
    const r = state.all.find((x) => x.id === state.drawerId);
    if (r) deleteIds([r.id], r.name ? `“${r.name}”` : 'This candidate');
  });

  document.querySelectorAll('.tab').forEach((tab) => tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
    document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('hidden', p.id !== `tab-${tab.dataset.tab}`));
    if (tab.dataset.tab === 'history') renderHistory();
    if (tab.dataset.tab === 'failures') renderFailures();
  }));

  $('btnClearFailures').addEventListener('click', async () => {
    if (!(await confirmDialog('Clear failed records?', 'The failed-record log will be emptied. Candidates are not affected.', 'Clear'))) return;
    await clearFailures();
    toast('Failed records cleared.', 'success');
    refreshAll();
  });

  $('btnDeleteAll').addEventListener('click', async () => {
    if (!(await confirmDialog('Delete ALL data?', 'Every candidate, all collection history and all failed records will be permanently deleted. This cannot be undone.', 'Delete everything'))) return;
    const st = await send('GET_STATE');
    if (st && st.ok && st.collection.status !== 'idle') await send('STOP');
    await deleteAllData();
    await chrome.storage.local.remove('manualSession');
    state.selected.clear();
    $('importReport').classList.add('hidden');
    toast('All data deleted.', 'success');
    await refreshAll();
    notifyOthers();
  });

  // Live updates from the background (captures from Resdex tabs, popup actions).
  const onChanged = debounce(() => { if (!state.busy) refreshAll(); }, 400);
  chrome.runtime.onMessage.addListener((msg) => { if (msg && msg.type === 'DATA_CHANGED') onChanged(); });
  chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.collection) refreshCollection(); });
}

bind();
refreshAll().catch(() => toast('Could not open the local database.', 'error'));
