import {
  S, subscribe, emit, setProject, select, selectedNode, undo, redo, canUndo, canRedo, markSaved, commit
} from './state.js';
import { createProject, projectFromHtml, generateHtmlFile, generateCssFile } from '../core/project.js';
import { TEMPLATES } from '../core/templates.js';
import { getClasses } from '../core/tree.js';
import { findAtRule } from '../core/styles.js';
import { hydrateIcons, icon } from './icons.js';
import { h, toast, askText } from './util.js';
import { initCanvas, addTemplate, onFrameReady, setContextHandler, sizeOf, stopEditing } from './canvas.js';
import { initLayers } from './layers.js';
import { initPalette, focusPaletteSearch } from './palette.js';
import { initProps } from './properties.js';
import { initCode, toggleCode, isCodeOpen } from './code.js';
import { initDock, showPanel, togglePanel, resetLayout, panelState, syncFloatingTheme, PANELS } from './dock.js';
import { initFiles, openFolder } from './files.js';
import { initProblems } from './problems.js';
import { showStarters, pageSettings } from './starters.js';
import { initHost, handleKey, refresh as refreshExtensions } from './omg/host.js';
import { extensionMenuItems, runExtAction, initExtensionsUi } from './omg/ui.js';
import { parseCss } from '../core/cssParser.js';
import { ensureHead } from '../core/project.js';
import { isTag } from '../core/tree.js';
import {
  duplicateSelected, deleteSelected, wrapSelected, copySelected, cutSelected, pasteElement,
  toggleHidden, toggleLocked, copyCssOfSelected, selectParent, moveSibling
} from './actions.js';

const $ = (id) => document.getElementById(id);
const api = window.fstApi;

// ---------- file operations ----------

const baseName = (p) => String(p || '').split(/[\\/]/).pop();
const sepOf = (p) => (p.includes('\\') ? '\\' : '/');

async function confirmDiscard() {
  return !S.dirty || window.confirm('You have unsaved changes. Continue and discard them?');
}

async function newProject() {
  if (!(await confirmDiscard())) return;
  const project = await showStarters();
  if (!project) return;
  setProject(project);
  toast('New project');
}

function adoptPage(r) {
  const { project, warnings } = projectFromHtml(r.html, r.css ? r.css.text : '', {
    cssFile: r.css ? r.css.href : 'style.css',
    name: baseName(r.path)
  });
  setProject(project, { filePath: r.path, baseUrl: r.baseUrl });
  toast(warnings.length ? `Opened with ${warnings.length} warning${warnings.length > 1 ? 's' : ''}. Open the Problems or code panels to see them.` : 'Opened ' + baseName(r.path), 3600);
}

async function openFile() {
  if (!(await confirmDiscard())) return;
  const r = await api.openHtml();
  if (r) adoptPage(r);
}

