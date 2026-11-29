'use strict';
const { app, BrowserWindow, Menu, dialog, ipcMain, clipboard, shell } = require('electron');
const http = require('http');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const omg = require('./omg-main.cjs');

omg.registerScheme(); // must happen before the app is ready

let win = null;
let dirty = false;
let workspaceRoot = null;     // folder opened in the Files panel
let previewWin = null;

const ICON = () => path.join(__dirname, '..', '..', 'assets', 'icon.png');

function createWindow({ show = true } = {}) {
  win = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1100,
    minHeight: 640,
    show,
    backgroundColor: '#14171d',
    title: 'Front Simple Studio',
    icon: path.join(__dirname, '..', '..', 'assets', 'icon.png'),
    icon: ICON(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  // Lets the font picker list fonts installed on this computer.
  // Extension frames (omg-ext://) never get any permission.
  const fromExtension = (d) => !!d && String(d.requestingUrl || d.requestingOrigin || '').startsWith('omg-ext:');
  win.webContents.session.setPermissionRequestHandler((_wc, permission, cb, details) => cb(permission === 'local-fonts' && !fromExtension(details)));
  win.webContents.session.setPermissionCheckHandler((_wc, permission, _origin, details) => permission === 'local-fonts' && !fromExtension(details));
  omg.attachWindow(win);
  // Panels that are dragged out of the main window open as small windows.
  win.webContents.setWindowOpenHandler(() => ({
    action: 'allow',
    overrideBrowserWindowOptions: { icon: ICON(), autoHideMenuBar: true, backgroundColor: '#0d0f17', minWidth: 260, minHeight: 160 }
  }));
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  if (!app.isPackaged) {
    win.webContents.on('before-input-event', (_e, input) => {
      if (input.type === 'keyDown' && input.key === 'F12') win.webContents.toggleDevTools();
    });
  }
  win.on('close', (e) => {
    if (!dirty) return;
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      buttons: ['Cancel', 'Discard changes'],
      defaultId: 0,
      cancelId: 0,
      message: 'You have unsaved changes.',
      detail: 'If you close now, your latest changes will be lost.'
    });
    if (choice === 0) e.preventDefault();
  });
  return win;
}

function buildMenu() {
  // The app has its own in-window menu bar, so the native one is removed.
  Menu.setApplicationMenu(null);
}

