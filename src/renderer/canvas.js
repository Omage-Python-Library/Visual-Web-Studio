// The canvas shows the page in a sandboxed iframe (scripts never run in it).
// Selection overlay, rulers and guides live outside the iframe.
import { S, subscribe, commit, select, setHover, selectedNode } from './state.js';
import {
  findByUid, findParent, moveNode, insertChild, isAncestorOrSelf, createText,
  BLOCK_HOLDERS, VOID, RAW_TEXT, getClasses, isTag
} from '../core/tree.js';
import { renderCanvasBody, canvasBodyAttrs } from '../core/htmlGen.js';
import { stringifyCss } from '../core/cssGen.js';
import { applyStyle } from './styleops.js';
import { escapeText, toast } from './util.js';
import { resolveDrop, addTemplateNear, insertNew, moveResolved, reportNotes } from './placement.js';
import { dwellMove, dwellCancel, registerInfoSource } from './infocard.js';
import { icon } from './icons.js';

const $ = (id) => document.getElementById(id);
const frame = $('frame');
const stage = $('stage');
const stageOuter = $('stageOuter');
const viewport = $('viewport');
const area = $('canvasArea');
const selBox = $('selBox');
const selLabel = $('selLabel');
const hoverBox = $('hoverBox');
const hoverLabel = $('hoverLabel');
const dropBox = $('dropBox');
const hint = $('canvasHint');
const rulerTop = $('rulerTop');
const rulerLeft = $('rulerLeft');
const markTop = $('markTop');
const markLeft = $('markLeft');
const guideLayer = $('guideLayer');

const EDITOR_CSS = `
[data-nid]:empty:not(img):not(input):not(br):not(hr):not(textarea):not(svg):not(video):not(iframe):not(select) { min-height: 28px; outline: 1px dashed rgba(127,127,127,.55); outline-offset: -1px; }
html.fst-outlines [data-nid] { outline: 1px dashed rgba(127,127,127,.4); outline-offset: -1px; }
[contenteditable] { outline: 2px solid #d946ef !important; outline-offset: 2px; cursor: text; }
`;
const SNAP_PX = 5;

let ready = false;
let scale = 1;
let cache = { css: null, html: null, ui: null, links: null };
let drag = null;
let editing = null;
let contextHandler = null;
const readyCallbacks = [];

export const onFrameReady = (cb) => { if (ready) cb(frame.contentDocument); else readyCallbacks.push(cb); };
export const setContextHandler = (fn) => { contextHandler = fn; };
const elFor = (uid) => (ready && uid != null ? frame.contentDocument.querySelector(`[data-nid="${uid}"]`) : null);

export function computedStyleOf(uid) {
  const el = elFor(uid);
  return el ? frame.contentWindow.getComputedStyle(el) : null;
}
export function sizeOf(uid) {
  const el = elFor(uid);
  return el ? el.getBoundingClientRect() : null;
}

// ---------- setup ----------

export function initCanvas() {
  frame.srcdoc =
    '<!DOCTYPE html><html><head><meta charset="utf-8"><base id="fst-base"><style id="fst-ui"></style><style id="fst-user"></style></head><body></body></html>';
  frame.addEventListener('load', () => {
    ready = true;
    wireFrame(frame.contentDocument);
    cache = { css: null, html: null, ui: null, links: null };
    render();
    readyCallbacks.splice(0).forEach((cb) => cb(frame.contentDocument));
  });
  new ResizeObserver(scheduleLayout).observe(viewport);
  viewport.addEventListener('scroll', () => { drawRulers(); renderGuides(); });
  registerInfoSource({ computed: computedStyleOf, size: sizeOf, canEdit: canEditText });

  subscribe((kind) => {
    if (kind === 'change') render();
    else if (kind === 'select') { revealSelected(); applyPseudoPreview(frame.contentDocument); refreshOverlay(); }
    else if (kind === 'hover') refreshOverlay();
    else if (kind === 'view') { applyPseudoPreview(frame.contentDocument); applyView(); }
  });

  for (const handle of selBox.querySelectorAll('.handle')) {
    handle.addEventListener('mousedown', (e) => {
      const node = selectedNode();
      if (!node || e.button !== 0 || S.locked.has(node.uid)) return;
      e.preventDefault();
      e.stopPropagation();
      dwellCancel();
      drag = { kind: 'resize', dir: handle.dataset.dir, node, startScreen: { x: e.screenX, y: e.screenY }, startPt: pointFrom(e), started: false };
    });
  }
  rulerTop.addEventListener('mousedown', (e) => beginGuide(e, 'y'));
  rulerLeft.addEventListener('mousedown', (e) => beginGuide(e, 'x'));
  window.addEventListener('mousemove', onPointerMove);
  window.addEventListener('mouseup', onPointerUp);
  window.addEventListener('resize', scheduleLayout);
}

