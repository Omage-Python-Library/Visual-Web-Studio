// HTML and CSS panels. The page and the code stay in sync both ways:
//  - visual edits regenerate the text (clean, optimized output)
//  - typing in an editor re-parses it after a short pause and updates the page
// An editor you are typing in is never overwritten.
import { S, subscribe, commit, selectedNode } from './state.js';
import { generateHtmlFile, generateCssFile, ensureHead } from '../core/project.js';
import { parseDocument } from '../core/htmlParser.js';
import { parseCss } from '../core/cssParser.js';
import { pathOf, nodeAtPath, syncUidCounter } from '../core/tree.js';
import { toast, focused } from './util.js';
import { createEditor } from './editor.js';
import { panelState, showPanel, closePanel, byId } from './dock.js';

const $ = (id) => byId(id);
let htmlTa;
let cssTa;
const timers = { html: null, css: null };

export const isCodeOpen = () => panelState('html') !== 'closed' || panelState('css') !== 'closed';

export function toggleCode(force) {
  const open = force ?? !isCodeOpen();
  if (open) { showPanel('css'); showPanel('html'); fill('file'); }
  else { closePanel('html'); closePanel('css'); }
  $('btnCode').classList.toggle('on', open);
}

function setStatus(which, text, kind = '') {
  const el = $(which === 'html' ? 'statusHtml' : 'statusCss');
  el.textContent = text;
  el.className = 'status ' + kind;
  el.title = text;
}

function updateCount() {
  for (const [ta, id] of [[htmlTa, 'countHtml'], [cssTa, 'countCss']]) {
    const t = ta.value;
    $(id).textContent = `${t.length} chars \u00b7 ${t ? t.split('\n').length : 0} lines`;
  }
}

function put(ta, value, source) {
  const force = source === 'history' || source === 'file';
  if (ta.value !== value && (!focused(ta) || force)) ta.value = value;
}

export function fill(source) {
  if (!S.project || !isCodeOpen()) return;
  if (source !== 'code-html') put(htmlTa, generateHtmlFile(S.project), source);
  if (source !== 'code-css') put(cssTa, generateCssFile(S.project), source);
  $('cssTitle').textContent = S.project.cssFile;
  updateCount();
}

function applyHtml() {
  const doc = parseDocument(htmlTa.value);
  const node = selectedNode();
  const path = node ? pathOf(S.project.body, node) : null;
  commit(() => {
    const p = S.project;
    p.lang = doc.lang;
    p.htmlAttrs = doc.htmlAttrs;
    p.title = doc.title;
    p.head = doc.head;
    p.body = doc.body;
    ensureHead(p);
    syncUidCounter(p.body);
    p.head.forEach(syncUidCounter);
    const again = path ? nodeAtPath(p.body, path) : null;
    S.selected = again ? again.uid : null;
  }, { source: 'code-html', coalesce: 'code-html' });
  if (doc.warnings.length) setStatus('html', `\u26a0 ${doc.warnings[0]}${doc.warnings.length > 1 ? ` (+${doc.warnings.length - 1} more)` : ''}`, 'bad');
  else setStatus('html', '\u2713 HTML is valid', 'good');
  updateCount();
}

function applyCss() {
  const { items, warnings } = parseCss(cssTa.value);
  commit(() => { S.project.sheet = items; }, { source: 'code-css', coalesce: 'code-css' });
  if (warnings.length) setStatus('css', `\u26a0 ${warnings[0]}`, 'bad');
  else setStatus('css', '\u2713 CSS is valid', 'good');
  updateCount();
}

export function formatCode() {
  clearTimeout(timers.html);
  clearTimeout(timers.css);
  htmlTa.value = generateHtmlFile(S.project);
  cssTa.value = generateCssFile(S.project);
  updateCount();
  setStatus('html', '\u2713 Formatted', 'good');
  setStatus('css', '\u2713 Formatted', 'good');
}

export function initCode() {
  htmlTa = createEditor($('edHtml'), { language: 'html', id: 'htmlCode', label: 'HTML code' }).textarea;
  cssTa = createEditor($('edCss'), { language: 'css', id: 'cssCode', label: 'CSS code' }).textarea;

  htmlTa.addEventListener('input', () => { clearTimeout(timers.html); timers.html = setTimeout(applyHtml, 350); updateCount(); });
  cssTa.addEventListener('input', () => { clearTimeout(timers.css); timers.css = setTimeout(applyCss, 350); updateCount(); });

  document.querySelectorAll('[data-code]').forEach((b) => b.addEventListener('click', async () => {
    const a = b.dataset.code;
    if (a === 'format') formatCode();
    else if (a === 'save') document.dispatchEvent(new CustomEvent('fst-action', { detail: 'save' }));
    else { await window.fstApi.copyText((a === 'copy-html' ? htmlTa : cssTa).value); toast((a === 'copy-html' ? 'HTML' : 'CSS') + ' copied'); }
  }));

  subscribe((kind, info) => { if (kind === 'change') fill(info.source); });
  document.addEventListener('fst-panel-shown', (e) => { if (e.detail.id === 'html' || e.detail.id === 'css') fill('file'); });
}
