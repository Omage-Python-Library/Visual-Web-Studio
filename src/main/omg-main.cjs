'use strict';
// Main-process side of the OMG extension system: the persistent store, the omg-ext:// protocol that serves
// extension files to sandboxed frames, and the IPC handlers used by the Extensions Manager.
//
// Extension code never runs here. It runs in sandboxed frames in the renderer and can only reach this
// process through the host (renderer), which validates every request and enforces permissions.
const { app, protocol, dialog, ipcMain, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const SCHEME = 'omg-ext';
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; media-src 'self' data:; connect-src 'none'; frame-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'";
const MIME = { '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8' };
const CLIENT_FILE = path.join(__dirname, '..', 'omg', 'sandbox', 'client.js');
const INJECT = '<script src="/__omg/client.js"></script>';

// Must run before the app is ready (called when main.cjs is loaded).
function registerScheme() {
  protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true } }]);
}

const state = { store: null, ready: null, mod: null, safefs: () => import('../omg/safefs.js'), getWin: () => null, getWorkspace: () => null, protocolDone: false };

const headers = (type) => ({ 'Content-Type': type, 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
const respond = (status, body, type = 'text/plain; charset=utf-8') => new Response(body, { status, headers: headers(type) });

function hostPage(rec) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const main = rec.main ? `<script src="/${rec.main.split('/').map(encodeURIComponent).join('/')}"></script>` : '';
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(rec.name)}</title>${INJECT}${main}</head><body></body></html>`;
}

function handleProtocol(request) {
  const store = state.store;
  if (!store) return respond(503, 'Extensions are not ready.');
  let url;
  try { url = new URL(request.url); } catch { return respond(400, 'Bad request'); }
  const id = url.hostname;
  const rec = store.get(id);
  if (!rec || !rec.active) return respond(403, 'This extension is not active.');
  let rel;
  try { rel = decodeURIComponent(url.pathname).replace(/^\/+/, ''); } catch { return respond(400, 'Bad path'); }
  if (rel === '__omg/client.js') {
    try { return respond(200, fs.readFileSync(CLIENT_FILE), MIME['.js']); } catch { return respond(500, 'Missing client'); }
  }
  if (rel === '__omg/host.html') return respond(200, hostPage(rec), MIME['.html']);
  const r = store.readFile(id, rel);
  if (!r.ok) return respond(404, 'Not found');
  const ext = path.extname(rel).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  if (ext === '.html' || ext === '.htm') {
    let html = r.data.toString('utf8');
    html = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + INJECT) : INJECT + html;
    return respond(200, html, type);
  }
  return respond(200, r.data, type);
}

function setup({ getWin, getWorkspace }) {
  state.getWin = getWin;
  state.getWorkspace = getWorkspace;
  if (state.ready) return state.ready; // already set up (tests call registerIpc once per process)
  const root = path.join(app.getPath('userData'), 'omg');
  state.ready = (async () => {
    state.mod = await import('../omg/store.js');
    const { FST_API_VERSION } = await import('../omg/manifest.js');
    const store = new state.mod.OmgStore({ rootDir: root, hostVersion: FST_API_VERSION });
    store.load();
    store.beginBoot({ requestedSafe: process.argv.includes('--omg-safe-mode') || process.env.FST_OMG_SAFE_MODE === '1' });
    state.store = store;
    return store;
  })();
  state.ready.catch((e) => console.error('OMG store failed to start:', e));
  app.whenReady().then(() => {
    if (!state.protocolDone) { protocol.handle(SCHEME, handleProtocol); state.protocolDone = true; }
  });
  registerIpc();
  return state.ready;
}

const win = () => state.getWin();
const trusted = (e) => !!win() && e.sender === win().webContents && e.senderFrame === win().webContents.mainFrame;
const ok = (value) => ({ ok: true, value });
const bad = (message, code = 'failed') => ({ ok: false, error: { code, message } });

function handle(channel, fn) {
  ipcMain.handle(channel, async (e, ...args) => {
    if (!trusted(e)) return bad('Not allowed.', 'forbidden');
    try { const store = await state.ready; return await fn(store, ...args); } catch (err) { return bad(String(err.message || err).slice(0, 300)); }
  });
}
const str = (v, max = 200) => typeof v === 'string' && v.length > 0 && v.length <= max;

function registerIpc() {
  handle('omg:state', (s) => ok(s.state()));
  handle('omg:pick', async (s) => {
    const r = await dialog.showOpenDialog(win(), { title: 'Install extension', properties: ['openFile'], filters: [{ name: 'Visual Web Studio extension', extensions: ['omg'] }] });
    if (r.canceled || !r.filePaths[0]) return ok({ cancelled: true });
    const p = await s.prepareInstall(r.filePaths[0]);
    return p.ok ? ok(p) : { ok: false, error: { code: p.errors[0].code, message: p.errors[0].message, errors: p.errors } };
  });
  handle('omg:install:confirm', (s, token, opts) => {
    if (!str(token, 64) || !opts || !Array.isArray(opts.approved)) return bad('Bad request.', 'bad_request');
    const r = s.confirmInstall(token, { approved: opts.approved, enable: opts.enable === true });
    return r.ok ? ok(r) : { ok: false, error: r.error };
  });
  handle('omg:install:cancel', (s, token) => ok(s.cancelInstall(String(token))));
  const wrapResult = (r) => (r.ok ? ok(r) : { ok: false, error: r.error });
  handle('omg:setEnabled', (s, id, on) => (str(id, 100) && typeof on === 'boolean' ? wrapResult(s.setEnabled(id, on)) : bad('Bad request.', 'bad_request')));
  handle('omg:setGranted', (s, id, list) => (str(id, 100) && Array.isArray(list) ? wrapResult(s.setGranted(id, list)) : bad('Bad request.', 'bad_request')));
  handle('omg:uninstall', (s, id) => (str(id, 100) ? wrapResult(s.uninstall(id)) : bad('Bad request.', 'bad_request')));
  handle('omg:block', (s, id, reason) => (str(id, 100) ? wrapResult(s.block(id, String(reason || 'stopped')) ) : bad('Bad request.', 'bad_request')));
  handle('omg:recordError', (s, id, message) => (str(id, 100) ? wrapResult(s.recordError(id, String(message || ''))) : bad('Bad request.', 'bad_request')));
  handle('omg:clearErrors', (s, id) => (str(id, 100) ? wrapResult(s.clearErrors(id)) : bad('Bad request.', 'bad_request')));
  handle('omg:readText', (s, id, rel) => {
    if (!str(id, 100) || !str(rel, 240)) return bad('Bad request.', 'bad_request');
    const r = s.readFile(id, rel, { maxBytes: 1024 * 1024 });
    return r.ok ? ok(r.data.toString('utf8')) : { ok: false, error: r.error };
  });
  handle('omg:setSetting', (s, key, value) => wrapResult(s.setSetting(key, value)));
  handle('omg:markBootOk', (s) => ok(s.markBootOk()));
  handle('omg:storage', (s, op, id, key, value) => {
    if (!str(id, 100)) return bad('Bad request.', 'bad_request');
    const fns = { get: () => s.storageGet(id, key), set: () => s.storageSet(id, key, value), remove: () => s.storageRemove(id, key), keys: () => s.storageKeys(id), clear: () => s.storageClear(id) };
    if (!Object.hasOwn(fns, op)) return bad('Bad request.', 'bad_request');
    return wrapResult(fns[op]());
  });
  handle('omg:restart', (s, safe) => { if (safe === true) s.requestSafeModeNext(true); app.relaunch(); app.quit(); return ok(true); });
  handle('omg:export', async (s, files) => {
    const r = await dialog.showOpenDialog(win(), { title: 'Choose a folder for the exported files', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return ok({ cancelled: true });
    let res = state.mod.writeExportFiles(r.filePaths[0], files);
    if (!res.ok && res.error.code === 'export.exists') {
      const c = dialog.showMessageBoxSync(win(), { type: 'warning', buttons: ['Cancel', 'Overwrite'], defaultId: 0, cancelId: 0, message: res.error.message, detail: 'Overwrite the existing files with the exported ones?' });
      if (c !== 1) return ok({ cancelled: true });
      res = state.mod.writeExportFiles(r.filePaths[0], files, { overwrite: true });
    }
    return res.ok ? ok({ dir: r.filePaths[0], written: res.written }) : { ok: false, error: res.error };
  });
  // Read-only access to the opened project folder. The main process checks, on every call, that the extension is active and
  // holds project.read (the host checks too; this is a second, independent check). Paths are resolved with realpath and
  // may not pass through symbolic links or junctions; see src/omg/safefs.js.
  const projectRoot = () => {
    const root = state.getWorkspace();
    if (!root) throw new Error('No project folder is open.');
    return root;
  };
  const needProjectRead = (s, id) => {
    const e = str(id, 100) ? s.get(id) : null;
    if (!e || !e.active || !e.granted.includes('project.read')) throw new Error('The project.read permission is not granted to this extension.');
  };
  handle('omg:project:list', async (s, id, rel) => {
    needProjectRead(s, id);
    const fsx = await state.safefs();
    try { return ok(fsx.listInside(projectRoot(), rel)); } catch (e) { return bad(e.message, e.code || 'failed'); }
  });
  handle('omg:project:readText', async (s, id, rel) => {
    needProjectRead(s, id);
    const fsx = await state.safefs();
    try { return ok(fsx.readFileInside(projectRoot(), rel, { maxBytes: 1024 * 1024 }).toString('utf8')); } catch (e) { return bad(e.message, e.code || 'failed'); }
  });
}

// Called for the main window: contain extension frames and recover from a frozen window.
function attachWindow(w) {
  w.webContents.on('will-frame-navigate', (e) => {
    const from = e.frame && e.frame.url ? e.frame.url : '';
    if (from.startsWith(`${SCHEME}://`)) {
      let host = ''; try { host = new URL(from).host; } catch { /* ignore */ }
      if (!e.url.startsWith(`${SCHEME}://${host}/`)) e.preventDefault();
    }
  });
  w.webContents.on('unresponsive', async () => {
    const store = state.store;
    if (!store || !store.list().some((x) => x.active)) return;
    const r = await dialog.showMessageBox(w, { type: 'warning', buttons: ['Keep waiting', 'Restart in Safe Mode'], defaultId: 0, cancelId: 0, message: 'The window stopped responding.', detail: 'An extension may be the cause. Safe Mode restarts the app with all extensions switched off. They stay installed.' });
    if (r.response === 1) { store.requestSafeModeNext(true); app.relaunch(); app.exit(0); }
  });
}

module.exports = { registerScheme, setup, attachWindow, SCHEME, _state: state };