function wireFrame(doc) {
  const win = frame.contentWindow;
  win.addEventListener('mousemove', onPointerMove);
  win.addEventListener('mouseup', onPointerUp);
  win.addEventListener('resize', refreshOverlay);
  doc.addEventListener('scroll', () => { dwellCancel(); refreshOverlay(); }, true);
  doc.addEventListener('load', refreshOverlay, true);
  doc.documentElement.addEventListener('mouseleave', () => { setHover(null); dwellCancel(); });

  doc.addEventListener('mousemove', (e) => {
    if (S.tool === 'interact') { dwellCancel(); return; }
    if (drag || editing) return;
    const node = nodeFromEl(e.target);
    setHover(node ? node.uid : null);
    const t = toParent(e);
    dwellMove(node ? node.uid : null, t.x, t.y);
    updateMarks(t.x, t.y);
  }, true);

  doc.addEventListener('mousedown', (e) => {
    document.dispatchEvent(new CustomEvent('fst-close-menus'));
    if (e.button !== 0) return;
    dwellCancel();
    if (S.tool === 'interact') return;
    if (editing) {
      if (editing.el.contains(e.target)) return;
      editing.finish(true);
    }
    const node = nodeFromEl(e.target);
    if (!node) return;
    e.preventDefault();
    select(node.uid);
    if (S.tool === 'text') {
      if (canEditText(node)) startTextEdit(node);
      return;
    }
    if (S.locked.has(node.uid)) return;
    drag = { kind: 'move', node, startScreen: { x: e.screenX, y: e.screenY }, startPt: pointFrom(e), started: false };
  }, true);

  // Links, buttons and forms must not act inside the editor.
  doc.addEventListener('click', (e) => {
    if (editing && editing.el.contains(e.target)) return;
    if (S.tool === 'interact') {
      // Test mode: the page behaves like it would for a visitor, except it cannot leave the editor.
      const a = e.target.closest && e.target.closest('a[href]');
      if (a) {
        const href = a.getAttribute('href') || '';
        if (!href.startsWith('#')) { e.preventDefault(); e.stopPropagation(); toast('Links to other pages work in Preview (the Play button).'); }
        else if (href === '#') e.preventDefault();
      }
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  }, true);
  doc.addEventListener('submit', (e) => e.preventDefault(), true);

  doc.addEventListener('dblclick', (e) => {
    if (S.tool === 'interact') return;
    const node = nodeFromEl(e.target);
    if (node && canEditText(node)) startTextEdit(node);
  }, true);

  doc.addEventListener('contextmenu', (e) => {
    if (S.tool === 'interact') return;
    e.preventDefault();
    dwellCancel();
    const node = nodeFromEl(e.target);
    if (!node) return;
    select(node.uid);
    const t = toParent(e);
    if (contextHandler) contextHandler(node, t.x, t.y);
  }, true);
}

// ---------- layout ----------

let layoutQueued = false;
let lastLayout = '';
function scheduleLayout() {
  if (layoutQueued) return;
  layoutQueued = true;
  requestAnimationFrame(() => { layoutQueued = false; layoutStage(); refreshOverlay(); });
}

// Sizes are floored and only written when they change. Rounding up used to make a scrollbar
// appear, which changed the available width, which changed the scale ... a flicker loop in fullscreen.
function layoutStage() {
  const availW = Math.max(160, viewport.clientWidth - 32);
  const availH = Math.max(160, viewport.clientHeight - 32);
  const w = S.device.width;
  scale = S.zoom === 'fit' ? Math.min(1, Math.floor((availW / w) * 1000) / 1000) : Number(S.zoom) || 1;
  const stageH = Math.max(200, Math.floor(availH / scale));
  const key = [w, stageH, scale, Math.floor(w * scale), Math.floor(stageH * scale)].join('|');
  if (key === lastLayout) return;
  lastLayout = key;
  stage.style.width = w + 'px';
  stage.style.height = stageH + 'px';
  stage.style.transform = `scale(${scale})`;
  stageOuter.style.width = Math.floor(w * scale) + 'px';
  stageOuter.style.height = Math.floor(stageH * scale) + 'px';
  hint.textContent = `${w}px wide \u00b7 ${Math.round(scale * 100)}%`;
}

function applyView() {
  area.classList.toggle('no-rulers', !S.rulers);
  syncHtmlEl(frame.contentDocument);
  layoutStage();
  refreshOverlay();
}

function pointFrom(e) {
  if (e.view === frame.contentWindow) return { x: e.clientX, y: e.clientY };
  const r = frame.getBoundingClientRect();
  const s = r.width / (frame.offsetWidth || 1) || 1;
  return { x: (e.clientX - r.left) / s, y: (e.clientY - r.top) / s };
}

// Pointer position in the main window's coordinates, whichever document the event came from.
function toParent(e) {
  if (e.view !== frame.contentWindow) return { x: e.clientX, y: e.clientY };
  const r = frame.getBoundingClientRect();
  const s = r.width / (frame.offsetWidth || 1) || 1;
  return { x: r.left + e.clientX * s, y: r.top + e.clientY * s };
}

// ---------- rendering ----------

function syncHtmlEl(doc) {
  if (!doc || !S.project) return;
  const h = doc.documentElement;
  const want = { ...(S.project.lang ? { lang: S.project.lang } : {}), ...S.project.htmlAttrs };
  const cls = String(want.class || '').trim();
  delete want.class;
  for (const a of [...h.attributes]) if (a.name !== 'class' && !(a.name in want)) h.removeAttribute(a.name);
  for (const [k, v] of Object.entries(want)) {
    try { if (h.getAttribute(k) !== v) h.setAttribute(k, v); } catch { /* invalid attribute name */ }
  }
  h.className = (cls + (S.outlines ? ' fst-outlines' : '')).trim();
}

function render() {
  if (!ready || editing || !S.project) return;
  const doc = frame.contentDocument;

  const headStyles = S.project.head.filter((n) => isTag(n, 'style')).map((n) => n.children.map((c) => c.text).join('')).join('\n');
  const css = stringifyCss(withStatePreview(S.project.sheet)) + '\n' + headStyles;
  if (css !== cache.css) {
    doc.getElementById('fst-user').textContent = css;
    cache.css = css;
  }

  const hiddenCss = S.hidden.size ? [...S.hidden].map((u) => `[data-nid="${u}"]`).join(',') + '{display:none!important}' : '';
  if (hiddenCss !== cache.ui) {
    doc.getElementById('fst-ui').textContent = EDITOR_CSS + hiddenCss;
    cache.ui = hiddenCss;
  }

  const html = renderCanvasBody(S.project.body);
  if (html !== cache.html) {
    doc.body.innerHTML = html;
    cache.html = html;
  }

  const base = doc.getElementById('fst-base');
  if (S.baseUrl) base.setAttribute('href', S.baseUrl); else base.removeAttribute('href');

  const b = doc.body;
  const want = canvasBodyAttrs(S.project.body);
  for (const a of [...b.attributes]) if (!(a.name in want)) b.removeAttribute(a.name);
  for (const [k, v] of Object.entries(want)) {
    try { if (b.getAttribute(k) !== v) b.setAttribute(k, v); } catch { /* invalid attribute name */ }
  }
  syncHtmlEl(doc);
  syncHeadLinks(doc);
  applyPseudoPreview(doc);
  applyView();
}

// Hover/focus/active rules also get a class version so the editor can show a state without the mouse.
const PSEUDO_RE = /:(hover|focus-visible|focus-within|focus|active)/;
function previewSelector(sel) {
  return sel.replace(/:hover/g, '.fst-hover').replace(/:focus-visible/g, '.fst-focus').replace(/:focus-within/g, '.fst-focus').replace(/:focus/g, '.fst-focus').replace(/:active/g, '.fst-active');
}
function withStatePreview(items) {
  return items.map((it) => {
    if (it.type === 'rule' && PSEUDO_RE.test(it.selector)) return { ...it, selector: `${it.selector}, ${previewSelector(it.selector)}` };
    if (it.type === 'at') return { ...it, rules: withStatePreview(it.rules) };
    return it;
  });
}

function applyPseudoPreview(doc) {
  if (!doc || !S.project) return;
  doc.querySelectorAll('.fst-hover,.fst-focus,.fst-active').forEach((e) => e.classList.remove('fst-hover', 'fst-focus', 'fst-active'));
  const cls = { ':hover': 'fst-hover', ':focus': 'fst-focus', ':active': 'fst-active' }[S.pseudo];
  const el = cls && elFor(S.selected);
  if (el) el.classList.add(cls);
}

// External stylesheets linked in <head> (Google Fonts, CDN CSS, other files) so the canvas looks like the real page.
function syncHeadLinks(doc) {
  const hrefs = S.project.head
    .filter((n) => isTag(n, 'link') && String(n.attrs.rel).toLowerCase() === 'stylesheet' && n.attrs.href && n.attrs.href !== S.project.cssFile)
    .map((n) => n.attrs.href);
  const key = hrefs.join('|');
  if (key === cache.links) return;
  cache.links = key;
  doc.head.querySelectorAll('link[data-fst-ext]').forEach((x) => x.remove());
  const anchor = doc.getElementById('fst-user');
  for (const href of hrefs) {
    const l = doc.createElement('link');
    l.rel = 'stylesheet';
    l.href = href;
    l.setAttribute('data-fst-ext', '');
    doc.head.insertBefore(l, anchor);
  }
}

export function replayAnimation(uid) {
  const el = elFor(uid);
  if (!el) return;
  clearScrub(uid);
  el.style.animation = 'none';
  void el.offsetWidth;
  el.style.removeProperty('animation');
}
export function scrubAnimation(uid, pct, durMs) {
  const el = elFor(uid);
  if (!el) return;
  el.style.animationPlayState = 'paused';
  el.style.animationDelay = `-${(pct / 100) * durMs}ms`;
}
export function clearScrub(uid) {
  const el = elFor(uid);
  if (!el) return;
  el.style.removeProperty('animation-play-state');
  el.style.removeProperty('animation-delay');
}

function placeBox(box, el) {
  if (!el || !el.isConnected) { box.style.display = 'none'; return null; }
  const r = el.getBoundingClientRect();
  if (!r.width && !r.height) { box.style.display = 'none'; return null; }
  box.style.display = 'block';
  box.style.left = r.left + 'px';
  box.style.top = r.top + 'px';
  box.style.width = r.width + 'px';
  box.style.height = r.height + 'px';
  return r;
}

function label(el, r) {
  const cls = getClasses({ attrs: { class: el.getAttribute('class') || '' } }).slice(0, 2).join('.');
  return el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (cls ? '.' + cls : '') + `  \u00b7  ${Math.round(r.width)} \u00d7 ${Math.round(r.height)}`;
}

const QUICK = [
  ['parent', 'pointer', 'Select the parent element'], ['moveUp', 'arrowup', 'Move up in the page (Alt+Up)'], ['moveDown', 'arrowdown', 'Move down in the page (Alt+Down)'], 'sep',
  ['duplicate', 'copy', 'Duplicate (Ctrl+D)'], ['wrap', 'wrap', 'Wrap in a container (Ctrl+G)'], ['edit', 'type', 'Edit the text'], 'sep', ['delete', 'trash', 'Delete (Del)']
];
let quickBuilt = false;
function buildQuick() {
  quickBuilt = true;
  const bar = $('quickBar');
  for (const q of QUICK) {
    if (q === 'sep') { const d = document.createElement('span'); d.className = 'qsep'; bar.appendChild(d); continue; }
    const b = document.createElement('button');
    b.title = q[2];
    b.dataset.q = q[0];
    if (q[0] === 'delete') b.className = 'danger';
    b.innerHTML = icon(q[1], 15);
    b.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
    b.addEventListener('click', () => {
      if (q[0] === 'edit') { const n = selectedNode(); if (n && canEditText(n)) startTextEdit(n); else toast('This element has no plain text to edit here. Use the Properties panel.'); }
      else document.dispatchEvent(new CustomEvent('fst-action', { detail: q[0] }));
    });
    bar.appendChild(b);
  }
}

function placeQuickBar(r, isBody) {
  const bar = $('quickBar');
  if (!quickBuilt) buildQuick();
  const node = selectedNode();
  const hide = !r || isBody || editing || drag || S.tool === 'interact' || !node;
  bar.style.display = hide ? 'none' : 'flex';
  if (hide) return;
  const bw = bar.offsetWidth || 230;
  const left = Math.max(0, Math.min(r.right - bw, frame.offsetWidth - bw - 4));
  const above = r.top - 66;
  bar.style.left = left + 'px';
  bar.style.top = (above >= 0 ? above : Math.min(frame.offsetHeight - 36, r.bottom + 8)) + 'px';
  const q = (n) => bar.querySelector(`[data-q="${n}"]`);
  q('edit').style.display = canEditText(node) ? '' : 'none';
}

export function refreshOverlay() {
  if (!ready || !S.project) return;
  const selEl = elFor(S.selected);
  const r = placeBox(selBox, selEl);
  if (r) {
    selLabel.textContent = label(selEl, r);
    selLabel.classList.toggle('below', r.top < 26);
    selBox.classList.toggle('nohandles', selEl === frame.contentDocument.body || !!editing || S.locked.has(S.selected));
  }
  placeQuickBar(r, selEl === frame.contentDocument.body);
  const hovEl = S.hover != null && S.hover !== S.selected && !drag ? elFor(S.hover) : null;
  const hr = placeBox(hoverBox, hovEl);
  if (hr) {
    hoverLabel.style.display = 'block';
    hoverLabel.textContent = label(hovEl, hr);
    hoverLabel.style.left = Math.max(0, hr.left) + 'px';
    hoverLabel.style.top = (hr.top < 24 ? hr.bottom + 2 : hr.top - 22) + 'px';
  } else {
    hoverLabel.style.display = 'none';
  }
  drawRulers();
  renderGuides();
}

function revealSelected() {
  const el = elFor(S.selected);
  if (el && !editing) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

// ---------- rulers and guides ----------

const NICE = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
const niceStep = (n) => NICE.find((s) => s >= n) || 10000;

function paintRuler(cv, horizontal, origin, scroll) {
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth;
  const h = cv.clientHeight;
  if (!w || !h) return;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
  }
  const css = getComputedStyle(document.documentElement);
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const len = horizontal ? w : h;
  const thick = horizontal ? h : w;
  const major = niceStep(80 / scale);
  const minor = major / 5 * scale >= 5 ? major / 5 : major;
  const start = scroll + (0 - origin) / scale;
  const end = scroll + (len - origin) / scale;
  ctx.strokeStyle = css.getPropertyValue('--ruler-tick').trim();
  ctx.fillStyle = css.getPropertyValue('--ruler-fg').trim();
  ctx.font = '10px ' + css.getPropertyValue('--mono').trim();
  ctx.lineWidth = 1;
  for (let v = Math.floor(start / minor) * minor; v <= end; v += minor) {
    const pos = Math.round(origin + (v - scroll) * scale) + 0.5;
    const isMajor = Math.abs(v / major - Math.round(v / major)) < 1e-6;
    const tl = isMajor ? thick : thick * 0.35;
    ctx.beginPath();
    if (horizontal) { ctx.moveTo(pos, thick); ctx.lineTo(pos, thick - tl); } else { ctx.moveTo(thick, pos); ctx.lineTo(thick - tl, pos); }
    ctx.stroke();
    if (isMajor) {
      const text = String(Math.round(v));
      if (horizontal) ctx.fillText(text, pos + 3, 10);
      else {
        ctx.save();
        ctx.translate(9, pos + ctx.measureText(text).width + 3);
        ctx.rotate(-Math.PI / 2);
        ctx.fillText(text, 0, 0);
        ctx.restore();
      }
    }
  }
}

function drawRulers() {
  if (!S.rulers || !ready) return;
  const vp = viewport.getBoundingClientRect();
  const so = stageOuter.getBoundingClientRect();
  const win = frame.contentWindow;
  paintRuler(rulerTop, true, so.left - vp.left, win.scrollX);
  paintRuler(rulerLeft, false, so.top - vp.top, win.scrollY);
}

function updateMarks(x, y) {
  if (!S.rulers) return;
  const a = area.getBoundingClientRect();
  markTop.classList.add('on');
  markLeft.classList.add('on');
  markTop.style.left = Math.round(x - a.left) + 'px';
  markLeft.style.top = Math.round(y - a.top) + 'px';
}

function renderGuides() {
  guideLayer.textContent = '';
  if (!S.rulers || !ready) return;
  const vp = viewport.getBoundingClientRect();
  const so = stageOuter.getBoundingClientRect();
  const win = frame.contentWindow;
  for (const g of S.guides) {
    const el = document.createElement('div');
    el.className = 'guide ' + g.axis;
    el.title = 'Drag to move. Drag back onto the ruler to remove.';
    if (g.axis === 'x') el.style.left = Math.round(so.left - vp.left + (g.pos - win.scrollX) * scale) + 'px';
    else el.style.top = Math.round(so.top - vp.top + (g.pos - win.scrollY) * scale) + 'px';
    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      drag = { kind: 'guide', axis: g.axis, guide: g, started: true, startScreen: { x: e.screenX, y: e.screenY } };
      document.body.classList.add('dragging');
    });
    guideLayer.appendChild(el);
  }
}

