import test from 'node:test';
import assert from 'node:assert/strict';

import { parseHtml, parseDocument } from '../src/core/htmlParser.js';
import { parseCss } from '../src/core/cssParser.js';
import { stringifyCss, optimizeDecls } from '../src/core/cssGen.js';
import { generateDocument, renderNode, renderCanvasBody } from '../src/core/htmlGen.js';
import { setDecl, findRule, getDecl, renameClass, uniqueClassName } from '../src/core/styles.js';
import {
  createElement as el, createText as tx, findParent, moveNode, cloneDeep,
  pathOf, nodeAtPath, isAncestorOrSelf, walk
} from '../src/core/tree.js';
import { createProject, projectFromHtml, generateHtmlFile, generateCssFile } from '../src/core/project.js';
import { validateAttr, attrsFor } from '../src/core/attrs.js';

const pretty = { pretty: true };

// ---------- HTML parser ----------

test('parses nested elements, attributes and text', () => {
  const { root, warnings } = parseHtml('<div class="a b" id=x><p>Hi <b>there</b></p><img src="a.png" alt=""></div>');
  assert.equal(warnings.length, 0);
  const div = root.children[0];
  assert.equal(div.tag, 'div');
  assert.deepEqual(div.attrs, { class: 'a b', id: 'x' });
  assert.equal(div.children[0].tag, 'p');
  assert.equal(div.children[1].tag, 'img');
  assert.equal(div.children[1].children.length, 0);
});

test('boolean attributes and quotes with > inside', () => {
  const { root } = parseHtml('<input required disabled value="a>b" data-x=\'q"r\'>');
  const a = root.children[0].attrs;
  assert.equal(a.required, '');
  assert.equal(a.disabled, '');
  assert.equal(a.value, 'a>b');
  assert.equal(a['data-x'], 'q"r');
});

test('never throws on broken markup and reports warnings', () => {
  const inputs = ['<div><span>', '</div>', '<<<>>>', '<div class="x', '<!-- open', '<a href=>', '<p><div></p>', ''];
  for (const html of inputs) {
    const r = parseHtml(html);
    assert.ok(r.root);
    assert.ok(Array.isArray(r.warnings));
  }
  assert.ok(parseHtml('<div><span>').warnings.some((w) => w.includes('never closed')));
  assert.ok(parseHtml('</div>').warnings.some((w) => w.includes('no matching')));
});

test('optional end tags (li, p) do not create nesting or warnings', () => {
  const { root, warnings } = parseHtml('<ul><li>One<li>Two</ul><p>A<p>B');
  assert.equal(warnings.length, 0);
  assert.equal(root.children[0].children.length, 2);
  assert.equal(root.children[1].tag, 'p');
  assert.equal(root.children[2].tag, 'p');
});

test('script and style content is kept raw', () => {
  const { root } = parseHtml('<script>if (a < b && c > d) { x("</div>"); }</script><p>ok</p>');
  assert.equal(root.children[0].children[0].text, 'if (a < b && c > d) { x("</div>"); }');
  assert.equal(root.children[1].tag, 'p');
});

test('svg keeps attribute and tag case, self-closing children', () => {
  const { root } = parseHtml('<svg viewBox="0 0 10 10"><linearGradient id="g"/><path d="M0 0"/></svg>');
  const svg = root.children[0];
  assert.ok('viewBox' in svg.attrs);
  assert.equal(svg.children[0].tag, 'linearGradient');
  assert.equal(svg.children.length, 2);
});

test('parseDocument splits head/body, title, lang and styles', () => {
  const html = `<!DOCTYPE html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><title>Hello</title>
  <style>p{color:red}</style></head><body class="x"><p>Hi</p></body></html>`;
  const d = parseDocument(html, { extractStyles: true });
  assert.equal(d.lang, 'fa');
  assert.deepEqual(d.htmlAttrs, { dir: 'rtl' });
  assert.equal(d.title, 'Hello');
  assert.deepEqual(d.styles, ['p{color:red}']);
  assert.equal(d.body.attrs.class, 'x');
  assert.equal(d.body.children[0].tag, 'p');
  assert.equal(d.head.some((n) => n.tag === 'style'), false);
});

