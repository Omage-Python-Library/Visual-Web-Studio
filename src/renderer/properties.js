// Right panel. Style edits go to CSS classes (see styleops.js). Fields show the value written in
// the target rule; when nothing is written there, the computed value is shown as a placeholder.
import { S, subscribe, commit, selectedNode, emit } from './state.js';
import { currentSelector, setChosenTarget, makeUniqueTarget, declaredValue, applyStyle } from './styleops.js';
import { computedStyleOf, canEditText } from './canvas.js';
import { getClasses, setClasses, findByUid, findParent, createText, VOID, walk } from '../core/tree.js';
import { renameClass, countClassUsage, CLASS_NAME_RE, removeRule, countOverrides } from '../core/styles.js';
import { attrsFor, validateAttr, TAG_CHOICES, knownAttrNames, validAttrName } from '../core/attrs.js';
import { describeTag } from '../core/taginfo.js';
import { icon } from './icons.js';
import { h, decodeText, escapeText, toast, focused, containsFocus } from './util.js';
import { buildAnimationSection } from './animation.js';
import { openFontManager, knownFamilies, stackFor, WEB_SAFE } from './fonts.js';

const root = document.getElementById('props');
const NO_UNIT = new Set(['opacity', 'font-weight', 'z-index', 'line-height']);
const UNITS = ['px', '%', 'rem', 'em', 'vw', 'vh', 'auto', '\u2026'];
const PRESET_COLORS = ['#000000', '#ffffff', '#ef4444', '#f97316', '#eab308', '#22c55e', '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899'];
const GRADIENTS = [
  'linear-gradient(135deg, #6366f1, #d946ef)',
  'linear-gradient(135deg, #22d3ee, #6366f1)',
  'linear-gradient(135deg, #f59e0b, #ef4444)',
  'linear-gradient(135deg, #34d399, #0ea5e9)',
  'linear-gradient(180deg, #1f2937, #111827)'
];
const SHADOWS = [['None', 'none'], ['Soft', '0 2px 8px rgba(0, 0, 0, .12)'], ['Medium', '0 6px 18px rgba(0, 0, 0, .18)'], ['Strong', '0 14px 40px rgba(0, 0, 0, .28)']];
const FONTS = [
  ['', 'Inherit'],
  ['system-ui, -apple-system, "Segoe UI", Roboto, sans-serif', 'System UI'],
  ['Arial, Helvetica, sans-serif', 'Arial'],
  ['Verdana, sans-serif', 'Verdana'],
  ['Tahoma, sans-serif', 'Tahoma'],
  ['"Trebuchet MS", sans-serif', 'Trebuchet MS'],
  ['Georgia, "Times New Roman", serif', 'Georgia (serif)'],
  ['"Courier New", Consolas, monospace', 'Monospace']
];
const BORDER_STYLES = ['', 'none', 'solid', 'dashed', 'dotted', 'double'];

let fields = [];          // { prop, read, ctl }
let dynamic = [];         // functions run on every update (targets, conditional groups ...)
let built = { key: null };
const openState = JSON.parse(localStorage.getItem('fst-acc') || '{}');

// ---------- helpers ----------

function parseColor(v) {
  const m = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?\s*\)$/.exec(v || '');
  if (!m) return { hex: '#000000', text: v || '' };
  const a = m[4] === undefined ? 1 : parseFloat(m[4]);
  const hex = '#' + [m[1], m[2], m[3]].map((n) => ('0' + parseInt(n, 10).toString(16)).slice(-2)).join('');
  if (a === 0) return { hex: '#000000', text: 'transparent' };
  return { hex, text: a < 1 ? v : hex };
}

function parseDim(v) {
  v = (v || '').trim();
  if (v === 'auto') return { num: '', unit: 'auto' };
  if (v === 'none' || v === 'normal') return { num: '', unit: 'px', word: v };
  const m = /^(-?\d*\.?\d+)(px|%|rem|em|vw|vh)?$/.exec(v);
  if (m) return { num: m[1], unit: m[2] || 'px' };
  return v ? { num: v, unit: '\u2026' } : { num: '', unit: 'px' };
}

function normalize(prop, v) {
  v = String(v).trim();
  if (!NO_UNIT.has(prop) && /^-?\d*\.?\d+$/.test(v) && Number(v) !== 0) return v + 'px';
  return v;
}

function step(input, e, prop) {
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return false;
  const base = input.value.trim() || input.placeholder || '0';
  const m = /^(-?\d*\.?\d+)(.*)$/.exec(base);
  if (!m) return false;
  e.preventDefault();
  const d = (e.shiftKey ? 10 : 1) * (e.key === 'ArrowUp' ? 1 : -1) * (NO_UNIT.has(prop) && prop !== 'z-index' ? 0.1 : 1);
  const n = Math.round((parseFloat(m[1]) + d) * 100) / 100;
  input.value = n + (m[2] || (NO_UNIT.has(prop) ? '' : 'px'));
  return true;
}

function save() { localStorage.setItem('fst-acc', JSON.stringify(openState)); }

// ---------- style apply ----------