function beginGuide(e, axis) {
  if (e.button !== 0) return;
  e.preventDefault();
  dwellCancel();
  drag = { kind: 'guide', axis, guide: null, started: true, startScreen: { x: e.screenX, y: e.screenY } };
  document.body.classList.add('dragging');
}

// Distance an edge must move to land on a nearby guide (0 when none is close).
function snapDelta(edge, axis) {
  const win = frame.contentWindow;
  const off = axis === 'x' ? win.scrollX : win.scrollY;
  for (const g of S.guides) {
    if (g.axis !== axis) continue;
    const gv = g.pos - off;
    if (Math.abs(edge - gv) <= SNAP_PX / scale) return gv - edge;
  }
  return 0;
}

// ---------- helpers ----------

function nodeFromEl(el) {
  if (!el || !S.project) return null;
  const host = el.closest ? el.closest('[data-nid]') : null;
  const uid = host ? Number(host.getAttribute('data-nid')) : S.project.body.uid;
  return findByUid(S.project.body, uid);
}

// Inline items (and flex-row children) are ordered left/right only when a neighbour sits on the
// same line; an item alone on its line is ordered top/bottom like a block.
function isHorizontal(el) {
  const win = frame.contentWindow;
  const parent = el.parentElement;
  if (!parent) return false;
  const cs = win.getComputedStyle(el);
  const pcs = win.getComputedStyle(parent);
  const flow = cs.display.startsWith('inline') || (pcs.display.includes('flex') && pcs.flexDirection.startsWith('row'));
  if (!flow) return false;
  const r = el.getBoundingClientRect();
  return [...parent.children].some((sib) => {
    if (sib === el || !sib.hasAttribute('data-nid')) return false;
    const q = sib.getBoundingClientRect();
    return q.top < r.bottom - 1 && q.bottom > r.top + 1;
  });
}

