// Info card: hold the mouse still on an element (canvas or layers) for 2 seconds.
import { S } from './state.js';
import { findByUid, getClasses, walk } from '../core/tree.js';
import { countClassUsage } from '../core/styles.js';
import { describeTag } from '../core/taginfo.js';
import { h } from './util.js';
import { icon } from './icons.js';

const DELAY = 2000;
const MOVE_TOLERANCE = 8;
let source = { computed: () => null, size: () => null, canEdit: () => false };
let dwell = { uid: null, x: 0, y: 0, timer: null };

export function registerInfoSource(s) { source = s; }

const card = () => document.getElementById('infoCard');

export function dwellMove(uid, x, y) {
  if (uid == null) { dwellCancel(); return; }
  const moved = Math.hypot(x - dwell.x, y - dwell.y) > MOVE_TOLERANCE;
  if (uid === dwell.uid && !moved) return;
  clearTimeout(dwell.timer);
  hideCard();
  dwell = { uid, x, y, timer: setTimeout(() => showCard(uid, x, y), DELAY) };
}

export function dwellCancel() {
  clearTimeout(dwell.timer);
  dwell = { uid: null, x: 0, y: 0, timer: null };
  hideCard();
}

function hideCard() {
  const c = card();
  if (c) { c.classList.remove('show'); c.textContent = ''; }
}

function hintsFor(node) {
  const out = [];
  const tag = node.tag.toLowerCase();
  const a = node.attrs;
  if (tag === 'img' && !('alt' in a)) out.push('Missing alt text. Screen readers and search engines need it.');
  if (tag === 'a' && (!a.href || a.href === '#')) out.push('This link does not go anywhere yet. Set its href.');
  if (tag === 'h1') {
    let n = 0;
    walk(S.project.body, (x) => { if (x.type === 'element' && x.tag.toLowerCase() === 'h1') n++; });
    if (n > 1) out.push(`This page has ${n} h1 headings. Keep just one.`);
  }
  if (tag === 'input' && !['submit', 'button', 'reset', 'hidden'].includes(String(a.type || 'text').toLowerCase()) && !a.name) {
    out.push('No name: its value will not be sent with the form.');
  }
  return out;
}

function row(label, content) {
  return h('div', { class: 'ic-row' }, [h('span', { class: 'ic-k', text: label }), content]);
}

function swatch(color) {
  const s = h('span', { class: 'ic-sw' });
  s.style.background = color;
  return h('span', { class: 'ic-val' }, [s, h('span', { text: color.replace(/\s+/g, '') })]);
}

const text = (t) => h('span', { class: 'ic-val', text: t });
const isClear = (c) => !c || c === 'rgba(0, 0, 0, 0)' || c === 'transparent';

function showCard(uid, x, y) {
  const node = S.project && findByUid(S.project.body, uid);
  const c = card();
  if (!node || !c) return;
  const cs = source.computed(uid);
  const size = source.size(uid);
  const classes = getClasses(node);

  const head = h('div', { class: 'ic-head' }, [
    h('span', { class: 'ic-tag', text: node.tag }),
    node.attrs.id ? h('span', { class: 'ic-id', text: '#' + node.attrs.id }) : null,
    ...classes.slice(0, 3).map((k) => h('span', { class: 'ic-cls', text: '.' + k })),
    size ? h('span', { class: 'ic-size', text: `${Math.round(size.width)} \u00d7 ${Math.round(size.height)}` }) : null
  ]);

  const rows = [];
  if (cs) {
    rows.push(row('Display', text(cs.display + (cs.display.includes('flex') ? ` \u00b7 ${cs.flexDirection}` : ''))));
    if (cs.position !== 'static') rows.push(row('Position', text(cs.position)));
    rows.push(row('Text', swatch(cs.color)));
    if (!isClear(cs.backgroundColor)) rows.push(row('Background', swatch(cs.backgroundColor)));
    rows.push(row('Font', text(`${cs.fontSize} \u00b7 ${cs.fontWeight}`)));
    if (cs.padding && cs.padding !== '0px') rows.push(row('Padding', text(cs.padding)));
    if (cs.margin && cs.margin !== '0px') rows.push(row('Margin', text(cs.margin)));
  }

  const attrs = Object.entries(node.attrs)
    .filter(([k]) => !['class', 'id', 'style'].includes(k) && !k.startsWith('data-'))
    .slice(0, 5);
  for (const [k, v] of attrs) {
    const shown = String(v).startsWith('data:') ? 'data:\u2026' : String(v).length > 34 ? String(v).slice(0, 34) + '\u2026' : String(v);
    rows.push(row(k, text(shown === '' ? '(on)' : shown)));
  }
  for (const k of classes.slice(0, 2)) {
    const n = countClassUsage(S.project.body, k);
    if (n > 1) rows.push(row('Shared', text(`.${k} is used by ${n} elements`)));
  }

  const kids = node.children.filter((k) => k.type === 'element').length;
  const foot = [];
  if (kids) foot.push(`${kids} child element${kids > 1 ? 's' : ''}`);
  if (source.canEdit(node)) foot.push('double-click to edit text');

  const hints = hintsFor(node).map((t) => h('div', { class: 'ic-hint' }, [
    h('span', { class: 'ic-hico' }), h('span', { text: t })
  ]));
  hints.forEach((el) => { el.firstChild.innerHTML = icon('warn', 13); });

  c.textContent = '';
  c.appendChild(head);
  c.appendChild(h('div', { class: 'ic-desc', text: describeTag(node.tag) }));
  if (rows.length) c.appendChild(h('div', { class: 'ic-rows' }, rows));
  hints.forEach((el) => c.appendChild(el));
  if (foot.length) c.appendChild(h('div', { class: 'ic-foot', text: foot.join(' \u00b7 ') }));

  c.classList.add('show');
  const r = c.getBoundingClientRect();
  let left = x + 16;
  let top = y + 20;
  if (left + r.width > window.innerWidth - 8) left = Math.max(8, x - r.width - 16);
  if (top + r.height > window.innerHeight - 8) top = Math.max(8, y - r.height - 16);
  c.style.left = left + 'px';
  c.style.top = top + 'px';
}
