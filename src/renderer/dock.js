// Dock: every panel can live in the left, right or bottom zone, be dragged between them,
// resized with the splitters, closed and reopened, or pulled out into its own window.
// The layout is remembered between sessions.
import { h } from './util.js';
import { icon } from './icons.js';

export const PANELS = {
  elements: { title: 'Elements', zone: 'left', size: [340, 640] },
  layers: { title: 'Layers', zone: 'left', size: [340, 640] },
  files: { title: 'Files', zone: 'left', size: [340, 640] },
  props: { title: 'Properties', zone: 'right', size: [360, 760] },
  html: { title: 'HTML', zone: 'bottom', size: [860, 520] },
  css: { title: 'CSS', zone: 'bottom', size: [860, 520] },
  problems: { title: 'Problems', zone: 'bottom', size: [520, 420] }
};

const ZONE_DEFAULT = { left: ['elements', 'layers', 'files'], right: ['props'], bottom: ['html', 'css', 'problems'] };
const KEY = 'fst-layout-v2';
const $ = (id) => document.getElementById(id);

let state = null;
let hooks = { onKey: null, onChange: null };
const floating = new Map(); // id -> { win, root }

function fresh() {
  return {
    zones: JSON.parse(JSON.stringify(ZONE_DEFAULT)),
    active: { left: 'layers', right: 'props', bottom: 'html' },
    hidden: ['html', 'css', 'problems'],
    sizes: { leftW: 264, rightW: 304, bottomH: 280 }
  };
}

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && s.zones && s.sizes) {
      const known = new Set(Object.keys(PANELS));
      for (const z of Object.keys(s.zones)) s.zones[z] = s.zones[z].filter((id) => known.has(id));
      for (const id of known) if (!Object.values(s.zones).some((l) => l.includes(id))) s.zones[PANELS[id].zone].push(id);
      return s;
    }
  } catch { /* fall through */ }
  return fresh();
}
const save = () => localStorage.setItem(KEY, JSON.stringify(state));

export const isVisible = (id) => !state.hidden.includes(id);
const zoneOf = (id) => Object.keys(state.zones).find((z) => state.zones[z].includes(id));
const visibleIn = (zone) => state.zones[zone].filter((id) => isVisible(id) && !floating.has(id));
const panelEl = (id) => $('panel-' + id) || [...floating.values()].map((f) => { try { return f.win.document.getElementById('panel-' + id); } catch { return null; } }).find(Boolean) || null;
export const panelElement = panelEl;
export function byId(id) {
  const e = document.getElementById(id);
  if (e) return e;
  for (const f of floating.values()) { try { const x = f.win.document.getElementById(id); if (x) return x; } catch { /* closed */ } }
  return null;
}

// ---------- rendering ----------

function applySizes() {
  const root = document.documentElement.style;
  const l = visibleIn('left').length > 0;
  const r = visibleIn('right').length > 0;
  const b = visibleIn('bottom').length > 0;
  root.setProperty('--leftW', l ? state.sizes.leftW + 'px' : '0px');
  root.setProperty('--rightW', r ? state.sizes.rightW + 'px' : '0px');
  root.setProperty('--bottomH', b ? state.sizes.bottomH + 'px' : '0px');
  $('left').classList.toggle('hidden', !l);
  $('right').classList.toggle('hidden', !r);
  $('bottom').classList.toggle('hidden', !b);
  $('splitLeft').classList.toggle('hidden', !l);
  $('splitRight').classList.toggle('hidden', !r);
  $('splitBottom').classList.toggle('hidden', !b);
}

export function render() {
  for (const zone of ['left', 'right', 'bottom']) {
    const box = $(zone);
    const tabs = box.querySelector('.ztabs');
    const body = box.querySelector('.zbody');
    const ids = visibleIn(zone);
    if (!ids.includes(state.active[zone])) state.active[zone] = ids[0];
    tabs.textContent = '';
    for (const id of ids) {
      const t = h('button', { class: 'ztab' + (id === state.active[zone] ? ' active' : ''), draggable: 'true', role: 'tab', title: 'Drag to move this panel. Drag outside the window to detach it.' });
      t.appendChild(h('span', { text: PANELS[id].title }));
      t.addEventListener('click', () => { state.active[zone] = id; save(); render(); onShown(id); });
      t.addEventListener('contextmenu', (e) => { e.preventDefault(); panelMenu(id, e.clientX, e.clientY); });
      t.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', 'fst-panel:' + id); e.dataTransfer.effectAllowed = 'move'; document.body.classList.add('panel-dragging'); });
      t.addEventListener('dragend', (e) => {
        document.body.classList.remove('panel-dragging');
        document.querySelectorAll('.dropzone').forEach((x) => x.classList.remove('dropzone'));
        const outside = e.screenX < window.screenX || e.screenX > window.screenX + window.outerWidth || e.screenY < window.screenY || e.screenY > window.screenY + window.outerHeight;
        if (e.dataTransfer.dropEffect === 'none' && outside && !(e.screenX === 0 && e.screenY === 0)) floatPanel(id, e.screenX - 80, e.screenY - 20);
      });
      t.addEventListener('dragover', (e) => { if (isPanelDrag(e)) { e.preventDefault(); t.classList.add('dropbefore'); } });
      t.addEventListener('dragleave', () => t.classList.remove('dropbefore'));
      t.addEventListener('drop', (e) => { const pid = panelOf(e); if (pid) { e.preventDefault(); e.stopPropagation(); movePanel(pid, zone, id); } });
      tabs.appendChild(t);
    }
    const more = h('button', { class: 'ztab zmenu', title: 'Panel options' });
    more.innerHTML = icon('list', 14);
    more.addEventListener('click', (e) => { const r = more.getBoundingClientRect(); panelMenu(state.active[zone], r.right - 200, r.bottom + 2); e.stopPropagation(); });
    tabs.appendChild(more);
    for (const id of state.zones[zone]) {
      const el = panelEl(id);
      if (!el || floating.has(id)) continue;
      if (el.parentNode !== body) body.appendChild(el);
      el.classList.toggle('hidden', !(ids.includes(id) && id === state.active[zone]));
    }
  }
  applySizes();
  window.dispatchEvent(new Event('resize'));
  if (hooks.onChange) hooks.onChange();
}

