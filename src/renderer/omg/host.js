// Extension host (renderer). Starts each active extension in its own sandboxed frame, validates every message,
// enforces approved permissions on every call, and keeps the app's registries in sync with what is enabled.
//
// Security model:
//   * Extension code runs only inside <iframe sandbox="allow-scripts"> (opaque origin, no same-origin access, no popups,
//     no forms, no top navigation) served by the omg-ext:// protocol with a strict CSP (no network).
//   * The only channel is postMessage. The host identifies the extension by the frame the message came from, never by
//     anything the message says, and validates shape, size and permission before doing anything.
//   * Extensions never receive window.fstApi or any Node API.
import { S, commit, subscribe, selectedNode } from '../state.js';
import { parseHtml } from '../../core/htmlParser.js';
import { parseCss } from '../../core/cssParser.js';
import { projectFromHtml, generateHtmlFile, generateCssFile, ensureHead } from '../../core/project.js';
import { findParent, insertChild, findByUid, isTag } from '../../core/tree.js';
import { validateIncoming, validateExportResult, unsafeHtmlReason, unsafeCssReason, RateLimiter, PROTOCOL_VERSION } from '../../omg/protocol.js';
import { validateThemeCss } from '../../omg/safeCss.js';
import { normalizeShortcut } from '../../omg/contributions.js';
import { registerPanel, unregisterPanel } from '../dock.js';
import { h, toast } from '../util.js';
import { contributions, omgState, changed } from './state.js';

const api = () => window.fstApi.omg;
const SCHEME = 'omg-ext';
const READY_TIMEOUT = 8000;
const CALL_TIMEOUT = 10000;
const VIOLATION_LIMIT = 10;
const VIOLATION_WINDOW = 10000;

const running = new Map();   // extension id -> runtime
const bySource = new Map();  // frame window -> frame info
let runtimeBox = null;
let revision = 0;

// ---------- frames ----------

function frameBox() {
  if (!runtimeBox) {
    runtimeBox = h('div', { id: 'omgRuntime', 'aria-hidden': 'true' });
    runtimeBox.style.cssText = 'position:fixed;left:-10000px;top:0;width:1px;height:1px;overflow:hidden;visibility:hidden;pointer-events:none';
    document.body.appendChild(runtimeBox);
  }
  return runtimeBox;
}

function makeFrame(rt, kind, src, container, label) {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('sandbox', 'allow-scripts');
  iframe.setAttribute('title', label);
  iframe.setAttribute('referrerpolicy', 'no-referrer');
  iframe.src = src;
  const info = { rt, kind, iframe, ready: false, limiter: new RateLimiter(), subs: new Set(), commands: new Set(), exporters: new Set(), pending: new Map(), nextCall: 1, win: null, resolveReady: null };
  info.readyPromise = new Promise((resolve) => { info.resolveReady = resolve; });
  container.appendChild(iframe);
  info.win = iframe.contentWindow;
  bySource.set(info.win, info);
  rt.frames.add(info);
  return info;
}

function destroyFrame(info) {
  for (const p of info.pending.values()) { clearTimeout(p.timer); p.reject(new Error('The extension was stopped.')); }
  info.pending.clear();
  if (info.win) bySource.delete(info.win);
  info.rt.frames.delete(info);
  info.iframe.remove();
}

const send = (info, msg) => { try { info.win.postMessage(msg, '*'); } catch { /* frame is gone */ } };
const extOf = (id) => omgState.extensions.find((e) => e.id === id) || null;
const grantedOf = (id) => { const e = extOf(id); return e && e.active ? e.granted : []; };

function callFrame(info, method, params) {
  return new Promise((resolve, reject) => {
    const id = info.nextCall++;
    const timer = setTimeout(() => { info.pending.delete(id); reject(new Error('The extension did not respond in time.')); }, CALL_TIMEOUT);
    info.pending.set(id, { resolve, reject, timer });
    send(info, { type: 'call', id, method, params });
  });
}

// ---------- error handling ----------

function noteProblem(rt, message, { severe = false } = {}) {
  rt.problems.push({ t: Date.now(), severe });
  rt.problems = rt.problems.filter((p) => Date.now() - p.t < VIOLATION_WINDOW);
  api().recordError(rt.ext.id, message);
  if (rt.problems.filter((p) => p.severe).length >= VIOLATION_LIMIT || rt.problems.length >= VIOLATION_LIMIT * 3) blockExtension(rt, 'It sent too many invalid or rejected requests.');
}

