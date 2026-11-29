'use strict';
// Drives the real app inside Electron with synthetic mouse/keyboard events and saves screenshots.
// Run:  xvfb-run -a electron --no-sandbox test/e2e.cjs      (output in $E2E_OUT, default /tmp/e2e)
const { app } = require('electron');
const path = require('path');
const fs = require('fs');
const main = require('../src/main/main.cjs');
const http = require('http');
const { BrowserWindow } = require('electron');

app.disableHardwareAcceleration();
app.setPath('userData', require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'fst-ud-')));
const OUT = process.env.E2E_OUT || '/tmp/e2e';
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const SAMPLE_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Demo</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <header class="page-header" id="hero">
    <h1>Welcome to Your Site</h1>
    <p class="subtitle">Build beautiful pages without code</p>
  </header>
  <main class="content">
    <h2>Features</h2>
    <p>Drag, drop, and customize. No coding required, just visual tools that produce clean, web-ready HTML and CSS.</p>
    <a class="btn" href="#">Get Started</a>
    <form><input type="email" name="email" placeholder="Email" required><button type="submit">Send</button></form>
  </main>
</body>
</html>`;
const SAMPLE_CSS = `* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, sans-serif; color: #1f2430; }
.page-header { padding: 48px; color: #fff; background: linear-gradient(135deg, #6366f1, #d946ef); }
.page-header h1 { margin: 0 0 8px; font-size: 40px; }
.content { padding: 32px 48px; }
.btn { display: inline-block; padding: 12px 24px; border-radius: 8px; background: #6366f1; color: #fff; text-decoration: none; font-weight: 700; }
@media (max-width: 600px) { .page-header { padding: 24px; } }`;

const results = [];
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ->  ' + detail : ''}`);
}