// ---------- add from palette ----------

export function addTemplate(template) {
  addTemplateNear(template, S.selected != null ? findByUid(S.project.body, S.selected) : null);
}

export function beginPaletteDrag(e, template) {
  if (e.button !== 0) return;
  dwellCancel();
  drag = { kind: 'new', template, node: template.make(), startScreen: { x: e.screenX, y: e.screenY }, started: false };
}

// ---------- pointer handling (move, resize, guides, drop) ----------

function onPointerMove(e) {
  if (!drag) return;
  if (!drag.started) {
    if (Math.hypot(e.screenX - drag.startScreen.x, e.screenY - drag.startScreen.y) < 4) return;
    if (!startDrag()) { drag = null; document.body.classList.remove('dragging'); return; }
  }
  const p = pointFrom(e);
  const t = toParent(e);
  updateMarks(t.x, t.y);
  if (drag.kind === 'guide') doGuide(p);
  else if (drag.kind === 'resize') doResize(p);
  else if (drag.kind === 'move' && drag.free) doFree(p);
  else updateDrop(p);
}

function startDrag() {
  drag.started = true;
  document.body.classList.add('dragging');
  if (drag.kind === 'move') {
    if (drag.node.tag.toLowerCase() === 'body') return false;
    drag.free = S.tool === 'free';
  }
  if (drag.kind === 'resize' || (drag.kind === 'move' && drag.free)) {
    const el = elFor(drag.node.uid);
    if (!el) return false;
    const cs = frame.contentWindow.getComputedStyle(el);
    const r = el.getBoundingClientRect();
    drag.rect = r;
    drag.pos = cs.position;
    drag.baseLeft = parseFloat(cs.left) || 0;
    drag.baseTop = parseFloat(cs.top) || 0;
    drag.baseW = cs.boxSizing === 'border-box' ? r.width : parseFloat(cs.width) || r.width;
    drag.baseH = cs.boxSizing === 'border-box' ? r.height : parseFloat(cs.height) || r.height;
  }
  return true;
}

