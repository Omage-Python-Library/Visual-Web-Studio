// Simplified HTML content-model rules. Used to stop impossible structures (a <li> in a <div>,
// a <div> in a <p>) and to keep page order sensible (header before main before footer).
import { VOID, isElement, getClasses } from './tree.js';

const set = (s) => new Set(s.split(' '));

export const PHRASING = set(
  'a abbr audio b bdi bdo br button canvas cite code data datalist del dfn em embed i iframe img input ins kbd label map mark meter noscript object output picture progress q ruby s samp select small span strong sub sup svg template textarea time u var video wbr'
);
export const FLOW_ONLY = set(
  'address article aside blockquote details dialog div dl fieldset figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr main menu nav ol p pre section table ul'
);
const PHRASING_ONLY_PARENTS = set('p h1 h2 h3 h4 h5 h6 span em strong b i u s small code label abbr cite q mark sub sup time kbd var samp dfn pre legend');
const SECTIONING = set('body article section aside main div');

const ONLY_CHILDREN = {
  ul: set('li script template'), ol: set('li script template'), menu: set('li script template'),
  dl: set('dt dd div script template'),
  table: set('caption colgroup thead tbody tfoot tr script template'),
  thead: set('tr'), tbody: set('tr'), tfoot: set('tr'),
  tr: set('td th script template'),
  select: set('option optgroup'), optgroup: set('option'), datalist: set('option'),
  colgroup: set('col'),
  picture: set('source img'),
  video: set('source track'), audio: set('source track')
};
const ONLY_PARENTS = {
  li: set('ul ol menu'), dt: set('dl div'), dd: set('dl div'),
  tr: set('table thead tbody tfoot'), td: set('tr'), th: set('tr'),
  thead: set('table'), tbody: set('table'), tfoot: set('table'), caption: set('table'), colgroup: set('table'), col: set('colgroup'),
  option: set('select optgroup datalist'), optgroup: set('select'),
  figcaption: set('figure'), legend: set('fieldset'), summary: set('details'),
  source: set('picture video audio'), track: set('video audio')
};
const LIST_WRAPPERS = { li: 'ul', option: 'select' };
const NEVER_INSIDE = new Set(['html', 'head', 'body']);
const FREE_ORDER = set('script style template noscript link');

const lower = (t) => String(t).toLowerCase();

const nice = (t) => `<${t}>`;

// Can a <child> be placed directly inside <parent>?
export function canContain(parentTag, childTag) {
  const p = lower(parentTag);
  const c = lower(childTag);
  if (NEVER_INSIDE.has(c)) return { ok: false, reason: `${nice(c)} is part of the page itself and cannot be placed inside another element.` };
  if (VOID.has(p)) return { ok: false, reason: `${nice(p)} is a self-closing element and cannot contain anything.` };
  if (p === 'textarea' || p === 'title' || p === 'script' || p === 'style') return { ok: false, reason: `${nice(p)} can only contain plain text.` };
  if (ONLY_CHILDREN[p] && !ONLY_CHILDREN[p].has(c)) {
    const allowed = [...ONLY_CHILDREN[p]].filter((x) => x !== 'script' && x !== 'template').map(nice).join(', ');
    return { ok: false, reason: `${nice(p)} can only contain ${allowed}.` };
  }
  if (ONLY_PARENTS[c] && !ONLY_PARENTS[c].has(p)) {
    return { ok: false, reason: `${nice(c)} must be inside ${[...ONLY_PARENTS[c]].map(nice).join(' or ')}.`, wrapWith: LIST_WRAPPERS[c] || null };
  }
  if (PHRASING_ONLY_PARENTS.has(p) && FLOW_ONLY.has(c)) {
    return { ok: false, reason: `${nice(c)} cannot go inside ${nice(p)}: a ${p} can only hold text-level elements such as span, a, strong or img.` };
  }
  if (c === 'form' && p === 'form') return { ok: false, reason: 'A form cannot contain another form.' };
  if ((c === 'a' || c === 'button') && (p === 'a' || p === 'button')) return { ok: false, reason: `${nice(c)} cannot go inside ${nice(p)}: links and buttons cannot be nested.` };
  return { ok: true };
}