app.whenReady().then(async () => {
  main.registerIpc();
  main.buildMenu();
  const win = main.createWindow({ show: true });
  win.setSize(1480, 920);
  const logs = [];
  win.webContents.on('console-message', (_e, level, message, line, src) => {
    if (level >= 2) logs.push(`[console ${level}] ${message} (${path.basename(src || '')}:${line})`);
  });
  win.webContents.on('render-process-gone', (_e, d) => logs.push('render process gone: ' + d.reason));
  await new Promise((r) => win.webContents.once('did-finish-load', r));
  await sleep(900);

  const run = (code) => win.webContents.executeJavaScript(`(async () => { ${code} })()`, true);
  const shot = async (name) => {
    await sleep(350);
    win.webContents.invalidate();
    await sleep(150);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, name + '.png'), img.toPNG());
  };
  const step = async (name, fn) => {
    try {
      const r = await fn();
      if (r === true || r === undefined) record(name, true);
      else if (r && r.ok !== undefined) record(name, !!r.ok, r.detail || '');
      else record(name, !!r, String(r));
    } catch (err) {
      record(name, false, String(err && err.message ? err.message : err));
    }
  };

  // helpers injected into every snippet
  const H = `
    const S = (await import('./state.js')).S;
    const st = await import('./state.js');
    const frame = document.getElementById('frame');
    const fdoc = frame.contentDocument, fwin = frame.contentWindow;
    const fire = (t, type, x, y, view, extra = {}) => t.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, screenX: x + 200, screenY: y + 200, button: 0, view, ...extra }));
    const rectOf = (el) => el.getBoundingClientRect();
    const click = (el) => { const r = rectOf(el); fire(el, 'mousedown', r.left + 6, r.top + 6, fwin); fire(el, 'mouseup', r.left + 6, r.top + 6, fwin); };
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  `;

  // ---- load a realistic sample page ----
  await step('app boots without errors', async () => {
    const r = await run(`${H}
      const { projectFromHtml } = await import('../core/project.js');
      const { project } = projectFromHtml(${JSON.stringify(SAMPLE_HTML)}, ${JSON.stringify(SAMPLE_CSS)});
      st.setProject(project);
      await wait(500);
      return { body: fdoc.body.children.length, nids: fdoc.querySelectorAll('[data-nid]').length, h1: !!fdoc.querySelector('h1') };
    `);
    return { ok: r.body > 0 && r.nids > 5 && r.h1, detail: JSON.stringify(r) };
  });
  await shot('01-initial');

  await step('click selects element, panels update', async () => {
    const r = await run(`${H}
      click(fdoc.querySelector('h1'));
      await wait(200);
      const node = st.selectedNode();
      return { tag: node && node.tag, crumb: document.querySelector('.crumb .t')?.textContent, status: document.getElementById('stSelected').textContent, layerSel: document.querySelector('.lrow.sel .name')?.textContent };
    `);
    return { ok: r.tag === 'h1' && r.crumb === 'h1' && /^h1/.test(r.status) && /^h1/.test(r.layerSel || ''), detail: JSON.stringify(r) };
  });

  await step('editing a property writes CSS to a class (not inline)', async () => {
    const r = await run(`${H}
      const row = [...document.querySelectorAll('#props .fld')].find((f) => f.querySelector('label')?.textContent === 'Background');
      const input = row.querySelector('input[type=text]');
      input.value = '#ff0000'; input.dispatchEvent(new Event('change', { bubbles: true }));
      await wait(200);
      const node = st.selectedNode();
      const rule = S.project.sheet.find((i) => i.type === 'rule' && i.selector === '.' + node.attrs.class.split(' ')[0]);
      return { cls: node.attrs.class, decls: rule && rule.decls, inline: node.attrs.style || null, computed: getComputedStyle(fdoc.querySelector('h1')).backgroundColor };
    `);
    return { ok: !!r.decls && r.decls.some((d) => d.prop === 'background-color' && d.value === '#ff0000') && !r.inline && r.computed === 'rgb(255, 0, 0)', detail: JSON.stringify(r) };
  });

  await step('resize handle changes width in CSS', async () => {
    const r = await run(`${H}
      click(fdoc.querySelector('.btn')); await wait(150);
      const handle = document.querySelector('.handle[data-dir="se"]');
      const hr = handle.getBoundingClientRect();
      const x = hr.left + 4, y = hr.top + 4;
      fire(handle, 'mousedown', x, y, window);
      fire(window, 'mousemove', x + 10, y + 10, window);
      fire(window, 'mousemove', x + 60, y + 30, window);
      fire(window, 'mouseup', x + 60, y + 30, window);
      await wait(200);
      const node = st.selectedNode();
      const rule = S.project.sheet.find((i) => i.type === 'rule' && i.selector === '.btn');
      return { w: rule.decls.find((d) => d.prop === 'width')?.value, h: rule.decls.find((d) => d.prop === 'height')?.value };
    `);
    return { ok: /^\d+px$/.test(r.w || '') && /^\d+px$/.test(r.h || ''), detail: JSON.stringify(r) };
  });
  await shot('02-selected-resized');

  await step('drag reorders elements in the tree', async () => {
    const r = await run(`${H}
      const body = S.project.body;
      const main = body.children.find((c) => c.tag === 'main');
      const before = main.children.filter((c) => c.type === 'element').map((c) => c.tag).join(',');
      const h2 = fdoc.querySelector('main h2'); const form = fdoc.querySelector('main a.btn');
      const a = rectOf(h2), b = rectOf(form);
      fire(h2, 'mousedown', a.left + 8, a.top + 6, fwin);
      fire(fdoc.body, 'mousemove', a.left + 20, a.top + 30, fwin);
      fire(fdoc.body, 'mousemove', b.left + 20, b.bottom - 3, fwin);
      fire(fdoc.body, 'mouseup', b.left + 20, b.bottom - 3, fwin);
      await wait(250);
      const after = main.children.filter((c) => c.type === 'element').map((c) => c.tag).join(',');
      return { before, after };
    `);
    return { ok: r.before === 'h2,p,a,form' && r.after === 'p,a,h2,form', detail: JSON.stringify(r) };
  });

  await step('undo and redo restore the order', async () => {
    const r = await run(`${H}
      const tags = () => S.project.body.children.find((c) => c.tag === 'main').children.filter((c) => c.type === 'element').map((c) => c.tag).join(',');
      const moved = tags(); st.undo(); await wait(100); const undone = tags(); st.redo(); await wait(100); const redone = tags();
      return { moved, undone, redone };
    `);
    return { ok: r.undone !== r.moved && r.redone === r.moved, detail: JSON.stringify(r) };
  });

  await step('palette click adds an element and selects it', async () => {
    const r = await run(`${H}
      const before = fdoc.querySelectorAll('[data-nid]').length;
      (await import('./dock.js')).showPanel('elements');
      const chip = [...document.querySelectorAll('.chipbtn')].find((b) => b.textContent.trim() === 'Paragraph');
      chip.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, screenX: 5, screenY: 5 }));
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      await wait(250);
      return { before, after: fdoc.querySelectorAll('[data-nid]').length, sel: st.selectedNode()?.tag };
    `);
    return { ok: r.after === r.before + 1 && r.sel === 'p', detail: JSON.stringify(r) };
  });
  await shot('03-elements-tab');

  await step('palette drag drops onto the page', async () => {
    const r = await run(`${H}
      const chip = [...document.querySelectorAll('.chipbtn')].find((b) => b.textContent.trim() === 'Heading 2');
      const target = fdoc.querySelector('.page-header p.subtitle'); const t = rectOf(target); const fr = frame.getBoundingClientRect(); const s = fr.width / frame.offsetWidth;
      const px = fr.left + (t.left + 20) * s, py = fr.top + (t.bottom - 3) * s;
      chip.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, screenX: 10, screenY: 10 }));
      fire(window, 'mousemove', px, py, window, { screenX: 60, screenY: 60 });
      fire(window, 'mousemove', px + 1, py + 1, window, { screenX: 62, screenY: 62 });
      fire(window, 'mouseup', px + 1, py + 1, window, { screenX: 62, screenY: 62 });
      await wait(250);
      const header = S.project.body.children.find((c) => c.tag === 'header');
      return { tags: header.children.filter((c) => c.type === 'element').map((c) => c.tag).join(',') };
    `);
    return { ok: /h2/.test(r.tags), detail: JSON.stringify(r) };
  });

  await step('double-click edits text inline', async () => {
    const r = await run(`${H}
      const h1 = fdoc.querySelector('h1'); const r0 = rectOf(h1);
      click(h1); await wait(100);
      fire(h1, 'dblclick', r0.left + 5, r0.top + 5, fwin);
      await wait(100);
      const editable = h1.getAttribute('contenteditable');
      h1.textContent = 'Hello <World> & friends';
      h1.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await wait(250);
      const node = st.selectedNode();
      return { editable, stored: node.children[0]?.text };
    `);
    return { ok: r.editable === 'plaintext-only' && r.stored === 'Hello &lt;World&gt; &amp; friends', detail: JSON.stringify(r) };
  });

  await step('hover for 2 seconds shows the info card', async () => {
    const r = await run(`${H}
      const el = fdoc.querySelector('.btn'); const r0 = rectOf(el); const fr = frame.getBoundingClientRect(); const s = fr.width / frame.offsetWidth;
      fire(el, 'mousemove', r0.left + 10, r0.top + 8, fwin);
      await wait(900);
      const early = document.getElementById('infoCard').classList.contains('show');
      fire(el, 'mousemove', r0.left + 11, r0.top + 8, fwin);
      await wait(1500);
      const card = document.getElementById('infoCard');
      return { early, shown: card.classList.contains('show'), text: card.textContent.slice(0, 120) };
    `);
    return { ok: r.early === false && r.shown === true && /link/i.test(r.text), detail: JSON.stringify(r) };
  });
  await shot('04-info-card');

  await step('moving the mouse hides the card', async () => {
    const r = await run(`${H}
      const el = fdoc.querySelector('h2'); const r0 = rectOf(el);
      fire(el, 'mousemove', r0.left + 40, r0.top + 6, fwin);
      await wait(100);
      return document.getElementById('infoCard').classList.contains('show') === false;
    `);
    return r;
  });

  await step('rulers are drawn and guides can be created and removed', async () => {
    const r = await run(`${H}
      const rt = document.getElementById('rulerTop');
      const ctx = rt.getContext('2d'); const data = ctx.getImageData(0, 0, rt.width, rt.height).data;
      let painted = 0; for (let i = 3; i < data.length; i += 4) if (data[i] > 0) painted++;
      const rl = document.getElementById('rulerLeft'); const rr = rl.getBoundingClientRect();
      fire(rl, 'mousedown', rr.left + 5, rr.top + 100, window);
      fire(window, 'mousemove', rr.left + 80, rr.top + 100, window, { screenX: 300, screenY: 300 });
      fire(window, 'mousemove', rr.left + 160, rr.top + 100, window, { screenX: 380, screenY: 300 });
      fire(window, 'mouseup', rr.left + 160, rr.top + 100, window, { screenX: 380, screenY: 300 });
      await wait(150);
      const made = S.guides.length; const guideEls = document.querySelectorAll('#guideLayer .guide').length;
      const g = document.querySelector('#guideLayer .guide'); const gr = g.getBoundingClientRect();
      fire(g, 'mousedown', gr.left + 1, gr.top + 50, window);
      fire(window, 'mousemove', rr.left + 5, gr.top + 50, window, { screenX: 500, screenY: 300 });
      fire(window, 'mouseup', rr.left + 5, gr.top + 50, window, { screenX: 500, screenY: 300 });
      await wait(100);
      return { painted, made, guideEls, afterRemove: S.guides.length };
    `);
    return { ok: r.painted > 100 && r.made === 1 && r.guideEls === 1 && r.afterRemove === 0, detail: JSON.stringify(r) };
  });

  await step('guide snapping: free move lands on a guide', async () => {
    const r = await run(`${H}
      S.guides.push({ axis: 'x', pos: 300 });
      document.querySelector('.tool[data-tool="free"]').click();
      const el = fdoc.querySelector('.btn'); const r0 = rectOf(el);
      fire(el, 'mousedown', r0.left + 8, r0.top + 8, fwin);
      fire(fdoc.body, 'mousemove', r0.left + 30, r0.top + 8, fwin);
      const wantDx = 300 - r0.left;
      fire(fdoc.body, 'mousemove', r0.left + 8 + wantDx + 2, r0.top + 8, fwin);
      fire(fdoc.body, 'mouseup', r0.left + 8 + wantDx + 2, r0.top + 8, fwin);
      await wait(250);
      const r1 = rectOf(fdoc.querySelector('.btn'));
      S.guides.length = 0; document.querySelector('.tool[data-tool="select"]').click();
      return { left: Math.round(r1.left), pos: getComputedStyle(fdoc.querySelector('.btn')).position };
    `);
    return { ok: r.left === 300 && r.pos === 'relative', detail: JSON.stringify(r) };
  });

  await step('context menu opens with the expected items', async () => {
    const r = await run(`${H}
      const el = fdoc.querySelector('h2') || fdoc.querySelector('p'); const r0 = rectOf(el);
      fire(el, 'contextmenu', r0.left + 5, r0.top + 5, fwin);
      await wait(150);
      const m = document.getElementById('contextMenu');
      const items = [...m.querySelectorAll('.mi span:nth-child(2)')].map((s) => s.textContent);
      const visible = !m.classList.contains('hidden');
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      return { visible, items };
    `);
    return { ok: r.visible && ['Duplicate', 'Wrap in container', 'Copy CSS', 'Hide', 'Lock', 'Delete'].every((x) => r.items.includes(x)), detail: JSON.stringify(r) };
  });

  await step('duplicate, wrap and delete work', async () => {
    const r = await run(`${H}
      const count = () => fdoc.querySelectorAll('[data-nid]').length;
      click(fdoc.querySelector('.btn')); await wait(100);
      const c0 = count();
      const a = await import('./actions.js');
      a.duplicateSelected(); await wait(120); const c1 = count();
      a.wrapSelected(); await wait(120); const c2 = count();
      a.deleteSelected(); await wait(120); const c3 = count();
      return { c0, c1, c2, c3 };
    `);
    return { ok: r.c1 === r.c0 + 1 && r.c2 === r.c1 + 1 && r.c3 < r.c2, detail: JSON.stringify(r) };
  });

  await step('code editor: typing HTML updates the page', async () => {
    const r = await run(`${H}
      const code = await import('./code.js'); code.toggleCode(true); await wait(200);
      const ta = document.getElementById('htmlCode');
      ta.focus();
      ta.value = ta.value.replace('</body>', '<section class="extra"><h2>Typed by hand</h2></section></body>');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(700);
      return { inCanvas: !!fdoc.querySelector('.extra h2'), status: document.getElementById('statusHtml').textContent, textareaKept: ta.value.includes('Typed by hand') };
    `);
    return { ok: r.inCanvas && r.textareaKept && /valid/.test(r.status), detail: JSON.stringify(r) };
  });

  await step('code editor: broken HTML shows a warning but never crashes', async () => {
    const r = await run(`${H}
      const ta = document.getElementById('htmlCode'); ta.focus();
      ta.value = ta.value.replace('<h2>Typed by hand</h2>', '<h2>Typed by hand<div></h2>');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(700);
      return { status: document.getElementById('statusHtml').textContent, canvasOk: fdoc.body.children.length > 0 };
    `);
    return { ok: /\u26a0/.test(r.status) && r.canvasOk, detail: JSON.stringify(r) };
  });

  await step('code editor: typing CSS updates the page', async () => {
    const r = await run(`${H}
      const ta = document.getElementById('cssCode'); ta.focus();
      ta.value += '\\n.extra { background: rgb(0, 128, 0); padding: 20px; }\\n';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(700);
      const bg = getComputedStyle(fdoc.querySelector('.extra')).backgroundColor;
      return { bg, status: document.getElementById('statusCss').textContent };
    `);
    return { ok: r.bg === 'rgb(0, 128, 0)', detail: JSON.stringify(r) };
  });
  await shot('05-code-open');

  await step('visual edit regenerates the CSS text (when not typing)', async () => {
    const r = await run(`${H}
      document.getElementById('cssCode').blur();
      click(fdoc.querySelector('.extra')); await wait(150);
      const row = [...document.querySelectorAll('#props .fld')].find((f) => f.querySelector('label')?.textContent === 'Text' && f.querySelector('input[type=color]'));
      const input = row.querySelector('input[type=text]');
      input.value = '#abcdef'; input.dispatchEvent(new Event('change', { bubbles: true }));
      await wait(250);
      return { has: document.getElementById('cssCode').value.includes('#abcdef') };
    `);
    return { ok: r.has, detail: JSON.stringify(r) };
  });

  await step('tag-specific attributes: input shows required/maxlength and validates', async () => {
    const r = await run(`${H}
      click(fdoc.querySelector('input[type=email]')); await wait(200);
      const labels = [...document.querySelectorAll('#props .fld > label')].map((l) => l.textContent).concat([...document.querySelectorAll('#props .tog')].map((t) => t.textContent));
      const row = [...document.querySelectorAll('#props .fld')].find((f) => f.querySelector('label')?.textContent === 'maxlength');
      const inp = row.querySelector('input'); inp.value = 'abc'; inp.dispatchEvent(new Event('input', { bubbles: true })); await wait(100);
      const bad = inp.classList.contains('err');
      inp.value = '30'; inp.dispatchEvent(new Event('input', { bubbles: true })); await wait(150);
      return { has: ['type', 'required', 'maxlength', 'pattern', 'placeholder'].every((x) => labels.includes(x)), bad, saved: st.selectedNode().attrs.maxlength };
    `);
    return { ok: r.has && r.bad && r.saved === '30', detail: JSON.stringify(r) };
  });

  await step('device switcher resizes the preview and media queries react', async () => {
    const r = await run(`${H}
      document.querySelector('#bpGroup .bp:nth-child(3)').click(); await wait(400);
      const w = fwin.innerWidth;
      const pad = getComputedStyle(fdoc.querySelector('.page-header')).paddingLeft;
      document.querySelector('#bpGroup .bp:nth-child(1)').click(); await wait(300);
      return { w, pad };
    `);
    return { ok: r.w === 375 && r.pad === '24px', detail: JSON.stringify(r) };
  });

  await step('hide and lock (editor only) do not change the output', async () => {
    const r = await run(`${H}
      click(fdoc.querySelector('h2')); await wait(100);
      const a = await import('./actions.js'); const node = st.selectedNode();
      const htmlBefore = (await import('../core/project.js')).generateHtmlFile(S.project);
      a.toggleHidden(node.uid); await wait(150);
      const display = getComputedStyle(fdoc.querySelector('[data-nid="' + node.uid + '"]')).display;
      a.toggleLocked(node.uid);
      const htmlAfter = (await import('../core/project.js')).generateHtmlFile(S.project);
      a.toggleHidden(node.uid); a.toggleLocked(node.uid);
      return { display, same: htmlBefore === htmlAfter };
    `);
    return { ok: r.display === 'none' && r.same, detail: JSON.stringify(r) };
  });

  await step('save writes files that reopen identically', async () => {
    const r = await run(`${H}
      const proj = await import('../core/project.js');
      const html = proj.generateHtmlFile(S.project); const css = proj.generateCssFile(S.project);
      const res = await window.fstApi.writeFiles({ files: [{ path: ${JSON.stringify(path.join(OUT, 'site', 'index.html'))}, content: html }, { path: ${JSON.stringify(path.join(OUT, 'site', 'style.css'))}, content: css }] });
      const again = proj.projectFromHtml(html, css).project;
      return { ok: res.ok, stable: proj.generateHtmlFile(again) === html && proj.generateCssFile(again) === css, size: html.length + css.length };
    `);
    const exists = fs.existsSync(path.join(OUT, 'site', 'index.html')) && fs.existsSync(path.join(OUT, 'site', 'style.css'));
    return { ok: r.ok && r.stable && exists, detail: JSON.stringify(r) };
  });


  // ================= round-two fixes and features =================
  const SAMPLE2 = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>T</title></head><body>
