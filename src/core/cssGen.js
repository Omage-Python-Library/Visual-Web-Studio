// CSS output. `optimize` makes the code smaller without changing behavior
// (merges padding/margin sides, shortens hex colors, drops units on zero, removes empty rules
// and exact duplicates). `minify` additionally strips whitespace and comments.

const SIDES = ['top', 'right', 'bottom', 'left'];
const ZERO_UNIT_RE = /(^|[\s,(])0(?:\.0+)?(?:px|em|rem|pt|pc|cm|mm|in|vh|vw|vmin|vmax|ex|ch)(?![\w%.])/g;
const NO_ZERO_STRIP = new Set(['flex', 'flex-basis']);

const pad = (d) => '  '.repeat(d);
const hasQuoteOrUrl = (v) => /["']|url\(/i.test(v);

export function shorthand4(vals) {
  const [t, r, b, l] = vals;
  if (t === r && r === b && b === l) return t;
  if (t === b && r === l) return `${t} ${r}`;
  if (r === l) return `${t} ${r} ${b}`;
  return `${t} ${r} ${b} ${l}`;
}

export function optimizeValue(prop, value, { minify = false } = {}) {
  if (prop.startsWith('--')) return value.trim();
  let v = value.trim().replace(/\s+/g, ' ');
  if (!hasQuoteOrUrl(v)) {
    v = v.replace(/#[0-9a-fA-F]{3,8}\b/g, (m) => m.toLowerCase());
    v = v.replace(/#([0-9a-f])\1([0-9a-f])\2([0-9a-f])\3(?![0-9a-f])/g, '#$1$2$3');
    if (!/calc\(|var\(/i.test(v) && !NO_ZERO_STRIP.has(prop)) v = v.replace(ZERO_UNIT_RE, '$10');
    if (minify) {
      v = v.replace(/\s*,\s*/g, ',');
      v = v.replace(/(^|[\s,(])0\.(\d)/g, '$1.$2');
    }
  }
  return v;
}

export function optimizeDecls(decls, opts = {}) {
  let list = decls.map((d) => ({ prop: d.prop, value: optimizeValue(d.prop, d.value, opts) }));

  // drop earlier exact duplicates
  const seen = new Set();
  for (let i = list.length - 1; i >= 0; i--) {
    const key = list[i].prop + ':' + list[i].value;
    if (seen.has(key)) list.splice(i, 1);
    else seen.add(key);
  }

  // padding-top/right/bottom/left  ->  padding
  for (const base of ['padding', 'margin']) {
    const idxs = SIDES.map((s) => list.findIndex((d) => d.prop === `${base}-${s}`));
    if (idxs.some((i) => i < 0)) continue;
    if (list.some((d) => d.prop === base)) continue;
    if (idxs.some((i) => /!important/i.test(list[i].value))) continue;
    if (list.filter((d) => d.prop.startsWith(base + '-')).length !== 4) continue;
    const merged = { prop: base, value: shorthand4(idxs.map((i) => list[i].value)) };
    const first = Math.min(...idxs);
    list = list
      .map((d, i) => (i === first ? merged : d))
      .filter((_, i) => i === first || !idxs.includes(i));
  }
  return list;
}

function minifyRaw(text) {
  const noComments = text.replace(/\/\*[\s\S]*?\*\//g, '');
  if (/["']/.test(noComments)) return noComments.replace(/\s*\n\s*/g, ' ').trim();
  return noComments.replace(/\s*([{};,:])\s*/g, '$1').replace(/\s+/g, ' ').trim();
}

function itemText(it, depth, o) {
  switch (it.type) {
    case 'comment':
      return o.minify ? '' : `${pad(depth)}/*${it.text}*/`;
    case 'raw':
      return o.minify ? minifyRaw(it.text) : pad(depth) + it.text;
    case 'rule': {
      const decls = o.optimize || o.minify ? optimizeDecls(it.decls, o) : it.decls;
      if (!decls.length) return '';
      if (o.minify) {
        const sel = /["']/.test(it.selector) ? it.selector : it.selector.replace(/\s*([>+~,])\s*/g, '$1');
        return `${sel}{${decls.map((d) => `${d.prop}:${d.value}`).join(';')}}`;
      }
      return `${pad(depth)}${it.selector} {\n${decls.map((d) => `${pad(depth + 1)}${d.prop}: ${d.value};`).join('\n')}\n${pad(depth)}}`;
    }
    case 'at': {
      const inner = it.rules.map((r) => itemText(r, depth + 1, o)).filter(Boolean);
      if (!inner.length) return '';
      if (o.minify) {
        const prelude = it.prelude.replace(/\s*:\s*/g, ':').replace(/\s+/g, ' ');
        return `${prelude}{${inner.join('')}}`;
      }
      return `${pad(depth)}${it.prelude} {\n${inner.join('\n\n')}\n${pad(depth)}}`;
    }
    default:
      return '';
  }
}

export function stringifyCss(items, opts = {}) {
  const o = { optimize: false, minify: false, ...opts };
  const out = items.map((it) => itemText(it, 0, o)).filter(Boolean);
  if (o.minify) return out.join('');
  return out.length ? out.join('\n\n') + '\n' : '';
}
