// Single source of truth for the editor. Every change goes through commit(),
// which records an undo snapshot and tells the panels to refresh.
import { findByUid, syncUidCounter } from '../core/tree.js';

export const S = {
  project: null,
  selected: null,      // uid of selected node
  hover: null,         // uid of hovered node
  device: { width: 1280 },
  zoom: 'fit',         // 'fit' or a number like 1, 0.5
  freeMove: false,
  tool: 'select',      // 'select' | 'text'
  outlines: false,
  rulers: true,
  guides: [],          // editor-only: { axis: 'x' | 'y', pos } in page pixels
  hidden: new Set(),   // editor-only: uids hidden in the canvas (not in the output)
  locked: new Set(),   // editor-only: uids that cannot be dragged or resized
  clipboard: null,     // copied element (JSON string)
  filePath: null,
  baseUrl: '',
  dirty: false,
  media: null,         // null = base (desktop) styles, otherwise e.g. '(max-width: 640px)'
  pseudo: '',          // '' | ':hover' | ':focus' | ':active'  (which state is being edited)
  breakpoints: [{ label: 'Tablet', max: 1024, preview: 768 }, { label: 'Mobile', max: 640, preview: 375 }]
};

const subs = new Set();
export function subscribe(fn) { subs.add(fn); return () => subs.delete(fn); }
export function emit(kind, info = {}) { subs.forEach((fn) => fn(kind, info)); }

const MAX_HISTORY = 100;
let past = [];
let future = [];
let lastKey = null;
let lastTime = 0;

export function setProject(project, { filePath = null, baseUrl = '' } = {}) {
  S.project = project;
  S.selected = null;
  S.hover = null;
  S.filePath = filePath;
  S.baseUrl = baseUrl;
  S.dirty = false;
  S.guides = [];
  S.media = null;
  S.pseudo = '';
  S.device.width = 1280;
  S.hidden = new Set();
  S.locked = new Set();
  past = [];
  future = [];
  lastKey = null;
  syncUidCounter(project.body);
  emit('change', { source: 'file' });
}

export function selectedNode() {
  return S.selected == null ? null : findByUid(S.project.body, S.selected);
}

export function select(uid) {
  if (S.selected === uid) return;
  S.selected = uid;
  emit('select');
}

export function setHover(uid) {
  if (S.hover === uid) return;
  S.hover = uid;
  emit('hover');
}

// Run a mutation. `coalesce` merges rapid repeated edits (dragging, typing) into one undo step.
export function commit(fn, { coalesce = null, source = 'ui' } = {}) {
  const before = JSON.stringify(S.project);
  fn();
  if (JSON.stringify(S.project) === before) return false;
  const now = Date.now();
  if (!(coalesce && coalesce === lastKey && now - lastTime < 1000)) {
    past.push(before);
    if (past.length > MAX_HISTORY) past.shift();
  }
  lastKey = coalesce;
  lastTime = now;
  future = [];
  S.dirty = true;
  if (S.selected != null && !findByUid(S.project.body, S.selected)) S.selected = null;
  emit('change', { source });
  return true;
}

function restore(json) {
  S.project = JSON.parse(json);
  syncUidCounter(S.project.body);
  if (S.selected != null && !findByUid(S.project.body, S.selected)) S.selected = null;
  S.dirty = true;
  lastKey = null;
  emit('change', { source: 'history' });
}

export function undo() {
  if (!past.length) return;
  future.push(JSON.stringify(S.project));
  restore(past.pop());
}

export function redo() {
  if (!future.length) return;
  past.push(JSON.stringify(S.project));
  restore(future.pop());
}

export const canUndo = () => past.length > 0;
export const canRedo = () => future.length > 0;
export function markSaved() { S.dirty = false; emit('saved'); }