test('parseDocument accepts fragments without html/body', () => {
  const d = parseDocument('<title>T</title><h1>Hi</h1>');
  assert.equal(d.title, 'T');
  assert.equal(d.body.children[0].tag, 'h1');
});

// ---------- HTML generator ----------

test('pretty output is indented and round-trips', () => {
  const src = '<div class="a"><h1>Title</h1><p>Some <b>bold</b> text</p><img src="x.png" alt=""></div>';
  const { root } = parseHtml(src);
  const out = renderNode(root.children[0], pretty, 0);
  assert.equal(
    out,
    '<div class="a">\n  <h1>Title</h1>\n  <p>Some <b>bold</b> text</p>\n  <img src="x.png" alt="">\n</div>'
  );
  const again = renderNode(parseHtml(out).root.children[0], pretty, 0);
  assert.equal(again, out);
});

test('inline neighbours keep whitespace so rendering does not change', () => {
  const { root } = parseHtml('<div><button>A</button> <button>B</button></div>');
  const out = renderNode(root.children[0], pretty, 0);
  assert.equal(out, '<div><button>A</button> <button>B</button></div>');
});

test('boolean attributes print bare, empty strings print as attr=""', () => {
  const n = el('input', { type: 'text', required: '', alt: '' });
  assert.equal(renderNode(n, pretty), '<input type="text" required alt="">');
});

test('canvas rendering adds data-nid and skips scripts and comments', () => {
  const body = el('body', {}, [el('p', {}, [tx('x')]), el('script', {}, [tx('alert(1)')])]);
  const html = renderCanvasBody(body);
  assert.match(html, /^<p data-nid="\d+">x<\/p>$/);
});

test('full document has doctype, charset, viewport, title and link', () => {
  const p = createProject();
  const html = generateHtmlFile(p);
  assert.match(html, /^<!DOCTYPE html>\n<html lang="en">/);
  assert.match(html, /<meta charset="UTF-8">/);
  assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1">/);
  assert.match(html, /<title>My new page<\/title>/);
  assert.match(html, /<link rel="stylesheet" href="style.css">/);
  assert.match(html, /<body>/);
});

test('minified html has no indentation', () => {
  const html = generateHtmlFile(createProject(), { minify: true });
  assert.ok(!html.includes('\n'));
  assert.ok(!html.includes('  '));
});

// ---------- CSS parser / generator ----------

test('parses rules, media queries, keyframes and comments', () => {
  const css = `/* hi */ .a, .b > p { color: red; margin: 0 auto }
  @media (max-width: 600px) { .a { color: blue } }
  @keyframes spin { from { transform: rotate(0) } to { transform: rotate(360deg) } }
  @import url("x.css");`;
  const { items, warnings } = parseCss(css);
  assert.equal(warnings.length, 0);
  assert.deepEqual(items.map((i) => i.type), ['comment', 'rule', 'at', 'raw', 'raw']);
  assert.equal(items[1].selector, '.a, .b > p');
  assert.deepEqual(items[1].decls, [{ prop: 'color', value: 'red' }, { prop: 'margin', value: '0 auto' }]);
  assert.equal(items[2].rules[0].selector, '.a');
  assert.match(items[3].text, /^@keyframes spin/);
});

test('semicolons inside url() and strings do not split declarations', () => {
  const { items } = parseCss('.a { background: url(data:image/png;base64,AAA=); content: "a;b"; color: red }');
  assert.equal(items[0].decls.length, 3);
  assert.equal(items[0].decls[1].value, '"a;b"');
});

test('reports unbalanced braces without throwing', () => {
  assert.ok(parseCss('.a { color: red').warnings.length > 0);
  assert.ok(parseCss('} .a { color: red }').warnings.length > 0);
  assert.doesNotThrow(() => parseCss('@media {{{ ;;; }}'));
});

test('stringify readable CSS', () => {
  const { items } = parseCss('.a{color:red;margin:0}@media (max-width:600px){.a{color:blue}}');
  assert.equal(
    stringifyCss(items),
    '.a {\n  color: red;\n  margin: 0;\n}\n\n@media (max-width:600px) {\n  .a {\n    color: blue;\n  }\n}\n'
  );
});

