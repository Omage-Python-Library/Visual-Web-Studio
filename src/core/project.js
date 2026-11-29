// A project = one HTML page + one stylesheet.
//   { name, lang, htmlAttrs, title, head: [nodes], body: node, sheet: [css items], cssFile }
import { createElement as el, createText as t, isTag, syncUidCounter } from './tree.js';
import { parseDocument } from './htmlParser.js';
import { parseCss } from './cssParser.js';
import { stringifyCss } from './cssGen.js';
import { generateDocument } from './htmlGen.js';

export const STARTER_CSS = `*,
*::before,
*::after {
  box-sizing: border-box;
}

body {
  margin: 0;
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  line-height: 1.5;
  color: #1f2430;
}

img {
  max-width: 100%;
  height: auto;
}
`;

export function ensureHead(p) {
  const metas = p.head.filter((n) => isTag(n, 'meta'));
  if (!metas.some((n) => 'charset' in n.attrs)) p.head.unshift(el('meta', { charset: 'UTF-8' }));
  if (!metas.some((n) => String(n.attrs.name).toLowerCase() === 'viewport')) {
    const at = p.head.findIndex((n) => isTag(n, 'meta') && 'charset' in n.attrs) + 1;
    p.head.splice(at, 0, el('meta', { name: 'viewport', content: 'width=device-width, initial-scale=1' }));
  }
  const linked = p.head.some((n) => isTag(n, 'link') && String(n.attrs.rel).toLowerCase() === 'stylesheet' && n.attrs.href === p.cssFile);
  if (!linked) p.head.push(el('link', { rel: 'stylesheet', href: p.cssFile }));
  return p;
}

export function createProject() {
  const body = el('body', {}, [
    el('header', {}, [el('h1', {}, [t('My new page')]), el('p', {}, [t('Click an element to edit it, or add something from the left.')])])
  ]);
  const p = {
    name: 'Untitled',
    lang: 'en',
    htmlAttrs: {},
    title: 'My new page',
    head: [],
    body,
    sheet: parseCss(STARTER_CSS).items,
    cssFile: 'style.css'
  };
  return ensureHead(p);
}

export function projectFromHtml(html, css, { cssFile = 'style.css', name = 'Untitled' } = {}) {
  const doc = parseDocument(html, { extractStyles: true });
  const parsed = parseCss(css || '');
  const sheet = parsed.items;
  const warnings = [...doc.warnings, ...parsed.warnings];
  for (const block of doc.styles) {
    const r = parseCss(block);
    sheet.push(...r.items);
    warnings.push(...r.warnings);
  }
  const project = ensureHead({
    name, lang: doc.lang, htmlAttrs: doc.htmlAttrs, title: doc.title,
    head: doc.head, body: doc.body, sheet, cssFile
  });
  syncUidCounter(project.body);
  project.head.forEach(syncUidCounter);
  return { project, warnings };
}

export function generateHtmlFile(p, { minify = false } = {}) {
  return generateDocument(p, { pretty: !minify });
}

export function generateCssFile(p, { minify = false } = {}) {
  return stringifyCss(p.sheet, { optimize: true, minify });
}
