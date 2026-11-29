'use strict';
// Usage: electron test/debug.cjs snippet.js   (runs the snippet inside the app after loading a sample page)
const { app } = require('electron');
const fs = require('fs');
const main = require('../src/main/main.cjs');
app.disableHardwareAcceleration();
app.setPath('userData', require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'fst-ud-')));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HTML = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>T</title></head><body><header><h1>Top</h1></header><main><h2>Title</h2><p>Para</p><a class="btn" href="#">Go</a></main><footer><p>Foot</p></footer></body></html>`;
app.whenReady().then(async () => {
  main.registerIpc(); main.buildMenu();
  const win = main.createWindow({ show: true });
  win.setSize(1480, 920);
  win.webContents.on('console-message', (_e, level, message) => { if (level >= 1) console.log('[console]', message); });
  await new Promise((r) => win.webContents.once('did-finish-load', r));
  await sleep(800);
  const snippet = fs.readFileSync(process.argv.find((a) => a.endsWith('.js') && !a.includes('electron')), 'utf8');
  const H = `
    const S = (await import('./state.js')).S; const st = await import('./state.js');
    const frame = document.getElementById('frame'); const fdoc = frame.contentDocument, fwin = frame.contentWindow;
    const fire = (t, type, x, y, view, extra = {}) => t.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, screenX: x + 200, screenY: y + 200, button: 0, view, ...extra }));
    const rectOf = (el) => el.getBoundingClientRect();
    const click = (el) => { const r = rectOf(el); fire(el, 'mousedown', r.left + 6, r.top + 6, fwin); fire(el, 'mouseup', r.left + 6, r.top + 6, fwin); };
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const { projectFromHtml } = await import('../core/project.js');
    st.setProject(projectFromHtml(${JSON.stringify(HTML)}, '.btn{display:inline-block;padding:10px;background:#6366f1;color:#fff}').project);
    await wait(500);`;
  try {
    const out = await win.webContents.executeJavaScript(`(async () => { ${H}\n${snippet}\n})()`, true);
    console.log(JSON.stringify(out, null, 1));
  } catch (e) { console.log('ERROR', e.message); }
  app.exit(0);
});
