// HTML output from the document tree.
//  pretty:   indented, readable
//  !pretty:  compact (used for export and for the canvas)
//  canvas:   adds data-nid="<uid>" to every element and skips scripts/comments
import { VOID, PRESERVE, isInlineContext, isTag } from './tree.js';

const BOOL_ATTRS = new Set(
  'allowfullscreen async autofocus autoplay checked controls default defer disabled formnovalidate hidden inert ismap itemscope loop multiple muted nomodule novalidate open playsinline readonly required reversed selected'.split(' ')
);

export function attrString(attrs) {
  return Object.entries(attrs)
    .map(([k, v]) => {
      v = String(v);
      if (v === '' && BOOL_ATTRS.has(k.toLowerCase())) return k;
      return `${k}="${v.replace(/"/g, '&quot;')}"`;
    })
    .join(' ');
}

const pad = (o, d) => (o.pretty ? '  '.repeat(d) : '');

export function renderNode(node, o, depth = 0) {
  if (node.type === 'text') return node.text;
  if (node.type === 'comment') return o.canvas || o.comments === false ? '' : `<!--${node.text}-->`;
  if (node.type !== 'element') return '';

  const tag = node.tag;
  const lower = tag.toLowerCase();
  if (o.canvas && lower === 'script') return '';

  const attrs = o.canvas ? { ...node.attrs, 'data-nid': String(node.uid) } : node.attrs;
  const a = attrString(attrs);
  const open = `<${tag}${a ? ' ' + a : ''}`;

  if (VOID.has(lower)) return open + '>';
  if (!node.children.length) return node.selfClosing ? `${open} />` : `${open}></${tag}>`;

  const flat = !o.pretty || PRESERVE.has(lower) || isInlineContext(node);
  let inner;
  if (flat) {
    inner = node.children.map((c) => renderNode(c, o, depth + 1)).join('');
  } else {
    const kids = node.children
      .map((c) => renderNode(c, o, depth + 1))
      .filter((s) => s !== '' && !(typeof s === 'string' && s.trim() === ''))
      .map((s) => pad(o, depth + 1) + s);
    inner = kids.length ? '\n' + kids.join('\n') + '\n' + pad(o, depth) : '';
  }
  return `${open}>${inner}</${tag}>`;
}

// Children of <body> as they appear in the editor canvas.
export function renderCanvasBody(body) {
  return body.children.map((c) => renderNode(c, { pretty: false, canvas: true })).join('');
}

export function canvasBodyAttrs(body) {
  return { ...body.attrs, 'data-nid': String(body.uid) };
}

export function generateDocument(p, { pretty = true } = {}) {
  const o = { pretty, comments: pretty };
  const nl = pretty ? '\n' : '';
  const ind = pretty ? '  ' : '';

  const isCharset = (n) => isTag(n, 'meta') && 'charset' in n.attrs;
  const isViewport = (n) => isTag(n, 'meta') && String(n.attrs.name).toLowerCase() === 'viewport';
  const first = p.head.filter((n) => isCharset(n) || isViewport(n));
  const rest = p.head.filter((n) => !isCharset(n) && !isViewport(n));
  const headLines = [
    ...first.map((n) => renderNode(n, o, 1)),
    `<title>${p.title}</title>`,
    ...rest.map((n) => renderNode(n, o, 1))
  ].filter(Boolean);

  const htmlAttrs = attrString({ ...(p.lang ? { lang: p.lang } : {}), ...p.htmlAttrs });
  const body = renderNode(p.body, o, 0);
  return (
    `<!DOCTYPE html>${nl}` +
    `<html${htmlAttrs ? ' ' + htmlAttrs : ''}>${nl}` +
    `<head>${nl}${headLines.map((l) => ind + l).join(nl)}${nl}</head>${nl}` +
    `${body}${nl}</html>${nl}`
  );
}