test('optimize merges sides, shortens hex, strips zero units, drops duplicates', () => {
  const { items } = parseCss(
    '.a{padding-top:10px;padding-right:20px;padding-bottom:10px;padding-left:20px;color:#FFFFFF;margin:0px;border:0px;color:#fff}.empty{}'
  );
  const css = stringifyCss(items, { optimize: true });
  assert.equal(css, '.a {\n  padding: 10px 20px;\n  margin: 0;\n  border: 0;\n  color: #fff;\n}\n');
});

test('optimize does not touch flex-basis zero units or var()/calc()', () => {
  const decls = optimizeDecls([
    { prop: 'flex', value: '1 1 0px' },
    { prop: 'width', value: 'calc(100% - 0px)' }
  ]);
  assert.equal(decls[0].value, '1 1 0px');
  assert.equal(decls[1].value, 'calc(100% - 0px)');
});

test('minify is compact and keeps content strings intact', () => {
  const { items } = parseCss('/* c */ .a > .b { color: #ffffff; margin: 0.5em 0px; content: "a, b" } @media (min-width: 600px) { .a { top: 0 } }');
  const css = stringifyCss(items, { minify: true });
  assert.equal(css, '.a>.b{color:#fff;margin:.5em 0;content:"a, b"}@media (min-width:600px){.a{top:0}}');
});

// ---------- style editing ----------

test('setDecl creates, updates and removes rules', () => {
  const sheet = [];
  setDecl(sheet, '.box', 'color', 'red');
  setDecl(sheet, '.box', 'margin', '0');
  setDecl(sheet, '.box', 'color', 'blue');
  assert.equal(getDecl(findRule(sheet, '.box'), 'color'), 'blue');
  assert.equal(sheet[0].decls.length, 2);
  setDecl(sheet, '.box', 'color', '');
  setDecl(sheet, '.box', 'margin', '');
  assert.equal(sheet.length, 0, 'empty rule removed');
});

test('setDecl works inside media queries and cleans them up', () => {
  const sheet = [];
  setDecl(sheet, '.a', 'color', 'red', '(max-width: 600px)');
  assert.equal(sheet[0].type, 'at');
  assert.equal(getDecl(findRule(sheet, '.a', '(max-width:600px)'), 'color'), 'red');
  setDecl(sheet, '.a', 'color', '', '(max-width: 600px)');
  assert.equal(sheet.length, 0);
});

test('editing one side expands an existing padding shorthand first', () => {
  const sheet = parseCss('.a { padding: 10px 20px }').items;
  setDecl(sheet, '.a', 'padding-top', '5px');
  const r = findRule(sheet, '.a');
  assert.equal(getDecl(r, 'padding-top'), '5px');
  assert.equal(getDecl(r, 'padding-right'), '20px');
  assert.equal(getDecl(r, 'padding-bottom'), '10px');
  assert.equal(getDecl(r, 'padding-left'), '20px');
  assert.equal(getDecl(r, 'padding'), undefined);
});

test('renameClass updates elements and selectors but not longer names', () => {
  const p = createProject();
  const div = el('div', { class: 'card card-big' });
  p.body.children.push(div);
  p.sheet.push(...parseCss('.card { color: red } .card-big { color: blue } .card:hover > p { top: 0 }').items);
  assert.ok(renameClass(p, 'card', 'tile'));
  assert.equal(div.attrs.class, 'tile card-big');
  const sels = p.sheet.filter((i) => i.type === 'rule').map((i) => i.selector);
  assert.ok(sels.includes('.tile'));
  assert.ok(sels.includes('.card-big'));
  assert.ok(sels.includes('.tile:hover > p'));
  assert.equal(renameClass(p, 'tile', '1bad'), false);
});

test('uniqueClassName avoids names used in tree or sheet', () => {
  const p = createProject();
  p.body.children.push(el('div', { class: 'div-1' }));
  p.sheet.push(...parseCss('.div-2 { color: red }').items);
  assert.equal(uniqueClassName(p, 'div'), 'div-3');
});

// ---------- tree operations ----------

