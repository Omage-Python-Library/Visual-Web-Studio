// One place that decides where an element may go, so the canvas, Layers, palette and paste all agree.
import { S, commit } from './state.js';
import {
  findByUid, findParent, insertChild, moveNode, createElement, BLOCK_HOLDERS, isAncestorOrSelf
} from '../core/tree.js';
import { checkPlacement, canContain } from '../core/rules.js';
import { mergeCss } from '../core/styles.js';
import { toast } from './util.js';

// Where would `node` land if dropped before/after/inside `target`?
export function resolveDrop(target, pos, node) {
  let parent;
  let index;
  if (pos === 'inside') { parent = target; index = parent.children.length; }
  else {
    const info = findParent(S.project.body, target);
    if (!info) return { ok: false, reason: 'Cannot place it here.' };
    parent = info.parent;
    index = info.index + (pos === 'after' ? 1 : 0);
  }
  if (node && isAncestorOrSelf(node, parent)) return { ok: false, reason: 'An element cannot be placed inside itself.' };
  let res = checkPlacement(parent, index, node);
  if (!res.ok && res.wrapWith) {
    const wrapper = createElement(res.wrapWith);
    const r2 = checkPlacement(parent, index, wrapper);
    if (r2.ok) {
      res = { ...r2, wrapWith: res.wrapWith, notes: [`Wrapped in <${res.wrapWith}> because <${node.tag}> must be inside one.`, ...r2.notes] };
    }
  }
  return res;
}

// Best valid spot for a new element given the current selection: inside it, after it, or after an ancestor.
export function findSpotFor(node, sel) {
  const body = S.project.body;
  const tries = [];
  if (sel) {
    if (BLOCK_HOLDERS.has(sel.tag.toLowerCase())) tries.push([sel, 'inside']);
    let cur = sel;
    while (cur && cur !== body) { tries.push([cur, 'after']); const info = findParent(body, cur); cur = info && info.parent; }
  }
  tries.push([body, 'inside']);
  let first = null;
  for (const [target, pos] of tries) {
    const r = resolveDrop(target, pos, node);
    if (!first) first = r;
    if (r.ok) return r;
  }
  return first || { ok: false, reason: 'Nowhere to put it.' };
}

export function reportNotes(res) {
  if (res && res.notes && res.notes.length) toast(res.notes[0], 4200);
}

// Add a new element (with its CSS for components). Inside commit.
export function insertNew(template, node, res) {
  const target = res.wrapWith ? createElement(res.wrapWith, {}, [node]) : node;
  insertChild(res.parent, target, res.index);
  if (template && template.css) mergeCss(S.project.sheet, template.css);
  S.selected = node.uid;
}

export function addTemplateNear(template, sel) {
  const node = template.make();
  const res = findSpotFor(node, sel);
  if (!res.ok) { toast(res.reason, 4500); return false; }
  commit(() => insertNew(template, node, res));
  reportNotes(res);
  return true;
}

export function moveResolved(node, res) {
  let done = false;
  commit(() => {
    const live = findByUid(S.project.body, node.uid);
    if (!live || res.wrapWith) return;
    done = moveNode(S.project.body, live, res.parent, res.index);
    if (done) S.selected = live.uid;
  });
  if (done) reportNotes(res);
  return done;
}

export { canContain };
