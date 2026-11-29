// Element-level actions shared by menus, toolbar, shortcuts, layers and the context menu.
import { S, commit, select, selectedNode, emit } from './state.js';
import {
  findByUid, findParent, removeNode, insertChild, cloneDeep, createElement, nodeAtPath, pathOf, isTag
} from '../core/tree.js';
import { stringifyCss } from '../core/cssGen.js';
import { currentSelector } from './styleops.js';
import { findRule } from '../core/styles.js';
import { toast } from './util.js';
import { checkPlacement } from '../core/rules.js';
import { moveResolved } from './placement.js';

const isBody = (n) => !n || n.tag.toLowerCase() === 'body';

export function duplicateSelected() {
  const node = selectedNode();
  if (isBody(node)) return;
  commit(() => {
    const live = findByUid(S.project.body, node.uid);
    const info = findParent(S.project.body, live);
    if (!info) return;
    const copy = cloneDeep(live);
    insertChild(info.parent, copy, info.index + 1);
    S.selected = copy.uid;
  });
}

export function deleteSelected() {
  const node = selectedNode();
  if (isBody(node)) return;
  commit(() => {
    const live = findByUid(S.project.body, node.uid);
    const info = findParent(S.project.body, live);
    if (!info) return;
    removeNode(S.project.body, live);
    const next = info.parent.children[info.index] || info.parent.children[info.index - 1] || info.parent;
    S.selected = next.uid;
  });
}

export function wrapSelected() {
  const node = selectedNode();
  if (isBody(node)) return;
  commit(() => {
    const live = findByUid(S.project.body, node.uid);
    const info = findParent(S.project.body, live);
    if (!info) return;
    const wrapper = createElement('div', {}, [live]);
    info.parent.children.splice(info.index, 1, wrapper);
    S.selected = wrapper.uid;
  });
}

export function selectParent() {
  const node = selectedNode();
  if (isBody(node)) return;
  const info = findParent(S.project.body, node);
  if (info && info.parent.type === 'element') select(info.parent.uid);
}

export function copySelected() {
  const node = selectedNode();
  if (isBody(node)) return false;
  S.clipboard = JSON.stringify(node);
  toast('Element copied');
  return true;
}

export function cutSelected() {
  if (copySelected()) deleteSelected();
}

export function pasteElement() {
  if (!S.clipboard) return;
  commit(() => {
    const copy = cloneDeep(JSON.parse(S.clipboard));
    const sel = selectedNode() || S.project.body;
    let parent = S.project.body;
    let index = parent.children.length;
    if (!isBody(sel)) {
      const info = findParent(S.project.body, sel);
      if (info) { parent = info.parent; index = info.index + 1; }
    }
    insertChild(parent, copy, index);
    S.selected = copy.uid;
  });
}

export function toggleHidden(uid) {
  if (S.hidden.has(uid)) S.hidden.delete(uid); else S.hidden.add(uid);
  emit('change', { source: 'editor' });
}

export function toggleLocked(uid) {
  if (S.locked.has(uid)) S.locked.delete(uid); else S.locked.add(uid);
  emit('change', { source: 'editor' });
}

// CSS of the selected element's target rule (plus any media-query versions).
export function cssOfNode(node) {
  const sel = currentSelector(node);
  if (!sel) return '';
  const items = [];
  const base = findRule(S.project.sheet, sel);
  if (base) items.push(base);
  for (const it of S.project.sheet) {
    if (it.type === 'at') {
      const rules = it.rules.filter((r) => r.type === 'rule' && r.selector === sel);
      if (rules.length) items.push({ ...it, rules });
    }
  }
  return stringifyCss(items, { optimize: true });
}

export async function copyCssOfSelected() {
  const node = selectedNode();
  if (!node) return;
  const css = cssOfNode(node);
  if (!css) { toast('This element has no CSS yet'); return; }
  await window.fstApi.copyText(css);
  toast('CSS copied');
}

// Move the selected element one step earlier (-1) or later (+1) among its siblings, respecting the HTML rules.
export function moveSibling(dir) {
  const node = selectedNode();
  if (isBody(node)) return;
  const info = findParent(S.project.body, node);
  if (!info) return;
  const sibs = info.parent.children;
  let i = info.index + dir;
  while (i >= 0 && i < sibs.length && sibs[i].type !== 'element') i += dir;
  if (i < 0 || i >= sibs.length) { toast(`Already ${dir < 0 ? 'first' : 'last'} inside its container.`); return; }
  const index = dir < 0 ? i : i + 1;
  const res = checkPlacement(info.parent, index, node);
  if (!res.ok) { toast(res.reason, 4500); return; }
  if (res.index === info.index || res.index === info.index + 1) { toast(res.notes[0] || 'It cannot move further here.', 4500); return; }
  moveResolved(node, res);
}