async function blockExtension(rt, reason) {
  if (rt.blocking) return;
  rt.blocking = true;
  const id = rt.ext.id;
  const name = rt.ext.name;
  await api().block(id, reason);
  toast(`${name} was stopped: ${reason} It stays installed; you can enable it again in Extensions.`, 6000);
  await refresh();
}

// ---------- requests from extension frames ----------

const reply = (info, id, ok, payload) => send(info, ok ? { type: 'res', id, ok: true, result: payload === undefined ? null : payload } : { type: 'res', id, ok: false, error: payload });

async function onMessage(event) {
  const info = bySource.get(event.source);
  if (!info) return; // not an extension frame (the page preview, etc.)
  const rt = info.rt;
  const v = validateIncoming(event.data);
  if (!v.ok) {
    const rid = event.data && Number.isSafeInteger(event.data.id) ? event.data.id : null;
    if (rid) reply(info, rid, false, { code: v.code, message: v.message });
    noteProblem(rt, `Rejected message: ${v.message}`, { severe: true });
    return;
  }
  const msg = v.msg;
  if (msg.type === 'ready') { info.ready = true; send(info, { type: 'init', protocol: PROTOCOL_VERSION, extId: rt.ext.id, version: rt.ext.version, permissions: [...grantedOf(rt.ext.id)] }); info.resolveReady(true); return; }
  if (msg.type === 'res') {
    const p = info.pending.get(msg.id);
    if (!p) return;
    info.pending.delete(msg.id); clearTimeout(p.timer);
    if (msg.ok) p.resolve(msg.result); else p.reject(new Error(msg.error.message));
    return;
  }
  if (!info.limiter.allow()) { reply(info, msg.id, false, { code: 'rate_limited', message: 'Too many requests.' }); noteProblem(rt, 'Too many requests per second.', { severe: true }); return; }
  if (!running.has(rt.ext.id) || !grantedOf(rt.ext.id).includes(msg.perm)) {
    reply(info, msg.id, false, { code: 'permission_denied', message: `The "${msg.perm}" permission is not granted to this extension.` });
    noteProblem(rt, `Blocked a call to ${msg.method}: permission "${msg.perm}" is not granted.`);
    return;
  }
  try {
    const result = await handlers[msg.method](info, msg.params);
    if (running.has(rt.ext.id)) reply(info, msg.id, true, result);
  } catch (err) {
    reply(info, msg.id, false, { code: err.code || 'failed', message: String(err.message || err).slice(0, 300) });
  }
}

const fail = (code, message) => Object.assign(new Error(message), { code });
const sel = () => selectedNode();

function placeNodes(nodes, position) {
  commit(() => {
    const target = sel() || S.project.body;
    const live = findByUid(S.project.body, target.uid) || S.project.body;
    const isBody = isTag(live, 'body');
    const pos = isBody && position !== 'inside' ? 'inside' : position;
    if (pos === 'inside') { for (const n of nodes) insertChild(live, n); }
    else {
      const info = findParent(S.project.body, live);
      if (!info) throw fail('failed', 'Cannot place content there.');
      if (pos === 'before') nodes.forEach((n, i) => insertChild(info.parent, n, info.index + i));
      else if (pos === 'after') nodes.forEach((n, i) => insertChild(info.parent, n, info.index + 1 + i));
      else { info.parent.children.splice(info.index, 1, ...nodes); }
    }
    const first = nodes.find((n) => n.type === 'element');
    if (first) S.selected = first.uid;
  }, { source: 'extension' });
}

export function insertHtmlText(html, position = 'inside') {
  const reason = unsafeHtmlReason(html);
  if (reason) throw fail('unsafe_content', `Not inserted. ${reason}`);
  const { root } = parseHtml(html);
  const nodes = root.children.filter((n) => n.type === 'element' || (n.type === 'text' && n.text.trim()));
  if (!nodes.length) throw fail('bad_request', 'There is nothing to insert.');
  placeNodes(nodes, position);
  return nodes.length;
}

