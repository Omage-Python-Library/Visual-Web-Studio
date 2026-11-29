// Files panel: a small VS Code style explorer for the opened project folder.
import { S, commit, selectedNode } from './state.js';
import { h, toast, askText } from './util.js';
import { icon } from './icons.js';
import { createElement } from '../core/tree.js';
import { addFontFace } from './fonts.js';
import { beginPaletteDrag } from './canvas.js';
import { addTemplateNear } from './placement.js';
import { showPanel } from './dock.js';

const api = window.fstApi.ws;
const $ = (id) => document.getElementById(id);
const IMAGE = /\.(png|jpe?g|gif|webp|svg|avif|ico)$/i;
const FONT = /\.(woff2?|ttf|otf)$/i;
const tree = () => $('fileTree');

const state = { ws: null, open: new Set(), selected: '', children: new Map(), renaming: null, creating: null };

const join = (a, b) => (a ? a + '/' + b : b);
const dirname = (rel) => rel.split('/').slice(0, -1).join('/');
const basename = (rel) => rel.split('/').pop();

function kind(name, dir) {
  if (dir) return 'folder';
  if (/\.html?$/i.test(name)) return 'html';
  if (/\.css$/i.test(name)) return 'css';
  if (/\.m?js$/i.test(name)) return 'js';
  if (IMAGE.test(name)) return 'image';
  if (FONT.test(name)) return 'font';
  return 'file';
}
const ICON = { folder: 'folder', html: 'code', css: 'type', js: 'code', image: 'image', font: 'font', file: 'file' };

// Path of a project file as written in the page: relative to the page's own folder.
export function relFromPage(rel) {
  const pagePath = S.filePath && state.ws ? S.filePath.replace(/\\/g, '/') : null;
  const root = state.ws ? state.ws.root.replace(/\\/g, '/') : null;
  let pageDir = '';
  if (pagePath && root && pagePath.startsWith(root + '/')) pageDir = dirname(pagePath.slice(root.length + 1));
  const from = pageDir ? pageDir.split('/') : [];
  const to = rel.split('/');
  let i = 0;
  while (i < from.length && i < to.length - 1 && from[i] === to[i]) i++;
  return [...Array(from.length - i).fill('..'), ...to.slice(i)].join('/');
}

async function call(p) {
  const r = await p;
  if (!r.ok) { toast(r.error, 5000); return null; }
  return r.value;
}

async function load(rel) {
  const list = await call(api.list(rel));
  if (list) state.children.set(rel, list);
  return list;
}

export async function refresh() {
  if (!state.ws) return render();
  const dirs = ['', ...state.open];
  for (const d of dirs) await load(d);
  render();
}

export async function openFolder() {
  const info = await api.openFolder();
  if (!info) return;
  state.ws = info;
  state.open = new Set();
  state.children = new Map();
  state.selected = '';
  S.workspace = info;
  showPanel('files');
  await refresh();
  toast('Opened folder ' + info.name);
}

// ---------- rendering ----------
function render() {
  $('wsName').textContent = state.ws ? state.ws.name : 'No folder opened';
  $('fileEmpty').classList.toggle('hidden', !!state.ws);
  const box = tree();
  box.textContent = '';
  if (!state.ws) return;
  const rows = [];
  const walk = (rel, depth) => {
    for (const e of state.children.get(rel) || []) {
      const p = join(rel, e.name);
      rows.push(row(e, p, depth));
      if (state.creating && state.creating.parent === p) rows.push(inputRow(state.creating.dir, depth + 1, (name) => finishCreate(name)));
      if (e.dir && state.open.has(p)) walk(p, depth + 1);
    }
  };
  if (state.creating && state.creating.parent === '') rows.push(inputRow(state.creating.dir, 0, (name) => finishCreate(name)));
  walk('', 0);
  if (!rows.length) rows.push(h('p', { class: 'tip', text: 'This folder is empty. Create a file or import some.' }));
  rows.forEach((r) => box.appendChild(r));
  const f = box.querySelector('.finput');
  if (f) { f.focus(); f.select(); }
}