test('moveNode reorders, adjusts index, and refuses to move into itself', () => {
  const a = el('p'), b = el('p'), c = el('p');
  const root = el('div', {}, [a, b, c]);
  assert.ok(moveNode(root, a, root, 3));
  assert.deepEqual(root.children, [b, c, a]);
  assert.ok(moveNode(root, a, root, 0));
  assert.deepEqual(root.children, [a, b, c]);
  const inner = el('div', {}, [el('span')]);
  root.children.push(inner);
  assert.equal(moveNode(root, inner, inner.children[0], 0), false);
  assert.equal(isAncestorOrSelf(inner, inner.children[0]), true);
});

test('cloneDeep gives new uids and drops ids', () => {
  const orig = el('div', { id: 'x', class: 'k' }, [el('span', { id: 'y' })]);
  const copy = cloneDeep(orig);
  assert.notEqual(copy.uid, orig.uid);
  assert.notEqual(copy.children[0].uid, orig.children[0].uid);
  assert.equal(copy.attrs.id, undefined);
  assert.equal(copy.children[0].attrs.id, undefined);
  assert.equal(copy.attrs.class, 'k');
  assert.equal(orig.attrs.id, 'x');
});

test('pathOf / nodeAtPath round-trip', () => {
  const deep = el('b');
  const root = el('body', {}, [el('p'), el('div', {}, [el('i'), deep])]);
  const path = pathOf(root, deep);
  assert.deepEqual(path, [1, 1]);
  assert.equal(nodeAtPath(root, path), deep);
  assert.equal(nodeAtPath(root, [5]), null);
});

// ---------- project ----------

test('open existing html + css, edit, and save back without losing things', () => {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Shop</title>
  <link rel="stylesheet" href="main.css">
  <script src="app.js" defer></script>
</head>
<body>
  <h1 class="title">Shop</h1>
  <!-- keep me -->
  <script>console.log(1)</script>
</body>
</html>`;
  const css = '.title { color: #FF0000; margin: 0px }\n@keyframes x { from { opacity: 0 } to { opacity: 1 } }';
  const { project, warnings } = projectFromHtml(html, css, { cssFile: 'main.css' });
  assert.equal(warnings.length, 0);
  setDecl(project.sheet, '.title', 'font-size', '2rem');
  const outHtml = generateHtmlFile(project);
  const outCss = generateCssFile(project);
  assert.match(outHtml, /<link rel="stylesheet" href="main.css">/);
  assert.equal((outHtml.match(/rel="stylesheet"/g) || []).length, 1, 'link not duplicated');
  assert.match(outHtml, /<script src="app.js" defer><\/script>/);
  assert.match(outHtml, /<!-- keep me -->/);
  assert.match(outHtml, /<script>console.log\(1\)<\/script>/);
  assert.match(outCss, /\.title \{\n {2}color: #f00;\n {2}margin: 0;\n {2}font-size: 2rem;\n\}/);
  assert.match(outCss, /@keyframes x/);
});

test('inline <style> blocks are merged into the stylesheet when opening a file', () => {
  const { project } = projectFromHtml('<html><head><style>p{color:red}</style></head><body><p>x</p></body></html>', '');
  assert.equal(findRule(project.sheet, 'p').decls[0].value, 'red');
});

test('generated html is stable (parse -> generate -> parse -> generate)', () => {
  const p = createProject();
  const once = generateHtmlFile(p);
  const q = projectFromHtml(once, generateCssFile(p)).project;
  assert.equal(generateHtmlFile(q), once);
  assert.equal(generateCssFile(q), generateCssFile(p));
});

// ---------- attributes ----------

test('attribute schema is tag specific and validated', () => {
  const names = attrsFor('input').map((a) => a.name);
  for (const n of ['type', 'required', 'maxlength', 'pattern', 'placeholder']) assert.ok(names.includes(n), n);
  assert.ok(attrsFor('a').some((a) => a.name === 'href'));
  assert.ok(attrsFor('div').some((a) => a.name === 'title'));
  const max = attrsFor('input').find((a) => a.name === 'maxlength');
  assert.equal(validateAttr(max, '12'), '');
  assert.notEqual(validateAttr(max, 'abc'), '');
  const pat = attrsFor('input').find((a) => a.name === 'pattern');
  assert.notEqual(validateAttr(pat, '[a-'), '');
});