function findLinkedCss(html, dir) {
  const tags = html.match(/<link\b[^>]*>/gi) || [];
  for (const tag of tags) {
    if (!/rel\s*=\s*["']?[^"'>]*stylesheet/i.test(tag)) continue;
    const m = /href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const href = m && (m[1] ?? m[2] ?? m[3]);
    if (!href || /^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(href) || /^data:/i.test(href)) continue;
    const file = path.resolve(dir, decodeURI(href.split(/[?#]/)[0]));
    try {
      return { href, path: file, text: fs.readFileSync(file, 'utf8') };
    } catch { /* try next stylesheet */ }
  }
  return null;
}

function registerIpc() {
  omg.setup({ getWin: () => win, getWorkspace: () => workspaceRoot });
  const loadPage = (file) => {
    const html = fs.readFileSync(file, 'utf8');
    const dir = path.dirname(file);
    return {
      path: file,
      dir,
      baseUrl: pathToFileURL(dir).href.replace(/\/?$/, '/'),
      html,
      css: findLinkedCss(html, dir)
    };
  };

  ipcMain.handle('file:open', async () => {
    const r = await dialog.showOpenDialog(win, {
      properties: ['openFile'],
      filters: [{ name: 'HTML pages', extensions: ['html', 'htm'] }]
    });
    if (r.canceled || !r.filePaths[0]) return null;
    try {
      return loadPage(r.filePaths[0]);
    } catch (err) {
      dialog.showErrorBox('Could not open file', String(err.message || err));
      return null;
    }
  });

  ipcMain.handle('file:pickSave', async (_e, opts = {}) => {
    let defaultPath = opts.defaultPath || 'index.html';
    if (workspaceRoot && !path.isAbsolute(defaultPath)) defaultPath = path.join(workspaceRoot, defaultPath);
    const r = await dialog.showSaveDialog(win, {
      title: opts.title || 'Save page',
      defaultPath,
      filters: [{ name: 'HTML pages', extensions: ['html'] }]
    });
    if (r.canceled || !r.filePath) return null;
    const dir = path.dirname(r.filePath);
    return { path: r.filePath, dir, baseUrl: pathToFileURL(dir).href.replace(/\/?$/, '/') };
  });

  ipcMain.handle('file:write', async (_e, { files = [], confirmOverwrite = [] } = {}) => {
    try {
      for (const f of confirmOverwrite) {
        if (!fs.existsSync(f)) continue;
        const choice = dialog.showMessageBoxSync(win, {
          type: 'warning',
          buttons: ['Cancel', 'Overwrite'],
          defaultId: 0,
          cancelId: 0,
          message: `${path.basename(f)} already exists in this folder.`,
          detail: 'Overwrite it with the stylesheet from this project?'
        });
        if (choice === 0) return { ok: false, cancelled: true };
      }
      for (const f of files) {
        fs.mkdirSync(path.dirname(f.path), { recursive: true });
        fs.writeFileSync(f.path, f.content, 'utf8');
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  });

  // ---------- workspace (Files panel) ----------
  // Containment uses real paths so a symbolic link or junction inside a folder cannot lead outside it (see src/omg/safefs.js).
  let fsx = null;
  import('../omg/safefs.js').then((m) => { fsx = m; }, (e) => console.error('safefs failed to load:', e));
  const contained = (root, rel) => {
    if (!fsx) throw new Error('The application is still starting. Try again in a moment.');
    try { return fsx.containedPath(root, rel); } catch (e) { throw new Error(e.message); }
  };
  const inside = (rel) => {
    if (!workspaceRoot) throw new Error('Open a folder first.');
    return contained(workspaceRoot, rel);
  };
  const wrap = (fn) => async (_e, ...args) => {
    try { return { ok: true, value: await fn(...args) }; } catch (err) { return { ok: false, error: String(err.message || err) }; }
  };
  const info = () => ({ root: workspaceRoot, name: path.basename(workspaceRoot), rootUrl: pathToFileURL(workspaceRoot).href.replace(/\/?$/, '/') });

  ipcMain.handle('ws:openFolder', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'], title: 'Open project folder' });
    if (r.canceled || !r.filePaths[0]) return null;
    workspaceRoot = path.resolve(r.filePaths[0]);
    return info();
  });
  ipcMain.handle('ws:info', () => (workspaceRoot ? info() : null));
  ipcMain.handle('ws:list', wrap((rel) => {
    const abs = inside(rel);
    return fs.readdirSync(abs, { withFileTypes: true })
      .filter((d) => !['.git', 'node_modules', '.DS_Store', 'Thumbs.db'].includes(d.name))
      .map((d) => ({ name: d.name, dir: d.isDirectory(), size: d.isDirectory() ? 0 : fs.statSync(path.join(abs, d.name)).size }))
      .sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name, undefined, { numeric: true }) : a.dir ? -1 : 1));
  }));
  ipcMain.handle('ws:create', wrap((rel, isDir, content) => {
    const abs = inside(rel);
    if (fs.existsSync(abs)) throw new Error(`"${path.basename(abs)}" already exists here.`);
    if (isDir) fs.mkdirSync(abs, { recursive: true });
    else { fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, content || '', 'utf8'); }
    return true;
  }));
  ipcMain.handle('ws:rename', wrap((from, to) => {
    const a = inside(from);
    const b = inside(to);
    if (fs.existsSync(b)) throw new Error(`"${path.basename(b)}" already exists there.`);
    fs.mkdirSync(path.dirname(b), { recursive: true });
    fs.renameSync(a, b);
    return true;
  }));
  ipcMain.handle('ws:delete', wrap(async (rel) => { await shell.trashItem(inside(rel)); return true; }));
  ipcMain.handle('ws:reveal', wrap((rel) => { shell.showItemInFolder(inside(rel)); return true; }));
  ipcMain.handle('ws:import', wrap(async (destRel) => {
    const dest = inside(destRel);
    const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'], title: 'Import files into the project' });
    if (r.canceled) return [];
    const done = [];
    for (const f of r.filePaths) {
      let name = path.basename(f);
      const ext = path.extname(name);
      const stem = path.basename(name, ext);
      let n = 1;
      while (fs.existsSync(path.join(dest, name))) name = `${stem}-${n++}${ext}`;
      fs.copyFileSync(f, path.join(dest, name));
      done.push(name);
    }
    return done;
  }));
  ipcMain.handle('ws:openPage', wrap((rel) => loadPage(inside(rel))));
  ipcMain.handle('ws:readText', wrap((rel) => fs.readFileSync(inside(rel), 'utf8')));

  // ---------- live preview server (real browser, scripts enabled, auto refresh) ----------
  const preview = { server: null, port: 0, html: '', css: '', cssFile: 'style.css', htmlName: 'index.html', clients: new Set() };
  const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg' };
  const RELOAD_TAG = '<script src="/__fst/reload.js"></script>';
  const injectReload = (html) => { const i = html.toLowerCase().lastIndexOf('</body>'); return i >= 0 ? html.slice(0, i) + RELOAD_TAG + html.slice(i) : html + RELOAD_TAG; };

  const handlePreview = (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      const send = (code, type, body) => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(body); };
      if (pathname === '/__fst/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        res.write('retry: 800\n\n');
        preview.clients.add(res);
        req.on('close', () => preview.clients.delete(res));
        return;
      }
      if (pathname === '/__fst/reload.js') return send(200, MIME['.js'], "(function(){var es=new EventSource('/__fst/events');es.onmessage=function(e){if(e.data==='reload')location.reload();};})();");
      const name = pathname.replace(/^\//, '');
      if (pathname === '/' || name === preview.htmlName) return send(200, MIME['.html'], injectReload(preview.html));
      if (name === preview.cssFile) return send(200, MIME['.css'], preview.css);
      if (workspaceRoot || preview.root) {
        const root = preview.root || workspaceRoot;
        let abs = null;
        try { abs = contained(root, name); } catch { abs = null; }
        if (abs && fs.existsSync(abs) && fs.statSync(abs).isFile()) {
          const ext = path.extname(abs).toLowerCase();
          const body = fs.readFileSync(abs);
          return send(200, MIME[ext] || 'application/octet-stream', ext === '.html' || ext === '.htm' ? injectReload(body.toString('utf8')) : body);
        }
      }
      send(404, 'text/plain', 'Not found: ' + pathname);
    } catch (err) { res.writeHead(500); res.end(String(err)); }
  };

  const ensurePreview = () => new Promise((resolve, reject) => {
    if (preview.server) return resolve(preview.port);
    preview.server = http.createServer(handlePreview);
    preview.server.on('error', reject);
    preview.server.listen(0, '127.0.0.1', () => { preview.port = preview.server.address().port; resolve(preview.port); });
  });
  const pushPreview = (data) => {
    if (data) Object.assign(preview, { html: data.html, css: data.css, cssFile: data.cssFile || 'style.css', htmlName: data.htmlName || 'index.html', root: data.root || null });
    for (const c of preview.clients) c.write('data: reload\n\n');
  };

  ipcMain.handle('preview:open', wrap(async (data, mode) => {
    const port = await ensurePreview();
    pushPreview(data);
    const url = `http://127.0.0.1:${port}/`;
    if (mode === 'browser') { await shell.openExternal(url); return url; }
    if (previewWin && !previewWin.isDestroyed()) { previewWin.focus(); return url; }
    previewWin = new BrowserWindow({
      width: 1100, height: 800, title: 'Preview - Front Simple Studio', icon: ICON(), autoHideMenuBar: true,
      webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false }
    });
    previewWin.loadURL(url);
    previewWin.webContents.on('before-input-event', (_e, input) => {
      if (input.type === 'keyDown' && input.key === 'F12') previewWin.webContents.toggleDevTools();
      if (input.type === 'keyDown' && input.key === 'F5') previewWin.webContents.reload();
    });
    previewWin.on('closed', () => { previewWin = null; });
    return url;
  }));
  ipcMain.handle('preview:update', (_e, data) => { if (!preview.server) return false; pushPreview(data); return true; });
  app.on('before-quit', () => { if (preview.server) preview.server.close(); });

  ipcMain.handle('clipboard:write', (_e, text) => { clipboard.writeText(String(text ?? '')); return true; });
  ipcMain.on('app:dirty', (_e, d) => { dirty = !!d; });
}

function start() {
  app.setAppUserModelId('com.frontsimple.studio');
  registerIpc();
  buildMenu();
  app.whenReady().then(() => {
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}

module.exports = { createWindow, registerIpc, buildMenu, __setWorkspace: (r) => { workspaceRoot = r; } };
if (require.main === module) start();
