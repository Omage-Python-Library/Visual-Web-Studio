import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseManifest, validateManifest, referencedFiles, FST_API_VERSION } from '../../src/omg/manifest.js';
import { goodManifest } from './helpers/makeOmg.js';

const codes = (r) => r.errors.map((e) => e.code);
const withField = (k, v) => validateManifest({ ...goodManifest(), [k]: v });

test('valid manifest passes', () => {
  const r = validateManifest(goodManifest());
  assert.equal(r.ok, true); assert.deepEqual(r.errors, []);
});
test('minimal declarative manifest passes (no main, no permissions)', () => {
  const m = goodManifest({ permissions: [], contributes: { themes: [{ id: 'dark', css: 'dark.css' }] } }); delete m.main;
  assert.equal(validateManifest(m).ok, true);
});
test('missing required fields are reported individually', () => {
  for (const k of ['id', 'name', 'description', 'version', 'publisher', 'engines', 'permissions']) {
    const m = goodManifest(); delete m[k];
    const r = validateManifest(m);
    assert.equal(r.ok, false, k); assert.ok(r.errors.some((e) => e.code === 'manifest.missing_field' && e.field === k), k);
  }
});
test('wrong types', () => {
  for (const k of ['id', 'name', 'description', 'version', 'publisher', 'main']) assert.equal(withField(k, 42).ok, false, k);
  assert.equal(withField('engines', 'x').ok, false); assert.equal(withField('engines', []).ok, false);
  assert.equal(withField('permissions', 'ui.panel').ok, false); assert.equal(withField('contributes', []).ok, false);
  for (const v of [null, [], 'x', 5, true]) assert.deepEqual(codes(validateManifest(v)), ['manifest.type']);
});
test('identifiers', () => {
  for (const id of ['acme', 'Acme.hello', 'acme.Hello', 'acme.hello.world', '.hello', 'acme.', 'acme..x', 'acme.-x', 'acme.x_y', 'other.hello']) assert.equal(withField('id', id).ok, false, id);
  assert.equal(withField('id', 'acme.my-ext-2').ok, true);
  assert.ok(codes(withField('id', 'other.hello')).includes('manifest.id_publisher'));
  assert.equal(withField('publisher', 'Acme').ok, false);
});
test('reserved publishers are refused', () => {
  const r = validateManifest(goodManifest({ id: 'fst.thing', publisher: 'fst' }));
  assert.ok(codes(r).includes('manifest.publisher_reserved'));
});
test('semantic version', () => {
  for (const v of ['1', '1.0', 'v1.0.0', '1.0.0.0', 'latest', '']) assert.equal(withField('version', v).ok, false, v);
  assert.equal(withField('version', '2.1.0-beta.3+exp').ok, true);
});
test('engines and compatibility', () => {
  assert.equal(validateManifest(goodManifest({ engines: { fst: '^1.0.0' } })).ok, true);
  const inc = validateManifest(goodManifest({ engines: { fst: '^2.0.0' } }));
  assert.ok(codes(inc).includes('manifest.incompatible'));
  assert.equal(validateManifest(goodManifest({ engines: { fst: '^2.0.0' } }), { hostVersion: '2.3.0' }).ok, true);
  assert.ok(codes(withField('engines', { fst: 'nonsense' })).includes('manifest.engine_range'));
  assert.ok(codes(withField('engines', {})).includes('manifest.missing_field'));
  assert.ok(codes(withField('engines', { fst: '^1.0.0', node: '>=1.0.0' })).includes('manifest.unknown_field'));
  assert.equal(FST_API_VERSION, '1.0.0');
});
test('permissions are validated', () => {
  assert.ok(codes(withField('permissions', ['nope.nope'])).includes('permissions.unknown'));
  assert.ok(codes(withField('permissions', ['ui.panel', 'ui.panel'])).includes('permissions.duplicate'));
  assert.ok(codes(withField('permissions', ['network.fetch'])).includes('permissions.unavailable'));
});
test('main must be a safe .js/.mjs file path', () => {
  for (const p of ['../x.js', '/x.js', 'C:\\x.js', 'dir/', 'main.txt', 'manifest.json', 'a\\b.js', 'x.exe']) assert.equal(withField('main', p).ok, false, p);
  assert.equal(withField('main', 'dist/index.mjs').ok, true);
});
test('contributes', () => {
  const ok = (c, over = {}) => validateManifest(goodManifest({ contributes: c, ...over }));
  assert.equal(ok({ themes: [{ id: 'a', css: 'a.css' }] }, { permissions: [] }).ok, true);
  assert.ok(codes(ok({ unknown: [] })).includes('manifest.unknown_field'));
  assert.ok(codes(ok({ commands: {} })).includes('manifest.type'));
  assert.ok(codes(ok({ commands: [{ id: 'a' }, { id: 'a' }] })).includes('manifest.contributes_duplicate'));
  assert.ok(codes(ok({ commands: [{ title: 'x' }] })).includes('manifest.contributes_id'));
  assert.ok(codes(ok({ commands: [{ id: 'a', evil: 1 }] })).includes('manifest.unknown_field'));
  assert.ok(codes(ok({ commands: Array.from({ length: 101 }, (_, i) => ({ id: `c${i}` })) })).includes('manifest.contributes_count'));
  const noMain = goodManifest({ contributes: { commands: [{ id: 'a' }] } }); delete noMain.main;
  assert.ok(codes(validateManifest(noMain)).includes('manifest.needs_main'));
});
test('contribution fields: files, shortcuts, snippets, required fields', () => {
  const ok = (c, perms = []) => validateManifest(goodManifest({ contributes: c, permissions: perms }));
  assert.ok(codes(ok({ themes: [{ id: 'a' }] })).includes('manifest.missing_field'));
  assert.ok(codes(ok({ themes: [{ id: 'a', css: '../x.css' }] })).includes('manifest.file'));
  assert.ok(codes(ok({ themes: [{ id: 'a', css: 'x.txt' }] })).includes('manifest.file'));
  assert.ok(codes(ok({ themes: [{ id: 'a', css: 'x.css', mode: 'blue' }] })).includes('manifest.value'));
  assert.equal(ok({ snippets: [{ id: 's', html: '<p>hi</p>' }] }).ok, true);
  assert.ok(codes(ok({ snippets: [{ id: 's', html: '' }] })).includes('manifest.value'));
  assert.ok(codes(ok({ snippets: [{ id: 's', html: 'x'.repeat(20001) }] })).includes('manifest.value'));
  assert.equal(ok({ templates: [{ id: 't', html: 't.html', css: 't.css' }] }).ok, true);
  assert.ok(codes(ok({ panels: [{ id: 'p', html: 'p.html' }] })).includes('manifest.needs_permission'));
  assert.equal(ok({ panels: [{ id: 'p', html: 'p.html', zone: 'right' }] }, ['ui.panel']).ok, true);
  assert.ok(codes(ok({ panels: [{ id: 'p', html: 'p.html', zone: 'top' }] }, ['ui.panel'])).includes('manifest.value'));
  for (const s of ['H', 'Shift+H', 'Ctrl+hh', 'Ctrl+Alt+Shift+Meta+H', 'Ctrl+', 'ctrl+h']) assert.ok(codes(ok({ commands: [{ id: 'c', shortcut: s }] }, ['ui.command'])).some((c) => c === 'manifest.shortcut'), s);
  for (const s of ['Ctrl+H', 'Ctrl+Alt+H', 'Alt+F5', 'Ctrl+Shift+7']) assert.equal(ok({ commands: [{ id: 'c', shortcut: s }] }, ['ui.command']).ok, true, s);
  assert.ok(codes(ok({ exporters: [{ id: 'e' }] }, ['export.file'])).includes('manifest.needs_permission'));
  assert.equal(ok({ exporters: [{ id: 'e', extension: 'md' }] }, ['export.file', 'editor.read']).ok, true);
});
test('referencedFiles lists every package file the manifest uses', () => {
  const m = goodManifest({ permissions: ['ui.panel', 'ui.command'], contributes: { panels: [{ id: 'p', html: 'ui/p.html' }], themes: [{ id: 't', css: 'a.css' }], snippets: [{ id: 's', html: '<b>x</b>' }], commands: [{ id: 'c' }] } });
  assert.deepEqual(referencedFiles(m).sort(), ['a.css', 'main.js', 'ui/p.html']);
});
test('unknown top-level fields are rejected (including prototype tricks)', () => {
  assert.ok(codes(withField('script', 'x')).includes('manifest.unknown_field'));
  const r = parseManifest('{"__proto__":{"admin":true},"id":"acme.x"}');
  assert.equal(r.ok, false); assert.ok(codes(r).includes('manifest.unknown_field'));
  assert.equal({}.admin, undefined);
});
test('string limits and control characters', () => {
  assert.equal(withField('name', '').ok, false); assert.equal(withField('name', ' x').ok, false);
  assert.equal(withField('name', 'a'.repeat(81)).ok, false); assert.equal(withField('name', 'a\u0000b').ok, false);
  assert.equal(withField('description', 'd'.repeat(501)).ok, false);
});
test('parseManifest handles text, Buffer, BOM and garbage', () => {
  const t = JSON.stringify(goodManifest());
  assert.equal(parseManifest(t).ok, true);
  assert.equal(parseManifest(Buffer.from(t)).ok, true);
  assert.equal(parseManifest('\ufeff' + t).ok, true);
  assert.deepEqual(codes(parseManifest('{not json')), ['manifest.json']);
  assert.deepEqual(codes(parseManifest(Buffer.from([0xff, 0xfe, 0x41]))), ['manifest.encoding']);
  assert.deepEqual(codes(parseManifest('x'.repeat(100), { maxBytes: 10 })), ['manifest.too_large']);
  assert.deepEqual(codes(parseManifest(123)), ['manifest.type']);
});
test('permissions without main produce a warning, not an error', () => {
  const m = goodManifest(); delete m.main; delete m.contributes;
  const r = validateManifest(m);
  assert.equal(r.ok, true); assert.equal(r.warnings[0].code, 'manifest.permissions_without_main');
});
test('all example manifests in docs/omg/examples behave as their names say', () => {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../docs/omg/examples');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  assert.ok(files.length >= 5);
  for (const f of files) {
    const r = parseManifest(fs.readFileSync(path.join(dir, f)));
    const shouldPass = f.startsWith('valid-');
    assert.equal(r.ok, shouldPass, `${f}: ${JSON.stringify(r.errors)}`);
    if (!shouldPass) assert.ok(f.startsWith('invalid-'), f);
  }
});
