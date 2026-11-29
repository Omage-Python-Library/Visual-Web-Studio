// Transitions (smooth change between states) and @keyframes animations, written as plain CSS.
// Both belong to the element's base rule, whatever breakpoint or state is being edited.
import { S, commit, selectedNode } from './state.js';
import { applyStyle, declaredValue, currentSelector, ensureSelector } from './styleops.js';
import { setDecl, findRule } from '../core/styles.js';
import { splitTopLevel } from '../core/cssParser.js';
import { findByUid } from '../core/tree.js';
import { icon } from './icons.js';
import { h, focused, containsFocus } from './util.js';
import { replayAnimation, scrubAnimation, clearScrub } from './canvas.js';

const BASE = { pseudo: '', media: null };
const EASINGS = [
  ['ease', 'ease'], ['linear', 'linear'], ['ease-in', 'ease-in'], ['ease-out', 'ease-out'], ['ease-in-out', 'ease-in-out'],
  ['cubic-bezier(0.4, 0, 0.2, 1)', 'smooth'], ['cubic-bezier(0.2, 0.8, 0.2, 1)', 'snappy'], ['cubic-bezier(0.34, 1.56, 0.64, 1)', 'bounce'], ['steps(4, end)', 'steps (4)']
];
const T_PROPS = ['all', 'color', 'background-color', 'border-color', 'opacity', 'transform', 'box-shadow', 'width', 'height'];

import { PRESETS, PRESET_DEFAULTS, kfName, findKeyframes, allKeyframeNames, parseKeyframes, stringifyKeyframes } from '../core/keyframes.js';
export { PRESETS, parseKeyframes, stringifyKeyframes };

function setKeyframes(name, stops) {
  commit(() => {
    const text = stringifyKeyframes(name, stops);
    const item = findKeyframes(S.project.sheet, name);
    if (item) item.text = text; else S.project.sheet.push({ type: 'raw', text });
  }, { coalesce: 'kf:' + name });
}

// ---------- stop <-> quick fields ----------
const QUICK = /^(translateX|translateY|translate|scale|rotate)\(/;
function stopFields(stop) {
  const f = { opacity: '', x: '', y: '', scale: '', rotate: '', extra: [] };
  for (const [p, v] of stop.decls) {
    if (p === 'opacity') f.opacity = v;
    else if (p === 'transform') {
      const fns = [...v.matchAll(/(\w+)\(([^)]*)\)/g)];
      const known = fns.every((m) => QUICK.test(m[0]));
      if (!known || !fns.length) { f.extra.push([p, v]); continue; }
      for (const m of fns) {
        const arg = m[2].split(',').map((x) => x.trim());
        if (m[1] === 'translateX') f.x = arg[0];
        else if (m[1] === 'translateY') f.y = arg[0];
        else if (m[1] === 'translate') { f.x = arg[0]; f.y = arg[1] || ''; }
        else if (m[1] === 'scale') f.scale = arg[0];
        else if (m[1] === 'rotate') f.rotate = arg[0];
      }
    } else f.extra.push([p, v]);
  }
  return f;
}
function fieldsToDecls(f) {
  const decls = [];
  if (f.opacity !== '') decls.push(['opacity', f.opacity]);
  const t = [];
  const unit = (v, u) => (/^-?\d*\.?\d+$/.test(v) ? v + u : v);
  if (f.x !== '' || f.y !== '') t.push(`translate(${unit(f.x || '0', 'px')}, ${unit(f.y || '0', 'px')})`);
  if (f.scale !== '') t.push(`scale(${f.scale})`);
  if (f.rotate !== '') t.push(`rotate(${unit(f.rotate, 'deg')})`);
  if (t.length) decls.push(['transform', t.join(' ')]);
  return decls.concat(f.extra);
}

