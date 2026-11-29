// Architecture guards for the OMG system: what may touch the disk, what may run code, and that the
// Electron security settings and CSP were not weakened by the integration.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const code = (f) => fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const omgFiles = () => walk(path.join(root, 'src/omg')).filter((f) => f.endsWith('.js'));
const base = (f) => path.basename(f);
const NODE_ONLY = ['store.js', 'package.js', 'safefs.js'];

test('pure OMG modules have no Node dependencies (they are imported by the renderer)', () => {
  for (const f of omgFiles().filter((f) => !NODE_ONLY.includes(base(f)) && !f.includes('sandbox'))) assert.ok(!/node:|require\(|from 'electron'/.test(code(f)), base(f));
});
test('the renderer never imports the Node-only OMG modules', () => {
  for (const f of walk(path.join(root, 'src/renderer')).filter((f) => f.endsWith('.js'))) assert.ok(!/omg\/(store|package|safefs)\.js/.test(code(f)), path.relative(root, f));
});
test('no OMG or app code can evaluate or spawn code', () => {
  const files = [...omgFiles(), ...walk(path.join(root, 'src/renderer')).filter((f) => f.endsWith('.js')), ...walk(path.join(root, 'src/main'))];
  for (const f of files) {
    const s = code(f);
    for (const bad of [/\beval\s*\(/, /new\s+Function\b/, /child_process/, /\bvm\.run/, /new\s+Worker\(/, /\.executeJavaScript\(/]) assert.ok(!bad.test(s), `${path.relative(root, f)} matches ${bad}`);
  }
});
test('only store.js and safefs.js write to disk (plus the main-process glue that shows the save dialog)', () => {
  for (const f of omgFiles().filter((f) => !['store.js', 'safefs.js'].includes(base(f)))) assert.ok(!/writeFile|mkdirSync|createWriteStream|renameSync|rmSync|unlink|copyFile/.test(code(f)), base(f));
});
test('the store works only under its root: no home directory, app data lookups or Electron', () => {
  assert.ok(!/homedir|APPDATA|getPath|electron|process\.env/.test(code(path.join(root, 'src/omg/store.js'))));
});
test('only yauzl is a runtime dependency; yazl stays a dev dependency; both exactly pinned', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.deepEqual(Object.keys(pkg.dependencies), ['yauzl']);
  assert.match(pkg.dependencies.yauzl, /^\d+\.\d+\.\d+$/); assert.match(pkg.devDependencies.yazl, /^\d+\.\d+\.\d+$/);
  for (const f of walk(path.join(root, 'src'))) assert.ok(!/yazl/.test(fs.readFileSync(f, 'utf8')), `${path.relative(root, f)} must not use yazl`);
});
test('Electron security settings are unchanged', () => {
  const main = fs.readFileSync(path.join(root, 'src/main/main.cjs'), 'utf8');
  assert.match(main, /contextIsolation:\s*true/); assert.match(main, /nodeIntegration:\s*false/); assert.match(main, /sandbox:\s*true/);
  assert.ok(!/nodeIntegration:\s*true|contextIsolation:\s*false|webSecurity:\s*false|allowRunningInsecureContent|enableRemoteModule/.test(main));
});
test('CSP is not weakened: still no eval, no inline scripts, no network; frames only add the extension scheme', () => {
  const html = fs.readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');
  const csp = /Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
  const dir = Object.fromEntries(csp.split(';').map((s) => s.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
  assert.deepEqual(dir['default-src'], ["'self'"]); assert.deepEqual(dir['script-src'], ["'self'"]); assert.deepEqual(dir['connect-src'], ["'none'"]);
  assert.ok(!csp.includes('unsafe-eval')); assert.ok(!/script-src[^;]*unsafe-inline/.test(csp));
  assert.deepEqual(dir['frame-src'], ['about:', 'data:', 'omg-ext:']);
});
test('extension frames get no privileges: sandboxed without allow-same-origin and without a preload API', () => {
  const host = fs.readFileSync(path.join(root, 'src/renderer/omg/host.js'), 'utf8');
  assert.match(host, /sandbox['"],\s*['"]allow-scripts['"]/);
  assert.ok(!/allow-same-origin|allow-top-navigation|allow-popups|allow-forms|allow-modals/.test(host.replace(/\/\/.*$/gm, '')));
});