const handlers = {
  'ui.notify': (info, p) => { toast(`${info.rt.ext.name}: ${p.message}`, 4000); return null; },
  'commands.register': (info, p) => {
    const declared = ((info.rt.ext.contributes || {}).commands || []).some((c) => c.id === p.id);
    if (!declared) throw fail('not_declared', `Command "${p.id}" is not declared in the manifest.`);
    info.commands.add(p.id); return null;
  },
  'exporters.register': (info, p) => {
    const declared = ((info.rt.ext.contributes || {}).exporters || []).some((c) => c.id === p.id);
    if (!declared) throw fail('not_declared', `Exporter "${p.id}" is not declared in the manifest.`);
    info.exporters.add(p.id); return null;
  },
  'editor.getDocument': () => ({ html: generateHtmlFile(S.project), css: generateCssFile(S.project) }),
  'editor.getSelection': () => {
    const n = sel();
    if (!n) return null;
    const text = (function t(x) { return x.type === 'text' ? x.text : (x.children || []).map(t).join(''); })(n).slice(0, 300);
    return { uid: n.uid, tag: n.tag.toLowerCase(), id: n.attrs.id || null, classes: String(n.attrs.class || '').split(/\s+/).filter(Boolean), text };
  },
  'editor.insertHtml': (info, p) => ({ inserted: insertHtmlText(p.html, p.position) }),
  'editor.appendCss': (info, p) => {
    const reason = unsafeCssReason(p.css);
    if (reason) throw fail('unsafe_content', `Not added. ${reason}`);
    const items = parseCss(p.css).items;
    commit(() => { S.project.sheet.push(...items); }, { source: 'extension' });
    return { added: items.length };
  },
  'editor.setDocument': (info, p) => {
    const html = p.html !== undefined ? p.html : generateHtmlFile(S.project);
    const css = p.css !== undefined ? p.css : generateCssFile(S.project);
    const bad = unsafeHtmlReason(html, { allowHead: true }) || unsafeCssReason(css);
    if (bad) throw fail('unsafe_content', `Not applied. ${bad}`);
    const { project } = projectFromHtml(html, css, { cssFile: S.project.cssFile, name: S.project.name });
    commit(() => {
      Object.assign(S.project, { lang: project.lang, htmlAttrs: project.htmlAttrs, title: project.title, head: project.head, body: project.body, sheet: project.sheet });
      ensureHead(S.project);
    }, { source: 'extension' });
    return null;
  },
  'storage.get': async (info, p) => unwrap(await api().storage('get', info.rt.ext.id, p.key)).value,
  'storage.set': async (info, p) => { unwrap(await api().storage('set', info.rt.ext.id, p.key, p.value)); return null; },
  'storage.remove': async (info, p) => { unwrap(await api().storage('remove', info.rt.ext.id, p.key)); return null; },
  'storage.keys': async (info) => unwrap(await api().storage('keys', info.rt.ext.id)).keys,
  'storage.clear': async (info) => { unwrap(await api().storage('clear', info.rt.ext.id)); return null; },
  'events.subscribe': (info, p) => { info.subs.add(p.name); return null; },
  'events.unsubscribe': (info, p) => { info.subs.delete(p.name); return null; },
  'project.list': async (info, p) => unwrap(await api().projectList(info.rt.ext.id, p.path)),
  'project.readText': async (info, p) => unwrap(await api().projectReadText(info.rt.ext.id, p.path)),
};

function unwrap(r) {
  if (r && r.ok) return r.value === undefined ? r : r.value;
  throw fail((r && r.error && r.error.code) || 'failed', (r && r.error && r.error.message) || 'Request failed.');
}

// ---------- events to extensions ----------

let pendingEvents = new Map();
let eventTimer = null;
function queueEvent(name, data) {
  pendingEvents.set(name, data);
  if (eventTimer) return;
  eventTimer = setTimeout(() => {
    const batch = pendingEvents; pendingEvents = new Map(); eventTimer = null;
    for (const [n, d] of batch) {
      for (const rt of running.values()) {
        if (!grantedOf(rt.ext.id).includes('editor.read')) continue;
        for (const info of rt.frames) if (info.ready && info.subs.has(n)) send(info, { type: 'evt', name: n, data: d });
      }
    }
  }, 120);
}

// ---------- activation ----------