// ---------- animation shorthand <-> fields ----------
const TIME = /^-?\d*\.?\d+m?s$/;
const EASE_KW = new Set(['ease', 'linear', 'ease-in', 'ease-out', 'ease-in-out', 'step-start', 'step-end']);
const DIR = new Set(['normal', 'reverse', 'alternate', 'alternate-reverse']);
const FILL = new Set(['none', 'forwards', 'backwards', 'both']);
function parseAnimation(value) {
  if (!value || value.includes(',')) return value ? { custom: true } : null;
  const a = { name: '', dur: '600ms', delay: '0ms', easing: 'ease', iter: '1', dir: 'normal', fill: 'both' };
  const times = [];
  for (const tok of splitTopLevel(value, /\s/).filter(Boolean)) {
    if (TIME.test(tok)) times.push(tok);
    else if (EASE_KW.has(tok) || /^(cubic-bezier|steps)\(/.test(tok)) a.easing = tok;
    else if (tok === 'infinite' || /^\d+(\.\d+)?$/.test(tok)) a.iter = tok;
    else if (DIR.has(tok)) a.dir = tok;
    else if (FILL.has(tok) && tok !== 'none') a.fill = tok;
    else if (tok === 'running' || tok === 'paused') continue;
    else if (!a.name) a.name = tok;
  }
  if (times[0]) a.dur = times[0];
  if (times[1]) a.delay = times[1];
  return a;
}
const composeAnimation = (a) => `${a.name} ${a.dur} ${a.easing} ${a.delay} ${a.iter} ${a.dir} ${a.fill}`;
const ms = (t) => (t.endsWith('ms') ? parseFloat(t) : parseFloat(t) * 1000);

function parseTransition(value) {
  if (!value || value.includes(',')) return value ? { custom: true } : null;
  const toks = splitTopLevel(value, /\s/).filter(Boolean);
  const t = { prop: 'all', dur: '300ms', easing: 'ease', delay: '0ms' };
  const times = [];
  for (const tok of toks) {
    if (TIME.test(tok)) times.push(tok);
    else if (EASE_KW.has(tok) || /^(cubic-bezier|steps)\(/.test(tok)) t.easing = tok;
    else t.prop = tok;
  }
  if (times[0]) t.dur = times[0];
  if (times[1]) t.delay = times[1];
  return t;
}

// ---------- small controls ----------
function selectOf(options, value, onChange) {
  const sel = h('select');
  options.forEach(([v, l]) => sel.appendChild(h('option', { value: v, text: l })));
  if (!options.some(([v]) => v === value)) sel.appendChild(h('option', { value, text: value }));
  sel.value = value;
  sel.addEventListener('change', () => onChange(sel.value));
  return sel;
}
function msInput(value, onChange, label = 'ms') {
  const i = h('input', { type: 'text', spellcheck: 'false', value: String(Math.round(ms(value))) });
  i.addEventListener('change', () => { const n = parseFloat(i.value); if (!Number.isNaN(n) && n >= 0) onChange(Math.round(n) + 'ms'); });
  return h('div', { class: 'line' }, [i, h('span', { class: 'unitlab', text: label })]);
}
const row = (label, ctl) => h('div', { class: 'fld' }, [h('label', { text: label }), h('div', { class: 'ctl' }, [ctl])]);

// ---------- the section ----------
export function buildAnimationSection(ctx) {
  const root = h('div', { class: 'anim' });
  const section = ctx.acc('Animation', 'anim', [root]);
  let lastKey = null;

  const redraw = () => {
    const node = selectedNode();
    if (!node) return;
    const sel = currentSelector(node);
    const animVal = declaredValue(node, 'animation', BASE);
    const transVal = declaredValue(node, 'transition', BASE);
    const a = parseAnimation(animVal);
    const kf = a && a.name ? findKeyframes(S.project.sheet, a.name) : null;
    const key = JSON.stringify([node.uid, sel, animVal, transVal, kf && kf.text, allKeyframeNames(S.project.sheet).join(',')]);
    if (key === lastKey || containsFocus(root)) return;
    lastKey = key;
    root.textContent = '';
    root.appendChild(h('div', { class: 'animnote', text: 'Transitions and animations are saved on the element itself, not on a breakpoint or hover state.' }));
    root.appendChild(transitionBlock(node, parseTransition(transVal)));
    root.appendChild(animationBlock(node, a, kf));
    section.querySelector('.badge')?.remove();
    const on = (animVal ? 1 : 0) + (transVal ? 1 : 0);
    if (on) section.querySelector('.acc-h').appendChild(h('span', { class: 'badge', text: `${on} active` }));
  };
  return { el: section, update: redraw };
}

function write(node, decls, key) { applyStyle(node, decls, key, BASE); }

function transitionBlock(node, t) {
  const box = h('div', { class: 'subblock' }, [h('h4', { text: 'Transition' })]);
  const enable = h('input', { type: 'checkbox' });
  enable.checked = !!t;
  box.appendChild(h('label', { class: 'checkrow' }, [enable, h('span', { text: 'Smooth change when the element is hovered, focused or resized' })]));
  const state = t && !t.custom ? t : { prop: 'all', dur: '300ms', easing: 'ease', delay: '0ms' };
  const save = (patch) => { Object.assign(state, patch); write(node, { transition: `${state.prop} ${state.dur} ${state.easing} ${state.delay}`.replace(/ 0ms$/, '') }, `tr:${node.uid}`); };
  enable.addEventListener('change', () => (enable.checked ? save({}) : write(node, { transition: '' }, `tr:${node.uid}`)));
  if (t && t.custom) { box.appendChild(h('p', { class: 'tip', text: 'This element has several transitions. Edit them in the CSS panel.' })); return box; }
  if (!t) return box;
  box.appendChild(row('Property', selectOf(T_PROPS.map((p) => [p, p]), state.prop, (v) => save({ prop: v }))));
  box.appendChild(row('Duration', msInput(state.dur, (v) => save({ dur: v }))));
  box.appendChild(row('Easing', selectOf(EASINGS, state.easing, (v) => save({ easing: v }))));
  box.appendChild(row('Delay', msInput(state.delay, (v) => save({ delay: v }))));
  box.appendChild(h('p', { class: 'tip', text: 'Now switch the State (top of this panel) to Hover and change colors or size to see it animate.' }));
  return box;
}

function animationBlock(node, a, kf) {
  const sheet = S.project.sheet;
  const box = h('div', { class: 'subblock' }, [h('h4', { text: 'Keyframe animation' })]);
  const existing = allKeyframeNames(sheet).filter((n) => !PRESETS[n]);
  const options = [['', 'None'], ...Object.keys(PRESETS).map((n) => [n, n.replace('-', ' ')]), ...existing.map((n) => [n, n + ' (yours)'])];
  const current = a && !a.custom ? a.name : '';

  const choose = (name) => {
    if (!name) { write(node, { animation: '' }, `an:${node.uid}`); return; }
    const d = PRESET_DEFAULTS[name] || {};
    const next = { name, dur: '600ms', delay: '0ms', easing: d.easing || 'ease', iter: d.iter || '1', dir: 'normal', fill: 'both', ...(a && !a.custom ? { dur: a.dur, delay: a.delay, easing: d.easing || a.easing, iter: d.iter || a.iter, dir: a.dir, fill: a.fill } : {}) };
    commit(() => {
      if (PRESETS[name] && !findKeyframes(S.project.sheet, name)) S.project.sheet.push({ type: 'raw', text: stringifyKeyframes(name, PRESETS[name]) });
      const live = findByUid(S.project.body, node.uid) || node;
      setDecl(S.project.sheet, ensureSelector(live), 'animation', composeAnimation(next), null);
    }, { coalesce: `an:${node.uid}` });
    setTimeout(() => replayAnimation(node.uid), 60);
  };
  box.appendChild(row('Animation', selectOf(options, current, choose)));
  if (!a) return box;
  if (a.custom) { box.appendChild(h('p', { class: 'tip', text: 'This element has several animations. Edit them in the CSS panel.' })); return box; }

  const save = (patch) => { Object.assign(a, patch); write(node, { animation: composeAnimation(a) }, `an:${node.uid}`); };
  box.appendChild(row('Duration', msInput(a.dur, (v) => save({ dur: v }))));
  box.appendChild(row('Delay', msInput(a.delay, (v) => save({ delay: v }))));
  box.appendChild(row('Easing', selectOf(EASINGS, a.easing, (v) => save({ easing: v }))));
  box.appendChild(row('Repeat', selectOf([['1', 'once'], ['2', '2 times'], ['3', '3 times'], ['infinite', 'forever']], a.iter, (v) => save({ iter: v }))));
  box.appendChild(row('Direction', selectOf([['normal', 'normal'], ['reverse', 'reverse'], ['alternate', 'back and forth'], ['alternate-reverse', 'back and forth, reversed']], a.dir, (v) => save({ dir: v }))));
  box.appendChild(row('After', selectOf([['both', 'keep first and last frame'], ['forwards', 'keep last frame'], ['backwards', 'start at first frame'], ['none', 'go back to normal']], a.fill, (v) => save({ fill: v }))));

  const play = h('button', { class: 'tog on', text: 'Play' });
  play.addEventListener('click', () => { clearScrub(node.uid); replayAnimation(node.uid); });
  const scrub = h('input', { type: 'range', min: '0', max: '100', value: '0', title: 'Drag to see any moment of the animation' });
  scrub.addEventListener('input', () => scrubAnimation(node.uid, Number(scrub.value), ms(a.dur)));
  scrub.addEventListener('change', () => { /* keep the chosen frame visible until Play */ });
  box.appendChild(h('div', { class: 'fld' }, [h('label', { text: 'Preview' }), h('div', { class: 'ctl' }, [h('div', { class: 'line' }, [play, scrub])])]));

  // respect reduced motion
  const rm = h('input', { type: 'checkbox' });
  const sel = currentSelector(node);
  const RM = '(prefers-reduced-motion: reduce)';
  rm.checked = !!(sel && findRule(S.project.sheet, sel, RM));
  rm.addEventListener('change', () => applyStyle(node, rm.checked ? { animation: 'none', transition: 'none' } : { animation: '', transition: '' }, null, { pseudo: '', media: RM }));
  box.appendChild(h('label', { class: 'checkrow' }, [rm, h('span', { text: 'Turn off for visitors who prefer reduced motion (recommended)' })]));

  if (kf) box.appendChild(keyframeEditor(a.name, kf));
  else box.appendChild(h('p', { class: 'tip', text: `No @keyframes named "${a.name}" exists yet. Pick a preset or add it in the CSS panel.` }));
  return box;
}

// ---------- keyframe editor with a timeline ----------
let selectedStop = 0;
function keyframeEditor(name, kf) {
  const stops = parseKeyframes(kf.text);
  if (selectedStop >= stops.length) selectedStop = 0;
  const wrap = h('div', { class: 'kfeditor' }, [h('h4', { text: `Keyframes: ${name}` })]);
  const save = () => setKeyframes(name, stops);

  // timeline: one marker per stop, positioned by its (first) percentage
  const bar = h('div', { class: 'timeline' }, [h('div', { class: 'tl-track' })]);
  stops.forEach((s, i) => {
    const pct = parseFloat(s.offset.split(',')[0]) || (s.offset.startsWith('to') ? 100 : 0);
    const m = h('button', { class: 'tl-mark' + (i === selectedStop ? ' on' : ''), title: s.offset });
    m.style.left = Math.max(0, Math.min(100, pct)) + '%';
    m.addEventListener('click', () => { selectedStop = i; refreshEditor(); });
    bar.appendChild(m);
  });
  const ticks = h('div', { class: 'tl-ticks' }, ['0%', '25%', '50%', '75%', '100%'].map((t) => h('span', { text: t })));
  wrap.appendChild(bar);
  wrap.appendChild(ticks);

  const stop = stops[selectedStop];
  if (stop) {
    const f = stopFields(stop);
    const upd = () => { stop.decls = fieldsToDecls(f); save(); };
    const num = (label, key, ph) => {
      const i = h('input', { type: 'text', spellcheck: 'false', value: f[key], placeholder: ph });
      i.addEventListener('change', () => { f[key] = i.value.trim(); upd(); });
      return h('div', { class: 'kfcell' }, [h('span', { text: label }), i]);
    };
    const off = h('input', { type: 'text', spellcheck: 'false', value: stop.offset });
    off.addEventListener('change', () => { stop.offset = off.value.trim() || stop.offset; stops.sort((a, b) => parseFloat(a.offset) - parseFloat(b.offset)); save(); });
    const del = h('button', { class: 'mini', title: 'Remove this keyframe' });
    del.innerHTML = icon('trash', 13);
    del.addEventListener('click', () => { if (stops.length > 1) { stops.splice(selectedStop, 1); selectedStop = 0; save(); } });
    const addBtn = h('button', { class: 'mini', text: 'Add keyframe' });
    addBtn.addEventListener('click', () => { stops.push({ offset: '50%', decls: [['opacity', '1']] }); stops.sort((a, b) => parseFloat(a.offset) - parseFloat(b.offset)); selectedStop = stops.findIndex((s) => s.offset === '50%'); save(); });
    wrap.appendChild(h('div', { class: 'kfhead' }, [h('span', { text: 'At' }), off, del, addBtn]));
    wrap.appendChild(h('div', { class: 'kfgrid' }, [num('Opacity', 'opacity', '1'), num('Move X', 'x', '0px'), num('Move Y', 'y', '0px'), num('Scale', 'scale', '1'), num('Rotate', 'rotate', '0deg')]));
    const extra = h('input', { type: 'text', spellcheck: 'false', value: f.extra.map(([p, v]) => `${p}: ${v}`).join('; '), placeholder: 'other CSS, e.g. background-color: red' });
    extra.addEventListener('change', () => {
      f.extra = extra.value.split(';').map((x) => x.trim()).filter(Boolean).map((x) => { const i = x.indexOf(':'); return i > 0 ? [x.slice(0, i).trim(), x.slice(i + 1).trim()] : null; }).filter(Boolean);
      upd();
    });
    wrap.appendChild(h('div', { class: 'kfextra' }, [h('span', { text: 'More' }), extra]));
  }
  function refreshEditor() { const parent = wrap.parentNode; if (!parent) return; parent.replaceChild(keyframeEditor(name, findKeyframes(S.project.sheet, name) || kf), wrap); }
  return wrap;
}
