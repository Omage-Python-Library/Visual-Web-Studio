import test from 'node:test';
import assert from 'node:assert/strict';
import { canContain, checkPlacement } from '../src/core/rules.js';
import { validateDocument } from '../src/core/validate.js';
import { TEMPLATES, CATEGORIES } from '../src/core/templates.js';
import { TAG_INFO } from '../src/core/taginfo.js';
import { attrsFor, validateAttr, validAttrName } from '../src/core/attrs.js';
import { createElement as el, createText as tx, walk } from '../src/core/tree.js';
import { createProject, projectFromHtml, generateHtmlFile, generateCssFile } from '../src/core/project.js';
import { setDecl, findRule, mergeCss, removeRule, countOverrides, renameClass } from '../src/core/styles.js';
import { parseCss } from '../src/core/cssParser.js';
import { stringifyCss } from '../src/core/cssGen.js';
import { parseKeyframes, stringifyKeyframes, PRESETS } from '../src/core/keyframes.js';

// ---------- content model ----------

test('li only inside lists, td only inside tr, option only inside select', () => {
  assert.equal(canContain('ul', 'li').ok, true);
  assert.equal(canContain('div', 'li').ok, false);
  assert.equal(canContain('div', 'li').wrapWith, 'ul');
  assert.equal(canContain('ul', 'div').ok, false);
  assert.equal(canContain('tr', 'td').ok, true);
  assert.equal(canContain('div', 'td').ok, false);
  assert.equal(canContain('select', 'option').ok, true);
  assert.equal(canContain('div', 'option').ok, false);
  assert.equal(canContain('table', 'tr').ok, true, 'browsers insert tbody automatically');
  assert.equal(canContain('tbody', 'tr').ok, true);
});

test('block elements cannot go inside paragraphs, headings or spans; links and forms cannot nest', () => {
  assert.equal(canContain('p', 'div').ok, false);
  assert.match(canContain('p', 'div').reason, /text-level/);
  assert.equal(canContain('h2', 'section').ok, false);
  assert.equal(canContain('span', 'p').ok, false);
  assert.equal(canContain('p', 'span').ok, true);
  assert.equal(canContain('p', 'img').ok, true);
  assert.equal(canContain('a', 'a').ok, false);
  assert.equal(canContain('button', 'a').ok, false);
  assert.equal(canContain('form', 'form').ok, false);
  assert.equal(canContain('div', 'form').ok, true);
  assert.equal(canContain('body', 'body').ok, false);
  assert.equal(canContain('img', 'span').ok, false);
});

test('a header dropped under the footer is moved above it', () => {
  const body = el('body', {}, [el('header'), el('main'), el('footer')]);
  const header = body.children[0];
  const r = checkPlacement(body, 3, header); // after the footer
  assert.equal(r.ok, true);
  assert.ok(r.index <= 1, 'index must be before main/footer, got ' + r.index);
  assert.match(r.notes[0], /header/i);
});

test('a footer dropped above the header goes to the end; main stays between', () => {
  const body = el('body', {}, [el('header'), el('main'), el('footer')]);
  const footer = body.children[2];
  const r = checkPlacement(body, 0, footer);
  assert.ok(r.index >= 2);
  const newMain = el('main');
  const r2 = checkPlacement(body, 0, newMain);
  assert.ok(r2.index >= 1 && r2.index <= 2);
});

test('ordinary content cannot land above the header or below the footer', () => {
  const body = el('body', {}, [el('header'), el('footer')]);
  const div = el('div');
  assert.equal(checkPlacement(body, 0, div).index, 1);
  assert.equal(checkPlacement(body, 2, div).index, 1);
  const script = el('script');
  assert.equal(checkPlacement(body, 2, script).index, 2, 'scripts may stay at the end');
});

test('moving within the same parent returns an index moveNode understands', () => {
  const a = el('p'), b = el('p'), footer = el('footer');
  const body = el('body', {}, [a, b, footer]);
  const r = checkPlacement(body, 3, a); // try to put the first paragraph after the footer
  assert.ok(r.index <= 2 && r.index >= 1);
});