async function writeProject(htmlPath, { confirmCss = false, minify = false } = {}) {
  const dir = htmlPath.replace(/[\\/][^\\/]*$/, '');
  const sep = sepOf(htmlPath);
  const cssPath = dir + sep + S.project.cssFile.replace(/\//g, sep);
  const res = await api.writeFiles({
    files: [
      { path: htmlPath, content: generateHtmlFile(S.project, { minify }) },
      { path: cssPath, content: generateCssFile(S.project, { minify }) }
    ],
    confirmOverwrite: confirmCss ? [cssPath] : []
  });
  if (!res.ok && !res.cancelled) toast('Could not save: ' + res.error, 5000);
  return res.ok;
}

async function saveAs() {
  const r = await api.pickSavePath({ defaultPath: S.filePath || 'index.html' });
  if (!r) return;
  if (await writeProject(r.path, { confirmCss: r.path !== S.filePath })) {
    S.filePath = r.path;
    S.baseUrl = r.baseUrl;
    S.project.name = baseName(r.path);
    markSaved();
    emit('change', { source: 'editor' });
    toast('Saved ' + baseName(r.path));
  }
}

async function save() {
  stopEditing();
  if (!S.filePath) return saveAs();
  if (await writeProject(S.filePath)) { markSaved(); toast('Saved'); }
}

async function exportMin() {
  const r = await api.pickSavePath({ title: 'Export for production (minified)', defaultPath: 'index.html' });
  if (!r) return;
  if (await writeProject(r.path, { confirmCss: true, minify: true })) toast('Exported minified HTML and CSS');
}

// ---------- preview (real browser, scripts enabled, refreshes by itself) ----------

function previewPayload() {
  return {
    html: generateHtmlFile(S.project),
    css: generateCssFile(S.project),
    cssFile: S.project.cssFile,
    htmlName: S.filePath ? baseName(S.filePath) : 'index.html',
    root: S.filePath ? S.filePath.replace(/[\\/][^\\/]*$/, '') : (S.workspace ? S.workspace.root : null)
  };
}

async function openPreview(mode) {
  stopEditing();
  const r = await api.preview.open(previewPayload(), mode);
  if (!r.ok) { toast('Could not start the preview: ' + r.error, 5000); return; }
  S.previewOn = true;
  toast(mode === 'browser' ? 'Opened in your browser. It refreshes by itself when you change the page.' : 'Preview opened. It refreshes by itself when you change the page.', 4200);
}

let previewTimer = null;
function schedulePreviewUpdate() {
  if (!S.previewOn) return;
  clearTimeout(previewTimer);
  previewTimer = setTimeout(async () => { if (!(await api.preview.update(previewPayload()))) S.previewOn = false; }, 250);
}

// ---------- tools, view ----------

function setTool(tool) {
  S.tool = tool;
  document.querySelectorAll('.tool').forEach((b) => b.classList.toggle('on', b.dataset.tool === tool));
  document.body.dataset.tool = tool;
}

const mediaOf = (bp) => `(max-width: ${bp.max}px)`;
const sortedBps = () => [...S.breakpoints].sort((a, b) => b.max - a.max);

export function setDevice(width) {
  S.device.width = Math.max(240, Math.min(3000, Math.round(width) || 1280));
  emit('view');
  syncToolbar();
}

// Choose which screen size you are designing: null = desktop / base styles.
function setBreakpoint(bp) {
  S.media = bp ? mediaOf(bp) : null;
  S.device.width = bp ? bp.preview : 1280;
  emit('view');
  emit('change', { source: 'editor' });
  syncToolbar();
}

// Breakpoints found in the CSS (opened files, typed code) appear in the toolbar too.
function mergeSheetBreakpoints() {
  if (!S.project) return;
  for (const it of S.project.sheet) {
    if (it.type !== 'at') continue;
    const m = /^@media\s*\(\s*max-width\s*:\s*(\d+)px\s*\)\s*$/i.exec(it.prelude);
    if (m && !S.breakpoints.some((b) => b.max === Number(m[1]))) S.breakpoints.push({ label: `\u2264${m[1]}px`, max: Number(m[1]), preview: Math.max(240, Number(m[1])) });
  }
}

function renderBreakpoints() {
  const box = $('bpGroup');
  box.textContent = '';
  const mk = (label, iconName, title, media, bp) => {
    const b = h('button', { class: 'ib bp' + (S.media === media ? ' on' : ''), title });
    b.innerHTML = icon(iconName, 16);
    const used = media && findAtRule(S.project ? S.project.sheet : [], media);
    if (used) b.classList.add('has');
    b.addEventListener('click', () => setBreakpoint(bp));
    box.appendChild(b);
  };
  mk('Desktop', 'monitor', 'Desktop: base styles for every screen', null, null);
  for (const bp of sortedBps()) {
    const iconName = bp.max >= 800 ? 'tablet' : 'phone';
    mk(bp.label, iconName, `${bp.label}: changes apply to screens up to ${bp.max}px wide (@media)`, mediaOf(bp), bp);
  }
  const add = h('button', { class: 'ib', title: 'Add a breakpoint (a screen width where the layout changes)' });
  add.innerHTML = icon('plus', 15);
  add.addEventListener('click', async () => {
    const v = await askText({
      title: 'Add breakpoint', label: 'Styles you edit here apply to screens up to this width (CSS max-width).', placeholder: 'e.g. 480', okText: 'Add',
      validate: (x) => (/^\d+$/.test(x) && Number(x) >= 240 && Number(x) <= 2400 ? (S.breakpoints.some((b) => b.max === Number(x)) ? 'That breakpoint already exists' : '') : 'Enter a width between 240 and 2400')
    });
    if (!v) return;
    const max = Number(v);
    S.breakpoints.push({ label: `\u2264${max}px`, max, preview: Math.max(240, max) });
    setBreakpoint(S.breakpoints.find((b) => b.max === max));
  });
  box.appendChild(add);
}

function bpLabel() {
  if (!S.media) return 'Editing: all screens (base styles)';
  const bp = S.breakpoints.find((b) => mediaOf(b) === S.media);
  return `Editing: ${bp ? bp.label : ''} screens up to ${bp ? bp.max : ''}px (@media)`;
}

function toggleTheme() {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  localStorage.setItem('fst-theme', next);
  syncFloatingTheme();
  syncToolbar();
  emit('view');
}

function syncToolbar() {
  renderBreakpoints();
  const sc = $('editScope');
  sc.textContent = bpLabel();
  sc.classList.toggle('media', !!S.media);
  const wIn = $('deviceWidth');
  if (document.activeElement !== wIn) wIn.value = S.device.width;
  $('btnOutlines').classList.toggle('on', S.outlines);
  $('btnRulers').classList.toggle('on', S.rulers);
  $('btnCode').classList.toggle('on', isCodeOpen());
  $('btnUndo').disabled = !canUndo();
  $('btnRedo').disabled = !canRedo();
  $('btnTheme').innerHTML = icon(document.documentElement.dataset.theme === 'dark' ? 'moon' : 'sun', 16);
  $('zoomSelect').value = S.zoom === 'fit' ? 'fit' : String(S.zoom);
}

function deviceName(w) {
  const bp = S.breakpoints.find((b) => b.preview === w);
  return w === 1280 ? 'Desktop' : bp ? bp.label : 'Custom';
}

function syncStatus() {
  if (!S.project) return;
  const name = S.filePath ? baseName(S.filePath) : 'untitled';
  $('stProject').textContent = name;
  $('stReadyText').textContent = S.dirty ? 'Unsaved changes' : 'Ready';
  $('stReady').querySelector('.dot').className = 'dot ' + (S.dirty ? 'warn' : 'ok');
  $('stDevice').textContent = `${deviceName(S.device.width)} ${S.device.width}px`;
  const node = selectedNode();
  if (node) {
    const cls = getClasses(node);
    $('stSelected').textContent = node.tag + (node.attrs.id ? '#' + node.attrs.id : '') + (cls.length ? '.' + cls.join('.') : '');
    const r = sizeOf(node.uid);
    $('stSize').textContent = r ? `${Math.round(r.width)} \u00d7 ${Math.round(r.height)}` : '';
  } else {
    $('stSelected').textContent = 'none';
    $('stSize').textContent = '';
  }
  $('fileInfo').textContent = (S.dirty ? '\u25cf ' : '') + name;
  document.title = `${S.dirty ? '\u25cf ' : ''}${name} - Front Simple Studio`;
  api.setDirty(S.dirty);
  syncToolbar();
}

// ---------- actions and menus ----------

const hasSel = () => { const n = selectedNode(); return !!n && n.tag.toLowerCase() !== 'body'; };

const ACTIONS = {
  new: newProject,
  open: openFile,
  save,
  saveAs,
  export: exportMin,
  undo, redo,
  cut: cutSelected,
  copy: () => copySelected(),
  paste: pasteElement,
  duplicate: duplicateSelected,
  delete: deleteSelected,
  wrap: wrapSelected,
  parent: selectParent,
  copyCss: copyCssOfSelected,
  format: () => { toggleCode(true); $('btnFormat').click(); },
  code: () => { toggleCode(); syncToolbar(); },
  outlines: () => { S.outlines = !S.outlines; emit('view'); syncToolbar(); },
  rulers: () => { S.rulers = !S.rulers; emit('view'); syncToolbar(); },
  clearGuides: () => { S.guides = []; emit('view'); },
  theme: toggleTheme,
  fit: () => { S.zoom = 'fit'; emit('view'); syncToolbar(); },
  zoom100: () => { S.zoom = 1; emit('view'); syncToolbar(); },
  elements: () => { showPanel('elements'); focusPaletteSearch(); },
  preview: () => openPreview('window'),
  browser: () => openPreview('browser'),
  openFolder,
  moveUp: () => moveSibling(-1),
  moveDown: () => moveSibling(1),
  pageSettings,
  resetLayout,
  shortcuts: showShortcuts
};

const enabled = {
  undo: canUndo, redo: canRedo, cut: hasSel, copy: hasSel, paste: () => !!S.clipboard, duplicate: hasSel,
  delete: hasSel, wrap: hasSel, parent: hasSel, copyCss: () => !!selectedNode(), moveUp: hasSel, moveDown: hasSel
};

const MENUS = [
  ['File', [
    ['New project...', 'file', 'Ctrl+N', 'new'], ['Open file...', 'folder', 'Ctrl+O', 'open'], ['Open folder...', 'foldernew', '', 'openFolder'], 'sep',
    ['Save', 'save', 'Ctrl+S', 'save'], ['Save as...', 'save', 'Ctrl+Shift+S', 'saveAs'],
    ['Export for production...', 'code', '', 'export'], 'sep',
    ['Preview in a window', 'play', 'F5', 'preview'], ['Open in web browser', 'globe', '', 'browser']
  ]],
  ['Edit', [
    ['Undo', 'undo', 'Ctrl+Z', 'undo'], ['Redo', 'redo', 'Ctrl+Shift+Z', 'redo'], 'sep',
    ['Cut', 'scissors', 'Ctrl+X', 'cut'], ['Copy', 'copy', 'Ctrl+C', 'copy'], ['Paste', 'clipboard', 'Ctrl+V', 'paste'], 'sep',
    ['Duplicate', 'copy', 'Ctrl+D', 'duplicate'], ['Wrap in container', 'wrap', 'Ctrl+G', 'wrap'],
    ['Move up', 'arrowup', 'Alt+Up', 'moveUp'], ['Move down', 'arrowdown', 'Alt+Down', 'moveDown'],
    ['Select parent', 'pointer', '', 'parent'], ['Copy CSS', 'link', 'Ctrl+Shift+C', 'copyCss'], 'sep',
    ['Page settings...', 'settings', '', 'pageSettings'], 'sep',
    ['Delete', 'trash', 'Del', 'delete']
  ]],
  ['View', () => [
    ['Outlines', 'outlines', '', 'outlines'], ['Rulers and guides', 'ruler', '', 'rulers'], ['Clear guides', 'x', '', 'clearGuides'], 'sep',
    ['Zoom to fit', 'zoom', '', 'fit'], ['Zoom 100%', 'zoom', '', 'zoom100'], 'sep',
    ...Object.entries(PANELS).map(([id, p]) => [`${panelState(id) === 'closed' ? '  ' : '\u2713 '}${p.title} panel`, 'layout', '', 'panel:' + id]),
    ['Reset panel layout', 'refresh', '', 'resetLayout'], 'sep',
    ['Switch theme', 'moon', '', 'theme']
  ]],
  ['Insert', [
    ...['container', 'section', 'h2', 'paragraph', 'link', 'image', 'button', 'ul', 'form', 'table', 'c-navbar', 'c-hero', 'c-card']
      .map((id) => { const t = TEMPLATES.find((x) => x.id === id); return [t.label, 'plus', '', 'add:' + id]; }),
    'sep', ['Browse all elements...', 'search', '', 'elements']
  ]],
  ['Format', [['Format code', 'code', '', 'format']]],
  ['Extensions', () => extensionMenuItems()],
  ['Help', [['Keyboard shortcuts', 'info', '', 'shortcuts']]]
];

function runAction(name) {
  if (name.startsWith('ext:')) runExtAction(name);
  else if (name.startsWith('panel:')) { togglePanel(name.slice(6)); syncToolbar(); }
  else if (name.startsWith('add:')) {
    const t = TEMPLATES.find((x) => x.id === name.slice(4));
    if (t) addTemplate(t);
  } else if (ACTIONS[name]) ACTIONS[name]();
}

const dropdown = $('menuDropdown');
const ctxMenu = $('contextMenu');
let openMenuBtn = null;

function closeMenus() {
  dropdown.classList.add('hidden');
  ctxMenu.classList.add('hidden');
  if (openMenuBtn) openMenuBtn.classList.remove('open');
  openMenuBtn = null;
}

function fillMenu(el, items) {
  el.textContent = '';
  for (const it of items) {
    if (it === 'sep') { el.appendChild(h('div', { class: 'msep' })); continue; }
    const [label, ic, key, action, extra] = it;
    const b = h('button', { class: 'mi' + (extra === 'danger' ? ' danger' : ''), role: 'menuitem' });
    b.innerHTML = icon(ic, 15) + `<span>${label}</span>` + (key ? `<span class="key">${key}</span>` : '');
    b.disabled = !!enabled[action] && !enabled[action]();
    b.addEventListener('click', () => { closeMenus(); runAction(action); });
    el.appendChild(b);
  }
}

function placeAt(el, x, y) {
  el.classList.remove('hidden');
  const r = el.getBoundingClientRect();
  el.style.left = Math.max(4, Math.min(x, window.innerWidth - r.width - 4)) + 'px';
  el.style.top = Math.max(4, Math.min(y, window.innerHeight - r.height - 4)) + 'px';
}

function buildMenuBar() {
  const nav = $('menus');
  for (const [label, items] of MENUS) {
    const b = h('button', { class: 'menu-btn', text: label });
    const open = () => {
      closeMenus();
      fillMenu(dropdown, typeof items === 'function' ? items() : items);
      const r = b.getBoundingClientRect();
      placeAt(dropdown, r.left, r.bottom + 2);
      b.classList.add('open');
      openMenuBtn = b;
    };
    b.addEventListener('click', (e) => { e.stopPropagation(); if (openMenuBtn === b) closeMenus(); else open(); });
    b.addEventListener('mouseenter', () => { if (openMenuBtn && openMenuBtn !== b) open(); });
    nav.appendChild(b);
  }
  document.addEventListener('mousedown', (e) => {
    if (!e.target.closest('.dropdown') && !e.target.closest('.menu-btn')) closeMenus();
  });
  window.addEventListener('blur', closeMenus);
}

function showContextMenu(x, y) {
  const node = selectedNode();
  if (!node) return;
  const hidden = S.hidden.has(node.uid);
  const locked = S.locked.has(node.uid);
  const body = node.tag.toLowerCase() === 'body';
  const items = [
    ['Duplicate', 'copy', 'Ctrl+D', 'duplicate'],
    ['Wrap in container', 'wrap', 'Ctrl+G', 'wrap'],
    ['Copy CSS', 'link', 'Ctrl+Shift+C', 'copyCss'], 'sep',
    [hidden ? 'Show' : 'Hide', hidden ? 'eye' : 'eyeoff', '', 'ctx:hide'],
    ...(body ? [] : [[locked ? 'Unlock' : 'Lock', locked ? 'unlock' : 'lock', '', 'ctx:lock']]),
    'sep',
    ['Delete', 'trash', 'Del', 'delete', 'danger']
  ];
  closeMenus();
  fillMenu(ctxMenu, items);
  placeAt(ctxMenu, x, y);
}

ACTIONS['ctx:hide'] = () => { const n = selectedNode(); if (n) toggleHidden(n.uid); };
ACTIONS['ctx:lock'] = () => { const n = selectedNode(); if (n) toggleLocked(n.uid); };

function showShortcuts() {
  const rows = [
    ['Select / reorder tool', 'V'], ['Free move tool', 'M'], ['Text tool', 'T'], ['Edit text', 'Double-click'],
    ['Undo / Redo', 'Ctrl+Z / Ctrl+Shift+Z'], ['Duplicate', 'Ctrl+D'], ['Wrap in container', 'Ctrl+G'],
    ['Copy / Cut / Paste element', 'Ctrl+C / X / V'], ['Copy CSS', 'Ctrl+Shift+C'], ['Delete', 'Del'],
    ['Deselect', 'Esc'], ['Code panel', 'Ctrl+`'], ['Save', 'Ctrl+S'], ['Guides', 'Drag from a ruler']
  ];
  const back = h('div', { class: 'modal-back' }, [
    h('div', { class: 'modal', role: 'dialog', 'aria-label': 'Keyboard shortcuts' }, [
      h('h3', { text: 'Keyboard shortcuts' }),
      ...rows.map(([a, b]) => h('div', { class: 'mrow' }, [h('span', { text: a }), h('kbd', { text: b })])),
      h('p', { class: 'tip', text: 'Tip: hold the mouse on any element for 2 seconds to see what it is.' })
    ])
  ]);
  back.addEventListener('mousedown', (e) => { if (e.target === back) back.remove(); });
  document.addEventListener('keydown', function onEsc(e) { if (e.key === 'Escape') { back.remove(); document.removeEventListener('keydown', onEsc); } });
  document.body.appendChild(back);
}

// ---------- keyboard ----------

function onKey(e) {
  if (handleKey(e)) return;
  const t = e.target;
  const typing = t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (mod) {
    const direct = { s: () => (e.shiftKey ? saveAs() : save()), o: openFile, n: newProject, '`': () => ACTIONS.code() };
    if (direct[k]) { e.preventDefault(); direct[k](); return; }
    if (typing) return;
    const map = {
      z: () => (e.shiftKey ? redo() : undo()), y: redo, d: duplicateSelected, g: wrapSelected,
      c: () => (e.shiftKey ? copyCssOfSelected() : copySelected()), x: cutSelected, v: pasteElement
    };
    if (map[k]) { e.preventDefault(); map[k](); }
    return;
  }
  if (e.key === 'F5') { e.preventDefault(); openPreview('window'); return; }
  if (typing) return;
  if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); moveSibling(e.key === 'ArrowUp' ? -1 : 1); return; }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelected(); }
  else if (e.key === 'Escape') { closeMenus(); select(null); }
  else if (k === 'v') setTool('select');
  else if (k === 'm') setTool('free');
  else if (k === 't') setTool('text');
  else if (k === 'i') setTool('interact');
}