// Sibling order inside a parent. Returns the closest valid index (may equal the given one).
export function orderedIndex(parent, node, index) {
  const ptag = lower(parent.tag || '');
  const kids = parent.children.filter((k) => k !== node);
  const idxOf = (pred) => kids.map((k, i) => (isElement(k) && pred(lower(k.tag)) ? i : -1)).filter((i) => i >= 0);
  const tag = lower(node.tag || '');
  // account for the node being removed from before `index`
  let want = index - (parent.children.slice(0, index).includes(node) ? 1 : 0);
  want = Math.max(0, Math.min(kids.length, want));
  const notes = [];

  const clamp = (lo, hi, why) => {
    const nw = Math.max(lo, Math.min(hi, want));
    if (nw !== want) notes.push(why);
    want = nw;
  };

  if (SECTIONING.has(ptag)) {
    if (tag === 'header') {
      const later = idxOf((t) => t === 'main' || t === 'footer');
      if (later.length) clamp(0, Math.min(...later), 'A header belongs before the main content and the footer.');
    } else if (tag === 'footer') {
      const earlier = idxOf((t) => t === 'header' || t === 'main');
      if (earlier.length) clamp(Math.max(...earlier) + 1, kids.length, 'A footer belongs after the header and the main content.');
    } else if (tag === 'main') {
      const heads = idxOf((t) => t === 'header');
      const foots = idxOf((t) => t === 'footer');
      clamp(heads.length ? Math.max(...heads) + 1 : 0, foots.length ? Math.min(...foots) : kids.length, 'The main content belongs between the header and the footer.');
    } else {
      // ordinary content must not jump above a header or below a footer
      const heads = idxOf((t) => t === 'header');
      const foots = idxOf((t) => t === 'footer');
      if (ptag === 'body' && !FREE_ORDER.has(tag)) clamp(heads.length ? Math.max(...heads) + 1 : 0, foots.length ? Math.min(...foots) : kids.length, 'Content goes between the header and the footer.');
    }
  }
  if (ptag === 'figure') {
    if (tag === 'figcaption' && want > 0 && want < kids.length) { want = want < kids.length / 2 ? 0 : kids.length; notes.push('A figcaption goes first or last inside a figure.'); }
  }
  if (tag === 'legend' && ptag === 'fieldset') { if (want !== 0) notes.push('A legend must be the first thing in a fieldset.'); want = 0; }
  if (tag === 'summary' && ptag === 'details') { if (want !== 0) notes.push('A summary must be the first thing in details.'); want = 0; }
  if (ptag === 'table') {
    const rank = { caption: 0, colgroup: 1, thead: 2, tbody: 3, tr: 3, tfoot: 4 };
    if (tag in rank) {
      let lo = 0;
      let hi = kids.length;
      kids.forEach((k, i) => {
        const r = rank[lower(k.tag)];
        if (r === undefined) return;
        if (r < rank[tag]) lo = Math.max(lo, i + 1);
        if (r > rank[tag]) hi = Math.min(hi, i);
      });
      clamp(lo, hi, 'Table parts keep this order: caption, colgroup, thead, tbody, tfoot.');
    }
  }
  // Convert back to an index in parent.children as it is now (the node may still be in it).
  const cur = parent.children.indexOf(node);
  return { index: cur >= 0 && cur <= want ? want + 1 : want, notes };
}

// Full placement check for putting `node` into `parent` at `index`.
//   -> { ok, parent, index, notes[], reason?, wrap? }
export function checkPlacement(parent, index, node) {
  if (!parent || parent.type !== 'element') return { ok: false, reason: 'Cannot place this here.' };
  if (node.type !== 'element') return { ok: true, parent, index, notes: [] };
  const verdict = canContain(parent.tag, node.tag);
  if (!verdict.ok) return { ok: false, reason: verdict.reason, wrapWith: verdict.wrapWith || null };
  const { index: next, notes } = orderedIndex(parent, node, index);
  return { ok: true, parent, index: next, notes };
}

export const WRAPPER_FOR = LIST_WRAPPERS;
export { getClasses };
