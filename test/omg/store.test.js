import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OmgStore, writeExportFiles } from '../../src/omg/store.js';
import { makeValid, goodManifest, rawZip, manifestEntry } from './helpers/makeOmg.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'omg-store-'));
const open = (root, extra = {}) => new OmgStore({ rootDir: root, ...extra }).load();
const install = async (s, buf, { approved, enable = false } = {}) => {
  const p = await s.prepareInstall(buf);
  assert.equal(p.ok, true, JSON.stringify(p.errors));
  return s.confirmInstall(p.token, { approved: approved ?? p.requested.map((r) => r.name), enable });
};
const mk = (id, over = {}) => makeValid({}, { manifest: goodManifest({ id: `acme.${id}`, name: id, ...over }) });

test('install persists across "restarts" (a new store on the same folder)', async () => {
  const root = tmp(); let s = open(root);
  const r = await install(s, await mk('a'), { enable: true });
  assert.equal(r.ok, true); assert.equal(r.extension.enabled, true);
  s = open(root); // restart
  const e = s.get('acme.a');
  assert.ok(e); assert.equal(e.enabled, true); assert.equal(e.active, true); assert.deepEqual(e.granted, ['ui.command']);
  assert.ok(fs.existsSync(path.join(root, 'extensions', 'acme.a', 'main.js')));
});
test('enable state is independent per extension and persists', async () => {
  const root = tmp(); let s = open(root);
  await install(s, await mk('a'), { enable: true }); await install(s, await mk('b'), { enable: false }); await install(s, await mk('c'), { enable: true });
  s.setEnabled('acme.c', false); s.setEnabled('acme.b', true);
  s = open(root);
  assert.deepEqual(s.list().map((e) => [e.id, e.enabled]), [['acme.a', true], ['acme.b', true], ['acme.c', false]]);
});
test('disable keeps files, data and permissions; re-enable restores', async () => {
  const root = tmp(); const s = open(root);
  await install(s, await mk('a'), { enable: true });
  s.storageSet('acme.a', 'k', { n: 1 });
  s.setEnabled('acme.a', false);
  assert.equal(s.get('acme.a').active, false);
  assert.ok(fs.existsSync(path.join(root, 'extensions/acme.a/main.js')));
  assert.deepEqual(s.storageGet('acme.a', 'k').value, { n: 1 });
  assert.deepEqual(s.get('acme.a').granted, ['ui.command']);
  s.setEnabled('acme.a', true);
  assert.equal(s.get('acme.a').active, true);
});
test('uninstall removes only that extension (files, data, registration)', async () => {
  const root = tmp(); const s = open(root);
  await install(s, await mk('a'), { enable: true }); await install(s, await mk('b'), { enable: true });
  s.storageSet('acme.a', 'k', 1); s.storageSet('acme.b', 'k', 2);
  assert.equal(s.uninstall('acme.a').ok, true);
  assert.equal(fs.existsSync(path.join(root, 'extensions/acme.a')), false);
  assert.equal(fs.existsSync(path.join(root, 'data/acme.a')), false);
  assert.ok(fs.existsSync(path.join(root, 'extensions/acme.b/main.js')));
  assert.equal(s.storageGet('acme.b', 'k').value, 2);
  assert.equal(open(root).has('acme.a'), false);
  assert.equal(s.uninstall('acme.a').ok, false);
});
test('permissions: partial approval, revoke, re-grant, and nothing outside what was requested', async () => {
  const root = tmp(); const s = open(root);
  const buf = await mk('a', { permissions: ['ui.command', 'ui.notify', 'editor.read'] });
  await install(s, buf, { approved: ['ui.command'] });
  assert.deepEqual(s.get('acme.a').granted, ['ui.command']);
  assert.equal(s.setGranted('acme.a', ['ui.command', 'editor.write']).ok, false, 'cannot grant what was not requested');
  assert.equal(s.setGranted('acme.a', ['ui.command', 'ui.notify']).ok, true);
  s.setGranted('acme.a', []);
  assert.deepEqual(open(root).get('acme.a').granted, []);
  const p = await s.prepareInstall(buf);
  assert.equal(s.confirmInstall(p.token, { approved: ['ui.command', 'network.fetch'] }).ok, false);
});
test('upgrade never grants new permissions silently and keeps a disabled state', async () => {
  const root = tmp(); const s = open(root);
  await install(s, await mk('a', { version: '1.0.0' }), { enable: true });
  s.setEnabled('acme.a', false);
  const v2 = await mk('a', { version: '1.1.0', permissions: ['ui.command', 'editor.read'] });
  const p = await s.prepareInstall(v2);
  assert.equal(p.kind, 'upgrade');
  assert.deepEqual(p.requested.map((r) => [r.name, r.previouslyGranted]), [['ui.command', true], ['editor.read', false]]);
  const r = s.confirmInstall(p.token, { approved: ['ui.command'], enable: true });
  assert.equal(r.ok, true);
  const e = s.get('acme.a');
  assert.equal(e.version, '1.1.0'); assert.deepEqual(e.granted, ['ui.command']); assert.equal(e.enabled, false, 'stays disabled');
});
test('downgrade is refused; same version reinstalls', async () => {
  const s = open(tmp());
  await install(s, await mk('a', { version: '2.0.0' }));
  const down = await s.prepareInstall(await mk('a', { version: '1.0.0' }));
  assert.equal(down.ok, false); assert.equal(down.errors[0].code, 'install.downgrade');
  assert.equal((await s.prepareInstall(await mk('a', { version: '2.0.0' }))).kind, 'reinstall');
});
test('invalid, malicious and incompatible packages are refused with clear codes', async () => {
  const s = open(tmp());
  const bad = [
    [Buffer.from('not a zip at all, definitely'), 'archive.malformed'],
    [rawZip([manifestEntry(), { name: 'main.js', data: 'x' }, { name: '../evil.js', data: 'x' }]), 'path.traversal'],
    [await mk('x', { engines: { fst: '^9.0.0' } }), 'manifest.incompatible'],
    [await makeValid({}, { raw: '{broken' }), 'manifest.json'],
  ];
  for (const [b, code] of bad) { const r = await s.prepareInstall(b); assert.equal(r.ok, false); assert.ok(r.errors.some((e) => e.code === code), code); }
  assert.equal(s.list().length, 0);
});
test('install tokens: single use, unknown rejected, cancel works', async () => {
  const s = open(tmp());
  const p = await s.prepareInstall(await mk('a'));
  assert.equal(s.confirmInstall('nope', {}).ok, false);
  assert.equal(s.confirmInstall(p.token, { approved: [] }).ok, true);
  assert.equal(s.confirmInstall(p.token, { approved: [] }).ok, false);
  const q = await s.prepareInstall(await mk('b')); s.cancelInstall(q.token);
  assert.equal(s.confirmInstall(q.token, {}).ok, false);
});
test('a corrupted registry is recovered from its backup', async () => {
  const root = tmp(); let s = open(root);
  await install(s, await mk('a'), { enable: true }); await install(s, await mk('b'), { enable: true });
  fs.writeFileSync(path.join(root, 'registry.json'), '{ this is garbage');
  s = open(root);
  assert.deepEqual(s.list().map((e) => e.id), ['acme.a', 'acme.b']);
  assert.ok(s.recovery.length >= 1);
});
test('with registry and backup both lost, extensions on disk are re-listed disabled and without permissions', async () => {
  const root = tmp(); let s = open(root);
  await install(s, await mk('a'), { enable: true });
  fs.writeFileSync(path.join(root, 'registry.json'), 'garbage'); fs.writeFileSync(path.join(root, 'registry.json.bak'), 'garbage');
  s = open(root);
  const e = s.get('acme.a');
  assert.ok(e); assert.equal(e.enabled, false); assert.deepEqual(e.granted, []);
  assert.ok(fs.readdirSync(root).some((f) => f.startsWith('registry.json.corrupt-')), 'damaged file kept for inspection');
});
test('a registry that lies is sanitised (granted must be a subset of requested, ids validated)', async () => {
  const root = tmp(); let s = open(root);
  await install(s, await mk('a'), { enable: true });
  const reg = JSON.parse(fs.readFileSync(path.join(root, 'registry.json'), 'utf8'));
  reg.extensions['acme.a'].granted = ['ui.command', 'editor.write', 'process.spawn'];
  reg.extensions['../evil'] = { id: '../evil', version: '1.0.0' };
  fs.writeFileSync(path.join(root, 'registry.json'), JSON.stringify(reg));
  s = open(root);
  assert.deepEqual(s.get('acme.a').granted, ['ui.command']); assert.equal(s.has('../evil'), false);
});
test('interrupted installs: leftover staging is cleaned, interrupted update is restored', async () => {
  const root = tmp(); let s = open(root);
  await install(s, await mk('a'), { enable: true });
  fs.mkdirSync(path.join(root, '.staging/acme.zzz-123456789abc'), { recursive: true });
  // simulate crash after the old version moved to trash but before the new one was moved in
  fs.mkdirSync(path.join(root, '.trash'), { recursive: true });
  fs.renameSync(path.join(root, 'extensions/acme.a'), path.join(root, '.trash/acme.a-0123456789ab'));
  s = open(root);
  assert.ok(fs.existsSync(path.join(root, 'extensions/acme.a/manifest.json')));
  assert.equal(fs.existsSync(path.join(root, '.staging')), false);
  assert.equal(s.get('acme.a').status, 'ok');
});
test('missing or edited files are detected, not trusted', async () => {
  const root = tmp(); let s = open(root);
  await install(s, await mk('a'), { enable: true });
  fs.rmSync(path.join(root, 'extensions/acme.a'), { recursive: true });
  s = open(root);
  assert.equal(s.get('acme.a').status, 'error'); assert.equal(s.get('acme.a').active, false);
  assert.equal(s.setEnabled('acme.a', true).ok, false);
});
test('incompatible after the host changes: listed, not active, data kept', async () => {
  const root = tmp(); let s = open(root);
  await install(s, await mk('a', { engines: { fst: '^1.0.0' } }), { enable: true });
  s = open(root, { hostVersion: '2.0.0' });
  const e = s.get('acme.a');
  assert.equal(e.status, 'incompatible'); assert.equal(e.active, false); assert.equal(e.enabled, true);
  s = open(root, { hostVersion: '1.4.0' });
  assert.equal(s.get('acme.a').status, 'ok'); assert.equal(s.get('acme.a').active, true);
});
test('block: stops an extension, keeps it installed, user can re-enable', async () => {
  const s = open(tmp());
  await install(s, await mk('a'), { enable: true });
  s.block('acme.a', 'crashed 3 times');
  const e = s.get('acme.a');
  assert.equal(e.status, 'blocked'); assert.equal(e.enabled, false); assert.equal(e.active, false);
  assert.equal(s.setEnabled('acme.a', true).ok, true);
  assert.equal(s.get('acme.a').active, true);
});
test('Safe Mode: requested, menu, and crash-loop detection', async () => {
  const root = tmp(); let s = open(root);
  await install(s, await mk('a'), { enable: true });
  assert.equal(s.beginBoot().on, false);               // boot 1 starts, never confirmed (crash)
  s = open(root); assert.equal(s.beginBoot().on, false); // boot 2 starts, never confirmed
  s = open(root);
  const sm = s.beginBoot();                              // third start: crash loop
  assert.deepEqual(sm, { on: true, reason: 'crash-loop' });
  assert.equal(s.get('acme.a').active, false); assert.equal(s.get('acme.a').enabled, true, 'enabled flag is untouched');
  s = open(root); assert.equal(s.beginBoot().on, false); s.markBootOk();
  s.requestSafeModeNext(true); s = open(root);
  assert.deepEqual(s.beginBoot(), { on: true, reason: 'menu' });
  s = open(root); assert.equal(s.beginBoot().on, false);
  s = open(root); assert.deepEqual(s.beginBoot({ requestedSafe: true }), { on: true, reason: 'requested' });
});
test('a healthy boot resets the crash counter; no extensions never counts as a crash', async () => {
  const root = tmp(); let s = open(root);
  for (let i = 0; i < 4; i++) { assert.equal(s.beginBoot().on, false); s = open(root); }
  await install(s, await mk('a'), { enable: true });
  for (let i = 0; i < 5; i++) { assert.equal(s.beginBoot().on, false); s.markBootOk(); s = open(root); }
});
test('storage is isolated per extension, validated and size limited', async () => {
  const s = open(tmp());
  await install(s, await mk('a')); await install(s, await mk('b'));
  assert.equal(s.storageSet('acme.a', 'k', 'va').ok, true);
  assert.equal(s.storageGet('acme.b', 'k').value, null);
  assert.deepEqual(s.storageKeys('acme.a').keys, ['k']);
  for (const key of ['', '../x', 'a b', 'a'.repeat(65), '__proto__/x']) assert.equal(s.storageSet('acme.a', key, 1).ok, false, key);
  assert.equal(s.storageSet('acme.a', 'big', 'x'.repeat(300 * 1024)).ok, false);
  assert.equal(s.storageSet('nobody.x', 'k', 1).ok, false);
  s.storageRemove('acme.a', 'k'); assert.equal(s.storageGet('acme.a', 'k').value, null);
  s.storageSet('acme.a', 'k2', 1); s.storageClear('acme.a'); assert.deepEqual(s.storageKeys('acme.a').keys, []);
});
test('readFile only serves regular files inside the extension', async () => {
  const root = tmp(); const s = open(root);
  await install(s, await mk('a'));
  assert.equal(s.readFile('acme.a', 'main.js').ok, true);
  for (const p of ['../registry.json', '/etc/passwd', 'a/../../x', 'missing.js', 'C:/x', '']) assert.equal(s.readFile('acme.a', p).ok, false, p);
  assert.equal(s.readFile('acme.nope', 'main.js').ok, false);
  const secret = path.join(root, 'secret.txt'); fs.writeFileSync(secret, 'x');
  try { fs.symlinkSync(secret, path.join(root, 'extensions/acme.a/link.js')); assert.equal(s.readFile('acme.a', 'link.js').ok, false); } catch { /* symlinks unavailable here */ }
});
test('settings: only known keys', async () => {
  const s = open(tmp());
  assert.equal(s.setSetting('activeTheme', 'acme.a.night').ok, true);
  assert.equal(s.setSetting('evil', 1).ok, false); assert.equal(s.setSetting('activeTheme', 5).ok, false);
  await install(s, await makeValid({ 'n.css': 'body{}' }, { manifest: goodManifest({ id: 'acme.a', permissions: [], main: undefined, contributes: { themes: [{ id: 'night', css: 'n.css' }] } }) }));
  s.setSetting('activeTheme', 'acme.a.night'); s.uninstall('acme.a');
  assert.equal(s.state().settings.activeTheme, null);
});
test('project folders are never touched: the store only writes under its own root', async () => {
  const root = tmp(); const project = tmp(); fs.writeFileSync(path.join(project, 'index.html'), 'x');
  const s = open(root); await install(s, await mk('a'), { enable: true }); s.uninstall('acme.a');
  assert.deepEqual(fs.readdirSync(project), ['index.html']);
});
test('writeExportFiles validates names and never overwrites by default', () => {
  const d = tmp();
  assert.equal(writeExportFiles(d, [{ name: 'a.md', content: 'x' }, { name: 'sub/b.txt', content: 'y' }]).ok, true);
  assert.equal(fs.readFileSync(path.join(d, 'sub/b.txt'), 'utf8'), 'y');
  assert.equal(writeExportFiles(d, [{ name: 'a.md', content: 'z' }]).error.code, 'export.exists');
  assert.equal(writeExportFiles(d, [{ name: 'a.md', content: 'z' }], { overwrite: true }).ok, true);
  for (const name of ['../x', '/x', 'a\\b', 'run.exe', 'C:/x', '']) assert.equal(writeExportFiles(d, [{ name, content: '' }]).ok, false, name);
  assert.equal(writeExportFiles(d, []).ok, false); assert.equal(writeExportFiles(d, [{ name: 'a', content: 5 }]).ok, false);
  assert.equal(writeExportFiles(d, [{ name: 'q.txt', content: '1' }, { name: 'Q.TXT', content: '2' }]).error.code, 'export.duplicate');
  assert.equal(fs.existsSync(path.join(d, 'q.txt')), false, 'all-or-nothing');
});