function apply(prop, value) {
  const node = selectedNode();
  if (!node) return;
  const decls = { [prop]: value };
  const kind = /^(border|outline)-(width|color)$/.exec(prop);
  if (kind && value) {
    const cs = computedStyleOf(node.uid);
    const declared = declaredValue(node, kind[1] + '-style');
    const current = declared || (cs ? cs.getPropertyValue(kind[1] === 'border' ? 'border-top-style' : 'outline-style') : 'none');
    if (current === 'none') decls[kind[1] + '-style'] = 'solid';
  }
  applyStyle(node, decls, `p:${node.uid}:${prop}`);
}

// ---------- controls: each returns { el, set(declared, computed) } ----------

function dimControl(prop) {
  const num = h('input', { type: 'text', spellcheck: 'false' });
  const unit = h('select', { class: 'unit' });
  UNITS.forEach((u) => unit.appendChild(h('option', { value: u, text: u })));
  const commit_ = () => {
    const u = unit.value;
    const n = num.value.trim();
    if (u === 'auto') apply(prop, 'auto');
    else if (n === '') apply(prop, '');
    else if (u === '\u2026' || !/^-?\d*\.?\d+$/.test(n)) apply(prop, n);
    else apply(prop, n + u);
  };
  num.addEventListener('change', commit_);
  num.addEventListener('keydown', (e) => { if (step(num, e, prop)) { const m = /^(-?\d*\.?\d+)/.exec(num.value); if (m) { num.value = m[1]; commit_(); } } });
  unit.addEventListener('change', commit_);
  return {
    el: h('div', { class: 'line' }, [num, unit]),
    set(declared, computed) {
      const d = parseDim(declared);
      const c = parseDim(computed);
      if (!focused(num)) num.value = d.num;
      num.placeholder = c.num || c.word || (computed === 'auto' ? 'auto' : '');
      unit.value = declared ? d.unit : (c.unit === 'auto' ? 'px' : c.unit);
      num.classList.toggle('set', !!declared);
    }
  };
}

function textControl(prop, placeholder = '') {
  const input = h('input', { type: 'text', spellcheck: 'false', placeholder });
  input.addEventListener('change', () => apply(prop, normalize(prop, input.value)));
  input.addEventListener('keydown', (e) => { if (step(input, e, prop)) apply(prop, input.value); });
  return {
    el: input,
    set(declared, computed) {
      if (!focused(input)) input.value = declared || '';
      input.placeholder = computed || placeholder;
      input.classList.toggle('set', !!declared);
    },
    input
  };
}

function selectControl(prop, options) {
  const sel = h('select');
  const opts = options.map((o) => (Array.isArray(o) ? o : [o, o]));
  opts.forEach(([value, label]) => sel.appendChild(h('option', { value, text: label })));
  const baseLabel = opts[0][0] === '' ? opts[0][1] : null;
  sel.addEventListener('change', () => apply(prop, sel.value));
  return {
    el: sel,
    set(declared, computed) {
      const known = (v) => Array.prototype.some.call(sel.options, (o) => o.value === v);
      if (declared && !known(declared)) sel.appendChild(h('option', { value: declared, text: declared }));
      sel.value = declared || '';
      if (baseLabel === 'default') sel.options[0].textContent = `default (${computed || 'auto'})`;
      sel.classList.toggle('set', !!declared);
    }
  };
}

function colorControl(prop) {
  const picker = h('input', { type: 'color', class: 'picker', title: 'Pick a color' });
  const text = h('input', { type: 'text', spellcheck: 'false', class: 'mono', placeholder: '#000000' });
  const none = h('button', { class: 'mini', title: 'Transparent', text: 'none' });
  const presets = h('div', { class: 'presets' });
  picker.addEventListener('input', () => { text.value = picker.value; apply(prop, picker.value); });
  text.addEventListener('change', () => apply(prop, text.value.trim()));
  none.addEventListener('click', () => { text.value = 'transparent'; apply(prop, 'transparent'); });
  PRESET_COLORS.forEach((c) => {
    const b = h('button', { class: 'swatch', title: c });
    b.style.background = c;
    b.addEventListener('click', () => apply(prop, c));
    presets.appendChild(b);
  });
  return {
    el: h('div', { class: 'colorbox ctl' }, [h('div', { class: 'line' }, [picker, text, none]), presets]),
    set(declared, computed) {
      const c = parseColor(declared || computed);
      if (!focused(text)) text.value = declared ? parseColor(declared).text || declared : '';
      text.placeholder = parseColor(computed).text;
      picker.value = c.hex;
      text.classList.toggle('set', !!declared);
    }
  };
}

function sidesControl(base, props) {
  const wrap = h('div', { class: 'sides' });
  const inputs = props.map((p) => {
    const i = h('input', { type: 'text', spellcheck: 'false', title: p, placeholder: '0' });
    i.addEventListener('change', () => apply(p, normalize(p, i.value)));
    i.addEventListener('keydown', (e) => { if (step(i, e, p)) apply(p, i.value); });
    wrap.appendChild(i);
    return i;
  });
  const labels = h('div', { class: 'sidelab' }, ['T', 'R', 'B', 'L'].map((t) => h('span', { text: t })));
  return {
    el: h('div', { class: 'ctl' }, [wrap, labels]),
    props,
    set(getDeclared, getComputed) {
      props.forEach((p, k) => {
        const d = getDeclared(p);
        if (!focused(inputs[k])) inputs[k].value = d || '';
        inputs[k].placeholder = (getComputed(p) || '0').replace(/px$/, '');
        inputs[k].classList.toggle('set', !!d);
      });
    }
  };
}

