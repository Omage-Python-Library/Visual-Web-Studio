// Document tree helpers. Nodes are plain JSON-friendly objects:
//   { uid, type: 'element', tag, attrs: {}, children: [], selfClosing? }
//   { uid, type: 'text' | 'comment', text }
// `uid` is runtime-only (used by the editor); it is never written to the HTML output.

let counter = 0;
export function nextUid() { return ++counter; }
export function syncUidCounter(node) {
  walk(node, (n) => { if (typeof n.uid === 'number' && n.uid > counter) counter = n.uid; });
}

export const VOID = new Set('area base br col embed hr img input link meta param source track wbr'.split(' '));
export const PRESERVE = new Set(['pre', 'textarea', 'script', 'style']);
export const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title']);
export const INLINE = new Set(
  'a abbr b bdi bdo br button cite code data dfn em i img input kbd label mark q s samp select small span strong sub sup svg textarea time u var wbr'.split(' ')
);
// Elements that may receive children when something is dropped "inside" them.
export const BLOCK_HOLDERS = new Set(
  'body div section article aside header footer nav main form fieldset figure li ul ol blockquote details td th'.split(' ')
);

export function createElement(tag, attrs = {}, children = []) {
  return { uid: nextUid(), type: 'element', tag, attrs: { ...attrs }, children };
}
export function createText(text) { return { uid: nextUid(), type: 'text', text }; }
export function createComment(text) { return { uid: nextUid(), type: 'comment', text }; }

export const isElement = (n) => !!n && n.type === 'element';
export const isTag = (n, tag) => isElement(n) && n.tag.toLowerCase() === tag;

export function walk(node, fn) {
  fn(node);
  if (node.children) for (const c of node.children) walk(c, fn);
}

export function findByUid(root, uid) {
  let found = null;
  walk(root, (n) => { if (!found && n.uid === uid) found = n; });
  return found;
}

export function findParent(root, target) {
  if (!root.children) return null;
  const i = root.children.indexOf(target);
  if (i >= 0) return { parent: root, index: i };
  for (const c of root.children) {
    const r = findParent(c, target);
    if (r) return r;
  }
  return null;
}

export function isAncestorOrSelf(ancestor, node) {
  if (ancestor === node) return true;
  return !!ancestor.children && ancestor.children.some((c) => isAncestorOrSelf(c, node));
}

export function pathOf(root, node) {
  const path = [];
  let cur = node;
  while (cur !== root) {
    const info = findParent(root, cur);
    if (!info) return null;
    path.unshift(info.index);
    cur = info.parent;
  }
  return path;
}

export function nodeAtPath(root, path) {
  let cur = root;
  for (const i of path) {
    cur = cur.children && cur.children[i];
    if (!cur) return null;
  }
  return cur;
}

export function insertChild(parent, node, index = parent.children.length) {
  parent.children.splice(index, 0, node);
}

export function removeNode(root, node) {
  const info = findParent(root, node);
  if (!info) return false;
  info.parent.children.splice(info.index, 1);
  return true;
}

export function moveNode(root, node, newParent, index) {
  if (isAncestorOrSelf(node, newParent)) return false;
  const info = findParent(root, node);
  if (!info) return false;
  info.parent.children.splice(info.index, 1);
  if (info.parent === newParent && info.index < index) index--;
  newParent.children.splice(index, 0, node);
  return true;
}

// Deep copy with fresh uids. `id` attributes are dropped so ids stay unique.
export function cloneDeep(node) {
  const copy = JSON.parse(JSON.stringify(node));
  walk(copy, (n) => {
    n.uid = nextUid();
    if (n.attrs) delete n.attrs.id;
  });
  return copy;
}

export function getClasses(node) {
  return ((node.attrs && node.attrs.class) || '').split(/\s+/).filter(Boolean);
}
export function setClasses(node, list) {
  const unique = [...new Set(list)];
  if (unique.length) node.attrs.class = unique.join(' ');
  else delete node.attrs.class;
}

// "Inline context": children flow like text, so whitespace between them matters
// and must be preserved exactly.
export function isInlineContext(node) {
  let inlineEls = 0;
  for (const c of node.children || []) {
    if (c.type === 'text' && c.text.trim() !== '') return true;
    if (c.type === 'element' && INLINE.has(c.tag.toLowerCase()) && ++inlineEls >= 2) return true;
  }
  return false;
}

export function collectClasses(root) {
  const set = new Set();
  walk(root, (n) => { if (n.type === 'element') getClasses(n).forEach((c) => set.add(c)); });
  return set;
}