// ---------- start ----------

function wireChrome() {
  document.querySelectorAll('[data-action]').forEach((b) => b.addEventListener('click', () => runAction(b.dataset.action)));
  $('deviceWidth').addEventListener('change', (e) => setDevice(Number(e.target.value)));
  $('zoomSelect').addEventListener('change', (e) => { S.zoom = e.target.value === 'fit' ? 'fit' : Number(e.target.value); emit('view'); });
  $('btnOutlines').addEventListener('click', ACTIONS.outlines);
  $('btnRulers').addEventListener('click', ACTIONS.rulers);
  $('btnCode').addEventListener('click', ACTIONS.code);
  $('btnTheme').addEventListener('click', toggleTheme);
  document.querySelectorAll('.tool').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
  document.querySelectorAll('.add').forEach((b) => b.addEventListener('click', () => {
    const t = TEMPLATES.find((x) => x.id === b.dataset.add);
    if (t) addTemplate(t);
  }));
  document.addEventListener('fst-set-breakpoint', (e) => setBreakpoint(e.detail.max ? S.breakpoints.find((b) => b.max === e.detail.max) : null));
  document.addEventListener('fst-open-page', async (e) => { adoptPage(e.detail); });
  document.addEventListener('fst-use-css', (e) => {
    commit(() => {
      const old = S.project.cssFile;
      S.project.sheet = parseCss(e.detail.text).items;
      S.project.cssFile = e.detail.href;
      S.project.head.forEach((n) => { if (isTag(n, 'link') && n.attrs.href === old) n.attrs.href = e.detail.href; });
      ensureHead(S.project);
    });
    toast('Stylesheet replaced');
  });
  document.addEventListener('fst-close-menus', closeMenus);
  document.addEventListener('fst-action', (e) => runAction(e.detail));
  document.addEventListener('fst-contextmenu', (e) => showContextMenu(e.detail.x, e.detail.y));
  document.addEventListener('keydown', onKey);
  onFrameReady((doc) => doc.addEventListener('keydown', onKey));
  setContextHandler((node, x, y) => showContextMenu(x, y));
  api.onMenu((action) => runAction(action));
}

async function start() {
  const saved = localStorage.getItem('fst-theme');
  if (saved) document.documentElement.dataset.theme = saved;
  hydrateIcons();
  buildMenuBar();
  wireChrome();
  initCanvas();
  initLayers();
  initPalette();
  initProps();
  initCode();
  initProblems();
  initDock({ onKey });
  subscribe((kind, info) => {
    if (kind === 'change' && ['file', 'code-css', 'history'].includes(info.source)) mergeSheetBreakpoints();
    if (kind === 'change') schedulePreviewUpdate();
    syncStatus();
  });
  setTool('select');
  setProject(createProject());
  syncToolbar();
  await initFiles();
  initExtensionsUi();
  try { await initHost(); } catch (err) { console.error('Extensions could not start', err); toast('Extensions could not start. The editor works without them.', 5000); }
}

start();
