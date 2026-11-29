// Content policy for HTML and CSS that extensions want to put into the user's page. Pure functions, no DOM.
//
// Policy (the single source of truth; docs/omg/developer-guide.md describes exactly this):
//  CSS  : no @import; no url() except url(#fragment) and small raster data: images; no other function that can load a
//         resource (image-set, image, src, cross-fade, element, paint, attr(... url)); no expression/behavior/-moz-binding;
//         no markup. CSS escapes (\75 rl) and comments are decoded/removed BEFORE checking, and the check is textual over the
//         whole stylesheet (also inside @media and strings), so it errs on the side of refusing.
//  HTML : no script-capable tags, no inline event handlers, no javascript:/vbscript:/data:text/html URLs (checked after decoding
//         HTML entities and removing the tabs/newlines browsers ignore inside URLs), no remote (http, https, ftp, ws, //host, file)
//         resource attributes (src, srcset, poster, data, background, action, formaction, ping, SVG image/use href); links with
//         <a href="https://..."> stay allowed because they only navigate when the user clicks. style="" attributes and <style>
//         elements must pass the CSS rules (after entity decoding).
// What it does not do: it is not a sanitizer that rewrites content. Unsafe content is refused as a whole, with a reason.

const NAMED = { quot: '"', amp: '&', lt: '<', gt: '>', apos: "'", colon: ':', lpar: '(', rpar: ')', sol: '/', bsol: '\\', tab: '\t', newline: '\n', semi: ';', comma: ',', period: '.', num: '#', excl: '!', lowbar: '_', hyphen: '-', dash: '-', commat: '@' };

/** Decode HTML character references the way a browser does in attribute values. Unknown named references are left as-is. */
export function decodeEntities(s) {
  return String(s).replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z][A-Za-z0-9]{1,31}));?/g, (m, dec, hex, name) => {
    if (name !== undefined) return Object.hasOwn(NAMED, name.toLowerCase()) ? NAMED[name.toLowerCase()] : m;
    const cp = dec !== undefined ? parseInt(dec, 10) : parseInt(hex, 16);
    return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : '�';
  });
}

/** Lower-cased CSS text with comments removed and escapes decoded, as the CSS parser would see identifiers. */
export function normalizeCss(css) {
  let s = String(css).replace(/\/\*[\s\S]*?(?:\*\/|$)/g, '');
  s = s.replace(/\\(?:([0-9a-fA-F]{1,6})[ \t\n\r\f]?|(\r\n|[\n\r\f])|([\s\S]))/g, (m, hex, nl, ch) => {
    if (hex !== undefined) { const cp = parseInt(hex, 16); return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : '�'; }
    if (nl !== undefined) return '';
    return ch;
  });
  return s.toLowerCase();
}