test('legend, summary, figcaption and table parts keep their order', () => {
  const fs = el('fieldset', {}, [el('input'), el('legend')]);
  assert.equal(checkPlacement(fs, 2, fs.children[1]).index, 0);
  const details = el('details', {}, [el('p'), el('summary')]);
  assert.equal(checkPlacement(details, 2, details.children[1]).index, 0);
  const table = el('table', {}, [el('tbody'), el('thead')]);
  const r = checkPlacement(table, 2, table.children[1]);
  assert.equal(r.index, 0, 'thead belongs before tbody');
});

// ---------- validator ----------

test('validator finds structure, order, id, alt and heading problems', () => {
  const p = createProject();
  p.body.children = [
    el('footer', {}, [tx('f')]),
    el('header', {}, [el('h1', {}, [tx('A')]), el('h1', {}, [tx('B')])]),
    el('div', { id: 'x' }, [el('li', {}, [tx('bad')]), el('img', { src: 'a.png' }), el('h3', {}, [tx('skip')])]),
    el('p', { id: 'x' }, [el('div')])
  ];
  const msgs = validateDocument(p).map((i) => i.message).join('\n');
  for (const needle of ['comes after the footer', '2 h1', 'must be inside', 'alt text', 'more than once', 'cannot go inside <p>', 'jumps from']) {
    assert.ok(msgs.includes(needle) || new RegExp(needle).test(msgs), `missing issue: ${needle}\n${msgs}`);
  }
});

test('a clean page has no errors', () => {
  const p = createProject();
  assert.equal(validateDocument(p).filter((i) => i.severity === 'error').length, 0);
});

// ---------- element library ----------

test('every template builds valid structure and has an explanation', () => {
  assert.ok(TEMPLATES.length >= 85, 'expected a big library, got ' + TEMPLATES.length);
  const ids = new Set();
  for (const t of TEMPLATES) {
    assert.ok(!ids.has(t.id), 'duplicate id ' + t.id);
    ids.add(t.id);
    assert.ok(CATEGORIES.includes(t.cat), t.id + ' has unknown category');
    assert.ok(TAG_INFO[t.tag], `no description for <${t.tag}> (${t.id})`);
    const node = t.make();
    walk(node, (n) => {
      if (n.type !== 'element') return;
      for (const c of n.children) {
        if (c.type !== 'element') continue;
        const v = canContain(n.tag, c.tag);
        assert.ok(v.ok, `${t.id}: <${c.tag}> in <${n.tag}> -> ${v.reason}`);
      }
    });
    if (t.css) assert.equal(parseCss(t.css).warnings.length, 0, t.id + ' css has warnings');
  }
});

test('templates generate parseable HTML that survives a round trip', () => {
  for (const t of TEMPLATES) {
    const p = createProject();
    p.body.children.push(t.make());
    const html = generateHtmlFile(p);
    const again = projectFromHtml(html, generateCssFile(p)).project;
    assert.equal(generateHtmlFile(again), html, `${t.id} is not stable`);
  }
});

test('attribute schemas cover the important tags and validate', () => {
  const names = (tag) => attrsFor(tag).map((a) => a.name);
  for (const n of ['required', 'maxlength', 'minlength', 'pattern', 'min', 'max', 'autocomplete']) assert.ok(names('input').includes(n), n);
  assert.ok(names('video').includes('controls'));
  assert.ok(names('iframe').includes('allowfullscreen'));
  assert.ok(names('td').includes('colspan'));
  assert.ok(names('div').includes('tabindex'));
  assert.equal(validateAttr(attrsFor('div').find((a) => a.name === 'tabindex'), '-1'), '');
  assert.equal(validAttrName('data-id'), true);
  assert.equal(validAttrName('aria-label'), true);
  assert.equal(validAttrName('onclick'), false);
  assert.equal(validAttrName('9bad'), false);
});

// ---------- responsive CSS ----------