function rangeControl(prop) {
  const input = h('input', { type: 'range', min: '0', max: '1', step: '0.01' });
  const out = h('span');
  input.addEventListener('input', () => { out.textContent = Math.round(input.value * 100) + '%'; apply(prop, input.value === '1' ? '' : input.value); });
  return {
    el: h('div', { class: 'rangeline ctl' }, [input, out]),
    set(declared, computed) {
      if (!focused(input)) input.value = declared || computed || '1';
      out.textContent = Math.round(parseFloat(input.value) * 100) + '%';
      out.style.color = declared ? 'var(--accent)' : '';
    }
  };
}

function segControl(prop, options) {
  const buttons = options.map((o) => {
    const b = h('button', { text: o, title: o });
    b.addEventListener('click', () => apply(prop, b.classList.contains('on') ? '' : o));
    return b;
  });
  return {
    el: h('div', { class: 'seg ctl' }, buttons),
    set(declared, computed) {
      buttons.forEach((b, i) => b.classList.toggle('on', options[i] === (declared || '')));
    }
  };
}

function field(label, ctl) {
  return h('div', { class: 'fld' }, [h('label', { text: label }), ctl.el.classList.contains('ctl') ? ctl.el : h('div', { class: 'ctl' }, [ctl.el])]);
}

const HELP = {
  display: 'How the element behaves in the layout: block, inline, flex, grid...',
  position: 'static = normal flow. relative = shifted from its spot. absolute = placed inside the nearest positioned parent. fixed = stuck to the window. sticky = sticks while scrolling.',
  'z-index': 'Stacking order. Higher numbers are in front. Only works on positioned elements (not static).',
  overflow: 'What happens to content that is bigger than the box.',
  'box-sizing': 'border-box: padding and border are inside the width. content-box: they are added to it.',
  gap: 'Space between children of a flex or grid container.',
  'flex-grow': 'How much of the free space this item takes compared to its siblings (0 = none).',
  order: 'Changes the visual order of flex/grid items without moving them in the HTML.',
  'font-family': 'The font. Use "Fonts..." to add Google Fonts or your own font files.',
  'line-height': 'Space between lines. A number like 1.5 means 1.5 times the font size.',
  opacity: '1 = solid, 0 = invisible. Also affects the children.',
  cursor: 'The mouse pointer shown over the element.'
};
function addField(label, prop, ctl, read) {
  fields.push({ prop, read: read || prop, ctl });
  const f = field(label, ctl);
  if (HELP[prop]) f.firstChild.title = HELP[prop];
  return f;
}

function acc(title, key, children, badge) {
  const open = openState[key] !== false;
  const head = h('button', { class: 'acc-h' });
  const chev = h('span');
  chev.innerHTML = icon(open ? 'chevd' : 'chevr', 13);
  head.append(chev, h('span', { text: title }));
  if (badge) head.appendChild(h('span', { class: 'badge', text: badge }));
  const body = h('div', { class: 'acc-b' }, children);
  const box = h('section', { class: 'acc' + (open ? '' : ' closed') }, [head, body]);
  head.addEventListener('click', () => {
    const nowOpen = box.classList.toggle('closed') === false;
    openState[key] = nowOpen;
    chev.innerHTML = icon(nowOpen ? 'chevd' : 'chevr', 13);
    save();
  });
  return box;
}

// ---------- sections ----------

function targetBar(node) {
  const sel = h('select', { title: 'Which CSS rule your changes go to' });
  const note = h('span');
  const only = h('button', { text: 'Only this element', title: 'Give this element its own class so changes do not affect others' });
  only.addEventListener('click', () => makeUniqueTarget(node));
  sel.addEventListener('change', () => { setChosenTarget(node.uid, sel.value); updateValues(); });

  const state = h('select', { title: 'Which state of the element you are styling' });
  [['', 'Normal'], [':hover', 'Hover (mouse over)'], [':focus', 'Focus (clicked / tabbed into)'], [':active', 'Active (being pressed)']]
    .forEach(([v, l]) => state.appendChild(h('option', { value: v, text: l })));
  state.addEventListener('change', () => { S.pseudo = state.value; emit('view'); emit('change', { source: 'editor' }); });
  const chip = h('span', { class: 'scopechip' });

  const bar = h('div', {}, [
    h('div', { class: 'target' }, [h('span', { text: 'Editing' }), sel, note, only]),
    h('div', { class: 'target' }, [h('span', { text: 'State' }), state, chip])
  ]);
  dynamic.push(() => {
    const live = selectedNode();
    if (!live) return;
    const cur = currentSelector(live);
    const classes = getClasses(live);
    sel.textContent = '';
    const opts = [];
    if (live.tag.toLowerCase() === 'body') opts.push('body');
    classes.forEach((c) => opts.push('.' + c));
    if (live.attrs.id) opts.push('#' + live.attrs.id);
    if (!opts.length) sel.appendChild(h('option', { value: '', text: `new .${live.tag} class (automatic)` }));
    opts.forEach((o) => sel.appendChild(h('option', { value: o, text: o })));
    if (cur) sel.value = cur;
    const n = cur && cur.startsWith('.') ? countClassUsage(S.project.body, cur.slice(1)) : 1;
    note.textContent = n > 1 ? `${n} elements` : '';
    note.className = n > 1 ? 'warn' : '';
    only.classList.toggle('hidden', !(n > 1));
    state.value = S.pseudo;
    const bp = S.media && S.breakpoints.find((b) => `(max-width: ${b.max}px)` === S.media);
    const tooWide = bp && S.device.width > bp.max;
    chip.textContent = S.media ? `${bp ? bp.label : 'media'} \u2264${bp ? bp.max : ''}px${tooWide ? ' (preview is wider!)' : ''}` : 'all screens';
    chip.className = 'scopechip' + (S.media ? ' media' : '');
  });
  return bar;
}

