// Reading and editing declarations in the stylesheet model (array of items from cssParser).
import { splitTopLevel, parseCss } from './cssParser.js';
import { walk, getClasses, setClasses } from './tree.js';

const SIDES = ['top', 'right', 'bottom', 'left'];
const norm = (s) => s.replace(/\s+/g, '').toLowerCase();

export function findAtRule(items, media) {
  const key = norm('@media ' + media);
  return items.find((it) => it.type === 'at' && norm(it.prelude) === key) || null;
}

const maxWidthOf = (it) => {
  const m = /max-width\s*:\s*(\d+(?:\.\d+)?)/i.exec(it.prelude || '');
  return m ? parseFloat(m[1]) : null;
};

// Media rules live after the base rules; wider max-width first so narrower screens override.
function ruleList(items, media, create) {
  if (!media) return items;
  let at = findAtRule(items, media);
  if (!at && create) {
    at = { type: 'at', prelude: '@media ' + media, rules: [] };
    const w = maxWidthOf(at);
    let pos = items.length;
    if (w !== null) {
      for (let i = 0; i < items.length; i++) {
        const o = items[i];
        if (o.type === 'at') {
          const ow = maxWidthOf(o);
          if (ow !== null && ow < w) { pos = i; break; }
        }
      }
    }
    items.splice(pos, 0, at);
  }
  return at ? at.rules : null;
}

// New base rules go before the first @media so the media versions keep winning.
function insertRule(items, rule, media) {
  const list = ruleList(items, media, true);
  if (media) { list.push(rule); return; }
  const firstAt = items.findIndex((it) => it.type === 'at');
  if (firstAt < 0) items.push(rule); else items.splice(firstAt, 0, rule);
}

export function findRule(items, selector, media = null) {
  const list = ruleList(items, media, false);
  return (list && list.find((r) => r.type === 'rule' && r.selector === selector)) || null;
}

export function getDecl(rule, prop) {
  if (!rule) return undefined;
  for (let i = rule.decls.length - 1; i >= 0; i--) if (rule.decls[i].prop === prop) return rule.decls[i].value;
  return undefined;
}

function expandShorthand(rule, base) {
  const idx = rule.decls.findIndex((d) => d.prop === base);
  if (idx < 0) return;
  let value = rule.decls[idx].value;
  const important = /\s*!important\s*$/i.test(value) ? ' !important' : '';
  value = value.replace(/\s*!important\s*$/i, '');
  const v = splitTopLevel(value, /\s/).filter(Boolean);
  if (!v.length || v.length > 4) return;
  const [a, b = a, c = a, d = b] = v;
  const vals = v.length === 1 ? [a, a, a, a] : v.length === 2 ? [a, b, a, b] : v.length === 3 ? [a, b, c, b] : [a, b, c, d];
  rule.decls.splice(idx, 1, ...SIDES.map((s, i) => ({ prop: `${base}-${s}`, value: vals[i] + important })));
}

function cleanup(items, media) {
  const list = ruleList(items, media, false);
  if (!list) return;
  for (let i = list.length - 1; i >= 0; i--) if (list[i].type === 'rule' && !list[i].decls.length) list.splice(i, 1);
  if (media && !list.length) {
    const at = findAtRule(items, media);
    if (at) items.splice(items.indexOf(at), 1);
  }
}

export function removeRule(items, selector, media = null) {
  const list = ruleList(items, media, false);
  if (!list) return 0;
  let n = 0;
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].type === 'rule' && list[i].selector === selector) { n += list[i].decls.length; list.splice(i, 1); }
  }
  cleanup(items, media);
  return n;
}

export function countOverrides(items, selector, media) {
  const rule = findRule(items, selector, media);
  return rule ? rule.decls.length : 0;
}

// Set (or with an empty value, remove) one declaration.
export function setDecl(items, selector, prop, value, media = null) {
  value = (value ?? '').trim();
  let rule = findRule(items, selector, media);
  if (!value && !rule) return;
  if (!rule) {
    rule = { type: 'rule', selector, decls: [] };
    insertRule(items, rule, media);
  }
  const m = /^(padding|margin)-(top|right|bottom|left)$/.exec(prop);
  if (m) expandShorthand(rule, m[1]);

  const same = rule.decls.map((d, i) => (d.prop === prop ? i : -1)).filter((i) => i >= 0);
  if (!value) {
    for (let k = same.length - 1; k >= 0; k--) rule.decls.splice(same[k], 1);
    cleanup(items, media);
    return;
  }
  if (same.length) {
    const last = same[same.length - 1];
    rule.decls[last].value = value;
    for (let k = same.length - 2; k >= 0; k--) rule.decls.splice(same[k], 1);
  } else {
    rule.decls.push({ prop, value });
  }
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const CLASS_NAME_RE = /^-?[_\p{L}][\p{L}\p{N}_-]*$/u;

export function renameClass(project, oldName, newName) {
  if (!CLASS_NAME_RE.test(newName)) return false;
  walk(project.body, (n) => {
    if (n.type !== 'element') return;
    const list = getClasses(n);
    if (list.includes(oldName)) setClasses(n, list.map((c) => (c === oldName ? newName : c)));
  });
  const re = new RegExp('\\.' + escapeRe(oldName) + '(?![\\p{L}\\p{N}_-])', 'gu');
  const fix = (items) => items.forEach((it) => {
    if (it.type === 'rule') it.selector = it.selector.replace(re, '.' + newName);
    else if (it.type === 'at') fix(it.rules);
  });
  fix(project.sheet);
  return true;
}

export function countClassUsage(root, cls) {
  let n = 0;
  walk(root, (node) => { if (node.type === 'element' && getClasses(node).includes(cls)) n++; });
  return n;
}

export function uniqueClassName(project, base) {
  const used = new Set();
  walk(project.body, (n) => { if (n.type === 'element') getClasses(n).forEach((c) => used.add(c)); });
  const scan = (items) => items.forEach((it) => {
    if (it.type === 'rule') (it.selector.match(/\.[\w-]+/g) || []).forEach((c) => used.add(c.slice(1)));
    else if (it.type === 'at') scan(it.rules);
  });
  scan(project.sheet);
  const b = /^[a-z][\w-]*$/i.test(base) ? base.toLowerCase() : 'el';
  let i = 1;
  while (used.has(`${b}-${i}`)) i++;
  return `${b}-${i}`;
}

// Merge CSS text into the sheet without overriding selectors the page already styles.
export function mergeCss(sheet, cssText) {
  const { items } = parseCss(cssText);
  for (const it of items) {
    if (it.type === 'rule') {
      if (!findRule(sheet, it.selector)) insertRule(sheet, it, null);
    } else if (it.type === 'at' && /^@media\b/i.test(it.prelude)) {
      const media = it.prelude.replace(/^@media\s*/i, '');
      for (const r of it.rules) if (r.type === 'rule' && !findRule(sheet, r.selector, media)) insertRule(sheet, r, media);
    } else if (it.type === 'raw' && !sheet.some((x) => x.type === 'raw' && x.text === it.text)) {
      sheet.push(it);
    }
  }
}