function row(e, rel, depth) {
  const k = kind(e.name, e.dir);
  const isPage = S.filePath && state.ws && S.filePath.replace(/\\/g, '/') === state.ws.root.replace(/\\/g, '/') + '/' + rel;
  const r = h('div', { class: 'frow' + (state.selected === rel ? ' sel' : '') + (isPage ? ' current' : ''), role: 'treeitem', 'data-rel': rel, title: rel });
  r.style.paddingLeft = 6 + depth * 14 + 'px';
  const tw = h('span', { class: 'twist' });
  if (e.dir) tw.innerHTML = icon(state.open.has(rel) ? 'chevd' : 'chevr', 12);
  const ic = h('span', { class: 'kind k-' + k });
  ic.innerHTML = icon(ICON[k], 15);
  r.append(tw, ic);
  if (state.renaming === rel) {
    const inp = h('input', { class: 'finput', type: 'text', value: e.name, spellcheck: 'false' });
    inp.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') finishRename(rel, inp.value.trim());
      else if (ev.key === 'Escape') { state.renaming = null; render(); }
      ev.stopPropagation();
    });
    inp.addEventListener('blur', () => { if (state.renaming === rel) finishRename(rel, inp.value.trim()); });
    r.appendChild(inp);
    setTimeout(() => { inp.focus(); inp.select(); }, 0);
  } else {
    r.appendChild(h('span', { class: 'name', text: e.name }));
    if (!e.dir) r.appendChild(h('span', { class: 'fsize', text: e.size > 1048576 ? (e.size / 1048576).toFixed(1) + ' MB' : e.size > 1024 ? Math.round(e.size / 1024) + ' KB' : e.size + ' B' }));
  }

  r.addEventListener('click', async () => {
    state.selected = rel;
    if (e.dir) {
      if (state.open.has(rel)) state.open.delete(rel); else { state.open.add(rel); await load(rel); }
    }
    render();
  });
  r.addEventListener('dblclick', () => activate(e, rel));
  r.addEventListener('contextmenu', (ev) => { ev.preventDefault(); state.selected = rel; render(); contextMenu(e, rel, ev.clientX, ev.clientY); });

  if (IMAGE.test(e.name)) {
    r.addEventListener('mousedown', (ev) => { if (ev.button === 0) startImageDrag(ev, rel); });
  } else {
    r.draggable = true;
    r.addEventListener('dragstart', (ev) => { ev.dataTransfer.setData('text/plain', 'fst-file:' + rel); ev.dataTransfer.effectAllowed = 'move'; });
  }
  if (e.dir) {
    r.addEventListener('dragover', (ev) => { if ([...ev.dataTransfer.types].includes('text/plain')) { ev.preventDefault(); r.classList.add('drop-inside'); } });
    r.addEventListener('dragleave', () => r.classList.remove('drop-inside'));
    r.addEventListener('drop', async (ev) => {
      r.classList.remove('drop-inside');
      const t = ev.dataTransfer.getData('text/plain');
      if (!t.startsWith('fst-file:')) return;
      ev.preventDefault();
      const from = t.slice(9);
      if (from === rel || rel.startsWith(from + '/')) return;
      if (await call(api.rename(from, join(rel, basename(from))))) { state.open.add(rel); await refresh(); }
    });
  }
  return r;
}

function inputRow(isDir, depth, done) {
  const r = h('div', { class: 'frow' });
  r.style.paddingLeft = 6 + depth * 14 + 'px';
  const ic = h('span', { class: 'kind' });
  ic.innerHTML = icon(isDir ? 'foldernew' : 'filenew', 15);
  const inp = h('input', { class: 'finput', type: 'text', placeholder: isDir ? 'folder name' : 'file name, e.g. about.html', spellcheck: 'false' });
  inp.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') done(inp.value.trim());
    else if (ev.key === 'Escape') { state.creating = null; render(); }
    ev.stopPropagation();
  });
  inp.addEventListener('blur', () => { if (state.creating) { state.creating = null; render(); } });
  r.append(h('span', { class: 'twist' }), ic, inp);
  return r;
}

