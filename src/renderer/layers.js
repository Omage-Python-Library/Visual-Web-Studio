// Layers panel: document tree with select, hover, collapse, hide, lock, duplicate, delete, drag to reorder.
import { S, subscribe, select, setHover, commit } from './state.js';
import { findParent, moveNode, isAncestorOrSelf, getClasses, findByUid, BLOCK_HOLDERS } from '../core/tree.js';
import { icon } from './icons.js';
import { h, decodeText, mainPoint } from './util.js';
import { dwellMove, dwellCancel } from './infocard.js';
import { duplicateSelected, deleteSelected, toggleHidden, toggleLocked } from './actions.js';
import { resolveDrop, moveResolved } from './placement.js';
import { toast } from './util.js';

const tree = document.getElementById('layerTree');
const collapsed = new Set();
let headOpen = false;
let dragUid = null;

const TEXT_TAGS = new Set('h1 h2 h3 h4 h5 h6 p span a label li blockquote figcaption strong em b i small code pre button'.split(' '));
function kindIcon(tag) {
  const t = tag.toLowerCase();
  if (t === 'img' || t === 'svg' || t === 'video' || t === 'picture') return 'image';
  if (t === 'input' || t === 'textarea' || t === 'select') return 'input';
  if (t === 'form') return 'form';
  if (t === 'ul' || t === 'ol') return 'list';
  if (t === 'table') return 'table';
  if (t === 'nav') return 'nav';
  if (TEXT_TAGS.has(t)) return 'type';
  return 'square';
}

function snippet(node) {
  const txt = decodeText(node.children.filter((c) => c.type === 'text').map((c) => c.text).join(' ')).replace(/\s+/g, ' ').trim();
  return txt.length > 16 ? txt.slice(0, 16) + '\u2026' : txt;
}

function labelFor(node) {
  const cls = getClasses(node);
  const span = h('span', { class: 'name' });
  span.appendChild(document.createTextNode(node.tag + (node.attrs.id ? '#' + node.attrs.id : '') + (cls.length ? '.' + cls[0] : '')));
  const s = snippet(node);
  if (s) span.appendChild(h('em', { text: ' ' + s }));
  return span;
}

function actionBtn(name, title, onClick, active = false) {
  const b = h('button', { title, class: active ? 'active' : '' });
  b.innerHTML = icon(name, 14);
  b.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
  b.addEventListener('mousedown', (e) => e.stopPropagation());
  return b;
}

function buildRow(node, depth, isBody = false) {
  const kids = node.children.filter((c) => c.type === 'element');
  const row = h('div', { class: 'lrow' + (S.selected === node.uid ? ' sel' : '') + (S.hidden.has(node.uid) ? ' dim' : ''), role: 'treeitem', 'data-uid': String(node.uid) });
  row.style.paddingLeft = 6 + depth * 14 + 'px';

  const twist = h('span', { class: 'twist' });
  if (kids.length) {
    twist.innerHTML = icon(collapsed.has(node.uid) ? 'chevr' : 'chevd', 12);
    twist.addEventListener('click', (e) => {
      e.stopPropagation();
      if (collapsed.has(node.uid)) collapsed.delete(node.uid); else collapsed.add(node.uid);
      renderLayers();
    });
  }
  const kind = h('span', { class: 'kind' });
  kind.innerHTML = icon(isBody ? 'layout' : kindIcon(node.tag), 15);
  row.append(twist, kind, labelFor(node));

  const acts = h('span', { class: 'acts' });
  const hidden = S.hidden.has(node.uid);
  const locked = S.locked.has(node.uid);
  acts.appendChild(actionBtn(hidden ? 'eyeoff' : 'eye', hidden ? 'Show in editor' : 'Hide in editor (not in the output)', () => toggleHidden(node.uid), hidden));
  if (!isBody) {
    acts.appendChild(actionBtn(locked ? 'lock' : 'unlock', locked ? 'Unlock' : 'Lock (editor only)', () => toggleLocked(node.uid), locked));
    acts.appendChild(actionBtn('copy', 'Duplicate', () => { select(node.uid); duplicateSelected(); }));
    acts.appendChild(actionBtn('trash', 'Delete', () => { select(node.uid); deleteSelected(); }));
  }
  row.appendChild(acts);

  row.addEventListener('click', () => select(node.uid));
  row.addEventListener('mousemove', (e) => { const p = mainPoint(e); setHover(node.uid); dwellMove(node.uid, p.x, p.y); });
  row.addEventListener('mouseleave', () => { setHover(null); dwellCancel(); });
  row.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    select(node.uid);
    const p = mainPoint(e);
    document.dispatchEvent(new CustomEvent('fst-contextmenu', { detail: { x: p.x, y: p.y } }));
  });

  if (!isBody) {
    row.draggable = true;
    row.addEventListener('dragstart', (e) => {
      dragUid = node.uid;
      dwellCancel();
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', 'fst-layer');
    });
    row.addEventListener('dragend', () => { dragUid = null; clearDropMarks(); });
  }
  row.addEventListener('dragover', (e) => {
    if (dragUid == null) return;
    const pos = dropPosition(e, row, node, isBody);
    clearDropMarks();
    if (!pos) return;
    e.preventDefault();
    row.classList.add('drop-' + pos);
  });
  row.addEventListener('dragleave', () => row.classList.remove('drop-before', 'drop-after', 'drop-inside'));
  row.addEventListener('drop', (e) => {
    if (dragUid == null) return;
    const pos = dropPosition(e, row, node, isBody);
    clearDropMarks();
    if (!pos) return;
    e.preventDefault();
    performDrop(dragUid, node.uid, pos);
    dragUid = null;
  });
  return row;
}

