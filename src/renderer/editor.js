// A small code editor on top of a <textarea>: syntax colors, line numbers, and VS Code style line shortcuts.
//   Alt+Up / Alt+Down              move the line(s)
//   Shift+Alt+Up / Shift+Alt+Down  copy the line(s) up / down
//   Ctrl+Shift+K                   delete the line(s)
//   Ctrl+/                         comment / uncomment
//   Tab / Shift+Tab                indent / outdent       Enter keeps the indentation

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const sp = (cls, text) => (text ? `<span class="${cls}">${esc(text)}</span>` : '');

// ---------- highlighters ----------
function highlightText(text) {
  let out = '';
  let last = 0;
  const re = /&[a-zA-Z0-9#]+;/g;
  let m;
  while ((m = re.exec(text))) { out += esc(text.slice(last, m.index)) + sp('t-ent', m[0]); last = m.index + m[0].length; }
  return out + esc(text.slice(last));
}

export function highlightHtml(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  const TAG = /<(\/?)([a-zA-Z][^\s>\/]*)/y;
  const DOCTYPE = /<![a-zA-Z][^>]*>?/y;
  while (i < n) {
    if (src.startsWith('<!--', i)) {
      const e = src.indexOf('-->', i + 4);
      const end = e < 0 ? n : e + 3;
      out += sp('t-com', src.slice(i, end));
      i = end;
      continue;
    }
    DOCTYPE.lastIndex = i;
    if (src[i] === '<' && src[i + 1] === '!' && DOCTYPE.test(src)) { out += sp('t-kw', src.slice(i, DOCTYPE.lastIndex)); i = DOCTYPE.lastIndex; continue; }
    TAG.lastIndex = i;
    const m = src[i] === '<' ? TAG.exec(src) : null;
    if (m) {
      const name = m[2];
      out += sp('t-punc', '<' + m[1]) + sp('t-tag', name);
      i = TAG.lastIndex;
      // attributes
      while (i < n && src[i] !== '>') {
        const ws = /^\s+/.exec(src.slice(i, i + 200));
        if (ws) { out += ws[0]; i += ws[0].length; continue; }
        if (src[i] === '/') { out += sp('t-punc', '/'); i++; continue; }
        if (src[i] === '=') {
          out += sp('t-punc', '=');
          i++;
          const q = src[i];
          if (q === '"' || q === "'") {
            let e = src.indexOf(q, i + 1);
            e = e < 0 ? n : e + 1;
            out += sp('t-str', src.slice(i, e));
            i = e;
          } else {
            const u = /^[^\s>]+/.exec(src.slice(i, i + 400));
            if (u) { out += sp('t-str', u[0]); i += u[0].length; }
          }
          continue;
        }
        const a = /^[^\s=>\/]+/.exec(src.slice(i, i + 200));
        if (a) { out += sp('t-attr', a[0]); i += a[0].length; } else { out += esc(src[i]); i++; }
      }
      if (i < n) { out += sp('t-punc', '>'); i++; }
      const lower = name.toLowerCase();
      if (!m[1] && (lower === 'style' || lower === 'script')) {
        const close = src.toLowerCase().indexOf('</' + lower, i);
        const end = close < 0 ? n : close;
        const inner = src.slice(i, end);
        out += lower === 'style' ? highlightCss(inner) : highlightJs(inner);
        i = end;
      }
      continue;
    }
    let j = src.indexOf('<', i + 1);
    if (j < 0) j = n;
    out += highlightText(src.slice(i, j));
    i = j;
  }
  return out;
}

const VALUE_TOKENS = /("[^"]*"?|'[^']*'?)|(url\()|(#[0-9a-fA-F]{3,8}\b)|(!important)|(-?(?:\d+\.?\d*|\.\d+)(?:%|[a-zA-Z]+)?)|([a-zA-Z-]+)(?=\()|([(),])/g;
function highlightValue(v) {
  let out = '';
  let last = 0;
  let m;
  VALUE_TOKENS.lastIndex = 0;
  while ((m = VALUE_TOKENS.exec(v))) {
    out += esc(v.slice(last, m.index));
    if (m[1]) out += sp('t-str', m[1]);
    else if (m[2]) out += sp('t-fn', 'url') + sp('t-punc', '(');
    else if (m[3]) out += sp('t-col', m[3]);
    else if (m[4]) out += sp('t-imp', m[4]);
    else if (m[5]) out += sp('t-num', m[5]);
    else if (m[6]) out += sp('t-fn', m[6]);
    else out += sp('t-punc', m[7]);
    last = m.index + m[0].length;
  }
  return out + esc(v.slice(last));
}

function highlightSelector(s) {
  return esc(s).replace(/(\.[\w-]+|#[\w-]+)/g, '<span class="t-sel">$1</span>')
    .replace(/(::?[\w-]+)/g, '<span class="t-kw">$1</span>')
    .replace(/(\[[^\]]*\])/g, '<span class="t-attr">$1</span>');
}

export function highlightCss(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  const stack = []; // 'rules' (selectors / nested rules) or 'decls'
  const top = () => stack[stack.length - 1] || 'rules';
  const NESTED_AT = /^@(media|supports|layer|container|keyframes|-webkit-keyframes|document)\b/i;
  while (i < n) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '*') {
      const e = src.indexOf('*/', i + 2);
      const end = e < 0 ? n : e + 2;
      out += sp('t-com', src.slice(i, end));
      i = end;
      continue;
    }
    if (/\s/.test(c)) { out += c; i++; continue; }
    if (c === '}') { out += sp('t-punc', '}'); stack.pop(); i++; continue; }
    if (c === ';') { out += sp('t-punc', ';'); i++; continue; }
    if (top() === 'decls') {
      const colon = src.indexOf(':', i);
      const brace = src.indexOf('}', i);
      const open = src.indexOf('{', i);
      if (colon < 0 || (brace >= 0 && brace < colon)) { out += esc(c); i++; continue; }
      if (open >= 0 && open < colon) { // nested rule inside a rule
        out += highlightSelector(src.slice(i, open));
        i = open;
        continue;
      }
      out += sp('t-prop', src.slice(i, colon)) + sp('t-punc', ':');
      i = colon + 1;
      let j = i;
      let paren = 0;
      let quote = '';
      while (j < n) {
        const d = src[j];
        if (quote) { if (d === quote) quote = ''; }
        else if (d === '"' || d === "'") quote = d;
        else if (d === '(') paren++;
        else if (d === ')') paren = Math.max(0, paren - 1);
        else if (paren === 0 && (d === ';' || d === '}')) break;
        j++;
      }
      out += highlightValue(src.slice(i, j));
      i = j;
      continue;
    }
    // prelude: selector or at-rule
    let j = i;
    let quote = '';
    let paren = 0;
    while (j < n) {
      const d = src[j];
      if (quote) { if (d === quote) quote = ''; }
      else if (d === '"' || d === "'") quote = d;
      else if (d === '(') paren++;
      else if (d === ')') paren = Math.max(0, paren - 1);
      else if (paren === 0 && (d === '{' || d === ';' || d === '}')) break;
      j++;
    }
    const prelude = src.slice(i, j);
    if (prelude.trim().startsWith('@')) {
      const m = /^(\s*)(@[\w-]+)([\s\S]*)$/.exec(prelude);
      out += esc(m[1]) + sp('t-at', m[2]) + sp('t-kw', m[3]);
    } else if (/^\s*(from|to|\d+(\.\d+)?%)(\s*,\s*(from|to|\d+(\.\d+)?%))*\s*$/.test(prelude)) {
      out += sp('t-num', prelude);
    } else {
      out += highlightSelector(prelude);
    }
    i = j;
    if (src[i] === '{') {
      out += sp('t-punc', '{');
      stack.push(NESTED_AT.test(prelude.trim()) ? 'rules' : 'decls');
      i++;
    }
  }
  return out;
}

