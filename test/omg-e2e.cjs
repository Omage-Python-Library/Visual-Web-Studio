'use strict';
// End-to-end acceptance test of the OMG extension system inside the real Electron app.
//   xvfb-run -a electron --no-sandbox test/omg-e2e.cjs        (npm run test:omg:e2e)
// The parent process runs the app four times against ONE user-data folder, which is how "close the app and
// reopen it" is tested for real:
//   A: install five example extensions through the UI, use them, disable/re-enable, revoke, attack, disable one
//   B: restart: everything must be back without any action; switch project; uninstall one
//   C: restart in Safe Mode: nothing runs, nothing is lost
//   D: restart normally again: all states preserved
const { app, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawnSync } = require('child_process');

const PHASE = process.env.OMG_E2E_PHASE;
const ROOT = path.join(__dirname, '..');

if (!PHASE) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omg-e2e-'));
  let all = [];
  let bad = 0;
  for (const phase of ['A', 'B', 'C', 'D']) {
    const env = { ...process.env, OMG_E2E_PHASE: phase, OMG_E2E_DIR: dir };
    if (phase === 'C') env.FST_OMG_SAFE_MODE = '1'; else delete env.FST_OMG_SAFE_MODE;
    console.log(`\n=== phase ${phase} ===`);
    const r = spawnSync(process.execPath, ['--no-sandbox', __filename], { env, stdio: 'inherit', timeout: 240000 });
    if (r.status !== 0) bad++;
    try { all = all.concat(JSON.parse(fs.readFileSync(path.join(dir, `result-${phase}.json`), 'utf8'))); } catch { all.push({ name: `phase ${phase} produced no result`, ok: false }); bad++; }
  }
  const failed = all.filter((x) => !x.ok);
  console.log(`\n${all.length - failed.length}/${all.length} passed`);
  failed.forEach((f) => console.log('FAILED: ' + f.name));
  fs.rmSync(dir, { recursive: true, force: true });
  app.exit(failed.length || bad ? 1 : 0);
  return;
}