function elementSection(node) {
  const tag = node.tag.toLowerCase();
  const kids = [];

  kids.push(h('div', { class: 'taghelp' }, [h('span', { class: 'ti' }), h('span', { text: describeTag(tag) })]));
  kids[0].firstChild.innerHTML = icon('info', 14);

  const tagSel = h('select');
  const choices = TAG_CHOICES.includes(tag) ? TAG_CHOICES : [tag, ...TAG_CHOICES];
  choices.forEach((t) => tagSel.appendChild(h('option', { value: t, text: t })));
  tagSel.value = tag;
  tagSel.disabled = VOID.has(tag) || !TAG_CHOICES.includes(tag) || tag === 'body';
  tagSel.addEventListener('change', () => commit(() => { const n = findByUid(S.project.body, node.uid); if (n) n.tag = tagSel.value; }));
  kids.push(field('Tag', { el: tagSel }));

  const idIn = h('input', { type: 'text', spellcheck: 'false', placeholder: 'none' });
  const idErr = h('div', { class: 'errmsg hidden' });
  idIn.addEventListener('change', () => {
    const v = idIn.value.trim();
    let used = false;
    walk(S.project.body, (n) => { if (n.uid !== node.uid && n.attrs && n.attrs.id === v) used = true; });
    const bad = v && (!/^[A-Za-z][\w:.-]*$/.test(v) ? 'Use letters, numbers, - or _ (start with a letter)' : used ? 'This id is already used' : '');
    idIn.classList.toggle('err', !!bad);
    idErr.textContent = bad || '';
    idErr.classList.toggle('hidden', !bad);
    if (bad) return;
    commit(() => {
      const n = findByUid(S.project.body, node.uid);
      if (!n) return;
      if (v) n.attrs.id = v; else delete n.attrs.id;
    });
  });
  kids.push(field('ID', { el: h('div', { class: 'ctl' }, [idIn, idErr]) }));
  dynamic.push(() => { const n = selectedNode(); if (n && !focused(idIn)) idIn.value = n.attrs.id || ''; });

  const clsIn = h('input', { type: 'text', spellcheck: 'false', placeholder: 'none' });
  const clsErr = h('div', { class: 'errmsg hidden' });
  const applyClasses = () => {
    const words = clsIn.value.split(/[\s,]+/).filter(Boolean);
    const bad = words.filter((c) => !CLASS_NAME_RE.test(c));
    clsIn.classList.toggle('err', bad.length > 0);
    clsErr.textContent = bad.length ? `"${bad[0]}" is not a valid class name (letters, numbers, - and _; do not start with a number)` : '';
    clsErr.classList.toggle('hidden', bad.length === 0);
    if (bad.length) return;
    const n0 = selectedNode();
    const before = n0 ? getClasses(n0) : [];
    commit(() => {
      const n = findByUid(S.project.body, node.uid);
      if (!n) return;
      if (before.length === 1 && words.length === 1 && before[0] !== words[0]) renameClass(S.project, before[0], words[0]);
      else setClasses(n, words);
    });
  };
  clsIn.addEventListener('change', applyClasses);
  clsIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); applyClasses(); } });
  kids.push(field('Classes', { el: h('div', { class: 'ctl' }, [clsIn, clsErr]) }));
  dynamic.push(() => { const n = selectedNode(); if (n && document.activeElement !== clsIn) clsIn.value = getClasses(n).join(' '); });

  if (canEditText(node)) {
    const ta = h('textarea', { class: 'field', spellcheck: 'false' });
    ta.addEventListener('input', () => commit(() => {
      const n = findByUid(S.project.body, node.uid);
      if (n) n.children = ta.value === '' ? [] : [createText(escapeText(ta.value))];
    }, { coalesce: `text:${node.uid}` }));
    kids.push(field('Text', { el: ta }));
    dynamic.push(() => { const n = selectedNode(); if (n && !focused(ta)) ta.value = decodeText(n.children.map((c) => c.text).join('')); });
  }

  return acc('Element', 'element', kids);
}