// ---------- actions ----------
function targetFolder() {
  if (!state.selected) return '';
  const entry = (state.children.get(dirname(state.selected)) || []).find((x) => x.name === basename(state.selected));
  return entry && entry.dir ? state.selected : dirname(state.selected);
}

function startCreate(isDir) {
  if (!state.ws) { openFolder(); return; }
  const parent = targetFolder();
  if (parent) state.open.add(parent);
  state.creating = { parent, dir: isDir };
  load(parent).then(render);
}

const STARTER_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>New page</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
</body>
</html>
`;

async function finishCreate(name) {
  const c = state.creating;
  state.creating = null;
  if (!name || !c) { render(); return; }
  if (/[\\/:*?"<>|]/.test(name)) { toast('A name cannot contain \\ / : * ? " < > |', 4500); render(); return; }
  const rel = join(c.parent, name);
  const content = !c.dir && /\.html?$/i.test(name) ? STARTER_HTML : '';
  if (await call(api.create(rel, c.dir, content))) { state.selected = rel; await refresh(); toast((c.dir ? 'Folder ' : 'File ') + name + ' created'); }
  else render();
}

async function finishRename(rel, name) {
  state.renaming = null;
  if (!name || name === basename(rel)) { render(); return; }
  if (/[\\/:*?"<>|]/.test(name)) { toast('A name cannot contain \\ / : * ? " < > |', 4500); render(); return; }
  const to = join(dirname(rel), name);
  if (await call(api.rename(rel, to))) { state.selected = to; await refresh(); toast('Renamed to ' + name); }
  else render();
}

async function remove(rel) {
  if (!window.confirm(`Move "${basename(rel)}" to the trash?`)) return;
  if (await call(api.remove(rel))) { state.selected = ''; await refresh(); toast('Moved to the trash'); }
}

async function importFiles() {
  if (!state.ws) { openFolder(); return; }
  const dest = targetFolder();
  const done = await call(api.importFiles(dest));
  if (done && done.length) { if (dest) state.open.add(dest); await refresh(); toast(`${done.length} file${done.length > 1 ? 's' : ''} imported`); }
}

// ---------- using files in the page ----------
const imageSizes = new Map();
function measure(url) {
  if (imageSizes.has(url)) return Promise.resolve(imageSizes.get(url));
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => { const s = { w: img.naturalWidth, h: img.naturalHeight }; imageSizes.set(url, s); resolve(s); };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

async function imageTemplate(rel) {
  const url = state.ws.rootUrl + rel.split('/').map(encodeURIComponent).join('/');
  const size = await measure(url);
  const src = relFromPage(rel);
  return {
    id: 'file-' + rel, label: basename(rel), cat: 'Files', tag: 'img',
    make: () => createElement('img', { src, alt: '', ...(size && size.w ? { width: String(size.w), height: String(size.h) } : {}) })
  };
}

async function insertImage(rel) {
  if (!S.filePath) toast('Tip: save the page first so image paths stay correct.', 4200);
  addTemplateNear(await imageTemplate(rel), selectedNode());
}

async function startImageDrag(ev, rel) {
  const t = await imageTemplate(rel);
  beginPaletteDrag(ev, t);
}

function useAsFont(rel) {
  const family = basename(rel).replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  commit(() => addFontFace(S.project, family, relFromPage(rel)));
  toast(`Font "${family}" added. Choose it in Typography > Fonts... > Your fonts.`, 5200);
}

async function openPage(rel) {
  if (S.dirty && !window.confirm('You have unsaved changes. Open another page and discard them?')) return;
  const page = await call(api.openPage(rel));
  if (page) document.dispatchEvent(new CustomEvent('fst-open-page', { detail: page }));
}

function activate(e, rel) {
  const k = kind(e.name, e.dir);
  if (k === 'html') openPage(rel);
  else if (k === 'image') insertImage(rel);
  else if (k === 'font') useAsFont(rel);
  else if (k === 'css') useAsStylesheet(rel);
}

async function useAsStylesheet(rel) {
  if (!window.confirm('Replace this page\'s CSS with the content of ' + basename(rel) + '?')) return;
  const text = await call(api.readText(rel));
  if (text == null) return;
  document.dispatchEvent(new CustomEvent('fst-use-css', { detail: { text, href: relFromPage(rel) } }));
}

function contextMenu(e, rel, x, y) {
  const k = kind(e.name, e.dir);
  const items = [];
  if (k === 'html') items.push(['Open page', 'code', () => openPage(rel)]);
  if (k === 'image') items.push(['Insert into the page', 'image', () => insertImage(rel)]);
  if (k === 'font') items.push(['Use as font', 'font', () => useAsFont(rel)]);
  if (k === 'css') items.push(['Use as this page\'s stylesheet', 'type', () => useAsStylesheet(rel)]);
  if (items.length) items.push('sep');
  items.push(['New file here', 'filenew', () => { state.selected = rel; startCreate(false); }]);
  items.push(['New folder here', 'foldernew', () => { state.selected = rel; startCreate(true); }]);
  items.push(['Import files here', 'upload', () => { state.selected = rel; importFiles(); }]);
  items.push('sep');
  items.push(['Rename', 'type', () => { state.renaming = rel; render(); }]);
  items.push(['Copy relative path', 'link', async () => { await window.fstApi.copyText(relFromPage(rel)); toast('Path copied'); }]);
  items.push(['Show in file explorer', 'folder', () => api.reveal(rel)]);
  items.push('sep');
  items.push(['Delete', 'trash', () => remove(rel), true]);
  showMenu(items, x, y);
}

function showMenu(items, x, y) {
  const menu = $('contextMenu');
  menu.textContent = '';
  for (const it of items) {
    if (it === 'sep') { menu.appendChild(h('div', { class: 'msep' })); continue; }
    const [label, ic, fn, danger] = it;
    const b = h('button', { class: 'mi' + (danger ? ' danger' : '') });
    b.innerHTML = icon(ic, 15) + `<span>${label}</span>`;
    b.addEventListener('click', () => { menu.classList.add('hidden'); fn(); });
    menu.appendChild(b);
  }
  menu.classList.remove('hidden');
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.max(4, Math.min(x, window.innerWidth - r.width - 4)) + 'px';
  menu.style.top = Math.max(4, Math.min(y, window.innerHeight - r.height - 4)) + 'px';
}

export async function initFiles() {
  document.addEventListener('fst-open-page', () => setTimeout(render, 60));
  $('wsOpen').addEventListener('click', openFolder);
  $('wsOpen2').addEventListener('click', openFolder);
  $('wsNewFile').addEventListener('click', () => startCreate(false));
  $('wsNewFolder').addEventListener('click', () => startCreate(true));
  $('wsImport').addEventListener('click', importFiles);
  $('wsRefresh').addEventListener('click', refresh);
  tree().addEventListener('keydown', (ev) => {
    if (ev.target.tagName === 'INPUT') return;
    if (ev.key === 'F2' && state.selected) { state.renaming = state.selected; render(); }
    if (ev.key === 'Delete' && state.selected) remove(state.selected);
  });
  document.addEventListener('fst-panel-shown', (e) => { if (e.detail.id === 'files' && state.ws) refresh(); });
  const info = await api.info();
  if (info) { state.ws = info; S.workspace = info; await refresh(); } else render();
}

// Re-read the folder the main process has open (used after the folder changes outside the panel).
export async function reloadWorkspace() {
  const info = await api.info();
  if (info) { state.ws = info; S.workspace = info; state.open = new Set(); state.children = new Map(); await refresh(); }
}

export const workspace = () => state.ws;
export { refresh as refreshFiles };
