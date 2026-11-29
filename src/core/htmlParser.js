// A small, forgiving HTML parser. It never throws: bad markup produces warnings.
import {
  createElement, createText, createComment, isTag, isInlineContext,
  VOID, RAW_TEXT, PRESERVE, nextUid
} from './tree.js';

const OPEN_RE = /<([a-zA-Z][^\s>\/]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/y;
const CLOSE_RE = /<\/([a-zA-Z][^\s>\/]*)[^>]*>/y;
const ATTR_RE = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

const P_CLOSERS = new Set(
  'address article aside blockquote div dl fieldset footer form h1 h2 h3 h4 h5 h6 header hr main nav ol p pre section table ul'.split(' ')
);
const OPTIONAL_END = new Set('p li dt dd option tr td th thead tbody tfoot'.split(' '));

function closesImplicitly(tag, top) {
  if (top === 'p' && P_CLOSERS.has(tag)) return true;
  switch (tag) {
    case 'li': return top === 'li';
    case 'dt': case 'dd': return top === 'dt' || top === 'dd';
    case 'option': return top === 'option';
    case 'tr': return top === 'td' || top === 'th' || top === 'tr';
    case 'td': case 'th': return top === 'td' || top === 'th';
    case 'thead': case 'tbody': case 'tfoot':
      return ['tr', 'td', 'th', 'thead', 'tbody', 'tfoot'].includes(top);
    default: return false;
  }
}

function parseAttrs(str, keepCase) {
  const attrs = {};
  ATTR_RE.lastIndex = 0;
  let m;
  while ((m = ATTR_RE.exec(str))) {
    const name = keepCase ? m[1] : m[1].toLowerCase();
    if (name in attrs) continue; // first one wins, like browsers
    attrs[name] = m[2] ?? m[3] ?? m[4] ?? '';
  }
  return attrs;
}

export function parseHtml(html) {
  const root = { uid: nextUid(), type: 'root', tag: '#root', attrs: {}, children: [] };
  const warnings = [];
  const stack = [root];
  const lower = html.toLowerCase();
  const n = html.length;
  const top = () => stack[stack.length - 1];
  const inSvg = () => stack.some((s) => s.tag && s.tag.toLowerCase() === 'svg');
  let i = 0;

  const pushText = (t) => {
    if (!t) return;
    const kids = top().children;
    const last = kids[kids.length - 1];
    if (last && last.type === 'text') last.text += t;
    else kids.push(createText(t));
  };

  while (i < n) {
    if (html[i] === '<') {
      if (html.startsWith('<!--', i)) {
        const end = html.indexOf('-->', i + 4);
        const stop = end < 0 ? n : end;
        top().children.push(createComment(html.slice(i + 4, stop)));
        i = end < 0 ? n : end + 3;
        continue;
      }
      if (html[i + 1] === '!' || html[i + 1] === '?') {
        const end = html.indexOf('>', i);
        i = end < 0 ? n : end + 1;
        continue;
      }
      CLOSE_RE.lastIndex = i;
      let m = CLOSE_RE.exec(html);
      if (m) {
        const name = m[1].toLowerCase();
        let at = -1;
        for (let k = stack.length - 1; k > 0; k--) {
          if (stack[k].tag.toLowerCase() === name) { at = k; break; }
        }
        if (at < 0) {
          warnings.push(`</${name}> has no matching opening tag`);
        } else {
          for (let k = stack.length - 1; k > at; k--) {
            const t = stack[k].tag.toLowerCase();
            if (!OPTIONAL_END.has(t)) warnings.push(`<${t}> is not closed before </${name}>`);
          }
          stack.length = at;
        }
        i = CLOSE_RE.lastIndex;
        continue;
      }
      OPEN_RE.lastIndex = i;
      m = OPEN_RE.exec(html);
      if (m) {
        const rawTag = m[1];
        const lowerTag = rawTag.toLowerCase();
        const svg = inSvg() || lowerTag === 'svg';
        const tag = svg ? rawTag : lowerTag;
        let attrStr = m[2];
        const selfClosing = /\/\s*$/.test(attrStr);
        if (selfClosing) attrStr = attrStr.replace(/\/\s*$/, '');
        while (stack.length > 1 && closesImplicitly(lowerTag, top().tag.toLowerCase())) stack.pop();
        const node = createElement(tag, parseAttrs(attrStr, svg));
        top().children.push(node);
        i = OPEN_RE.lastIndex;
        if (VOID.has(lowerTag)) continue;
        if (selfClosing) { node.selfClosing = true; continue; }
        if (RAW_TEXT.has(lowerTag)) {
          const idx = lower.indexOf('</' + lowerTag, i);
          const end = idx < 0 ? n : idx;
          if (end > i) node.children.push(createText(html.slice(i, end)));
          if (idx < 0) {
            warnings.push(`<${lowerTag}> is never closed`);
            i = n;
          } else {
            const gt = html.indexOf('>', idx);
            i = gt < 0 ? n : gt + 1;
          }
          continue;
        }
        stack.push(node);
        continue;
      }
    }
    let j = html.indexOf('<', i + 1);
    if (j < 0) j = n;
    pushText(html.slice(i, j));
    i = j;
  }

  for (let k = stack.length - 1; k > 0; k--) {
    const t = stack[k].tag.toLowerCase();
    if (!OPTIONAL_END.has(t)) warnings.push(`<${t}> is never closed`);
  }
  normalizeWhitespace(root);
  return { root, warnings };
}

// Drop whitespace-only text between block-level siblings (pure formatting).
export function normalizeWhitespace(node) {
  if (!node.children) return;
  const tag = (node.tag || '').toLowerCase();
  if (!PRESERVE.has(tag) && !isInlineContext(node)) {
    node.children = node.children.filter((c) => !(c.type === 'text' && c.text.trim() === ''));
  }
  node.children.forEach(normalizeWhitespace);
}

const HEAD_ONLY = new Set(['title', 'meta', 'link', 'base']);

export function parseDocument(html, { extractStyles = false } = {}) {
  const { root, warnings } = parseHtml(html);
  const htmlEl = root.children.find((c) => isTag(c, 'html'));
  const container = htmlEl || root;
  const headEl = container.children.find((c) => isTag(c, 'head'));
  const bodyEl = container.children.find((c) => isTag(c, 'body'));

  let head = headEl ? headEl.children.slice() : [];
  let body = bodyEl;
  if (!body) {
    body = createElement('body');
    const rest = container.children.filter((c) => c !== headEl);
    if (!headEl) {
      head = rest.filter((c) => c.type === 'element' && HEAD_ONLY.has(c.tag.toLowerCase()));
      body.children = rest.filter((c) => !head.includes(c));
    } else {
      body.children = rest;
    }
  }

  let title = '';
  const titleNode = head.find((c) => isTag(c, 'title'));
  if (titleNode) {
    title = titleNode.children.map((c) => c.text || '').join('');
    head = head.filter((c) => c !== titleNode);
  }

  const styles = [];
  if (extractStyles) {
    const takeStyles = (parent) => {
      parent.children = parent.children.filter((c) => {
        if (isTag(c, 'style')) { styles.push(c.children.map((t) => t.text).join('')); return false; }
        return true;
      });
      parent.children.forEach((c) => c.children && takeStyles(c));
    };
    const holder = { children: head };
    takeStyles(holder);
    head = holder.children;
    takeStyles(body);
  }

  const htmlAttrs = htmlEl ? { ...htmlEl.attrs } : {};
  const lang = htmlAttrs.lang ?? 'en';
  delete htmlAttrs.lang;
  return { lang, htmlAttrs, title, head, body, styles, warnings };
}