function attributesSection(node) {
  const tag = node.tag.toLowerCase();
  const defs = attrsFor(tag);
  const kids = [];
  const toggles = h('div', { class: 'toggles' });
  const setAttr = (def, value, ctl, err) => {
    const message = validateAttr(def, value);
    if (ctl) ctl.classList.toggle('err', !!message);
    if (err) { err.textContent = message; err.classList.toggle('hidden', !message); }
    if (message) return;
    commit(() => {
      const n = findByUid(S.project.body, node.uid);
      if (!n) return;
      if (def.type === 'bool') { if (value) n.attrs[def.name] = ''; else delete n.attrs[def.name]; }
      else if (value === '' || value == null) delete n.attrs[def.name];
      else n.attrs[def.name] = value;
    }, { coalesce: `attr:${node.uid}:${def.name}` });
  };

  // yes/no attributes (required, disabled, checked ...) as one-click toggles
  const bools = defs.filter((d) => d.type === 'bool');
  for (const def of bools) {
    const b = h('button', { class: 'tog', text: def.name, title: `Turn ${def.name} on or off` });
    b.addEventListener('click', () => setAttr(def, !(def.name in (selectedNode() || { attrs: {} }).attrs)));
    toggles.appendChild(b);
    dynamic.push(() => { const n = selectedNode(); if (n) b.classList.toggle('on', def.name in n.attrs); });
  }
  if (bools.length) kids.push(h('div', { class: 'fld' }, [h('label', { text: 'On / off' }), toggles]));

  for (const def of defs.filter((d) => d.type !== 'bool')) {
    const err = h('div', { class: 'errmsg hidden' });
    let ctl;
    if (def.type === 'select') {
      ctl = h('select');
      def.options.forEach((o) => ctl.appendChild(h('option', { value: o, text: o || 'default' })));
      ctl.addEventListener('change', () => setAttr(def, ctl.value, ctl, err));
    } else {
      ctl = h('input', { type: 'text', spellcheck: 'false' });
      ctl.addEventListener('input', () => setAttr(def, ctl.value.trim(), ctl, err));
    }
    kids.push(h('div', { class: 'fld' }, [h('label', { text: def.name }), h('div', { class: 'ctl' }, [ctl, err])]));
    dynamic.push(() => {
      const n = selectedNode();
      if (!n || focused(ctl)) return;
      const v = n.attrs[def.name] ?? '';
      if (def.type === 'select' && v && !Array.prototype.some.call(ctl.options, (o) => o.value === v)) ctl.appendChild(h('option', { value: v, text: v }));
      ctl.value = v;
    });
  }

  // any other attribute (data-*, aria-*, custom)
  const customBox = h('div', { class: 'custom' });
  let shownKey = null;
  const drawCustom = () => {
    const n = selectedNode();
    if (!n) return;
    const known = knownAttrNames(tag);
    const extra = Object.keys(n.attrs).filter((k) => !known.has(k));
    const key = extra.join('|') + '#' + extra.map((k) => n.attrs[k]).join('|');
    if (key === shownKey || containsFocus(customBox)) return;
    shownKey = key;
    customBox.textContent = '';
    for (const k of extra) {
      const val = h('input', { type: 'text', spellcheck: 'false', value: n.attrs[k] });
      val.addEventListener('change', () => commit(() => { const x = findByUid(S.project.body, node.uid); if (x) x.attrs[k] = val.value; }));
      const del = h('button', { class: 'mini', title: 'Remove attribute' });
      del.innerHTML = icon('x', 12);
      del.addEventListener('click', () => commit(() => { const x = findByUid(S.project.body, node.uid); if (x) delete x.attrs[k]; }));
      customBox.appendChild(h('div', { class: 'line cust' }, [h('span', { class: 'cname', text: k, title: k }), val, del]));
    }
  };
  dynamic.push(drawCustom);
  const nameIn = h('input', { type: 'text', spellcheck: 'false', placeholder: 'data-name or aria-label' });
  const valIn = h('input', { type: 'text', spellcheck: 'false', placeholder: 'value' });
  const addBtn = h('button', { class: 'mini', text: 'Add' });
  const addErr = h('div', { class: 'errmsg hidden' });
  const add = () => {
    const name = nameIn.value.trim();
    const bad = !validAttrName(name) ? 'Use letters, numbers, - and _. Event attributes (onclick...) will come with JavaScript support.' : '';
    addErr.textContent = bad;
    addErr.classList.toggle('hidden', !bad);
    nameIn.classList.toggle('err', !!bad);
    if (bad) return;
    commit(() => { const x = findByUid(S.project.body, node.uid); if (x) x.attrs[name] = valIn.value; });
    nameIn.value = '';
    valIn.value = '';
  };
  addBtn.addEventListener('click', add);
  valIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
  kids.push(h('div', { class: 'fld' }, [h('label', { text: 'Custom' }), h('div', { class: 'ctl' }, [customBox, h('div', { class: 'line' }, [nameIn, valIn, addBtn]), addErr])]));
  return acc('Attributes', 'attrs', kids, bools.length ? `${bools.length} on/off` : '');
}

const POSITION_HELP = {
  static: 'Normal flow. top / left / z-index have no effect.',
  relative: 'Stays in the flow, but top / left shift it from its normal spot. It is also the anchor for absolute children.',
  absolute: 'Leaves the flow. top / left place it inside the nearest parent that is not static.',
  fixed: 'Stays on the screen while scrolling. top / left are relative to the window.',
  sticky: 'Scrolls normally, then sticks when it reaches its top offset.'
};
const DISPLAY_HELP = {
  block: 'Takes the full width and starts on a new line.',
  inline: 'Flows inside text. Width and height are ignored.',
  'inline-block': 'Flows like text but accepts width and height.',
  flex: 'Lays its children out in a row or column (flexbox).',
  'inline-flex': 'A flex container that flows like text.',
  grid: 'Lays its children out in rows and columns (grid).',
  none: 'Hidden. Takes no space.'
};