const DATA_IMAGE = /^data:image\/(?:png|jpe?g|gif|webp|avif);base64,[a-z0-9+/=\s]*$/i;
const MAX_DATA_URL = 60000;
const LOADERS = /(?:^|[^a-z0-9_-])(?:-webkit-|-moz-|-o-|-ms-)?(image-set|image|src|cross-fade|element|paint|-moz-element)\s*\(/;

/** Why this CSS is not allowed, or null. */
export function unsafeCssReason(css) {
  if (typeof css !== 'string') return 'CSS must be text.';
  for (const text of [css.toLowerCase(), normalizeCss(css)]) {
    if (/@import\b/.test(text)) return '@import is not allowed.';
    if (/<\s*\/?\s*(?:style|script)/.test(text)) return 'It contains markup.';
    if (/expression\s*\(|behavior\s*:|-moz-binding|(?:java|vb)script\s*:/.test(text)) return 'It contains an unsafe CSS construct.';
  }
  const n = normalizeCss(css);
  if (LOADERS.test(n)) return 'It uses a CSS function that can load external resources (image-set, image, src, cross-fade, element or paint).';
  if (/attr\s*\([^)]*\burl\b/.test(n)) return 'It uses attr() to build a URL.';
  let from = 0;
  for (;;) {
    const i = n.slice(from).search(/url\s*\(/);
    if (i < 0) break;
    const open = from + i + n.slice(from + i).indexOf('(') + 1;
    let j = open;
    while (j < n.length && /\s/.test(n[j])) j++;
    let value; let end;
    if (n[j] === '"' || n[j] === "'") { end = n.indexOf(n[j], j + 1); if (end < 0) return 'It contains a url() that is not closed.'; value = n.slice(j + 1, end); end = n.indexOf(')', end); }
    else { end = n.indexOf(')', j); if (end < 0) return 'It contains a url() that is not closed.'; value = n.slice(j, end); }
    if (end < 0) return 'It contains a url() that is not closed.';
    value = value.trim();
    // Use the original text for data: URLs so base64 case is preserved when it is checked.
    const ok = /^#[a-z0-9_-]+$/.test(value) || (value.length <= MAX_DATA_URL && DATA_IMAGE.test(value));
    if (!ok) return 'url() may only point to #fragments or small data: images. External or file URLs are not allowed.';
    from = end + 1;
  }
  return null;
}

const BLOCKED_TAGS = (allowHead) => new RegExp(`<\\s*\\/?\\s*(script|object|embed|applet|base|iframe|frame|frameset${allowHead ? '' : '|meta|link'})\\b`, 'i');
const TAG = /<([A-Za-z][A-Za-z0-9:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
const ATTR = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const RESOURCE_ATTRS = new Set(['src', 'srcset', 'poster', 'data', 'background', 'action', 'formaction', 'ping', 'manifest', 'longdesc', 'icon']);
const HREF_LOADERS = new Set(['image', 'use', 'feimage', 'script', 'link']);
const REMOTE = /^(?:(?:https?|ftp|file|ws|wss|blob):|\/\/|\\\\)/i;
// Browsers drop tabs, newlines and control characters inside URLs, so `java<TAB>script:` still runs.
const F = String.fromCharCode;
const IGNORED_IN_URLS = new RegExp('[' + F(0) + '-' + F(0x20) + F(0x7f) + '-' + F(0x9f) + F(0xad) + F(0x200b) + '-' + F(0x200f) + F(0x2028) + F(0x2029) + F(0xfeff) + ']', 'g');
const cleanUrl = (v) => decodeEntities(v).replace(IGNORED_IN_URLS, '').toLowerCase();

function attrProblem(tag, name, rawValue) {
  const lname = name.toLowerCase();
  if (lname.startsWith('on')) return 'It contains an inline event handler (onclick and similar).';
  const value = rawValue === undefined ? '' : rawValue;
  const url = cleanUrl(value);
  if (/^(?:java|vb)script:/.test(url) || /^data:text\/html/.test(url) || /^data:(?:application\/xhtml|image\/svg)/.test(url) && lname !== 'style') return 'It contains a script or HTML URL.';
  if (lname === 'style') { const r = unsafeCssReason(decodeEntities(value)); if (r) return `A style attribute is not allowed: ${r}`; return null; }
  const isResource = RESOURCE_ATTRS.has(lname) || ((lname === 'href' || lname === 'xlink:href') && HREF_LOADERS.has(tag));
  if (isResource) {
    const parts = lname === 'srcset' ? decodeEntities(value).split(',').map((p) => p.trim().split(/\s+/)[0] || '') : [decodeEntities(value)];
    for (const p of parts) if (REMOTE.test(p.replace(IGNORED_IN_URLS, ''))) return 'It loads something from the internet (a remote src, srcset, poster, data or action URL). Remote resources are not allowed.';
  }
  if (tag === 'meta' && lname === 'http-equiv' && /refresh/i.test(decodeEntities(value))) return 'A meta refresh is not allowed.';
  return null;
}

/** Why this HTML is not allowed, or null. */
export function unsafeHtmlReason(html, { allowHead = false } = {}) {
  if (typeof html !== 'string') return 'HTML must be text.';
  if (BLOCKED_TAGS(allowHead).test(html)) return 'It contains a tag that can run code or load other pages (script, iframe, object, embed, base' + (allowHead ? '' : ', meta, link') + ').';
  for (const m of html.matchAll(TAG)) {
    const tag = m[1].toLowerCase();
    let sawAttr = false;
    for (const a of m[2].matchAll(ATTR)) {
      sawAttr = true;
      const r = attrProblem(tag, a[1], a[2] !== undefined ? a[2] : a[3] !== undefined ? a[3] : a[4]);
      if (r) return r;
    }
    void sawAttr;
    if (tag === 'link') {
      const href = [...m[2].matchAll(ATTR)].find((a) => a[1].toLowerCase() === 'href');
      const v = href ? decodeEntities(href[2] ?? href[3] ?? href[4] ?? '') : '';
      if (REMOTE.test(v.replace(IGNORED_IN_URLS, ''))) return 'A <link> to something on the internet is not allowed.';
    }
  }
  // An unquoted or odd attribute the scanner could miss is still caught by these coarse checks.
  if (/[\s"'/`]on[a-z]{3,20}\s*=/i.test(html)) return 'It contains an inline event handler (onclick and similar).';
  if (/(?:java|vb)script\s*:/i.test(html) || /data\s*:\s*text\/html/i.test(html)) return 'It contains a script or HTML URL.';
  for (const m of html.matchAll(/<style\b[^>]*>([\s\S]*?)(?:<\/style\s*>|$)/gi)) {
    const r = unsafeCssReason(decodeEntities(m[1]));
    if (r) return `A <style> element is not allowed: ${r}`;
  }
  return null;
}
