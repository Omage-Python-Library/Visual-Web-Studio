// Theme CSS is applied to the application's own interface, so it is restricted to CSS custom properties
// (colours, sizes) set on the root. It cannot hide, move or restyle individual controls such as permission prompts.
import { parseCss } from '../core/cssParser.js';

const ROOT_SELECTORS = /^(?::root|html|body|html\[data-theme=["']?(?:dark|light)["']?\]|\[data-theme=["']?(?:dark|light)["']?\]|:root\[data-theme=["']?(?:dark|light)["']?\])$/;
// Values are stored and later substituted by var(--x), so they must not be able to load anything either.
const VALUE_BAD = /url\s*\(|image-set\s*\(|(?:^|[^a-z0-9_-])(?:image|src|cross-fade|element|paint)\s*\(|attr\s*\(|expression\s*\(|@import|(?:java|vb)script:|<|\\/i;
export const THEME_MAX_BYTES = 100 * 1024;

export function validateThemeCss(text) {
  const bad = (reason) => ({ ok: false, reason });
  if (typeof text !== 'string') return bad('Theme CSS must be text.');
  if (text.length > THEME_MAX_BYTES) return bad('Theme CSS is too large.');
  const { items } = parseCss(text);
  const rules = [];
  for (const it of items) {
    if (it.type === 'comment') continue;
    if (it.type !== 'rule') return bad('Only plain rules are allowed (no @media, @import or other at-rules).');
    for (const sel of it.selector.split(',').map((s) => s.trim())) if (!ROOT_SELECTORS.test(sel)) return bad(`Selector "${sel.slice(0, 40)}" is not allowed. Use :root, html or [data-theme="dark"].`);
    for (const d of it.decls) {
      if (!/^--[A-Za-z0-9_-]{1,60}$/.test(d.prop)) return bad(`Only custom properties (--name) may be set, not "${d.prop.slice(0, 30)}".`);
      if (VALUE_BAD.test(d.value) || d.value.length > 300) return bad(`The value of ${d.prop} is not allowed.`);
    }
    rules.push(it);
  }
  const css = rules.map((r) => `${r.selector} { ${r.decls.map((d) => `${d.prop}: ${d.value};`).join(' ')} }`).join('\n');
  return { ok: true, css };
}