function ensureParentPositioned() {
  const node = selectedNode();
  if (!node) return;
  const info = findParent(S.project.body, node);
  if (!info || info.parent.tag.toLowerCase() === 'body') return;
  const pcs = computedStyleOf(info.parent.uid);
  if (pcs && pcs.position === 'static') {
    applyStyle(info.parent, { position: 'relative' }, null, { pseudo: '', media: null });
    toast('The parent was set to position: relative, so this element is placed inside it.', 4800);
  }
}

function quickButton(text, title, decls) {
  const b = h('button', { class: 'tog', text, title });
  b.addEventListener('click', () => { const n = selectedNode(); if (n) applyStyle(n, decls, null); });
  return b;
}

function layoutSection() {
  const kids = [];
  kids.push(addField('Display', 'display', selectControl('display', [['', 'default'], 'block', 'inline', 'inline-block', 'flex', 'inline-flex', 'grid', 'none'])));
  const dispHint = h('div', { class: 'hint' });
  kids.push(dispHint);

  const flexOnly = h('div', {}, [
    addField('Direction', 'flex-direction', selectControl('flex-direction', [['', 'default'], 'row', 'column', 'row-reverse', 'column-reverse'])),
    addField('Wrap', 'flex-wrap', selectControl('flex-wrap', [['', 'default'], 'nowrap', 'wrap'])),
    addField('Justify', 'justify-content', selectControl('justify-content', [['', 'default'], 'flex-start', 'center', 'flex-end', 'space-between', 'space-around', 'space-evenly'])),
    addField('Align', 'align-items', selectControl('align-items', [['', 'default'], 'stretch', 'flex-start', 'center', 'flex-end', 'baseline']))
  ]);
  const gridOnly = h('div', {}, [
    addField('Columns', 'grid-template-columns', textControl('grid-template-columns', 'repeat(3, 1fr)')),
    addField('Rows', 'grid-template-rows', textControl('grid-template-rows', 'auto')),
    addField('Justify items', 'justify-items', selectControl('justify-items', [['', 'default'], 'start', 'center', 'end', 'stretch'])),
    addField('Align items', 'align-items', selectControl('align-items', [['', 'default'], 'start', 'center', 'end', 'stretch']))
  ]);
  const gapRow = addField('Gap', 'gap', dimControl('gap'), 'row-gap');
  const itemOnly = h('div', {}, [
    addField('Align self', 'align-self', selectControl('align-self', [['', 'default'], 'auto', 'flex-start', 'center', 'flex-end', 'stretch'])),
    addField('Grow', 'flex-grow', textControl('flex-grow', '0')),
    addField('Shrink', 'flex-shrink', textControl('flex-shrink', '1')),
    addField('Basis', 'flex-basis', dimControl('flex-basis')),
    addField('Order', 'order', textControl('order', '0'))
  ]);
  kids.push(flexOnly, gridOnly, gapRow);
  dynamic.push(() => {
    const node = selectedNode();
    if (!node) return;
    const cs = computedStyleOf(node.uid);
    const d = declaredValue(node, 'display') || (cs ? cs.display : '');
    dispHint.textContent = DISPLAY_HELP[d] || '';
    flexOnly.classList.toggle('hidden', !d.includes('flex'));
    gridOnly.classList.toggle('hidden', !d.includes('grid'));
    gapRow.classList.toggle('hidden', !(d.includes('flex') || d.includes('grid')));
    const info = findParent(S.project.body, node);
    const pcs = info && info.parent.type === 'element' ? computedStyleOf(info.parent.uid) : null;
    itemOnly.classList.toggle('hidden', !(pcs && (pcs.display.includes('flex') || pcs.display.includes('grid'))));
  });

  kids.push(addField('Width', 'width', dimControl('width')));
  kids.push(addField('Height', 'height', dimControl('height')));
  kids.push(addField('Max width', 'max-width', dimControl('max-width')));
  kids.push(addField('Min height', 'min-height', dimControl('min-height')));
  kids.push(addField('Box sizing', 'box-sizing', selectControl('box-sizing', [['', 'default'], 'border-box', 'content-box'])));

  const pad = sidesControl('padding', ['padding-top', 'padding-right', 'padding-bottom', 'padding-left']);
  const mar = sidesControl('margin', ['margin-top', 'margin-right', 'margin-bottom', 'margin-left']);
  sideFields.push(pad, mar);
  kids.push(field('Padding', pad));
  kids.push(field('Margin', mar));

  const quick = h('div', { class: 'toggles' }, [
    quickButton('Center in parent', 'margin-left and margin-right: auto (give the element a width first)', { 'margin-left': 'auto', 'margin-right': 'auto' }),
    quickButton('Full width', 'width: 100%', { width: '100%' }),
    quickButton('Center children', 'display: flex; justify-content: center; align-items: center', { display: 'flex', 'justify-content': 'center', 'align-items': 'center' })
  ]);
  kids.push(h('div', { class: 'fld' }, [h('label', { text: 'Quick' }), quick]));

  const posCtl = selectControl('position', [['', 'default'], 'static', 'relative', 'absolute', 'fixed', 'sticky']);
  kids.push(addField('Position', 'position', posCtl));
  posCtl.el.addEventListener('change', () => { if (posCtl.el.value === 'absolute') ensureParentPositioned(); });
  const posHint = h('div', { class: 'hint' });
  kids.push(posHint);
  const off = sidesControl('offset', ['top', 'right', 'bottom', 'left']);
  sideFields.push(off);
  const offWrap = h('div', {}, [field('Offset', off), addField('Z-index', 'z-index', textControl('z-index', 'auto'))]);
  kids.push(offWrap);
  dynamic.push(() => {
    const node = selectedNode();
    const cs = computedStyleOf(S.selected);
    const p = (node && declaredValue(node, 'position')) || (cs ? cs.position : 'static');
    posHint.textContent = POSITION_HELP[p] || '';
    offWrap.classList.toggle('hidden', !cs || cs.position === 'static');
  });
  kids.push(addField('Overflow', 'overflow', selectControl('overflow', [['', 'default'], 'visible', 'hidden', 'auto', 'scroll'])));
  kids.push(itemOnly);
  return acc('Layout', 'layout', kids);
}