function onShown(id) { document.dispatchEvent(new CustomEvent('fst-panel-shown', { detail: { id } })); }

const isPanelDrag = (e) => [...(e.dataTransfer ? e.dataTransfer.types : [])].includes('text/plain') && document.body.classList.contains('panel-dragging');
function panelOf(e) {
  const t = e.dataTransfer && e.dataTransfer.getData('text/plain');
  return t && t.startsWith('fst-panel:') ? t.slice(10) : null;
}

// ---------- actions ----------

export function movePanel(id, zone, beforeId = null) {
  if (floating.has(id)) dockBack(id, false);
  for (const z of Object.keys(state.zones)) state.zones[z] = state.zones[z].filter((x) => x !== id);
  const list = state.zones[zone];
  const at = beforeId ? list.indexOf(beforeId) : -1;
  if (at >= 0) list.splice(at, 0, id); else list.push(id);
  state.hidden = state.hidden.filter((x) => x !== id);
  state.active[zone] = id;
  save();
  render();
  onShown(id);
}

export function showPanel(id) {
  if (floating.has(id)) { floating.get(id).win.focus(); return; }
  state.hidden = state.hidden.filter((x) => x !== id);
  const z = zoneOf(id);
  state.active[z] = id;
  save();
  render();
  onShown(id);
}

export function closePanel(id) {
  if (floating.has(id)) { floating.get(id).win.close(); }
  if (!state.hidden.includes(id)) state.hidden.push(id);
  save();
  render();
}

export function togglePanel(id) {
  if (isVisible(id) && !(floating.has(id))) closePanel(id); else showPanel(id);
}

export function resetLayout() {
  for (const id of [...floating.keys()]) dockBack(id, false);
  state = fresh();
  save();
  render();
}

// Panels contributed by extensions are added and removed at runtime (hidden until the user opens them).
export function registerPanel(id, def, el) {
  PANELS[id] = def;
  $('panelStore').appendChild(el);
  if (!zoneOf(id)) state.zones[def.zone].push(id);
  if (!state.hidden.includes(id)) state.hidden.push(id);
  render();
}

export function unregisterPanel(id) {
  if (floating.has(id)) floating.get(id).win.close();
  for (const z of Object.keys(state.zones)) state.zones[z] = state.zones[z].filter((x) => x !== id);
  state.hidden = state.hidden.filter((x) => x !== id);
  const el = panelEl(id);
  if (el) el.remove();
  delete PANELS[id];
  render();
}

export const panelState = (id) => (floating.has(id) ? 'floating' : isVisible(id) ? 'docked' : 'closed');

// ---------- floating windows ----------

export function floatPanel(id, x, y) {
  if (floating.has(id)) { floating.get(id).win.focus(); return; }
  const [w, hgt] = PANELS[id].size;
  const left = Math.round(x ?? window.screenX + 80);
  const top = Math.round(y ?? window.screenY + 80);
  const win = window.open('', 'fst-' + id, `popup=yes,width=${w},height=${hgt},left=${left},top=${top}`);
  if (!win) { alert('The window was blocked. Allow pop-ups and try again.'); return; }
  const el = panelEl(id);
  win.document.open();
  win.document.write(`<!DOCTYPE html><html data-theme="${document.documentElement.dataset.theme}"><head><meta charset="utf-8"><title>${PANELS[id].title} - Front Simple Studio</title><link rel="stylesheet" href="${new URL('styles.css', location.href).href}"></head><body class="floatwin"><div id="floatBar"><span>${PANELS[id].title}</span><button id="dockBack" title="Put this panel back into the main window">Dock back</button></div><div id="floatRoot"></div></body></html>`);
  win.document.close();
  const root = win.document.getElementById('floatRoot');
  root.appendChild(el);
  el.classList.remove('hidden');
  win.document.getElementById('dockBack').addEventListener('click', () => win.close());
  win.document.addEventListener('keydown', (e) => hooks.onKey && hooks.onKey(e));
  win.document.addEventListener('mousedown', () => document.dispatchEvent(new CustomEvent('fst-close-menus')));
  const entry = { win, root, el };
  floating.set(id, entry);
  const back = () => { if (floating.has(id)) { clearInterval(entry.timer); dockBack(id, true); } };
  win.addEventListener('beforeunload', back);
  win.addEventListener('pagehide', back);
  // closing the window with its own close button does not always fire the events above in time
  entry.timer = setInterval(() => { if (win.closed) back(); }, 300);
  state.hidden = state.hidden.filter((x) => x !== id);
  save();
  render();
}