test('AUDIT E: revoked permissions are reported as not granted on update, and disabled/blocked extensions hold no active privileges', async () => {
  const root = tmp(); const s = open(root);
  await install(s, await mk('a', { version: '1.0.0', permissions: ['ui.command', 'ui.notify'] }), { enable: true });
  s.setGranted('acme.a', ['ui.command']); // user revokes ui.notify
  const p = await s.prepareInstall(await mk('a', { version: '1.0.1', permissions: ['ui.command', 'ui.notify'] }));
  assert.deepEqual(p.requested.map((r) => [r.name, r.previouslyGranted]), [['ui.command', true], ['ui.notify', false]], 'the revoked permission is flagged so the dialog does not pre-tick it');
  s.cancelInstall(p.token);
  assert.deepEqual(s.get('acme.a').granted, ['ui.command'], 'cancelling an update changes nothing');
  s.setEnabled('acme.a', false);
  assert.equal(s.get('acme.a').active, false);
  s.setEnabled('acme.a', true); s.block('acme.a', 'test');
  const b = s.get('acme.a'); assert.equal(b.active, false); assert.equal(b.enabled, false);
  assert.equal(open(root).get('acme.a').active, false, 'still inactive after a restart');
});
test('AUDIT E: unknown / unimplemented permissions fail safely (project.write is not installable or grantable)', async () => {
  const root = tmp(); const s = open(root);
  for (const bad of ['project.write', 'fs.write', 'shell.exec', '', 'PROJECT.READ', '__proto__']) {
    const buf = await mk('w', { permissions: [bad] });
    const p = await s.prepareInstall(buf);
    assert.equal(p.ok, false, `manifest requesting "${bad}" must be refused`);
  }
  await install(s, await mk('ok', { permissions: ['ui.command'] }), { enable: true });
  for (const bad of ['project.write', 'nope', 'constructor']) assert.equal(s.setGranted('acme.ok', ['ui.command', bad]).ok, false);
  const p = await s.prepareInstall(await mk('ok', { version: '1.0.1', permissions: ['ui.command'] }));
  assert.equal(s.confirmInstall(p.token, { approved: ['project.write'] }).ok, false);
});