let sideFields = [];

function fontControl() {
  const text = textControl('font-family', 'inherit');
  text.input.setAttribute('list', 'fontlist');
  const list = h('datalist', { id: 'fontlist' });
  const btn = h('button', { class: 'mini', text: 'Fonts...', title: 'Add Google Fonts or your own font files' });
  btn.addEventListener('click', () => openFontManager({ onPick: (stack) => apply('font-family', stack) }));
  let shown = '';
  return {
    el: h('div', { class: 'ctl' }, [h('div', { class: 'line' }, [text.el, btn]), list]),
    set(declared, computed) {
      text.set(declared, computed);
      const names = knownFamilies(S.project);
      if (names.join('|') === shown) return;
      shown = names.join('|');
      list.textContent = '';
      for (const n of names) {
        const safe = WEB_SAFE.find(([x]) => x === n);
        list.appendChild(h('option', { value: safe ? safe[1] : stackFor(n), label: n }));
      }
    }
  };
}

function typographySection() {
  return acc('Typography', 'type', [
    addField('Font', 'font-family', fontControl()),
    addField('Size', 'font-size', dimControl('font-size')),
    addField('Weight', 'font-weight', selectControl('font-weight', [['', 'default'], '100', '200', '300', '400', '500', '600', '700', '800', '900'])),
    addField('Style', 'font-style', selectControl('font-style', [['', 'default'], 'normal', 'italic'])),
    addField('Line height', 'line-height', textControl('line-height', 'normal')),
    addField('Align', 'text-align', segControl('text-align', ['left', 'center', 'right', 'justify'])),
    addField('Direction', 'direction', segControl('direction', ['ltr', 'rtl'])),
    addField('Decoration', 'text-decoration', selectControl('text-decoration', [['', 'default'], 'none', 'underline', 'line-through'])),
    addField('Transform', 'text-transform', selectControl('text-transform', [['', 'default'], 'none', 'uppercase', 'lowercase', 'capitalize'])),
    addField('Letter gap', 'letter-spacing', dimControl('letter-spacing'))
  ]);
}

function colorsSection() {
  const gradBox = h('div', { class: 'presets' });
  GRADIENTS.forEach((g) => {
    const b = h('button', { class: 'gradswatch', title: g });
    b.style.background = g;
    b.addEventListener('click', () => apply('background-image', g));
    gradBox.appendChild(b);
  });
  const clear = h('button', { class: 'mini', text: 'none', title: 'Remove background image / gradient' });
  clear.addEventListener('click', () => apply('background-image', ''));
  const bgImg = textControl('background-image', 'none');
  fields.push({ prop: 'background-image', read: 'background-image', ctl: bgImg });
  return acc('Colors', 'colors', [
    addField('Text', 'color', colorControl('color')),
    addField('Background', 'background-color', colorControl('background-color')),
    h('div', { class: 'fld' }, [h('label', { text: 'Gradient' }), h('div', { class: 'ctl' }, [bgImg.el, h('div', { class: 'line' }, [gradBox, clear])])])
  ]);
}

function borderSection() {
  return acc('Border & radius', 'border', [
    addField('Width', 'border-width', dimControl('border-width'), 'border-top-width'),
    addField('Style', 'border-style', selectControl('border-style', BORDER_STYLES.map((s) => (s ? s : ['', 'default']))), 'border-top-style'),
    addField('Color', 'border-color', colorControl('border-color'), 'border-top-color'),
    addField('Radius', 'border-radius', dimControl('border-radius'), 'border-top-left-radius'),
    addField('Outline', 'outline-width', dimControl('outline-width')),
    addField('Out. style', 'outline-style', selectControl('outline-style', BORDER_STYLES.map((s) => (s ? s : ['', 'default'])))),
    addField('Out. color', 'outline-color', colorControl('outline-color'))
  ]);
}

