// @keyframes presets and conversion between CSS text and a list of stops.
import { splitTopLevel } from './cssParser.js';

// ---------- keyframe presets ----------
const S_ = (offset, decls) => ({ offset, decls });
export const PRESETS = {
  'fade-in': [S_('0%', [['opacity', '0']]), S_('100%', [['opacity', '1']])],
  'fade-out': [S_('0%', [['opacity', '1']]), S_('100%', [['opacity', '0']])],
  'slide-up': [S_('0%', [['opacity', '0'], ['transform', 'translateY(24px)']]), S_('100%', [['opacity', '1'], ['transform', 'translateY(0)']])],
  'slide-down': [S_('0%', [['opacity', '0'], ['transform', 'translateY(-24px)']]), S_('100%', [['opacity', '1'], ['transform', 'translateY(0)']])],
  'slide-left': [S_('0%', [['opacity', '0'], ['transform', 'translateX(24px)']]), S_('100%', [['opacity', '1'], ['transform', 'translateX(0)']])],
  'slide-right': [S_('0%', [['opacity', '0'], ['transform', 'translateX(-24px)']]), S_('100%', [['opacity', '1'], ['transform', 'translateX(0)']])],
  'zoom-in': [S_('0%', [['opacity', '0'], ['transform', 'scale(0.8)']]), S_('100%', [['opacity', '1'], ['transform', 'scale(1)']])],
  'zoom-out': [S_('0%', [['opacity', '0'], ['transform', 'scale(1.2)']]), S_('100%', [['opacity', '1'], ['transform', 'scale(1)']])],
  pulse: [S_('0%, 100%', [['transform', 'scale(1)']]), S_('50%', [['transform', 'scale(1.06)']])],
  bounce: [S_('0%, 20%, 50%, 80%, 100%', [['transform', 'translateY(0)']]), S_('40%', [['transform', 'translateY(-18px)']]), S_('60%', [['transform', 'translateY(-9px)']])],
  shake: [S_('0%, 100%', [['transform', 'translateX(0)']]), S_('20%, 60%', [['transform', 'translateX(-8px)']]), S_('40%, 80%', [['transform', 'translateX(8px)']])],
  spin: [S_('0%', [['transform', 'rotate(0deg)']]), S_('100%', [['transform', 'rotate(360deg)']])]
};
export const PRESET_DEFAULTS = { pulse: { iter: 'infinite' }, spin: { iter: 'infinite', easing: 'linear' }, bounce: { iter: '1' }, shake: { iter: '1' } };

// ---------- @keyframes text <-> stops ----------
export function kfName(item) {
  const m = item.type === 'raw' && /^@keyframes\s+([^\s{]+)/i.exec(item.text);
  return m ? m[1] : null;
}
export const findKeyframes = (sheet, name) => sheet.find((it) => kfName(it) === name) || null;
export const allKeyframeNames = (sheet) => sheet.map(kfName).filter(Boolean);

export function parseKeyframes(text) {
  const open = text.indexOf('{');
  const close = text.lastIndexOf('}');
  const body = open >= 0 ? text.slice(open + 1, close > open ? close : text.length) : '';
  const stops = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(body))) {
    const decls = splitTopLevel(m[2].replace(/\/\*[\s\S]*?\*\//g, ''), /;/)
      .map((x) => x.trim())
      .filter(Boolean)
      .map((x) => { const i = x.indexOf(':'); return i > 0 ? [x.slice(0, i).trim(), x.slice(i + 1).trim()] : null; })
      .filter(Boolean);
    stops.push({ offset: m[1].trim().replace(/\s+/g, ' ').replace(/\s*,\s*/g, ', '), decls });
  }
  return stops;
}

export function stringifyKeyframes(name, stops) {
  const lines = stops.map((s) => `  ${s.offset} { ${s.decls.map(([p, v]) => `${p}: ${v};`).join(' ')} }`);
  return `@keyframes ${name} {\n${lines.join('\n')}\n}`;
}