function doGuide(p) {
  const win = frame.contentWindow;
  const pos = Math.round(drag.axis === 'x' ? p.x + win.scrollX : p.y + win.scrollY);
  if (!drag.guide) { drag.guide = { axis: drag.axis, pos }; S.guides.push(drag.guide); }
  drag.guide.pos = pos;
  renderGuides();
}

function doFree(p) {
  let dx = p.x - drag.startPt.x;
  let dy = p.y - drag.startPt.y;
  dx += snapDelta(drag.rect.left + dx, 'x') || snapDelta(drag.rect.right + dx, 'x');
  dy += snapDelta(drag.rect.top + dy, 'y') || snapDelta(drag.rect.bottom + dy, 'y');
  const decls = {
    left: Math.round(drag.baseLeft + dx) + 'px',
    top: Math.round(drag.baseTop + dy) + 'px'
  };
  if (drag.pos === 'static') decls.position = 'relative';
  applyStyle(drag.node, decls, 'free:' + drag.node.uid);
}

function doResize(p) {
  const decls = {};
  let dx = p.x - drag.startPt.x;
  let dy = p.y - drag.startPt.y;
  if (drag.dir.includes('e')) {
    dx += snapDelta(drag.rect.right + dx, 'x');
    decls.width = Math.max(0, Math.round(drag.baseW + dx)) + 'px';
  }
  if (drag.dir.includes('s')) {
    dy += snapDelta(drag.rect.bottom + dy, 'y');
    decls.height = Math.max(0, Math.round(drag.baseH + dy)) + 'px';
  }
  applyStyle(drag.node, decls, 'resize:' + drag.node.uid);
}