function effectsSection() {
  const shadow = textControl('box-shadow', 'none');
  fields.push({ prop: 'box-shadow', read: 'box-shadow', ctl: shadow });
  const presets = h('div', { class: 'line' }, SHADOWS.map(([name, value]) => {
    const b = h('button', { class: 'mini', text: name });
    b.addEventListener('click', () => apply('box-shadow', value === 'none' ? 'none' : value));
    return b;
  }));
  return acc('Effects (shadow, opacity)', 'effects', [
    addField('Opacity', 'opacity', rangeControl('opacity')),
    addField('Cursor', 'cursor', selectControl('cursor', [['', 'default'], 'pointer', 'text', 'move', 'grab', 'not-allowed', 'help'])),
    h('div', { class: 'fld' }, [h('label', { text: 'Shadow' }), h('div', { class: 'ctl' }, [shadow.el, presets])])
  ]);
}

function responsiveSection() {
  const list = h('div', { class: 'bplist' });
  const sec = acc('Responsive', 'resp', [
    h('p', { class: 'tip', text: 'Changes made while Tablet or Mobile is selected in the toolbar are saved in @media rules. Here you can see and undo them for this element.' }),
    list
  ]);
  dynamic.push(() => {
    const node = selectedNode();
    if (!node) return;
    const sel = currentSelector(node);
    list.textContent = '';
    let total = 0;
    const rows = [
      { label: 'All screens (base styles)', media: null, max: null },
      ...[...S.breakpoints].sort((a, b) => b.max - a.max).map((bp) => ({ label: `${bp.label} \u2264${bp.max}px`, media: `(max-width: ${bp.max}px)`, max: bp.max }))
    ];
    for (const r of rows) {
      const n = sel ? countOverrides(S.project.sheet, sel, r.media) : 0;
      if (r.media) total += n;
      const edit = h('button', { class: 'mini', text: 'Edit', title: 'Edit this screen size' });
      edit.addEventListener('click', () => document.dispatchEvent(new CustomEvent('fst-set-breakpoint', { detail: { max: r.max } })));
      const reset = h('button', { class: 'mini', text: 'Reset', title: 'Remove this element\'s overrides for this screen size' });
      reset.addEventListener('click', () => commit(() => removeRule(S.project.sheet, sel, r.media)));
      list.appendChild(h('div', { class: 'bprow' + (S.media === r.media ? ' on' : '') }, [
        h('span', { class: 'bpname', text: r.label }), h('span', { class: 'bpcount' + (n ? ' has' : ''), text: n ? `${n} changed` : '\u2014' }),
        edit, n && r.media ? reset : null
      ]));
    }
    const head = sec.querySelector('.acc-h');
    head.querySelector('.badge')?.remove();
    if (total) head.appendChild(h('span', { class: 'badge', text: `${total} override${total === 1 ? '' : 's'}` }));
  });
  return sec;
}

// ---------- build and update ----------

function build(node) {
  fields = [];
  dynamic = [];
  sideFields = [];
  const animSection = buildAnimationSection({ acc });
  dynamic.push(animSection.update);
  const tag = node.tag;
  const cls = getClasses(node);
  const crumb = h('div', { class: 'crumb' }, [
    h('span', { class: 't', text: tag }),
    node.attrs.id ? h('span', { class: 'm', text: '#' + node.attrs.id }) : null,
    cls.length ? h('span', { class: 'm', text: '\u00b7 .' + cls.join(' .') }) : null
  ]);
  const panel = h('div', {}, [
    crumb,
    h('div', { style: 'padding:10px 12px 0' }, [targetBar(node)]),
    elementSection(node),
    attributesSection(node),
    layoutSection(),
    typographySection(),
    colorsSection(),
    borderSection(),
    effectsSection(),
    animSection.el,
    responsiveSection()
  ]);
  root.replaceChildren(panel);
}

function updateValues() {
  const node = selectedNode();
  if (!node) return;
  const cs = computedStyleOf(node.uid);
  for (const f of fields) {
    const declared = declaredValue(node, f.prop);
    f.ctl.set(declared, cs ? cs.getPropertyValue(f.read) : '');
  }
  for (const s of sideFields) {
    s.set((p) => declaredValue(node, p), (p) => (cs ? cs.getPropertyValue(p) : ''));
  }
  dynamic.forEach((fn) => fn());
}

function renderProps() {
  const node = selectedNode();
  if (!node) {
    built = { key: null };
    root.replaceChildren(h('div', { class: 'empty' }, [
      h('b', { text: 'Nothing selected' }),
      h('p', { text: 'Click an element on the page or in Layers to edit it. Hold the mouse on any element for 2 seconds to see what it is.' })
    ]));
    return;
  }
  const key = `${node.uid}:${node.tag}:${canEditText(node) ? 1 : 0}`;
  if (built.key !== key) {
    built = { key };
    build(node);
  }
  const crumbT = root.querySelector('.crumb');
  if (crumbT) {
    const cls = getClasses(node);
    crumbT.replaceChildren(
      h('span', { class: 't', text: node.tag }),
      ...(node.attrs.id ? [h('span', { class: 'm', text: '#' + node.attrs.id })] : []),
      ...(cls.length ? [h('span', { class: 'm', text: '\u00b7 .' + cls.join(' .') })] : [])
    );
  }
  updateValues();
}

export function initProps() {
  subscribe((kind) => { if (kind === 'change' || kind === 'select') renderProps(); });
  renderProps();
}