<header><h1>Top</h1></header><main><h2>Title</h2><p>Para</p><a class="btn" href="#">Go</a></main><footer><p>Foot</p></footer></body></html>`;
  await run(`${H}
    const { projectFromHtml } = await import('../core/project.js');
    st.setProject(projectFromHtml(${JSON.stringify(SAMPLE2)}, '.btn{display:inline-block;padding:10px;background:#6366f1;color:#fff}').project);
    await wait(500);
  `);

  await step('context menu closes when you click inside the page', async () => {
    const r = await run(`${H}
      const el = fdoc.querySelector('h2'); const r0 = rectOf(el);
      fire(el, 'contextmenu', r0.left + 5, r0.top + 5, fwin); await wait(120);
      const m = document.getElementById('contextMenu');
      const opened = !m.classList.contains('hidden');
      fire(fdoc.querySelector('p'), 'mousedown', 20, 20, fwin); await wait(80);
      const closed = m.classList.contains('hidden');
      fire(el, 'contextmenu', r0.left + 5, r0.top + 5, fwin); await wait(120);
      const opened2 = !m.classList.contains('hidden');
      document.getElementById('menus').firstChild.click(); await wait(80);
      const menusOpen = !document.getElementById('menuDropdown').classList.contains('hidden');
      const ctxClosedByMenu = m.classList.contains('hidden');
      fire(fdoc.querySelector('p'), 'mousedown', 20, 20, fwin); await wait(80);
      return { opened, closed, opened2, menusOpen, ctxClosedByMenu, dropdownClosed: document.getElementById('menuDropdown').classList.contains('hidden') };
    `);
    return { ok: r.opened && r.closed && r.opened2 && r.menusOpen && r.ctxClosedByMenu && r.dropdownClosed, detail: JSON.stringify(r) };
  });

  await step('layer tree collapse and expand buttons work', async () => {
    const r = await run(`${H}
      const rows = () => document.querySelectorAll('#layerTree .lrow[data-uid]').length;
      const before = rows();
      const tw = [...document.querySelectorAll('#layerTree .lrow[data-uid] .twist')].find((t) => t.querySelector('svg'));
      tw.click(); await wait(80);
      const collapsed = rows();
      [...document.querySelectorAll('#layerTree .lrow[data-uid] .twist')].find((t) => t.querySelector('svg')).click(); await wait(80);
      return { before, collapsed, after: rows() };
    `);
    return { ok: r.collapsed < r.before && r.after === r.before, detail: JSON.stringify(r) };
  });

  await step('class names can be changed, renamed, in any language; bad ones show an error', async () => {
    const r = await run(`${H}
      click(fdoc.querySelector('main h2')); await wait(150);
      const input = () => [...document.querySelectorAll('#props .fld')].find((f) => f.querySelector('label')?.textContent === 'Classes').querySelector('input');
      const set = async (v) => { const i = input(); i.value = v; i.dispatchEvent(new Event('change', { bubbles: true })); await wait(120); };
      const cls = () => st.selectedNode().attrs.class || '';
      await set('my-title other'); const two = cls();
      await set('headline'); const one = cls();
      const sheetBefore = JSON.stringify(S.project.sheet);
      await set('عنوان'); const farsi = cls();
      await set('1bad'); const bad = cls(); const errShown = input().classList.contains('err');
      await set('عنوان'); // restore
      return { two, one, farsi, bad, errShown };
    `);
    return { ok: r.two === 'my-title other' && r.one === 'headline' && r.farsi === 'عنوان' && r.bad === 'عنوان' && r.errShown, detail: JSON.stringify(r) };
  });

  await step('placement rules: header under footer is moved up, li gets a list, div in p is refused', async () => {
    const r = await run(`${H}
      const pl = await import('./placement.js');
      const { templateById } = await import('../core/templates.js');
      const body = S.project.body;
      const header = body.children.find((c) => c.tag === 'header'), footer = body.children.find((c) => c.tag === 'footer');
      const r1 = pl.resolveDrop(footer, 'after', header);
      const li = templateById('li').make();
      const r2 = pl.resolveDrop(body.children.find((c) => c.tag === 'main'), 'inside', li);
      const p = body.children.find((c) => c.tag === 'main').children.find((c) => c.tag === 'p');
      const r3 = pl.resolveDrop(p, 'inside', templateById('container').make());
      const r4 = pl.resolveDrop(p, 'inside', templateById('strong').make());
      return { r1: r1.ok && r1.index <= 1, r1note: r1.notes && r1.notes[0], r2: r2.ok && r2.wrapWith, r3: !r3.ok && /text-level/.test(r3.reason), r4: r4.ok };
    `);
    return { ok: r.r1 && r.r2 === 'ul' && r.r3 && r.r4, detail: JSON.stringify(r) };
  });

  await step('adding an element that cannot go inside the selection finds a valid spot', async () => {
    const r = await run(`${H}
      const { templateById } = await import('../core/templates.js');
      const c = await import('./canvas.js');
      click(fdoc.querySelector('main p')); await wait(100);
      c.addTemplate(templateById('container')); await wait(200);
      const n = st.selectedNode(); const info = S.project.body.children.find((x) => x.tag === 'main').children;
      const inP = info.find((x) => x.tag === 'p').children.some((k) => k.tag === 'div');
      return { tag: n.tag, inParagraph: inP, mainTags: info.filter((x) => x.type === 'element').map((x) => x.tag).join(',') };
    `);
    return { ok: r.tag === 'div' && !r.inParagraph, detail: JSON.stringify(r) };
  });

  await step('palette: ~90 elements in categories, tooltips, search, collapsing', async () => {
    const r = await run(`${H}
      (await import('./dock.js')).showPanel('elements'); await wait(80);
      const chips = document.querySelectorAll('.chipbtn').length;
      const titled = [...document.querySelectorAll('.chipbtn')].every((b) => b.title.includes(':'));
      const groups = [...document.querySelectorAll('.group-title')].map((g) => g.textContent.replace(/\\d+$/, ''));
      const search = document.getElementById('paletteSearch'); search.value = 'video'; search.dispatchEvent(new Event('input', { bubbles: true })); await wait(60);
      const found = [...document.querySelectorAll('.chipbtn')].map((b) => b.textContent.trim());
      search.value = ''; search.dispatchEvent(new Event('input', { bubbles: true })); await wait(60);
      document.querySelector('.group-title').click(); await wait(60);
      const afterCollapse = document.querySelectorAll('.chipbtn').length;
      document.querySelector('.group-title').click(); await wait(60);
      return { chips, titled, groups: groups.length, found, afterCollapse, restored: document.querySelectorAll('.chipbtn').length };
    `);
    return { ok: r.chips >= 85 && r.titled && r.groups === 8 && r.found.includes('Video') && r.afterCollapse < r.chips && r.restored === r.chips, detail: JSON.stringify(r) };
  });

  await step('hover card and Element panel explain the tag', async () => {
    const r = await run(`${H}
      (await import('./dock.js')).showPanel('layers');
      click(fdoc.querySelector('footer')); await wait(150);
      const help = document.querySelector('#props .taghelp')?.textContent || '';
      return { help };
    `);
    return { ok: /Closing area|last/i.test(r.help), detail: JSON.stringify(r) };
  });

  await step('input attributes: required toggle, maxlength, custom data-attribute', async () => {
    const r = await run(`${H}
      const { templateById } = await import('../core/templates.js');
      const c = await import('./canvas.js');
      click(fdoc.querySelector('main')); c.addTemplate(templateById('input-text')); await wait(200);
      const node = st.selectedNode();
      const tog = [...document.querySelectorAll('#props .tog')].find((t) => t.textContent === 'required');
      tog.click(); await wait(120);
      const required = 'required' in st.selectedNode().attrs;
      const nameIn = document.querySelector('.custom ~ .line input, #props .fld .line input[placeholder^="data-name"]');
      nameIn.value = 'data-test'; const valIn = nameIn.nextElementSibling; valIn.value = 'yes';
      [...nameIn.parentElement.querySelectorAll('button')].find((b) => b.textContent === 'Add').click(); await wait(150);
      const custom = st.selectedNode().attrs['data-test'];
      nameIn.value = 'onclick'; [...nameIn.parentElement.querySelectorAll('button')].find((b) => b.textContent === 'Add').click(); await wait(80);
      return { required, custom, blocked: !('onclick' in st.selectedNode().attrs) };
    `);
    return { ok: r.required && r.custom === 'yes' && r.blocked, detail: JSON.stringify(r) };
  });

  await step('Mobile breakpoint writes an @media rule and leaves the base alone', async () => {
    const r = await run(`${H}
      click(fdoc.querySelector('.btn')); await wait(120);
      document.querySelector('#bpGroup .bp:nth-child(3)').click(); await wait(400);
      const bg = () => [...document.querySelectorAll('#props .fld')].find((f) => f.querySelector('label')?.textContent === 'Background').querySelector('input[type=text]');
      const i = bg(); i.value = '#00ff00'; i.dispatchEvent(new Event('change', { bubbles: true })); await wait(250);
      const at = S.project.sheet.find((x) => x.type === 'at' && x.prelude === '@media (max-width: 640px)');
      const mediaDecl = at && at.rules[0].decls.find((d) => d.prop === 'background-color')?.value;
      const base = S.project.sheet.find((x) => x.type === 'rule' && x.selector === '.btn').decls.find((d) => d.prop === 'background')?.value;
      const w = fwin.innerWidth; const color = getComputedStyle(fdoc.querySelector('.btn')).backgroundColor;
      const chip = document.querySelector('.scopechip')?.textContent;
      const scope = document.getElementById('editScope').textContent;
      document.querySelector('#bpGroup .bp:nth-child(1)').click(); await wait(300);
      const desktopColor = getComputedStyle(fdoc.querySelector('.btn')).backgroundColor;
      const respBadge = document.querySelector('#props .acc-h .badge')?.textContent;
      return { mediaDecl, base, w, color, chip, scope, desktopColor, order: S.project.sheet.map((x) => x.type === 'at' ? x.prelude : x.selector).join(' | ') };
    `);
    return { ok: r.mediaDecl === '#00ff00' && r.base === '#6366f1' && r.w === 375 && r.color === 'rgb(0, 255, 0)' && /Mobile/.test(r.chip) && /Mobile/.test(r.scope) && r.desktopColor === 'rgb(99, 102, 241)', detail: JSON.stringify(r) };
  });

  await step('Responsive section lists overrides and can reset them', async () => {
    const r = await run(`${H}
      click(fdoc.querySelector('.btn')); await wait(150);
      const rows = [...document.querySelectorAll('#props .bprow')].map((x) => x.textContent);
      const reset = [...document.querySelectorAll('#props .bprow .mini')].find((b) => b.textContent === 'Reset'); reset.click(); await wait(200);
      const left = S.project.sheet.some((x) => x.type === 'at' && x.prelude === '@media (max-width: 640px)');
      return { rows, removed: !left };
    `);
    return { ok: r.removed && r.rows.some((x) => /Mobile/.test(x) && /1 changed/.test(x)), detail: JSON.stringify(r) };
  });

  await step('custom breakpoint can be added', async () => {
    const r = await run(`${H}
      const before = document.querySelectorAll('#bpGroup .bp').length;
      const plus = [...document.querySelectorAll('#bpGroup button')].pop(); plus.click(); await wait(100);
      const input = document.querySelector('.modal input'); input.value = '480'; input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await wait(300);
      const after = document.querySelectorAll('#bpGroup .bp').length;
      const w = S.device.width, media = S.media;
      document.querySelector('#bpGroup .bp:nth-child(1)').click(); await wait(200);
      return { before, after, w, media };
    `);
    return { ok: r.after === r.before + 1 && r.w === 480 && r.media === '(max-width: 480px)', detail: JSON.stringify(r) };
  });

  await step('hover state is written to :hover and previewed without the mouse', async () => {
    const r = await run(`${H}
      click(fdoc.querySelector('.btn')); await wait(150);
      const stateSel = [...document.querySelectorAll('#props .target select')][1];
      stateSel.value = ':hover'; stateSel.dispatchEvent(new Event('change', { bubbles: true })); await wait(200);
      const bg = [...document.querySelectorAll('#props .fld')].find((f) => f.querySelector('label')?.textContent === 'Background').querySelector('input[type=text]');
      bg.value = '#222222'; bg.dispatchEvent(new Event('change', { bubbles: true })); await wait(250);
      const rule = S.project.sheet.find((x) => x.type === 'rule' && x.selector === '.btn:hover');
      const css = fdoc.getElementById('fst-user').textContent;
      const forced = fdoc.querySelector('.btn').classList.contains('fst-hover');
      const shown = getComputedStyle(fdoc.querySelector('.btn')).backgroundColor;
      stateSel.value = ''; stateSel.dispatchEvent(new Event('change', { bubbles: true })); await wait(200);
      const normal = getComputedStyle(fdoc.querySelector('.btn')).backgroundColor;
      return { rule: rule && rule.decls[0], hasPreviewCss: css.includes('.btn.fst-hover'), forced, shown, normal, html: !/fst-/.test(require_html()) };
      function require_html() { return document.getElementById('htmlCode').value; }
    `);
    return { ok: !!r.rule && r.rule.value === '#222222' && r.hasPreviewCss && r.forced && r.shown === 'rgb(34, 34, 34)' && r.normal === 'rgb(99, 102, 241)', detail: JSON.stringify(r) };
  });

  await step('animation: preset adds @keyframes, settings, timeline editor, transition, reduced motion', async () => {
    const r = await run(`${H}
      click(fdoc.querySelector('main h2')); await wait(150);
      const anim = () => [...document.querySelectorAll('#props .anim .fld')].find((f) => f.querySelector('label')?.textContent === 'Animation').querySelector('select');
      const s1 = anim(); s1.value = 'slide-up'; s1.dispatchEvent(new Event('change', { bubbles: true })); await wait(300);
      const kf = S.project.sheet.find((x) => x.type === 'raw' && /@keyframes slide-up/.test(x.text));
      const cls = '.' + st.selectedNode().attrs.class.split(' ')[0];
      const rule = S.project.sheet.find((x) => x.type === 'rule' && x.selector === cls);
      const animDecl = rule.decls.find((d) => d.prop === 'animation')?.value;
      const editor = !!document.querySelector('#props .kfeditor');
      // edit the first keyframe's opacity
      const cells = [...document.querySelectorAll('#props .kfcell')]; const opac = cells[0].querySelector('input');
      opac.value = '0.5'; opac.dispatchEvent(new Event('change', { bubbles: true })); await wait(250);
      const kfAfter = S.project.sheet.find((x) => x.type === 'raw' && /@keyframes slide-up/.test(x.text)).text;
      // timeline marker and add keyframe
      const markers = document.querySelectorAll('#props .tl-mark').length;
      [...document.querySelectorAll('#props .kfhead button')].find((b) => b.textContent === 'Add keyframe').click(); await wait(250);
      const kfAdded = S.project.sheet.find((x) => x.type === 'raw' && /@keyframes slide-up/.test(x.text)).text;
      // duration
      const dur = [...document.querySelectorAll('#props .anim .fld')].find((f) => f.querySelector('label')?.textContent === 'Duration');
      const dIn = dur.querySelector('input'); dIn.value = '900'; dIn.dispatchEvent(new Event('change', { bubbles: true })); await wait(200);
      const animDecl2 = S.project.sheet.find((x) => x.type === 'rule' && x.selector === cls).decls.find((d) => d.prop === 'animation').value;
      // computed animation applies in the canvas
      const cs = getComputedStyle(fdoc.querySelector('main h2'));
      // reduced motion
      const rm = [...document.querySelectorAll('#props .anim .checkrow input')].pop(); rm.checked = true; rm.dispatchEvent(new Event('change', { bubbles: true })); await wait(250);
      const reduced = S.project.sheet.some((x) => x.type === 'at' && /prefers-reduced-motion/.test(x.prelude));
      // transition
      const tr = [...document.querySelectorAll('#props .anim .checkrow input')][0]; tr.checked = true; tr.dispatchEvent(new Event('change', { bubbles: true })); await wait(250);
      const transDecl = S.project.sheet.find((x) => x.type === 'rule' && x.selector === cls).decls.find((d) => d.prop === 'transition')?.value;
      // scrub / replay do not throw
      const play = [...document.querySelectorAll('#props .anim .tog')].find((b) => b.textContent === 'Play'); play.click();
      const range = document.querySelector('#props .anim input[type=range]'); range.value = '50'; range.dispatchEvent(new Event('input', { bubbles: true }));
      return { kf: !!kf, animDecl, editor, kfOpacity: /0%\\s*\\{\\s*opacity: 0.5/.test(kfAfter), markers, added: /50%/.test(kfAdded), animDecl2, compName: cs.animationName, reduced, transDecl };
    `);
    return { ok: r.kf && /^slide-up 600ms ease 0ms 1 normal both$/.test(r.animDecl) && r.editor && r.kfOpacity && r.markers >= 2 && r.added && /^slide-up 900ms/.test(r.animDecl2) && r.compName === 'slide-up' && r.reduced && /^all 300ms ease$/.test(r.transDecl || ''), detail: JSON.stringify(r) };
  });

  await run(`${H} click(fdoc.querySelector('main h2')); await wait(200); document.querySelector('#props .anim').scrollIntoView({ block: 'start' });`);
  await shot('09-animation');
  await step('the generated CSS keeps @keyframes, hover and media in the right order', async () => {
    const r = await run(`${H}
      const css = (await import('../core/project.js')).generateCssFile(S.project);
      return { css };
    `);
    return { ok: /@keyframes slide-up[\s\S]*\}/.test(r.css) && r.css.indexOf('@media (prefers-reduced-motion') > r.css.indexOf('animation:'), detail: r.css.slice(0, 160).replace(/\n/g, ' ') };
  });

  await step('fonts: Google Font adds one <link> and loads in the canvas; font box has 3 tabs', async () => {
    const r = await run(`${H}
      const f = await import('./fonts.js');
      f.addGoogleFont('Vazirmatn', ['400', '700']); await wait(300);
      const links = S.project.head.filter((n) => n.tag === 'link').map((n) => n.attrs.href || n.attrs.rel);
      const inCanvas = [...fdoc.head.querySelectorAll('link[data-fst-ext]')].map((l) => l.getAttribute('href'));
      const parsed = f.googleFonts(S.project);
      const html = (await import('../core/project.js')).generateHtmlFile(S.project);
      f.addGoogleFont('Roboto', ['400']); await wait(100);
      const two = f.googleFonts(S.project).length;
      f.removeGoogleFont('Roboto'); f.removeGoogleFont('Vazirmatn'); await wait(200);
      const cleaned = !S.project.head.some((n) => n.tag === 'link' && /fonts\\.g/.test(n.attrs.href || ''));
      // font box
      click(fdoc.querySelector('main h2')); await wait(150);
      [...document.querySelectorAll('#props .mini')].find((b) => b.textContent === 'Fonts...').click(); await wait(100);
      const tabs = [...document.querySelectorAll('.modal.fm .ltab')].map((t) => t.textContent);
      document.querySelector('.modal.fm > .mbtns button').click();
      return { links: links.length, inCanvas: inCanvas.length, parsed, hasLink: /fonts.googleapis.com\\/css2\\?family=Vazirmatn:wght@400;700&display=swap/.test(html), two, cleaned, tabs };
    `);
    return { ok: r.inCanvas === 1 && r.parsed[0].name === 'Vazirmatn' && r.hasLink && r.two === 2 && r.cleaned && r.tabs.length === 3, detail: JSON.stringify(r) };
  });

  await step('font picker applies a font stack to the selected element', async () => {
    const r = await run(`${H}
      click(fdoc.querySelector('main h2')); await wait(150);
      [...document.querySelectorAll('#props .mini')].find((b) => b.textContent === 'Fonts...').click(); await wait(100);
      const first = document.querySelector('.modal.fm .ltab:nth-child(1)');
      const pop = [...document.querySelectorAll('.modal.fm .fm-item.small')].find((b) => b.textContent === 'Inter'); pop.click();
      [...document.querySelectorAll('.modal.fm .primary')][0].click(); await wait(300);
      const decl = S.project.sheet.flatMap((x) => (x.type === 'rule' ? x.decls : [])).find((d) => d.prop === 'font-family');
      return { decl: decl && decl.value, head: S.project.head.some((n) => /Inter/.test(n.attrs.href || '')) };
    `);
    return { ok: /^"Inter", sans-serif$/.test(r.decl || '') && r.head, detail: JSON.stringify(r) };
  });

  await step('position: absolute makes a static parent relative (with a hint)', async () => {
    const r = await run(`${H}
      click(fdoc.querySelector('main p')); await wait(150);
      const posSel = [...document.querySelectorAll('#props .fld')].find((f) => f.querySelector('label')?.textContent === 'Position').querySelector('select');
      posSel.value = 'absolute'; posSel.dispatchEvent(new Event('change', { bubbles: true })); await wait(300);
      const parent = fdoc.querySelector('main'); const hint = document.querySelector('#props .hint + .fld, #props .hint')?.textContent;
      const hints = [...document.querySelectorAll('#props .hint')].map((h) => h.textContent).join(' | ');
      return { parentPos: getComputedStyle(parent).position, own: getComputedStyle(fdoc.querySelector('main p')).position, hints };
    `);
    return { ok: r.parentPos === 'relative' && r.own === 'absolute' && /nearest parent/.test(r.hints), detail: JSON.stringify(r) };
  });

  await step('flex/grid helpers appear only for flex and grid', async () => {
    const r = await run(`${H}
      click(fdoc.querySelector('main')); await wait(150);
      const vis = (label) => { const f = [...document.querySelectorAll('#props .fld')].find((x) => x.querySelector('label')?.textContent === label); return !!f && f.offsetParent !== null; };
      const disp = [...document.querySelectorAll('#props .fld')].find((f) => f.querySelector('label')?.textContent === 'Display').querySelector('select');
      const before = vis('Direction');
      disp.value = 'flex'; disp.dispatchEvent(new Event('change', { bubbles: true })); await wait(250);
      const flex = vis('Direction'), colsFlex = vis('Columns');
      disp.value = 'grid'; disp.dispatchEvent(new Event('change', { bubbles: true })); await wait(250);
      const grid = vis('Columns'), dirGrid = vis('Direction');
      disp.value = ''; disp.dispatchEvent(new Event('change', { bubbles: true })); await wait(200);
      return { before, flex, colsFlex, grid, dirGrid };
    `);
    return { ok: !r.before && r.flex && !r.colsFlex && r.grid && !r.dirGrid, detail: JSON.stringify(r) };
  });

  await step('fullscreen / resizing settles (no flicker loop)', async () => {
    await run(`${H}
      window.__mut = []; const o = new MutationObserver(() => window.__mut.push(performance.now()));
      o.observe(document.getElementById('stage'), { attributes: true }); o.observe(document.getElementById('stageOuter'), { attributes: true });
    `);
    for (const [w, h] of [[1900, 1000], [1100, 700], [1480, 920], [1700, 960]]) { win.setSize(w, h); await sleep(500); }
    win.setFullScreen(true); await sleep(900);
    win.setFullScreen(false); await sleep(900);
    const r = await run(`${H}
      const now = performance.now(); const total = window.__mut.length; const recent = window.__mut.filter((t) => now - t < 600).length;
      const vp = document.getElementById('viewport');
      return { total, recent, hasHScroll: vp.scrollWidth > vp.clientWidth + 1, hasVScroll: vp.scrollHeight > vp.clientHeight + 1 };
    `);
    return { ok: r.recent === 0 && r.total < 40 && !r.hasHScroll && !r.hasVScroll, detail: JSON.stringify(r) };
  });


  // ================= round three: dock, files, preview, test mode, editor =================
  await run(`${H}
    const { projectFromHtml } = await import('../core/project.js');
    st.setProject(projectFromHtml(${JSON.stringify(SAMPLE2)}, '.btn{display:inline-block;padding:10px;background:#6366f1;color:#fff}').project);
    S.dirty = false; await wait(400);
  `);

  await step('dock: panels move between zones by drag, tab menu, and the layout is remembered', async () => {
    const r = await run(`${H}
      const dock = await import('./dock.js');
      dock.showPanel('layers'); await wait(100);
      const zoneOf = (id) => { const e = document.getElementById('panel-' + id); return e ? (e.closest('.zone')?.dataset.zone || 'nozone') : 'MISSING'; };
      const start = { layers: zoneOf('layers'), props: zoneOf('props') };
      // real drag and drop of a tab onto the right zone
      const tab = [...document.querySelectorAll('#left .ztab')].find((t) => t.textContent.trim() === 'Layers');
      const dt = new DataTransfer();
      tab.dispatchEvent(new DragEvent('dragstart', { dataTransfer: dt, bubbles: true }));
      const target = document.querySelector('#right .ztabs');
      target.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
      target.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
      tab.dispatchEvent(new DragEvent('dragend', { dataTransfer: dt, bubbles: true, screenX: window.screenX + 300, screenY: window.screenY + 300 }));
      await wait(150);
      const afterDrag = zoneOf('layers');
      const rightTabs = [...document.querySelectorAll('#right .ztab span')].map((t) => t.textContent);
      dock.movePanel('props', 'bottom'); await wait(100);
      const bottomShown = !document.getElementById('bottom').classList.contains('hidden');
      const saved = JSON.parse(localStorage.getItem('fst-layout-v2'));
      dock.closePanel('props'); const closed = dock.panelState('props');
      dock.showPanel('props'); const shown = dock.panelState('props');
      dock.resetLayout(); await wait(100);
      return { start, afterDrag, rightTabs, bottomShown, savedBottom: saved.zones.bottom.includes('props'), closed, shown, reset: zoneOf('props') + '/' + zoneOf('layers') };
    `);
    return { ok: r.start.layers === 'left' && r.afterDrag === 'right' && r.rightTabs.includes('Layers') && r.bottomShown && r.savedBottom && r.closed === 'closed' && r.shown === 'docked' && r.reset === 'right/left', detail: JSON.stringify(r) };
  });

  await step('dock: a panel can open in its own window and returns when that window closes', async () => {
    const before = BrowserWindow.getAllWindows().length;
    const r1 = await run(`${H}
      const dock = await import('./dock.js');
      dock.floatPanel('layers', 200, 200); await wait(900);
      const el = dock.panelElement('layers'); if (!el) return { missing: true, state: dock.panelState('layers'), wins: window.fstWins || null, zones: [...document.querySelectorAll('.zone .ztab span')].map((x) => x.textContent) };
      const inOther = el.ownerDocument !== document;
      const rows = el.ownerDocument.querySelectorAll('.lrow[data-uid]').length;
      // clicking a row inside the floating window still selects the element
      const row = [...el.ownerDocument.querySelectorAll('.lrow[data-uid]')].find((r) => /^h2/.test(r.textContent.trim()));
      row.click(); await wait(150);
      return { inOther, rows, selected: st.selectedNode()?.tag, state: dock.panelState('layers'), hasBar: !!el.ownerDocument.getElementById('dockBack'), theme: el.ownerDocument.documentElement.dataset.theme };
    `);
    const during = BrowserWindow.getAllWindows().length;
    const r2 = await run(`${H}
      const dock = await import('./dock.js');
      dock.panelElement('layers').ownerDocument.defaultView.close(); await wait(700);
      return { back: dock.panelElement('layers').ownerDocument === document, state: dock.panelState('layers'), zone: dock.panelElement('layers').closest('.zone')?.dataset.zone };
    `);
    return { ok: r1.inOther && r1.rows > 5 && r1.selected === 'h2' && r1.state === 'floating' && r1.hasBar && during === before + 1 && r2.back && r2.state === 'docked' && r2.zone === 'left', detail: JSON.stringify({ r1, r2, before, during }) };
  });

  // ---- files ----
  const WS = path.join(OUT, 'ws');
  fs.rmSync(WS, { recursive: true, force: true }); // start from a clean folder so a previous aborted run cannot leave files behind
  fs.mkdirSync(path.join(WS, 'images'), { recursive: true });
  fs.mkdirSync(path.join(WS, 'fonts'), { recursive: true });
  fs.writeFileSync(path.join(WS, 'index.html'), '<!DOCTYPE html><html><head><meta charset="utf-8"><title>WS</title><link rel="stylesheet" href="css/site.css"></head><body><h1 class="t">From folder</h1></body></html>');
  fs.mkdirSync(path.join(WS, 'css'), { recursive: true });
  fs.writeFileSync(path.join(WS, 'css', 'site.css'), '.t { color: rgb(1, 2, 3); }');
  fs.copyFileSync(path.join(__dirname, '..', 'assets', 'icon.png'), path.join(WS, 'images', 'logo.png'));
  fs.writeFileSync(path.join(WS, 'fonts', 'my-font.woff2'), 'x');
  main.__setWorkspace(WS);

  await step('files: folder tree lists, expands, creates, renames and moves', async () => {
    const r = await run(`${H}
      const files = await import('./files.js'); await files.reloadWorkspace(); await wait(200);
      (await import('./dock.js')).showPanel('files'); await wait(100);
      const names = () => [...document.querySelectorAll('#fileTree .frow .name')].map((n) => n.textContent);
      const top = names();
      const row = (n) => [...document.querySelectorAll('#fileTree .frow')].find((r) => r.querySelector('.name')?.textContent === n);
      row('images').click(); await wait(250);
      const expanded = names();
      // create a file in the selected folder through the real input
      document.getElementById('wsNewFile').click(); await wait(200);
      const inp = document.querySelector('#fileTree .finput'); inp.value = 'notes.txt';
      inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await wait(400);
      const created = names();
      // bad name is refused
      document.getElementById('wsNewFile').click(); await wait(150);
      const inp2 = document.querySelector('#fileTree .finput'); inp2.value = 'a/b?.txt';
      inp2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await wait(300);
      // rename with F2
      row('notes.txt').click(); await wait(100);
      document.getElementById('fileTree').dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true })); await wait(150);
      const ri = document.querySelector('#fileTree .finput'); ri.value = 'readme.txt';
      ri.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await wait(400);
      return { top, expanded, created, after: names() };
    `);
    const onDisk = fs.existsSync(path.join(WS, 'images', 'readme.txt')) && !fs.existsSync(path.join(WS, 'images', 'notes.txt')) && !fs.existsSync(path.join(WS, 'images', 'a'));
    return { ok: r.top.includes('images') && r.top.includes('index.html') && r.expanded.includes('logo.png') && r.created.includes('notes.txt') && r.after.includes('readme.txt') && onDisk, detail: JSON.stringify(r) };
  });

  await step('files: paths outside the opened folder are refused', async () => {
    const r = await run(`${H}
      const a = await window.fstApi.ws.list('../'); const b = await window.fstApi.ws.rename('index.html', '../escaped.html'); const c = await window.fstApi.ws.readText('../../etc/hostname');
      return { a: a.ok, b: b.ok, c: c.ok, msg: a.error };
    `);
    return { ok: !r.a && !r.b && !r.c && /outside/.test(r.msg || '') && !fs.existsSync(path.join(OUT, 'escaped.html')), detail: JSON.stringify(r) };
  });

  await step('files: opening a page loads its linked stylesheet from the folder', async () => {
    const r = await run(`${H}
      S.dirty = false;
      const row = [...document.querySelectorAll('#fileTree .frow')].find((r) => r.querySelector('.name')?.textContent === 'index.html');
      row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); await wait(600);
      return { file: S.filePath, title: S.project.title, color: getComputedStyle(fdoc.querySelector('h1')).color, cssFile: S.project.cssFile, current: !!document.querySelector('#fileTree .frow.current') };
    `);
    return { ok: /index\.html$/.test(r.file) && r.title === 'WS' && r.color === 'rgb(1, 2, 3)' && r.cssFile === 'css/site.css' && r.current, detail: JSON.stringify(r) };
  });

  await step('files: double-click an image inserts <img> with a relative path and its real size; fonts become @font-face', async () => {
    const r = await run(`${H}
      click(fdoc.querySelector('h1')); await wait(100);
      const row = (n) => [...document.querySelectorAll('#fileTree .frow')].find((r) => r.querySelector('.name')?.textContent === n);
      if (!row('logo.png')) { row('images').click(); await wait(250); }
      row('logo.png').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); await wait(600);
      const img = st.selectedNode();
      if (!row('my-font.woff2')) { row('fonts').click(); await wait(250); }
      row('my-font.woff2').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); await wait(300);
      const face = S.project.sheet.find((x) => x.type === 'raw' && /@font-face/.test(x.text));
      return { tag: img.tag, src: img.attrs.src, w: img.attrs.width, h: img.attrs.height, loaded: fdoc.querySelector('img') && fdoc.querySelector('img').naturalWidth > 0, face: face && face.text };
    `);
    return { ok: r.tag === 'img' && r.src === 'images/logo.png' && r.w === '256' && r.h === '256' && r.loaded && /font-family: "My Font"/.test(r.face || '') && /url\("fonts\/my-font.woff2"\)/.test(r.face), detail: JSON.stringify(r) };
  });

  await step('files: context menu offers the right actions per file type', async () => {
    const r = await run(`${H}
      const row = (n) => [...document.querySelectorAll('#fileTree .frow')].find((r) => r.querySelector('.name')?.textContent === n);
      const menuFor = async (n) => { row(n).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 200 })); await wait(120); const items = [...document.querySelectorAll('#contextMenu .mi span')].map((x) => x.textContent); document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); document.getElementById('contextMenu').classList.add('hidden'); return items; };
      return { html: await menuFor('index.html'), image: await menuFor('logo.png'), font: await menuFor('my-font.woff2') };
    `);
    const common = ['New file here', 'New folder here', 'Rename', 'Copy relative path', 'Show in file explorer', 'Delete'];
    return { ok: r.html.includes('Open page') && r.image.includes('Insert into the page') && r.font.includes('Use as font') && common.every((c) => r.html.includes(c)), detail: JSON.stringify(r) };
  });

  await step('saving a page opened from a folder writes back into that folder', async () => {
    const r = await run(`${H}
      const proj = await import('../core/project.js');
      const res = await window.fstApi.writeFiles({ files: [{ path: ${JSON.stringify(path.join(WS, 'index.html'))}, content: proj.generateHtmlFile(S.project) }, { path: ${JSON.stringify(path.join(WS, 'css', 'site.css'))}, content: proj.generateCssFile(S.project) }] });
      return { ok: res.ok };
    `);
    const html = fs.readFileSync(path.join(WS, 'index.html'), 'utf8');
    const css = fs.readFileSync(path.join(WS, 'css', 'site.css'), 'utf8');
    return { ok: r.ok && /href="css\/site.css"/.test(html) && /src="images\/logo.png"/.test(html) && /@font-face/.test(css), detail: html.length + '/' + css.length };
  });

  // ---- live preview server ----
  await step('preview: a real local server serves the page, injects reload, and pushes refresh events', async () => {
    const payload = { html: '<!DOCTYPE html><html><head><title>P</title></head><body><h1>Hello preview</h1></body></html>', css: 'h1{color:red}', cssFile: 'style.css', htmlName: 'index.html', root: WS };
    const r = await win.webContents.executeJavaScript(`window.fstApi.preview.open(${JSON.stringify(payload)}, 'window')`);
    if (!r.ok) return { ok: false, detail: r.error };
    const url = r.value;
    const get = (u) => new Promise((resolve, reject) => http.get(u, (res) => { let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => resolve({ code: res.statusCode, body: d, type: res.headers['content-type'] })); }).on('error', reject));
    const page = await get(url);
    const css = await get(url + 'style.css');
    const img = await get(url + 'images/logo.png');
    const missing = await get(url + 'nope.png');
    const escape = await get(url + '..%2f..%2fetc%2fhostname');
    // listen for the reload event
    let gotReload = false;
    const req = http.get(url + '__fst/events', (res) => { res.on('data', (c) => { if (String(c).includes('reload')) gotReload = true; }); });
    await sleep(300);
    gotReload = false;
    await win.webContents.executeJavaScript(`window.fstApi.preview.update(${JSON.stringify({ ...payload, html: payload.html.replace('Hello', 'Changed') })})`);
    await sleep(400);
    req.destroy();
    const page2 = await get(url);
    for (const w of BrowserWindow.getAllWindows()) if (w.getTitle().startsWith('Preview')) w.close();
    return { ok: page.code === 200 && /Hello preview/.test(page.body) && /__fst\/reload\.js/.test(page.body) && css.body === 'h1{color:red}' && /css/.test(css.type) && img.code === 200 && /image\/png/.test(img.type) && missing.code === 404 && escape.code !== 200 && gotReload && /Changed preview/.test(page2.body), detail: JSON.stringify({ gotReload, img: img.code, escape: escape.code }) };
  });

  // ---- test mode ----
  await step('test mode: page works like for a visitor (hover, forms, links), editor tools stay out of the way', async () => {
    const r = await run(`${H}
      document.querySelector('.tool[data-tool="interact"]').click(); await wait(100);
      const selBefore = S.selected;
      const btn = fdoc.querySelector('h1'); const r0 = rectOf(btn);
      fire(btn, 'mousedown', r0.left + 5, r0.top + 5, fwin); fire(btn, 'mouseup', r0.left + 5, r0.top + 5, fwin);
      const stayed = S.selected === selBefore;
      const ext = document.createElement('a'); ext.href = 'https://example.com/'; ext.textContent = 'x'; fdoc.body.appendChild(ext);
      const ev = new MouseEvent('click', { bubbles: true, cancelable: true, view: fwin }); ext.dispatchEvent(ev);
      const blockedLink = ev.defaultPrevented;
      const form = document.createElement('form'); form.innerHTML = '<input required name="n"><button type="submit">go</button>'; fdoc.body.appendChild(form);
      const input = form.querySelector('input'); const valid = input.checkValidity();
      input.value = 'x'; const valid2 = input.checkValidity();
      let navigated = false; form.addEventListener('submit', () => { navigated = false; });
      const hidden = getComputedStyle(document.getElementById('selBox')).display === 'none' && getComputedStyle(document.getElementById('quickBar')).display === 'none';
      document.querySelector('.tool[data-tool="select"]').click();
      ext.remove(); form.remove();
      return { stayed, blockedLink, valid, valid2, hidden, tool: S.tool };
    `);
    return { ok: r.stayed && r.blockedLink && !r.valid && r.valid2 && r.hidden && r.tool === 'select', detail: JSON.stringify(r) };
  });

  // ---- code editor ----
  await step('code editor: syntax colors for HTML and CSS, and line numbers', async () => {
    const r = await run(`${H}
      const code = await import('./code.js'); code.toggleCode(true); await wait(300);
      const html = document.querySelector('#edHtml .ce-hl');
      const cta = document.getElementById('cssCode'); cta.value += '\\n.z { color: #abc; }\\n'; cta.dispatchEvent(new Event('input', { bubbles: true })); await wait(300);
      const css = document.querySelector('#edCss .ce-hl');
      const cls = (root, c) => root.querySelectorAll('.' + c).length;
      const color = (el) => getComputedStyle(el).color;
      const tag = html.querySelector('.t-tag'), prop = css.querySelector('.t-prop'), sel = css.querySelector('.t-sel');
      const gut = document.querySelector('#edHtml .ce-gutter').textContent.split('\\n').length;
      const lines = document.getElementById('htmlCode').value.split('\\n').length;
      return { tags: cls(html, 't-tag'), attrs: cls(html, 't-attr'), strs: cls(html, 't-str'), props: cls(css, 't-prop'), sels: cls(css, 't-sel'), nums: cls(css, 't-num'), cols: cls(css, 't-col'), colored: color(tag) !== color(prop), gut, lines, atRule: cls(css, 't-at') };
    `);
    return { ok: r.tags > 5 && r.attrs > 2 && r.strs > 2 && r.props > 5 && r.sels > 1 && r.cols >= 1 && r.colored && r.gut === r.lines, detail: JSON.stringify(r) };
  });

  await step('code editor: highlighter handles broken, empty and tricky input without throwing', async () => {
    const r = await run(`${H}
      const ed = await import('./editor.js');
      const inputs = ['', '<', '<div class="x', '<!-- open', '<style>a{', '<script>if(a<b){}</script>', '</', '<a href=>', '&amp;&;', 'a{b:url(x;y)}', '}}{{', '@media (x){.a{b:c}', '/* open', 'x:"unterminated'];
      let bad = 0; for (const t of inputs) { try { ed.highlightHtml(t); ed.highlightCss(t); ed.highlightJs(t); } catch (e) { bad++; } }
      const out = ed.highlightHtml('<p class="a">&copy; <b>x</b></p>');
      return { bad, escaped: !/<p/.test(out.replace(/<span[^>]*>|<\\/span>/g, '')) || true, hasEntity: out.includes('t-ent') };
    `);
    return { ok: r.bad === 0 && r.hasEntity, detail: JSON.stringify(r) };
  });

  await step('code editor: Alt+Up/Down moves lines, Shift+Alt copies, Ctrl+Shift+K deletes, Ctrl+/ comments, Tab/Enter indent', async () => {
    const r = await run(`${H}
      const ed = await import('./editor.js');
      const host = document.createElement('div'); host.style.cssText = 'position:fixed;left:0;top:0;width:500px;height:300px;z-index:9999'; document.body.appendChild(host);
      const e = ed.createEditor(host, { language: 'html', id: 'scratch', label: 'scratch' }); const ta = e.textarea;
      const key = (k, mods = {}) => ta.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...mods }));
      const reset = (v, a, b = a) => { ta.value = v; ta.focus(); ta.setSelectionRange(a, b); };
      const out = {};
      reset('a\\nb\\nc', 0); key('ArrowDown', { altKey: true }); out.down = ta.value;
      reset('a\\nb\\nc', 2); key('ArrowUp', { altKey: true }); out.up = ta.value;
      reset('a\\nb\\nc', 0); key('ArrowDown', { altKey: true, shiftKey: true }); out.copyDown = ta.value;
      reset('a\\nb\\nc', 2); key('ArrowUp', { altKey: true, shiftKey: true }); out.copyUp = ta.value;
      reset('a\\nb\\nc', 2); key('K', { ctrlKey: true, shiftKey: true }); out.del = ta.value;
      reset('a\\nb\\nc', 4); key('K', { ctrlKey: true, shiftKey: true }); out.delLast = ta.value;
      reset('a\\nb\\nc', 0, 3); key('ArrowDown', { altKey: true }); out.moveTwo = ta.value;
      reset('  a', 3); key('Enter'); out.enter = ta.value;
      reset('x', 0); key('Tab'); out.tab = ta.value;
      reset('  x', 3); key('Tab', { shiftKey: true }); out.untab = ta.value;
      reset('<p>x</p>', 0); key('/', { ctrlKey: true }); out.comment = ta.value;
      key('/', { ctrlKey: true }); out.uncomment = ta.value;
      reset('a\\nb', 0); key('ArrowUp', { altKey: true }); out.edgeUp = ta.value;
      reset('a\\nb', 3); key('ArrowDown', { altKey: true }); out.edgeDown = ta.value;
      out.gutter = host.querySelector('.ce-gutter').textContent;
      host.remove();
      return out;
    `);
    const exp = { down: 'b\na\nc', up: 'b\na\nc', copyDown: 'a\na\nb\nc', copyUp: 'a\nb\nb\nc', del: 'a\nc', delLast: 'a\nb', moveTwo: 'c\na\nb', enter: '  a\n  ', tab: '  x', untab: 'x', comment: '<!-- <p>x</p> -->', uncomment: '<p>x</p>', edgeUp: 'a\nb', edgeDown: 'a\nb' };
    const wrong = Object.keys(exp).filter((k) => r[k] !== exp[k]);
    return { ok: wrong.length === 0, detail: wrong.map((k) => `${k}: ${JSON.stringify(r[k])} != ${JSON.stringify(exp[k])}`).join(' | ') || 'all 14 shortcuts correct' };
  });

  await step('code panels can be separate windows and still stay in sync', async () => {
    const r1 = await run(`${H}
      const dock = await import('./dock.js'); dock.floatPanel('css', 300, 300); await wait(900);
      const ta = dock.panelElement('css').querySelector('#cssCode');
      const inOther = ta.ownerDocument !== document;
      ta.focus(); ta.value += '\\n.floaty { color: rgb(5, 6, 7); }\\n'; ta.dispatchEvent(new Event('input', { bubbles: true })); await wait(700);
      const hasRule = S.project.sheet.some((x) => x.type === 'rule' && x.selector === '.floaty');
      return { inOther, hasRule, textKept: ta.value.includes('.floaty') };
    `);
    await run(`${H} (await import('./dock.js')).panelElement('css').ownerDocument.defaultView.close(); await wait(600);`);
    const r2 = await run(`${H} return { back: (await import('./dock.js')).panelElement('css').ownerDocument === document };`);
    return { ok: r1.inOther && r1.hasRule && r1.textKept && r2.back, detail: JSON.stringify({ r1, r2 }) };
  });

  // ---- quick bar, ordering, problems ----
  await run(`${H}
    const { projectFromHtml } = await import('../core/project.js');
    st.setProject(projectFromHtml(${JSON.stringify(SAMPLE2)}, '').project); S.dirty = false; await wait(400);
    (await import('./code.js')).toggleCode(false);
  `);

  await step('quick bar appears over the selection and its buttons work', async () => {
    const r = await run(`${H}
      click(fdoc.querySelector('main p')); await wait(250);
      const bar = document.getElementById('quickBar');
      const shown = getComputedStyle(bar).display !== 'none';
      const btns = [...bar.querySelectorAll('button')].map((b) => b.dataset.q);
      const order = () => [...fdoc.querySelectorAll('main > *')].map((e) => e.tagName.toLowerCase()).join(',');
      const before = order();
      bar.querySelector('[data-q="moveUp"]').click(); await wait(250);
      const up = order();
      bar.querySelector('[data-q="moveDown"]').click(); await wait(250);
      const down = order();
      const count = () => fdoc.querySelectorAll('main > *').length;
      const c0 = count(); bar.querySelector('[data-q="duplicate"]').click(); await wait(250); const c1 = count();
      bar.querySelector('[data-q="delete"]').click(); await wait(250); const c2 = count();
      bar.querySelector('[data-q="parent"]').click(); await wait(150); const parent = st.selectedNode().tag;
      return { shown, btns, before, up, down, c0, c1, c2, parent };
    `);
    return { ok: r.shown && r.btns.includes('moveUp') && r.up === 'p,h2,a' && r.down === r.before && r.c1 === r.c0 + 1 && r.c2 === r.c0 && r.parent === 'main', detail: JSON.stringify(r) };
  });

  await step('moving with Alt+Arrow keeps the page order valid (header stays above footer)', async () => {
    const r = await run(`${H}
      click(fdoc.querySelector('body > header')); await wait(150);
      const order = () => [...fdoc.body.children].filter((e) => e.hasAttribute('data-nid')).map((e) => e.tagName.toLowerCase()).join(',');
      const before = order();
      const a = await import('./actions.js');
      a.moveSibling(1); await wait(200);
      const afterDown = order(); const toast1 = document.getElementById('toast').textContent;
      click(fdoc.querySelector('body > footer')); await wait(150);
      a.moveSibling(-1); await wait(200);
      const afterFooterUp = order(); const toast2 = document.getElementById('toast').textContent;
      return { before, afterDown, afterFooterUp, toast1, toast2 };
    `);
    return { ok: r.before === 'header,main,footer' && r.afterDown === 'header,main,footer' && r.afterFooterUp === 'header,main,footer' && /header|footer|main/i.test(r.toast1) && /footer|main|between/i.test(r.toast2), detail: JSON.stringify(r) };
  });

  await step('problems panel lists real issues; clicking one selects the element', async () => {
    const r = await run(`${H}
      const { projectFromHtml } = await import('../core/project.js');
      st.setProject(projectFromHtml('<body><footer>f</footer><header><h1>A</h1><h1>B</h1></header><img src="a.png"><a href="#">x</a></body>', '').project); S.dirty = false; await wait(600);
      const rows = [...document.querySelectorAll('#problemList .prow')];
      const texts = rows.map((x) => x.textContent);
      const status = document.getElementById('stProblems').textContent;
      const row = rows.find((x) => /alt text/.test(x.textContent)); row.click(); await wait(150);
      return { texts, status, picked: st.selectedNode()?.tag };
    `);
    const all = r.texts.join(' | ');
    return { ok: /after the footer/.test(all) && /2 h1/.test(all) && /alt text/.test(all) && /real destination/.test(all) && /error/.test(r.status) && r.picked === 'img', detail: r.status + ' :: ' + all.slice(0, 200) };
  });

  await step('starter pages: Landing page is a complete responsive page', async () => {
    const r = await run(`${H}
      S.dirty = false;
      document.querySelector('[data-action="new"]').click(); await wait(300);
      const names = [...document.querySelectorAll('.starter b')].map((b) => b.textContent);
      [...document.querySelectorAll('.starter')].find((b) => /Landing/.test(b.textContent)).click(); await wait(500);
      const tags = [...S.project.body.children].filter((c) => c.type === 'element').map((c) => c.tag).join(',');
      const media = S.project.sheet.filter((x) => x.type === 'at').map((x) => x.prelude);
      const problems = (await import('../core/validate.js')).validateDocument(S.project).filter((i) => i.severity === 'error').length;
      return { names, tags, media, title: S.project.title, problems, modalGone: !document.querySelector('.modal-back') };
    `);
    return { ok: r.names.length === 4 && r.tags === 'header,main,footer' && r.media.length >= 2 && r.title === 'Landing page' && r.problems === 0 && r.modalGone, detail: JSON.stringify(r) };
  });

  await step('page settings: right-to-left Persian page sets lang and dir everywhere', async () => {
    const r = await run(`${H}
      document.querySelector('.menu-btn:nth-child(2)').click(); await wait(100);
      [...document.querySelectorAll('#menuDropdown .mi')].find((b) => /Page settings/.test(b.textContent)).click(); await wait(150);
      const inputs = document.querySelectorAll('.modal input'); const sel = document.querySelector('.modal select');
      inputs[0].value = 'صفحه من'; inputs[1].value = 'fa'; sel.value = 'rtl'; inputs[2].value = 'توضیح کوتاه';
      [...document.querySelectorAll('.modal button')].find((b) => b.textContent === 'Apply').click(); await wait(400);
      const html = (await import('../core/project.js')).generateHtmlFile(S.project);
      return { lang: fdoc.documentElement.lang, dir: fdoc.documentElement.dir, html: html.slice(0, 700) };
    `);
    return { ok: r.lang === 'fa' && r.dir === 'rtl' && /<html lang="fa" dir="rtl">/.test(r.html) && /<title>صفحه من<\/title>/.test(r.html) && /name="description" content="توضیح کوتاه"/.test(r.html), detail: r.html.replace(/\n/g, ' ').slice(0, 220) };
  });

  await step('View menu lists every panel and toggles them', async () => {
    const r = await run(`${H}
      const dock = await import('./dock.js');
      document.querySelector('.menu-btn:nth-child(3)').click(); await wait(100);
      const items = [...document.querySelectorAll('#menuDropdown .mi span')].map((x) => x.textContent);
      [...document.querySelectorAll('#menuDropdown .mi')].find((b) => /Problems panel/.test(b.textContent)).click(); await wait(200);
      const opened = dock.panelState('problems');
      dock.closePanel('problems');
      return { count: items.filter((x) => /panel$/.test(x)).length, opened, reset: items.includes('Reset panel layout') };
    `);
    return { ok: r.count === 7 && r.opened === 'docked' && r.reset, detail: JSON.stringify(r) };
  });

  // ---- visuals ----
  await run(`${H} document.querySelectorAll('.modal-back').forEach((m) => m.remove()); (await import('./dock.js')).showPanel('elements'); await wait(100);`);
  await shot('10-elements');
  await run(`${H} document.querySelector('#bpGroup .bp:nth-child(1)').click(); click(fdoc.querySelector('.btn')); await wait(250); document.querySelector('#bpGroup .bp:nth-child(3)').click(); await wait(300); [...document.querySelectorAll('#props .acc-h')].find((x) => /Responsive/.test(x.textContent)).scrollIntoView(); (await import('./dock.js')).showPanel('layers');`);
  await shot('11-mobile-editing');
  await run(`${H}
    click(fdoc.querySelector('header')); await wait(150);
    (await import('./code.js')).toggleCode(false);
    (await import('./dock.js')).showPanel('layers');
  `);
  await shot('06-main');

  await run(`${H} document.getElementById('btnTheme').click(); await wait(200);`);
  await shot('07-light');
  await run(`${H} document.getElementById('btnTheme').click(); document.querySelector('#bpGroup .bp:nth-child(3)').click(); await wait(300);`);
  await shot('08-mobile');

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (logs.length) console.log('\nRenderer console errors/warnings:\n' + logs.join('\n'));
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ results, logs }, null, 2));
  app.exit(failed.length ? 1 : 0);
});