function clearDropMarks() {
  tree.querySelectorAll('.drop-before,.drop-after,.drop-inside').forEach((r) => r.classList.remove('drop-before', 'drop-after', 'drop-inside'));
}

function dropPosition(e, row, node, isBody) {
  const dragged = findByUid(S.project.body, dragUid);
  if (!dragged || isAncestorOrSelf(dragged, node)) return null;
  let pos;
  if (isBody) pos = 'inside';
  else {
    const r = row.getBoundingClientRect();
    const frac = (e.clientY - r.top) / r.height;
    if (BLOCK_HOLDERS.has(node.tag.toLowerCase())) pos = frac < 0.25 ? 'before' : frac > 0.75 ? 'after' : 'inside';
    else pos = frac < 0.5 ? 'before' : 'after';
  }
  const res = resolveDrop(node, pos, dragged);
  row.title = res.ok ? '' : res.reason;
  return res.ok ? pos : null;
}

function performDrop(uid, targetUid, pos) {
  const node = findByUid(S.project.body, uid);
  const target = findByUid(S.project.body, targetUid);
  if (!node || !target) return;
  const res = resolveDrop(target, pos, node);
  if (!res.ok) { toast(res.reason, 4500); return; }
  moveResolved(node, res);
}

function addSubtree(node, depth, out) {
  for (const c of node.children) {
    if (c.type !== 'element') continue;
    out.push(buildRow(c, depth));
    if (!collapsed.has(c.uid)) addSubtree(c, depth + 1, out);
  }
}

function headItem(n, depth) {
  const row = h('div', { class: 'lrow head' });
  row.style.paddingLeft = 6 + depth * 14 + 'px';
  const kind = h('span', { class: 'kind' });
  kind.innerHTML = icon('info', 14);
  const detail = n.attrs.href || n.attrs.charset || n.attrs.name || n.attrs.src || '';
  row.append(h('span', { class: 'twist' }), kind, h('span', { class: 'name', text: `${n.tag}${detail ? ' ' + detail : ''}` }));
  return row;
}

export function renderLayers() {
  if (!S.project) return;
  const rows = [];
  const mk = (text, depth, kids) => {
    const row = h('div', { class: 'lrow head' });
    row.style.paddingLeft = 6 + depth * 14 + 'px';
    const tw = h('span', { class: 'twist' });
    if (kids) { tw.innerHTML = icon(headOpen ? 'chevd' : 'chevr', 12); row.style.cursor = 'pointer'; row.addEventListener('click', () => { headOpen = !headOpen; renderLayers(); }); }
    row.append(tw, h('span', { class: 'name', text: text }));
    return row;
  };
  rows.push(mk('<html>', 0, false));
  rows.push(mk('<head>', 1, true));
  if (headOpen) {
    rows.push(headItem({ tag: 'title', attrs: { name: S.project.title } }, 2));
    S.project.head.forEach((n) => { if (n.type === 'element') rows.push(headItem(n, 2)); });
  }
  rows.push(buildRow(S.project.body, 1, true));
  if (!collapsed.has(S.project.body.uid)) addSubtree(S.project.body, 2, rows);
  tree.replaceChildren(...rows);
}

export function initLayers() {
  subscribe((kind) => {
    if (kind === 'change') renderLayers();
    else if (kind === 'select') {
      renderLayers();
      const sel = tree.querySelector('.lrow.sel');
      if (sel) sel.scrollIntoView({ block: 'nearest' });
    }
  });
}
