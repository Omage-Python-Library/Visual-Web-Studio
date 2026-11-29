// CSS parser. Produces a list of items:
//   { type: 'rule', selector, decls: [{ prop, value }] }
//   { type: 'at', prelude: '@media (...)', rules: [...] }   (@media, @supports, @layer, @container)
//   { type: 'raw', text }       (@keyframes, @font-face, @import, nested CSS ... kept verbatim)
//   { type: 'comment', text }
// It never throws: problems are reported in `warnings`.

const NESTABLE_AT = /^@(media|supports|layer|container)\b/i;

function skipString(src, i, end) {
  const q = src[i];
  let j = i + 1;
  while (j < end) {
    if (src[j] === '\\') { j += 2; continue; }
    if (src[j] === q) return j;
    j++;
  }
  return end;
}

function scanPrelude(src, i, end) {
  let j = i;
  let paren = 0;
  while (j < end) {
    const c = src[j];
    if (c === '"' || c === "'") { j = skipString(src, j, end) + 1; continue; }
    if (c === '/' && src[j + 1] === '*') {
      const e = src.indexOf('*/', j + 2);
      j = e < 0 ? end : e + 2;
      continue;
    }
    if (c === '(') paren++;
    else if (c === ')') paren = Math.max(0, paren - 1);
    else if (paren === 0 && (c === '{' || c === ';' || c === '}')) return j;
    j++;
  }
  return end;
}

function matchBrace(src, open, end) {
  let depth = 0;
  let j = open;
  while (j < end) {
    const c = src[j];
    if (c === '"' || c === "'") { j = skipString(src, j, end) + 1; continue; }
    if (c === '/' && src[j + 1] === '*') {
      const e = src.indexOf('*/', j + 2);
      j = e < 0 ? end : e + 2;
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return j; }
    j++;
  }
  return -1;
}

export function splitTopLevel(str, sepRe) {
  const parts = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < str.length; i++) {
    const c = str[i];
    if (c === '"' || c === "'") {
      const e = skipString(str, i, str.length);
      cur += str.slice(i, e + 1);
      i = e;
      continue;
    }
    if (c === '(') depth++;
    else if (c === ')') depth = Math.max(0, depth - 1);
    if (depth === 0 && sepRe.test(c)) { parts.push(cur); cur = ''; continue; }
    cur += c;
  }
  parts.push(cur);
  return parts;
}

function parseDecls(body) {
  const clean = body.replace(/\/\*[\s\S]*?\*\//g, '');
  const decls = [];
  for (const part of splitTopLevel(clean, /;/)) {
    const t = part.trim();
    if (!t) continue;
    const colon = t.indexOf(':');
    if (colon <= 0) continue;
    const prop = t.slice(0, colon).trim();
    const value = t.slice(colon + 1).trim();
    if (!prop || !value) continue;
    decls.push({ prop: prop.startsWith('--') ? prop : prop.toLowerCase(), value });
  }
  return decls;
}

function parseBlock(src, start, end, warnings) {
  const items = [];
  let i = start;
  while (i < end) {
    while (i < end && /\s/.test(src[i])) i++;
    if (i >= end) break;
    if (src[i] === '/' && src[i + 1] === '*') {
      const e = src.indexOf('*/', i + 2);
      const stop = e < 0 || e >= end ? end : e;
      items.push({ type: 'comment', text: src.slice(i + 2, stop) });
      i = e < 0 || e >= end ? end : e + 2;
      continue;
    }
    const j = scanPrelude(src, i, end);
    const c = src[j];
    if (c === ';') {
      const text = src.slice(i, j + 1).trim();
      if (text !== ';') items.push({ type: 'raw', text });
      i = j + 1;
    } else if (c === '}') {
      warnings.push('Unexpected "}" in CSS');
      i = j + 1;
    } else if (c === '{') {
      const close = matchBrace(src, j, end);
      const bodyEnd = close < 0 ? end : close;
      if (close < 0) warnings.push('Missing "}" in CSS');
      const prelude = src.slice(i, j).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').trim();
      const body = src.slice(j + 1, bodyEnd);
      if (NESTABLE_AT.test(prelude)) {
        items.push({ type: 'at', prelude, rules: parseBlock(body, 0, body.length, warnings) });
      } else if (prelude.startsWith('@') || body.includes('{')) {
        items.push({ type: 'raw', text: src.slice(i, close < 0 ? end : close + 1).trim() });
      } else if (prelude) {
        items.push({ type: 'rule', selector: prelude, decls: parseDecls(body) });
      }
      i = close < 0 ? end : close + 1;
    } else {
      if (src.slice(i, end).trim()) warnings.push('Incomplete rule at end of CSS');
      break;
    }
  }
  return items;
}

export function parseCss(src) {
  const warnings = [];
  const items = parseBlock(src || '', 0, (src || '').length, warnings);
  return { items, warnings };
}