test('media rules stay after base rules and wider breakpoints come first', () => {
  const sheet = [];
  setDecl(sheet, '.a', 'color', 'red', '(max-width: 640px)');
  setDecl(sheet, '.a', 'color', 'blue');                       // base created AFTER the media rule
  setDecl(sheet, '.a', 'color', 'green', '(max-width: 1024px)'); // wider media created last
  assert.deepEqual(sheet.map((i) => (i.type === 'at' ? i.prelude : i.selector)), ['.a', '@media (max-width: 1024px)', '@media (max-width: 640px)']);
  const css = stringifyCss(sheet);
  assert.ok(css.indexOf('blue') < css.indexOf('green') && css.indexOf('green') < css.indexOf('red'));
});

test('removeRule and countOverrides work per breakpoint', () => {
  const sheet = parseCss('.a{color:red} @media (max-width: 640px){.a{padding:4px;margin:0}}').items;
  assert.equal(countOverrides(sheet, '.a', '(max-width: 640px)'), 2);
  assert.equal(removeRule(sheet, '.a', '(max-width: 640px)'), 2);
  assert.equal(sheet.length, 1, 'empty @media removed');
});

test('hover state rules are kept as their own selector', () => {
  const sheet = [];
  setDecl(sheet, '.btn', 'background', 'blue');
  setDecl(sheet, '.btn:hover', 'background', 'red');
  assert.equal(findRule(sheet, '.btn:hover').decls[0].value, 'red');
  assert.equal(findRule(sheet, '.btn').decls[0].value, 'blue');
});

test('component css merges without overriding the page, and is idempotent', () => {
  const sheet = parseCss('.btn { color: black }').items;
  mergeCss(sheet, '.btn { color: white } .hero { padding: 8px } @media (max-width: 640px) { .hero { padding: 4px } }');
  assert.equal(findRule(sheet, '.btn').decls[0].value, 'black', 'existing rule kept');
  assert.equal(findRule(sheet, '.hero').decls[0].value, '8px');
  assert.equal(findRule(sheet, '.hero', '(max-width: 640px)').decls[0].value, '4px');
  const before = JSON.stringify(sheet);
  mergeCss(sheet, '.hero { padding: 8px } @media (max-width: 640px) { .hero { padding: 4px } }');
  assert.equal(JSON.stringify(sheet), before);
});

test('class names may use any language, and renaming updates CSS', () => {
  const p = createProject();
  const d = el('div', { class: 'کارت' });
  p.body.children.push(d);
  p.sheet.push(...parseCss('.کارت { color: red } .کارت-بزرگ { color: blue }').items);
  assert.equal(renameClass(p, 'کارت', 'box'), true);
  assert.equal(d.attrs.class, 'box');
  const sels = p.sheet.filter((i) => i.type === 'rule').map((i) => i.selector);
  assert.ok(sels.includes('.box') && sels.includes('.کارت-بزرگ'));
});

// ---------- keyframes ----------

test('keyframe presets round-trip through text', () => {
  for (const [name, stops] of Object.entries(PRESETS)) {
    const text = stringifyKeyframes(name, stops);
    const parsed = parseKeyframes(text);
    assert.equal(parsed.length, stops.length, name);
    assert.deepEqual(parsed.map((s) => s.decls), stops.map((s) => s.decls), name);
    assert.equal(parseCss(text).items[0].type, 'raw');
    assert.equal(parseCss(text).warnings.length, 0);
  }
});

test('keyframes survive the optimizer and project save', () => {
  const p = createProject();
  p.sheet.push({ type: 'raw', text: stringifyKeyframes('fade-in', PRESETS['fade-in']) });
  setDecl(p.sheet, '.x', 'animation', 'fade-in 600ms ease 0ms 1 normal both');
  const css = generateCssFile(p);
  assert.match(css, /@keyframes fade-in/);
  assert.match(css, /animation: fade-in 600ms ease 0ms 1 normal both;/);
  assert.match(generateCssFile(p, { minify: true }), /@keyframes fade-in\{0%\{opacity:0;?\}100%\{opacity:1;?\}\}/);
});