function dockBack(id, rerender) {
  const f = floating.get(id);
  if (!f) return;
  floating.delete(id);
  clearInterval(f.timer);
  const el = f.el || panelEl(id);
  const z = zoneOf(id);
  if (el) $(z).querySelector('.zbody').appendChild(el);
  state.active[z] = id;
  save();
  if (rerender) render();
}

export function syncFloatingTheme() {
  for (const { win } of floating.values()) {
    try { win.document.documentElement.dataset.theme = document.documentElement.dataset.theme; } catch { /* closed */ }
  }
}

// ---------- panel menu ----------

function panelMenu(id, x, y) {
  const menu = $('contextMenu');
  menu.textContent = '';
  const add = (label, ic, fn) => {
    const b = h('button', { class: 'mi' });
    b.innerHTML = icon(ic, 15) + `<span>${label}</span>`;
    b.addEventListener('click', () => { menu.classList.add('hidden'); fn(); });
    menu.appendChild(b);
  };
  const z = zoneOf(id);
  if (z !== 'left') add('Move to the left', 'chevr', () => movePanel(id, 'left'));
  if (z !== 'right') add('Move to the right', 'chevr', () => movePanel(id, 'right'));
  if (z !== 'bottom') add('Move to the bottom', 'chevd', () => movePanel(id, 'bottom'));
  add('Open in its own window', 'copy', () => floatPanel(id));
  menu.appendChild(h('div', { class: 'msep' }));
  add('Close panel', 'x', () => closePanel(id));
  menu.classList.remove('hidden');
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.max(4, Math.min(x, window.innerWidth - r.width - 4)) + 'px';
  menu.style.top = Math.max(4, Math.min(y, window.innerHeight - r.height - 4)) + 'px';
}

// ---------- drop targets and splitters ----------

function wireZones() {
  for (const zone of ['left', 'right', 'bottom']) {
    const box = $(zone);
    for (const target of [box.querySelector('.ztabs'), box.querySelector('.zbody')]) {
      target.addEventListener('dragover', (e) => { if (isPanelDrag(e)) { e.preventDefault(); box.classList.add('dropzone'); } });
      target.addEventListener('dragleave', (e) => { if (!box.contains(e.relatedTarget)) box.classList.remove('dropzone'); });
      target.addEventListener('drop', (e) => { const id = panelOf(e); box.classList.remove('dropzone'); if (id) { e.preventDefault(); movePanel(id, zone); } });
    }
  }
  // dropping on the empty canvas also puts the panel into the nearest zone
  for (const [zone, id] of [['left', 'dropLeft'], ['right', 'dropRight'], ['bottom', 'dropBottom']]) {
    const t = $(id);
    t.addEventListener('dragover', (e) => { if (isPanelDrag(e)) { e.preventDefault(); t.classList.add('on'); } });
    t.addEventListener('dragleave', () => t.classList.remove('on'));
    t.addEventListener('drop', (e) => { const pid = panelOf(e); t.classList.remove('on'); if (pid) { e.preventDefault(); movePanel(pid, zone); } });
  }

  const drag = (el, apply) => el.addEventListener('mousedown', (e) => {
    e.preventDefault();
    document.body.classList.add('dragging');
    const move = (ev) => { apply(ev); applySizes(); window.dispatchEvent(new Event('resize')); };
    const up = () => { document.body.classList.remove('dragging'); window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); save(); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  });
  drag($('splitLeft'), (e) => { state.sizes.leftW = Math.max(180, Math.min(600, e.clientX - 46)); });
  drag($('splitRight'), (e) => { state.sizes.rightW = Math.max(220, Math.min(640, window.innerWidth - e.clientX)); });
  drag($('splitBottom'), (e) => {
    const r = $('center').getBoundingClientRect();
    state.sizes.bottomH = Math.max(120, Math.min(r.height - 160, r.bottom - e.clientY));
  });
}

export function initDock(options = {}) {
  hooks = { ...hooks, ...options };
  state = load();
  wireZones();
  render();
}