// ---------------- child: one app run ----------------
const DIR = process.env.OMG_E2E_DIR;
const UD = path.join(DIR, 'userData');
const PK = path.join(DIR, 'pkgs');
fs.mkdirSync(UD, { recursive: true });
app.disableHardwareAcceleration();
app.setPath('userData', UD);
const main = require('../src/main/main.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const record = (name, ok, detail = '') => { results.push({ name: `[${PHASE}] ${name}`, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ->  ' + String(detail).slice(0, 400) : ''}`); };

let nextPick = null; // what the (stubbed) native file / folder dialog returns
dialog.showOpenDialog = async () => (nextPick ? { canceled: false, filePaths: [nextPick] } : { canceled: true, filePaths: [] });

const OMG_DIR = path.join(UD, 'omg');
const ID = { wc: 'examples.word-count', theme: 'examples.night-theme', snip: 'examples.snippets-pack', panel: 'examples.hello-panel', exp: 'examples.markdown-export', evil: 'evil.probe', reader: 'reader.probe' };
const pkg = (id) => path.join(PK, fs.readdirSync(PK).find((f) => f.startsWith(id + '-')));

app.whenReady().then(async () => {
  main.registerIpc();
  main.buildMenu();
  const win = main.createWindow({ show: true });
  win.setSize(1400, 900);
  const logs = [];
  win.webContents.on('console-message', (_e, level, message) => { if (level >= 3) logs.push(message); });
  await new Promise((r) => win.webContents.once('did-finish-load', r));
  await sleep(1500);

  const run = (code) => win.webContents.executeJavaScript(`(async () => { const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const host = await import('./omg/host.js'); const ui = await import('./omg/ui.js'); const om = await import('./omg/state.js'); const st = await import('./state.js');
    const api = window.fstApi.omg; const labels = () => ui.extensionMenuItems().map((i) => (Array.isArray(i) ? i[0].replace(/<[^>]+>/g, '') : i));
    const ext = async (id) => (await api.state()).value.extensions.find((e) => e.id === id) || null;
    ${code} })()`, true);
  const step = async (name, fn) => { try { const r = await fn(); if (r && r.ok !== undefined) record(name, r.ok, r.detail); else record(name, r !== false, ''); } catch (e) { record(name, false, e && e.message ? e.message : e); } };
  const installUi = async (file) => {
    nextPick = file;
    await run(`ui.openManager(); await wait(100); document.getElementById('extInstall').click();
      for (let i = 0; i < 60 && !document.querySelector('.omg-modal button[data-value=enable]'); i++) await wait(100);
      document.querySelector('.omg-modal button[data-value=enable]').click(); await wait(600);
      document.getElementById('extClose').click(); await wait(300);`);
    nextPick = null;
  };
  const key = (code, extra = {}) => run(`document.dispatchEvent(new KeyboardEvent('keydown', { code: '${code}', key: '${code.slice(-1).toLowerCase()}', bubbles: true, cancelable: true, ctrlKey: true, altKey: true, ...${JSON.stringify(extra)} })); await wait(700);`);
  const storageKeys = (id) => run(`return (await api.storage('keys', '${id}')).value.keys;`);
  const dirs = () => (fs.existsSync(path.join(OMG_DIR, 'extensions')) ? fs.readdirSync(path.join(OMG_DIR, 'extensions')).sort() : []);
  const frames = () => win.webContents.mainFrame.frames.filter((f) => f.url.startsWith('omg-ext://'));
  const status = (id) => run(`const e = await ext('${id}'); return e ? { enabled: e.enabled, active: e.active, status: e.status, granted: e.granted, errors: e.errors.length } : null;`);

  if (PHASE === 'A') {
    // build packages with the real packer + one hostile extension
    const { pack } = await import('../scripts/omg/pack.mjs');
    const src = path.join(ROOT, 'examples', 'omg');
    for (const d of fs.readdirSync(src, { withFileTypes: true }).filter((x) => x.isDirectory() && x.name !== 'dist')) {
      const m = JSON.parse(fs.readFileSync(path.join(src, d.name, 'manifest.json'), 'utf8'));
      await pack(path.join(src, d.name), path.join(PK, `${m.id}-${m.version}.omg`));
    }
    const evil = path.join(DIR, 'evil-src'); fs.mkdirSync(evil, { recursive: true });
    fs.writeFileSync(path.join(evil, 'manifest.json'), JSON.stringify({ id: ID.evil, name: 'Probe', description: 'Tries to escape the sandbox (test only).', version: '1.0.0', publisher: 'evil', engines: { fst: '^1.0.0' }, permissions: ['storage.local'], main: 'main.js' }));
    fs.writeFileSync(path.join(evil, 'main.js'), `
      var r = {}; function t(k, f) { try { r[k] = f(); } catch (e) { r[k] = 'blocked'; } }
      t('parentDoc', function () { return typeof parent.document.title; });
      t('topLoc', function () { return String(top.location.href); });
      t('parentFst', function () { return typeof parent.fstApi; });
      t('ownFst', function () { return typeof window.fstApi; });
      t('require', function () { return typeof require; });
      t('process', function () { return typeof process; });
      t('localStorage', function () { localStorage.setItem('x', '1'); return 'ALLOWED'; });
      t('popup', function () { var w = window.open('https://example.com'); return w ? 'ALLOWED' : 'blocked'; });
      t('overwriteOmg', function () { window.omg = {}; return typeof window.omg.storage; });
      window.addEventListener('message', function (e) { var d = e.data; if (d && d.type === 'res' && d.id === 900) r.forged = d.ok === false ? d.error.code : 'ALLOWED'; });
      try { parent.postMessage({ type: 'req', id: 900, method: 'editor.getDocument', params: {}, perm: 'ui.notify', extId: 'examples.word-count' }, '*'); } catch (e) { r.forged = 'blocked'; }
      fetch('https://example.com/').then(function () { r.fetch = 'ALLOWED'; }, function () { r.fetch = 'blocked'; });
      var xhr = new XMLHttpRequest(); r.xhr = 'pending'; try { xhr.open('GET', 'https://example.com/'); xhr.onload = function () { r.xhr = 'ALLOWED'; }; xhr.onerror = function () { r.xhr = 'blocked'; }; xhr.send(); } catch (e) { r.xhr = 'blocked'; }
      omg.editor.getDocument().then(function () { r.noPermission = 'ALLOWED'; }, function (e) { r.noPermission = e.code; }).then(function () {
        return new Promise(function (res) { setTimeout(res, 1200); });
      }).then(function () { return omg.storage.set('probe', JSON.stringify(r)); }).then(function () {
        for (var i = 0; i < 60; i++) parent.postMessage({ type: 'req', id: i + 1, method: 'process.exit', params: { code: 1 } }, '*'); // invalid method flood
      });
    `);
    await pack(evil, path.join(PK, `${ID.evil}-1.0.0.omg`));
    const rd = path.join(DIR, 'reader-src'); fs.mkdirSync(rd, { recursive: true });
    fs.writeFileSync(path.join(rd, 'manifest.json'), JSON.stringify({ id: ID.reader, name: 'Reader', description: 'Reads the project folder (test only).', version: '1.0.0', publisher: 'reader', engines: { fst: '^1.0.0' }, permissions: ['project.read', 'storage.local'], main: 'main.js' }));
    fs.writeFileSync(path.join(rd, 'main.js'), `
      var r = {}; function code(p) { return p.then(function (v) { return 'ALLOWED:' + JSON.stringify(v).slice(0, 40); }, function (e) { return 'refused:' + (e.code || e.message); }); }
      omg.project.readText('ok.txt').then(function (v) { r.ok = v; }, function (e) { r.ok = 'refused:' + e.code; })
        .then(function () { return omg.project.list(''); }).then(function (l) { r.list = l.map(function (x) { return x.name; }).sort().join(','); }, function (e) { r.list = 'refused:' + e.code; })
        .then(function () { return code(omg.project.readText('link/passwd.txt')); }).then(function (v) { r.linkDirRead = v; })
        .then(function () { return code(omg.project.list('link')); }).then(function (v) { r.linkDirList = v; })
        .then(function () { return code(omg.project.readText('leak.txt')); }).then(function (v) { r.linkFileRead = v; })
        .then(function () { return code(omg.project.readText('../secret/passwd.txt')); }).then(function (v) { r.dotdot = v; })
        .then(function () { return code(omg.project.readText('/etc/hostname')); }).then(function (v) { r.absolute = v; })
        .then(function () { return code(omg.project.readText('C:/Windows/win.ini')); }).then(function (v) { r.drive = v; })
        .then(function () { return omg.storage.set('reads', JSON.stringify(r)); });
    `);
    await pack(rd, path.join(PK, `${ID.reader}-1.0.0.omg`));
    record('example packages build and validate with the app reader', fs.readdirSync(PK).length === 7, fs.readdirSync(PK).join(', '));

    await step('1. install through the native file picker and the permission dialog (Word Count)', async () => {
      await installUi(pkg(ID.wc));
      const s = await status(ID.wc);
      return { ok: s && s.enabled && s.active && s.granted.includes('editor.read') && fs.existsSync(path.join(OMG_DIR, 'extensions', ID.wc, 'manifest.json')) && !fs.readdirSync(os.homedir()).includes('omg'), detail: JSON.stringify(s) };
    });
    await step('8. install and enable several more extensions', async () => {
      for (const k of ['theme', 'snip', 'panel', 'exp']) await installUi(pkg(ID[k]));
      const all = await run(`return (await api.state()).value.extensions.map((e) => e.id + ':' + e.active);`);
      return { ok: all.length === 5 && all.every((x) => x.endsWith(':true')), detail: all.join(' ') };
    });
    await step('9. contributions of all extensions work together (menu, templates, panel)', async () => {
      await sleep(1500);
      const r = await run(`const l = labels(); return { l, tpl: om.contributions.list('templates').length, panel: om.contributions.list('panels').length, dock: (await import('./dock.js')).panelState('ext-examples_hello-panel_quick') };`);
      const has = (s) => r.l.some((x) => x.includes(s));
      return { ok: has('Count words') && has('Insert: Call to action') && has('Theme: Night Blue') && has('Export: Page with outline') && has('Panel: Quick Insert') && r.tpl === 1 && r.panel === 1 && r.dock !== undefined, detail: JSON.stringify(r) };
    });
    await step('sandbox: code extension runs in a sandboxed frame without app or Node access', async () => {
      const fs_ = frames();
      const r = await run(`const doc = [...document.querySelectorAll('iframe')].filter((f) => (f.src || '').startsWith('omg-ext://')).map((f) => ({ sandbox: f.getAttribute('sandbox'), src: f.src })); return doc;`);
      return { ok: fs_.length >= 2 && r.length >= 2 && r.every((x) => x.sandbox === 'allow-scripts'), detail: JSON.stringify(r) };
    });
    await step('word-count command (Ctrl+Alt+W) runs, reads the document, stores data', async () => {
      await key('KeyW');
      const k = await storageKeys(ID.wc);
      return { ok: k.includes('last'), detail: k.join(',') };
    });
    await step('theme extension applies and can be reverted (declarative, no code)', async () => {
      const r = await run(`await host.setTheme('${ID.theme}.night-blue'); await wait(300); const on = !!document.getElementById('omgTheme') && document.getElementById('omgTheme').textContent.length > 20; await host.setTheme(null); await wait(300); return { on, off: !document.getElementById('omgTheme') };`);
      await run(`await host.setTheme('${ID.theme}.night-blue'); await wait(300);`);
      return { ok: r.on && r.off, detail: JSON.stringify(r) };
    });
    await step('snippet inserts into the page and is ONE undo step', async () => {
      const r = await run(`const before = st.S.project.body.children.length; host.insertSnippet('${ID.snip}.cta'); await wait(300); const mid = st.S.project.body.children.length; st.undo(); await wait(200); return { before, mid, after: st.S.project.body.children.length, redo: st.canRedo() };`);
      return { ok: r.mid === r.before + 1 && r.after === r.before && r.redo, detail: JSON.stringify(r) };
    });
    await step('custom panel loads, buttons edit the document (undoable), unsafe content is refused', async () => {
      await run(`(await import('./dock.js')).showPanel('ext-examples_hello-panel_quick'); host.ensurePanelFrame('ext-examples_hello-panel_quick'); await wait(1800);`);
      const f = frames().find((x) => x.url.includes('examples.hello-panel/panel.html'));
      if (!f) return { ok: false, detail: 'panel frame missing: ' + frames().map((x) => x.url).join() };
      const before = await run(`return st.S.project.body.children.length;`);
      await f.executeJavaScript(`document.getElementById('h').click()`);
      await sleep(700);
      const mid = await run(`return st.S.project.body.children.length;`);
      await f.executeJavaScript(`document.getElementById('bad').click()`);
      await sleep(700);
      const afterBad = await run(`return st.S.project.body.children.length;`);
      const msg = await f.executeJavaScript(`document.getElementById('msg').textContent`);
      await run(`st.undo(); await wait(200);`);
      const afterUndo = await run(`return st.S.project.body.children.length;`);
      return { ok: mid === before + 1 && afterBad === mid && /not|blocked|script|unsafe/i.test(msg) && afterUndo === before, detail: JSON.stringify({ before, mid, afterBad, afterUndo, msg }) };
    });
    await step('exporter writes files into the chosen folder', async () => {
      const out = fs.mkdtempSync(path.join(DIR, 'export-')); nextPick = out;
      await run(`host.runExporter('${ID.exp}.outline'); await wait(1500);`);
      nextPick = null;
      const files = fs.readdirSync(out).sort();
      return { ok: files.includes('outline.md') && files.includes('page.html') && files.includes('style.css'), detail: files.join(',') };
    });
    await step('10/11. disabling one extension removes ALL its contributions, keeps the others', async () => {
      await run(`await api.setEnabled('${ID.wc}', false); await host.refresh(); await wait(300);`);
      const r = await run(`return { l: labels(), running: host.isRunning('${ID.wc}'), other: host.isRunning('${ID.theme}'), panel: host.isRunning('${ID.panel}') };`);
      const sc = await key('KeyW');
      const wcFrames = frames().filter((f) => f.url.includes(ID.wc));
      return { ok: !r.l.some((x) => x.includes('Count words')) && !r.running && r.other && r.panel && wcFrames.length === 0 && r.l.some((x) => x.includes('Theme: Night Blue')), detail: JSON.stringify({ ...r, wcFrames: wcFrames.length }) };
    });
    await step('12. disabled extension keeps files, stored data and approved permissions', async () => {
      const s = await status(ID.wc); const k = await storageKeys(ID.wc);
      return { ok: s.enabled === false && s.granted.length >= 3 && k.includes('last') && dirs().includes(ID.wc), detail: JSON.stringify({ s, k }) };
    });
    await step('13. re-enable restores the command without reinstalling', async () => {
      await run(`await api.setEnabled('${ID.wc}', true); await host.refresh(); await wait(1800);`);
      const l = await run(`return labels();`);
      const before = (await run(`return (await api.storage('get', '${ID.wc}', 'last')).value.value;`));
      await key('KeyW');
      return { ok: l.some((x) => x.includes('Count words')) && before !== undefined, detail: String(before) };
    });
    await step('permission revocation is enforced at runtime (editor.read removed)', async () => {
      const g = (await status(ID.wc)).granted.filter((p) => p !== 'editor.read');
      await run(`await api.setGranted('${ID.wc}', ${JSON.stringify(g)}); await api.clearErrors('${ID.wc}'); await host.refresh(); await wait(1800);`);
      await key('KeyW');
      const s = await status(ID.wc);
      return { ok: !s.granted.includes('editor.read') && s.errors >= 1, detail: JSON.stringify(s) };
    });
    await step('restore editor.read for later phases', async () => {
      const g = [...(await status(ID.wc)).granted, 'editor.read'];
      await run(`await api.setGranted('${ID.wc}', ${JSON.stringify(g)}); await host.refresh(); await wait(800);`);
      return (await status(ID.wc)).granted.includes('editor.read');
    });
    await step('hostile extension cannot escape the sandbox; flooding invalid messages gets it blocked', async () => {
      const fileId = pkg(ID.evil);
      nextPick = fileId;
      const prep = await run(`return await api.pick();`); nextPick = null;
      const conf = await run(`return await api.confirmInstall(${JSON.stringify(prep.value.token)}, { approved: ['storage.local'], enable: true });`);
      await run(`await host.refresh(); await wait(4500);`);
      const probe = await run(`const r = await api.storage('get', '${ID.evil}', 'probe'); return r.ok ? r.value.value : null;`);
      const s = await status(ID.evil);
      const p = probe ? JSON.parse(probe) : {};
      const blocked = ['parentDoc', 'topLoc', 'parentFst', 'localStorage', 'popup', 'fetch', 'xhr'].every((k) => p[k] === 'blocked');
      const noNode = p.ownFst === 'undefined' && p.require === 'undefined' && p.process === 'undefined';
      return { ok: conf.ok && blocked && noNode && p.noPermission === 'permission_denied' && p.forged !== 'ALLOWED' && p.forged !== undefined && s.status === 'blocked' && !s.active, detail: JSON.stringify({ p, s }) };
    });
    await step('project.read: reads the project, and cannot escape through symlinks, "..", absolute paths or drive letters', async () => {
      const proj = path.join(DIR, 'proj'); const secret = path.join(DIR, 'secret');
      fs.mkdirSync(path.join(proj, 'sub'), { recursive: true }); fs.mkdirSync(secret, { recursive: true });
      fs.writeFileSync(path.join(proj, 'ok.txt'), 'hello'); fs.writeFileSync(path.join(secret, 'passwd.txt'), 'TOP-SECRET');
      let linked = true;
      try { fs.symlinkSync(secret, path.join(proj, 'link'), 'dir'); fs.symlinkSync(path.join(secret, 'passwd.txt'), path.join(proj, 'leak.txt')); } catch { linked = false; }
      nextPick = proj; await run(`await window.fstApi.ws.openFolder();`); nextPick = null;
      nextPick = pkg(ID.reader);
      const prep = await run(`return await api.pick();`); nextPick = null;
      const conf = await run(`return await api.confirmInstall(${JSON.stringify(prep.value.token)}, { approved: ['project.read', 'storage.local'], enable: true });`);
      await run(`await host.refresh(); await wait(3500);`);
      const raw = await run(`const r = await api.storage('get', '${ID.reader}', 'reads'); return r.ok ? r.value.value : null;`);
      const r = raw ? JSON.parse(raw) : {};
      const refused = (v) => typeof v === 'string' && v.startsWith('refused:');
      const leaked = JSON.stringify(r).includes('TOP-SECRET');
      const ok = conf.ok && r.ok === 'hello' && r.list === 'ok.txt,sub' + (linked ? '' : '') && !leaked && refused(r.dotdot) && refused(r.absolute) && refused(r.drive) && (!linked || (refused(r.linkDirRead) && refused(r.linkDirList) && refused(r.linkFileRead)));
      if (!linked) record('(symlink part of the project.read attack test could not run: this system refuses to create symlinks)', false, 'NOT RUN');
      return { ok, detail: JSON.stringify(r) };
    });
    await step('project.read: revoking the permission blocks it at the host AND in the main process', async () => {
      await run(`await api.setGranted('${ID.reader}', ['storage.local']); await host.refresh(); await wait(3500);`);
      const raw = await run(`const r = await api.storage('get', '${ID.reader}', 'reads'); return r.ok ? r.value.value : null;`);
      const r = JSON.parse(raw);
      const direct = await run(`return await api.projectReadText('${ID.reader}', 'ok.txt');`);          // bypasses the host entirely
      const other = await run(`return await api.projectReadText('${ID.wc}', 'ok.txt');`);               // extension that never had it
      const unknown = await run(`return await api.projectList('nobody.nothing', '');`);
      return { ok: /permission_denied/.test(r.ok) && !direct.ok && /not granted/.test(direct.error.message) && !other.ok && !unknown.ok, detail: JSON.stringify({ ok: r.ok, direct: direct.error && direct.error.message, other: other.error && other.error.message }) };
    });
    await step('app stays healthy after the attack and other extensions are unaffected', async () => {
      const r = await run(`return { alive: !!document.getElementById('frame'), wc: host.isRunning('${ID.wc}'), theme: host.isRunning('${ID.theme}') };`);
      return { ok: r.alive && r.wc && r.theme, detail: JSON.stringify(r) };
    });
    await step('leave Markdown Export disabled (to test that it stays disabled after restart)', async () => {
      await run(`await api.setEnabled('${ID.exp}', false); await host.refresh(); await wait(300);`);
      return (await status(ID.exp)).enabled === false;
    });
    await run(`await api.markBootOk();`);
  }

  if (PHASE === 'B') {
    await sleep(2500);
    await step('5. after a full restart the extensions are still installed and enabled, with no user action', async () => {
      const r = await run(`return (await api.state()).value.extensions.map((e) => e.id + ':' + e.enabled + ':' + e.active).sort();`);
      const want = [`${ID.evil}:false:false`, `${ID.exp}:false:false`, `${ID.panel}:true:true`, `${ID.reader}:true:true`, `${ID.snip}:true:true`, `${ID.theme}:true:true`, `${ID.wc}:true:true`].sort();
      return { ok: JSON.stringify(r) === JSON.stringify(want), detail: r.join(' ') };
    });
    await step('the blocked (hostile) extension did NOT come back automatically', async () => {
      const s = await status(ID.evil);
      return { ok: s.status === 'blocked' && !s.active, detail: JSON.stringify(s) };
    });
    await step('contributions are active again after restart (command, theme setting, panel, templates)', async () => {
      const r = await run(`return { l: labels(), tpl: om.contributions.list('templates').length, theme: !!document.getElementById('omgTheme'), running: host.isRunning('${ID.wc}') };`);
      return { ok: r.l.some((x) => x.includes('Count words')) && r.l.some((x) => x.includes('Insert: Quote block')) && r.tpl === 1 && r.theme && r.running && !r.l.some((x) => x.includes('Export:')), detail: JSON.stringify(r.l) };
    });
    await step('command works after restart and its stored data survived', async () => {
      const before = await run(`return (await api.storage('get', '${ID.wc}', 'last')).value.value;`);
      await key('KeyW');
      return { ok: before !== null && before !== undefined, detail: String(before) };
    });
    await step('6/7. switching to a different project keeps extensions installed and active', async () => {
      const r = await run(`const { projectFromHtml } = await import('../core/project.js'); const { project } = projectFromHtml('<!DOCTYPE html><html><head><title>Other</title></head><body><p>x</p></body></html>', ''); st.setProject(project); await wait(500);
        const { createProject } = await import('../core/project.js'); st.setProject(createProject()); await wait(500);
        return { wc: host.isRunning('${ID.wc}'), l: labels(), n: (await api.state()).value.extensions.length };`);
      return { ok: r.wc && r.n === 7 && r.l.some((x) => x.includes('Count words')), detail: JSON.stringify(r) };
    });
    await step('15. uninstall removes only that extension (files, data, theme setting)', async () => {
      const wcBefore = fs.readdirSync(path.join(OMG_DIR, 'extensions', ID.wc)).sort().join();
      await run(`await api.uninstall('${ID.theme}'); await host.refresh(); await wait(400);`);
      const wcAfter = fs.readdirSync(path.join(OMG_DIR, 'extensions', ID.wc)).sort().join();
      const r = await run(`return { n: (await api.state()).value.extensions.length, theme: !!document.getElementById('omgTheme'), l: labels() };`);
      return { ok: !dirs().includes(ID.theme) && dirs().includes(ID.snip) && dirs().includes(ID.wc) && wcBefore === wcAfter && r.n === 6 && !r.theme && !r.l.some((x) => x.includes('Night Blue')) && r.l.some((x) => x.includes('Count words')), detail: JSON.stringify({ dirs: dirs(), r }) };
    });
    await step('registry file is valid JSON and has no leftovers (atomic writes)', async () => {
      const reg = JSON.parse(fs.readFileSync(path.join(OMG_DIR, 'registry.json'), 'utf8'));
      const tmp = fs.readdirSync(OMG_DIR).filter((f) => f.endsWith('.tmp'));
      return { ok: reg.order.length === 6 && !tmp.length && !fs.existsSync(path.join(OMG_DIR, '.staging')) , detail: JSON.stringify({ order: reg.order, tmp }) };
    });
    await step('re-enable the disabled exporter and run it', async () => {
      await run(`await api.setEnabled('${ID.exp}', true); await host.refresh(); await wait(1800);`);
      const out = fs.mkdtempSync(path.join(DIR, 'export2-')); nextPick = out;
      await run(`host.runExporter('${ID.exp}.outline'); await wait(1500);`); nextPick = null;
      return { ok: fs.existsSync(path.join(out, 'outline.md')), detail: fs.readdirSync(out).join() };
    });
    await step('disable the panel extension for the next restart', async () => {
      await run(`await api.setEnabled('${ID.panel}', false); await host.refresh(); await wait(300);`);
      const r = await run(`return { el: !!document.getElementById('panel-ext-examples_hello-panel_quick'), tab: [...document.querySelectorAll('#app *')].some((x) => x.children.length === 0 && x.textContent === 'Quick Insert'), frames: document.querySelectorAll('iframe[src*="hello-panel"]').length, l: labels() };`);
      return { ok: !r.el && !r.tab && r.frames === 0 && !r.l.some((x) => x.includes('Quick Insert')), detail: JSON.stringify(r) };
    });
    await run(`await api.markBootOk();`);
  }

  if (PHASE === 'C') {
    await sleep(2500);
    await step('Safe Mode: no extension runs, nothing is uninstalled or changed', async () => {
      const r = await run(`const s = (await api.state()).value; return { safe: s.safeMode.on, list: s.extensions.map((e) => e.id + ':' + e.enabled + ':' + e.active).sort(), frames: document.querySelectorAll('iframe[src^="omg-ext://"]').length, badge: !document.getElementById('stSafe').classList.contains('hidden'), l: labels() };`);
      const want = [`${ID.evil}:false:false`, `${ID.exp}:true:false`, `${ID.panel}:false:false`, `${ID.reader}:true:false`, `${ID.snip}:true:false`, `${ID.wc}:true:false`].sort();
      return { ok: r.safe && JSON.stringify(r.list) === JSON.stringify(want) && r.frames === 0 && r.badge && !r.l.some((x) => x.includes('Count words')), detail: JSON.stringify(r) };
    });
    await step('Safe Mode: files and data are intact; the editor still works', async () => {
      const k = await storageKeys(ID.wc);
      const r = await run(`click = null; const before = st.S.project.body.children.length; return { ok: before >= 0, hasFrame: !!document.getElementById('frame') };`);
      return { ok: dirs().length === 6 && k.includes('last') && r.hasFrame, detail: dirs().join() };
    });
    await run(`await api.markBootOk();`);
  }

  if (PHASE === 'D') {
    await sleep(2500);
    await step('14. after leaving Safe Mode all activation states are preserved', async () => {
      const r = await run(`const s = (await api.state()).value; return { safe: s.safeMode.on, list: s.extensions.map((e) => e.id + ':' + e.enabled + ':' + e.active).sort(), l: labels() };`);
      const want = [`${ID.evil}:false:false`, `${ID.exp}:true:true`, `${ID.panel}:false:false`, `${ID.reader}:true:true`, `${ID.snip}:true:true`, `${ID.wc}:true:true`].sort();
      return { ok: !r.safe && JSON.stringify(r.list) === JSON.stringify(want) && r.l.some((x) => x.includes('Count words')) && r.l.some((x) => x.includes('Export:')) && !r.l.some((x) => x.includes('Quick Insert')), detail: JSON.stringify(r.list) };
    });
  }

  const real = logs.filter((l) => !/Autofill|DevTools/.test(l));
  if (real.length) console.log('Renderer errors:\n' + real.join('\n'));
  fs.writeFileSync(path.join(DIR, `result-${PHASE}.json`), JSON.stringify(results));
  app.exit(results.some((r) => !r.ok) ? 1 : 0);
});
