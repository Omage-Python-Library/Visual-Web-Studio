// Edits go into CSS classes, never inline styles. If an element has no class yet,
// a unique one (div-1, section-2 ...) is created the first time you change something.
import { S, commit } from './state.js';
import { getClasses, setClasses, findByUid } from '../core/tree.js';
import { setDecl, uniqueClassName, findRule } from '../core/styles.js';

const chosen = new Map(); // uid -> selector the user picked in the "Editing" dropdown

export function setChosenTarget(uid, selector) {
  if (selector) chosen.set(uid, selector); else chosen.delete(uid);
}

// Selector currently receiving edits for this node, or null if a class would be created.
export function currentSelector(node) {
  const classes = getClasses(node);
  const pick = chosen.get(node.uid);
  if (pick) {
    if (pick === node.tag.toLowerCase() && node.tag === 'body') return pick;
    if (pick.startsWith('.') && classes.includes(pick.slice(1))) return pick;
    if (pick.startsWith('#') && node.attrs.id && pick === '#' + node.attrs.id) return pick;
  }
  if (node.tag.toLowerCase() === 'body') return 'body';
  if (classes.length) return '.' + classes[0];
  return null;
}

// Must be called inside commit().
export function ensureSelector(node) {
  const cur = currentSelector(node);
  if (cur) return cur;
  const cls = uniqueClassName(S.project, node.tag);
  setClasses(node, [...getClasses(node), cls]);
  chosen.set(node.uid, '.' + cls);
  return '.' + cls;
}

// Set several CSS properties on the node's target rule ('' removes a property).
// opts.media / opts.pseudo override the editor's current breakpoint and state.
export function applyStyle(node, decls, key = null, opts = {}) {
  const media = 'media' in opts ? opts.media : S.media;
  const pseudo = 'pseudo' in opts ? opts.pseudo : S.pseudo;
  commit(() => {
    const live = findByUid(S.project.body, node.uid) || node;
    const sel = ensureSelector(live) + (pseudo || '');
    for (const [prop, value] of Object.entries(decls)) setDecl(S.project.sheet, sel, prop, value, media);
  }, { coalesce: key });
}

// Give the node its own new class so edits stop affecting other elements.
export function makeUniqueTarget(node) {
  commit(() => {
    const live = findByUid(S.project.body, node.uid) || node;
    const cls = uniqueClassName(S.project, node.tag);
    setClasses(live, [...getClasses(live), cls]);
    chosen.set(live.uid, '.' + cls);
  });
}

export function declaredValue(node, prop, opts = {}) {
  const media = 'media' in opts ? opts.media : S.media;
  const pseudo = 'pseudo' in opts ? opts.pseudo : S.pseudo;
  const base = currentSelector(node);
  if (!base) return undefined;
  const rule = findRule(S.project.sheet, base + (pseudo || ''), media);
  if (!rule) return undefined;
  for (let i = rule.decls.length - 1; i >= 0; i--) if (rule.decls[i].prop === prop) return rule.decls[i].value;
  return undefined;
}