const JS_KW = new Set('const let var function return if else for while do switch case break continue new this class extends import export from default async await try catch finally throw typeof instanceof in of null undefined true false'.split(' '));
export function highlightJs(src) {
  return esc(src).replace(/(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(&quot;[^&]*?&quot;|"[^"\n]*"|'[^'\n]*'|`[^`]*`)|\b(\d+\.?\d*)\b|\b([A-Za-z_$][\w$]*)\b/g, (m, com, str, num, word) => {
    if (com) return `<span class="t-com">${com}</span>`;
    if (str) return `<span class="t-str">${str}</span>`;
    if (num) return `<span class="t-num">${num}</span>`;
    if (word && JS_KW.has(word)) return `<span class="t-kw">${word}</span>`;
    return m;
  });
}

// ---------- the editor ----------
export function createEditor(container, { language, id, label }) {
  const gutter = document.createElement('div');
  gutter.className = 'ce-gutter';
  const pre = document.createElement('pre');
  pre.className = 'ce-hl';
  pre.setAttribute('aria-hidden', 'true');
  const code = document.createElement('code');
  pre.appendChild(code);
  const ta = document.createElement('textarea');
  ta.className = 'ce-ta';
  ta.id = id;
  ta.spellcheck = false;
  ta.setAttribute('wrap', 'off');
  ta.setAttribute('aria-label', label);
  const main = document.createElement('div');
  main.className = 'ce-main';
  main.append(pre, ta);
  const wrap = document.createElement('div');
  wrap.className = 'ce';
  wrap.append(gutter, main);
  container.appendChild(wrap);

  const paint = () => {
    const v = ta.value;
    code.innerHTML = (language === 'css' ? highlightCss(v) : highlightHtml(v)) + '\n';
    const lines = v.split('\n').length;
    if (gutter.dataset.lines !== String(lines)) {
      gutter.dataset.lines = String(lines);
      gutter.textContent = Array.from({ length: lines }, (_, k) => k + 1).join('\n');
    }
  };
  const sync = () => { pre.scrollTop = ta.scrollTop; pre.scrollLeft = ta.scrollLeft; gutter.scrollTop = ta.scrollTop; };
  ta.addEventListener('input', paint);
  ta.addEventListener('scroll', sync);

  // programmatic value changes also repaint
  const desc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
  Object.defineProperty(ta, 'value', {
    get() { return desc.get.call(ta); },
    set(v) { desc.set.call(ta, v); paint(); }
  });

  const doc = () => ta.ownerDocument;
  const insert = (a, b, text, selS, selE) => {
    ta.focus();
    ta.setSelectionRange(a, b);
    if (!doc().execCommand('insertText', false, text)) ta.setRangeText(text, a, b, 'end');
    ta.setSelectionRange(selS, selE);
    paint();
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const lines = () => {
    const v = ta.value;
    const s = ta.selectionStart;
    let e = ta.selectionEnd;
    if (e > s && v[e - 1] === '\n') e--;
    const a = v.lastIndexOf('\n', s - 1) + 1;
    let b = v.indexOf('\n', e);
    if (b < 0) b = v.length;
    return { v, s: ta.selectionStart, e: ta.selectionEnd, a, b };
  };

  ta.addEventListener('keydown', (ev) => {
    const key = ev.key;
    const mod = ev.ctrlKey || ev.metaKey;
    if (ev.altKey && !mod && (key === 'ArrowUp' || key === 'ArrowDown')) {
      ev.preventDefault();
      const { v, s, e, a, b } = lines();
      const block = v.slice(a, b);
      if (ev.shiftKey) { // copy
        if (key === 'ArrowDown') insert(b, b, '\n' + block, s + block.length + 1, e + block.length + 1);
        else insert(a, a, block + '\n', s, e);
        return;
      }
      if (key === 'ArrowUp') {
        if (a === 0) return;
        const pa = v.lastIndexOf('\n', a - 2) + 1;
        const prev = v.slice(pa, a - 1);
        insert(pa, b, block + '\n' + prev, s - prev.length - 1, e - prev.length - 1);
      } else {
        if (b >= v.length) return;
        let nb = v.indexOf('\n', b + 1);
        if (nb < 0) nb = v.length;
        const next = v.slice(b + 1, nb);
        insert(a, nb, next + '\n' + block, s + next.length + 1, e + next.length + 1);
      }
      return;
    }
    if (mod && ev.shiftKey && key.toLowerCase() === 'k') {
      ev.preventDefault();
      const { v, a, b } = lines();
      if (b < v.length) insert(a, b + 1, '', a, a);
      else if (a > 0) insert(a - 1, b, '', a - 1, a - 1);
      else insert(a, b, '', 0, 0);
      return;
    }
    if (mod && key === '/') {
      ev.preventDefault();
      const { v, s, e, a, b } = lines();
      const rows = v.slice(a, b).split('\n');
      const [open, close] = language === 'css' ? ['/* ', ' */'] : ['<!-- ', ' -->'];
      const all = rows.every((r) => !r.trim() || (r.trim().startsWith(open.trim()) && r.trim().endsWith(close.trim())));
      const next = rows.map((r) => {
        if (!r.trim()) return r;
        const ind = /^\s*/.exec(r)[0];
        const body = r.slice(ind.length);
        return all ? ind + body.replace(open, '').replace(open.trim(), '').replace(new RegExp(`\\s?${close.trim().replace(/[*]/g, '\\*')}$`), '') : ind + open + body + close;
      });
      const text = next.join('\n');
      insert(a, b, text, Math.max(a, s + (text.length - (b - a))), e + (text.length - (b - a)));
      return;
    }
    if (key === 'Tab') {
      ev.preventDefault();
      const { v, s, e, a, b } = lines();
      if (ev.shiftKey || (s !== e && v.slice(s, e).includes('\n'))) {
        const rows = v.slice(a, b).split('\n');
        const next = rows.map((r) => (ev.shiftKey ? r.replace(/^( {1,2}|\t)/, '') : '  ' + r));
        const text = next.join('\n');
        insert(a, b, text, a, a + text.length);
      } else {
        insert(s, e, '  ', s + 2, s + 2);
      }
      return;
    }
    if (key === 'Enter' && !mod && !ev.shiftKey && !ev.altKey) {
      const s = ta.selectionStart;
      const v = ta.value;
      const lineStart = v.lastIndexOf('\n', s - 1) + 1;
      const ind = /^[ \t]*/.exec(v.slice(lineStart, s))[0];
      const before = v[s - 1];
      const extra = before === '{' ? '  ' : '';
      ev.preventDefault();
      insert(s, ta.selectionEnd, '\n' + ind + extra, s + 1 + ind.length + extra.length, s + 1 + ind.length + extra.length);
    }
  });

  paint();
  return { textarea: ta, paint };
}