async function readText(id, rel) {
  const r = await api().readText(id, rel);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

async function registerDeclarative(rt, type, item) {
  const ext = rt.ext;
  try {
    if (type === 'themes') {
      const v = validateThemeCss(await readText(ext.id, item.css));
      if (!v.ok) throw new Error(v.reason);
      contributions.add(ext.id, 'themes', { ...item, cssText: v.css });
    } else if (type === 'snippets') {
      const reason = unsafeHtmlReason(item.html);
      if (reason) throw new Error(reason);
      contributions.add(ext.id, 'snippets', { ...item });
    } else if (type === 'templates') {
      const html = await readText(ext.id, item.html);
      const css = item.css ? await readText(ext.id, item.css) : '';
      const reason = unsafeHtmlReason(html, { allowHead: true }) || unsafeCssReason(css);
      if (reason) throw new Error(reason);
      contributions.add(ext.id, 'templates', { ...item, htmlText: html, cssText: css });
    }
  } catch (err) {
    rt.notes.push(`${type.slice(0, -1)} "${item.id}" was skipped: ${err.message}`);
    api().recordError(ext.id, `${type.slice(0, -1)} "${item.id}" was skipped: ${err.message}`);
  }
}

export const panelIdOf = (fullId) => `ext-${fullId.replace(/[^A-Za-z0-9_-]/g, '_')}`;

function registerPanelItem(rt, item) {
  const ext = rt.ext;
  const r = contributions.add(ext.id, 'panels', { ...item });
  if (!r.ok) { rt.notes.push(r.message); return; }
  const pid = panelIdOf(r.fullId);
  const body = h('div', { class: 'pbody ext-panel' });
  const el = h('section', { class: 'panel', id: `panel-${pid}` }, [body]);
  registerPanel(pid, { title: item.title || item.id, zone: item.zone || 'right', size: [380, 560], extension: ext.id }, el);
  rt.panels.set(pid, { item, body, info: null });
}

export function ensurePanelFrame(pid) {
  for (const rt of running.values()) {
    const p = rt.panels.get(pid);
    if (!p || p.info) continue;
    p.info = makeFrame(rt, 'panel', `${SCHEME}://${rt.ext.id}/${p.item.html.split('/').map(encodeURIComponent).join('/')}`, p.body, `${rt.ext.name}: ${p.item.title || p.item.id}`);
    p.info.iframe.className = 'ext-frame';
    watchStart(rt, p.info, 'panel');
  }
}

function watchStart(rt, info, what) {
  const t = setTimeout(() => { if (!info.ready && running.has(rt.ext.id)) { rt.notes.push(`Its ${what} did not start.`); api().recordError(rt.ext.id, `Its ${what} did not start in time.`); omgState.failed.set(rt.ext.id, `Its ${what} did not start.`); changed(); } }, READY_TIMEOUT);
  info.readyPromise.then(() => clearTimeout(t));
}

async function activate(ext) {
  if (running.has(ext.id)) return;
  const rt = { ext, frames: new Set(), panels: new Map(), notes: [], problems: [], blocking: false };
  running.set(ext.id, rt);
  omgState.failed.delete(ext.id);
  const g = new Set(ext.granted);
  const c = ext.contributes || {};
  for (const t of ['themes', 'snippets', 'templates']) for (const it of c[t] || []) await registerDeclarative(rt, t, it);
  const needs = { commands: ['ui.command'], panels: ['ui.panel'], exporters: ['export.file', 'editor.read'] };
  for (const [type, list] of Object.entries(needs)) {
    const missing = list.filter((p) => !g.has(p));
    if ((c[type] || []).length && missing.length) rt.notes.push(`${type} are switched off because the "${missing[0]}" permission is not granted.`);
  }
  if (g.has('ui.command')) for (const it of c.commands || []) { const r = contributions.add(ext.id, 'commands', { ...it, extName: ext.name }); if (!r.ok) rt.notes.push(r.message); }
  if (g.has('export.file') && g.has('editor.read')) for (const it of c.exporters || []) { const r = contributions.add(ext.id, 'exporters', { ...it, extName: ext.name }); if (!r.ok) rt.notes.push(r.message); }
  if (g.has('ui.panel')) for (const it of c.panels || []) registerPanelItem(rt, it);
  if (ext.main) {
    const info = makeFrame(rt, 'runtime', `${SCHEME}://${ext.id}/__omg/host.html`, frameBox(), `${ext.name} (background)`);
    watchStart(rt, info, 'background script');
    rt.runtime = info;
  }
  applyTheme();
}

function deactivate(id) {
  const rt = running.get(id);
  if (!rt) return;
  running.delete(id);
  for (const info of [...rt.frames]) destroyFrame(info);
  for (const pid of rt.panels.keys()) unregisterPanel(pid);
  contributions.removeExtension(id);
  omgState.failed.delete(id);
  applyTheme();
}

const sigOf = (e) => `${e.version}|${e.active}|${[...e.granted].sort().join(',')}`;
const sigs = new Map();
let chain = Promise.resolve();

/** Re-read the persisted state and make the running extensions match it. Serialised so rapid clicks cannot race. */
export function refresh() {
  chain = chain.then(async () => {
    const r = await api().state();
    if (!r.ok) return;
    Object.assign(omgState, { extensions: r.value.extensions, safeMode: r.value.safeMode, settings: r.value.settings, recovery: r.value.recovery });
    const want = new Map(omgState.extensions.filter((e) => e.active).map((e) => [e.id, e]));
    for (const id of [...running.keys()]) if (!want.has(id) || sigs.get(id) !== sigOf(want.get(id))) { deactivate(id); sigs.delete(id); }
    for (const [id, ext] of want) if (!running.has(id)) { sigs.set(id, sigOf(ext)); await activate(ext); }
    applyTheme();
    changed();
  }).catch((e) => console.error('extension refresh failed', e));
  return chain;
}

// ---------- user-facing actions ----------

export async function runCommand(fullId) {
  const it = contributions.get(fullId);
  if (!it || it.type !== 'commands') return;
  const rt = running.get(it.ext);
  const info = rt && [...rt.frames].find((f) => f.commands.has(it.id));
  if (!info) { toast(`${it.data.extName || it.ext} is still starting. Try again in a moment.`); return; }
  try { await callFrame(info, 'command.run', { id: it.id }); }
  catch (err) { toast(`${it.data.extName || it.ext}: ${err.message}`, 5000); noteProblem(rt, `Command "${it.id}" failed: ${err.message}`); }
}

export async function runExporter(fullId) {
  const it = contributions.get(fullId);
  if (!it || it.type !== 'exporters') return;
  const rt = running.get(it.ext);
  const info = rt && [...rt.frames].find((f) => f.exporters.has(it.id));
  if (!info) { toast(`${it.data.extName || it.ext} is still starting. Try again in a moment.`); return; }
  try {
    const out = validateExportResult(await callFrame(info, 'exporter.run', { id: it.id }));
    if (!out) throw new Error('It returned something that is not a list of files.');
    const r = await api().exportFiles(out.files);
    if (!r.ok) throw new Error(r.error.message);
    if (!r.value.cancelled) toast(`Exported ${r.value.written} file${r.value.written > 1 ? 's' : ''} to ${r.value.dir}`, 5000);
  } catch (err) { toast(`${it.data.extName || it.ext}: ${err.message}`, 5000); noteProblem(rt, `Exporter "${it.id}" failed: ${err.message}`); }
}

export function insertSnippet(fullId) {
  const it = contributions.get(fullId);
  if (!it || it.type !== 'snippets') return;
  try { insertHtmlText(it.data.html, 'inside'); toast(`Inserted "${it.data.title || it.data.id}"`); } catch (err) { toast(err.message, 5000); }
}

export async function setTheme(fullIdOrNull) {
  await api().setSetting('activeTheme', fullIdOrNull);
  await refresh();
}

function applyTheme() {
  let el = document.getElementById('omgTheme');
  const want = omgState.settings.activeTheme;
  const it = want ? contributions.get(want) : null;
  if (!it || it.type !== 'themes') { if (el) el.remove(); return; }
  if (!el) { el = document.createElement('style'); el.id = 'omgTheme'; document.head.appendChild(el); }
  if (el.textContent !== it.data.cssText) el.textContent = it.data.cssText;
}

export function runtimeNotes(id) { const rt = running.get(id); return rt ? [...rt.notes] : []; }
export const isRunning = (id) => running.has(id);
export function runtimeStatus(id) { return { running: running.has(id), ready: !!(running.get(id) && [...running.get(id).frames].every((f) => f.ready)), failed: omgState.failed.get(id) || null }; }

/** Match a keyboard event against extension shortcuts. Returns true when a command was started. */
export function handleKey(e) {
  if (!e.ctrlKey && !e.altKey && !e.metaKey) return false;
  const code = e.code || '';
  const key = /^Key[A-Z]$/.test(code) ? code.slice(3) : /^Digit[0-9]$/.test(code) ? code.slice(5) : /^F([1-9]|1[0-2])$/.test(code) ? code : null;
  if (!key) return false;
  const sc = normalizeShortcut([e.ctrlKey || e.metaKey ? 'Ctrl' : '', e.altKey ? 'Alt' : '', e.shiftKey ? 'Shift' : '', key].filter(Boolean).join('+'));
  const it = contributions.forShortcut(sc);
  if (!it) return false;
  e.preventDefault();
  runCommand(it.fullId);
  return true;
}

export async function initHost() {
  window.addEventListener('message', onMessage);
  document.addEventListener('fst-panel-shown', (e) => { const id = e.detail && e.detail.id; if (id && String(id).startsWith('ext-')) ensurePanelFrame(id); });
  subscribe((kind, info) => {
    if (kind === 'change') queueEvent('document.changed', { revision: ++revision, source: String(info.source || 'ui') });
    else if (kind === 'select') { const n = selectedNode(); queueEvent('selection.changed', n ? { uid: n.uid, tag: n.tag.toLowerCase() } : { uid: null, tag: null }); }
  });
  await refresh();
  // Boot is healthy once the app is up and the active extensions had a moment to start; this resets the crash counter.
  setTimeout(() => api().markBootOk(), 2500);
}