function computeDrop(hit, p) {
  const node = nodeFromEl(hit);
  if (!node) return null;
  if (drag.kind === 'move' && isAncestorOrSelf(drag.node, node)) return null;
  const el = elFor(node.uid);
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  let pos;
  let horiz = false;
  if (node.tag.toLowerCase() === 'body') pos = 'inside';
  else {
    horiz = isHorizontal(el);
    const frac = horiz ? (p.x - rect.left) / (rect.width || 1) : (p.y - rect.top) / (rect.height || 1);
    if (BLOCK_HOLDERS.has(node.tag.toLowerCase())) pos = frac < 0.25 ? 'before' : frac > 0.75 ? 'after' : 'inside';
    else pos = frac < 0.5 ? 'before' : 'after';
  }
  const res = resolveDrop(node, pos, drag.node);
  return { node, pos, rect, horiz, res };
}

function updateDrop(p) {
  const doc = frame.contentDocument;
  const inside = p.x >= 0 && p.y >= 0 && p.x <= frame.offsetWidth && p.y <= frame.offsetHeight;
  const hit = inside ? doc.elementFromPoint(p.x, p.y) : null;
  drag.drop = hit ? computeDrop(hit, p) : null;
  showDrop(drag.drop);
}

function showDrop(d) {
  const label = document.getElementById('dropLabel');
  if (!d) { dropBox.style.display = 'none'; label.style.display = 'none'; return; }
  const r = d.rect;
  const bad = !d.res.ok;
  dropBox.className = 'box drop ' + d.pos + (bad ? ' invalid' : '');
  dropBox.style.display = 'block';
  if (d.pos === 'inside') {
    Object.assign(dropBox.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
  } else if (d.horiz) {
    Object.assign(dropBox.style, {
      left: (d.pos === 'before' ? r.left - 1 : r.right - 2) + 'px', top: r.top + 'px', width: '3px', height: r.height + 'px'
    });
  } else {
    Object.assign(dropBox.style, {
      left: r.left + 'px', top: (d.pos === 'before' ? r.top - 1 : r.bottom - 2) + 'px', width: r.width + 'px', height: '3px'
    });
  }
  const message = bad ? d.res.reason : (d.res.notes && d.res.notes[0]) || '';
  label.style.display = message ? 'block' : 'none';
  label.className = 'chip drop ' + (bad ? 'bad' : 'note');
  label.textContent = message;
  label.style.left = Math.max(0, r.left) + 'px';
  label.style.top = Math.max(0, (d.pos === 'before' ? r.top : r.bottom) + 6) + 'px';
}

function applyDrop(d, drop) {
  const res = drop.res;
  if (!res.ok) { toast(res.reason, 4500); return; }
  if (d.kind === 'move') { moveResolved(d.node, res); return; }
  commit(() => insertNew(d.template, d.node, res));
  reportNotes(res);
}

function onPointerUp() {
  if (!drag) return;
  const d = drag;
  drag = null;
  document.body.classList.remove('dragging');
  showDrop(null);
  if (d.kind === 'guide') {
    if (d.guide && d.guide.pos <= 0) S.guides.splice(S.guides.indexOf(d.guide), 1);
    renderGuides();
    return;
  }
  if (!d.started) {
    if (d.kind === 'new') addTemplate(d.template);
    return;
  }
  if ((d.kind === 'move' && !d.free && d.drop) || (d.kind === 'new' && d.drop)) applyDrop(d, d.drop);
  refreshOverlay();
}

// ---------- inline text editing (double-click, or the Text tool) ----------

export function canEditText(node) {
  const t = node.tag.toLowerCase();
  return node.type === 'element' && t !== 'body' && t !== 'svg' && !VOID.has(t) && !RAW_TEXT.has(t) &&
    node.children.every((c) => c.type === 'text');
}

function startTextEdit(node) {
  const el = elFor(node.uid);
  if (!el || editing) return;
  const doc = frame.contentDocument;
  el.setAttribute('contenteditable', 'plaintext-only');
  el.focus();
  doc.getSelection().selectAllChildren(el);

  const onBlur = () => finish(true);
  const onKey = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    e.stopPropagation();
  };
  function finish(save) {
    if (!editing) return;
    editing = null;
    el.removeEventListener('blur', onBlur);
    el.removeEventListener('keydown', onKey);
    el.removeAttribute('contenteditable');
    const value = el.textContent;
    if (save) {
      commit(() => {
        const live = findByUid(S.project.body, node.uid);
        if (live) live.children = value === '' ? [] : [createText(escapeText(value))];
      });
    }
    cache.html = null;
    render();
  }
  editing = { node, el, finish };
  el.addEventListener('blur', onBlur);
  el.addEventListener('keydown', onKey);
  refreshOverlay();
}

export function stopEditing() { if (editing) editing.finish(true); }
export function isEditing() { return !!editing; }
export function getFrameDoc() { return ready ? frame.contentDocument : null; }
export function redrawRulers() { drawRulers(); }
