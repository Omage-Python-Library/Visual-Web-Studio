import test from 'node:test';
import assert from 'node:assert/strict';
import { validateEntryPath, validateManifestFilePath } from '../../src/omg/paths.js';

const bad = (n, code) => { const r = validateEntryPath(n); assert.equal(r.ok, false, n); assert.equal(r.code, code, n); };

test('accepts normal paths', () => {
  for (const n of ['manifest.json', 'src/main.js', 'a/b/c.css', 'assets/', 'x-y_z.1.txt']) assert.ok(validateEntryPath(n).ok, n);
  assert.equal(validateEntryPath('assets/').isDir, true);
});
test('rejects traversal and absolute paths', () => {
  bad('../evil.js', 'path.traversal'); bad('a/../../evil', 'path.traversal'); bad('a/./b', 'path.traversal'); bad('..', 'path.traversal');
  bad('/etc/passwd', 'path.absolute'); bad('C:/Windows/x', 'path.drive'); bad('c:evil', 'path.drive');
  bad('a\\..\\b', 'path.backslash'); bad('\\\\server\\share', 'path.backslash');
});
test('rejects unsafe names', () => {
  bad('', 'path.empty'); bad('a//b', 'path.empty_segment'); bad('a\u0000b', 'path.control_char'); bad('a\nb', 'path.control_char');
  bad('con', 'path.reserved_name'); bad('dir/NUL.txt', 'path.reserved_name'); bad('file.', 'path.trailing_dot_space'); bad('file ', 'path.trailing_dot_space');
  bad('ab:c', 'path.illegal_char'); bad('a*b', 'path.illegal_char');
  bad('tool.exe', 'path.blocked_extension'); bad('x/run.PS1', 'path.blocked_extension'); bad('lib.node', 'path.blocked_extension');
  bad('a/'.repeat(20) + 'f', 'path.too_deep'); bad('a'.repeat(300), 'path.too_long'); bad('a'.repeat(101), 'path.segment_too_long');
});
test('duplicate key is case- and unicode-normalised', () => {
  assert.equal(validateEntryPath('A.JS').key, validateEntryPath('a.js').key);
  assert.equal(validateEntryPath('caf\u00e9.js').key, validateEntryPath('cafe\u0301.js').key);
});
test('manifest file paths must be files', () => {
  assert.ok(validateManifestFilePath('main.js').ok);
  assert.equal(validateManifestFilePath('dir/').code, 'path.is_dir');
  assert.equal(validateManifestFilePath('../x.js').code, 'path.traversal');
});

test('AUDIT D: Windows-dangerous and executable file types are blocked in packages, in any case', () => {
  for (const ext of ['exe', 'dll', 'bat', 'cmd', 'ps1', 'vbs', 'lnk', 'reg', 'hta', 'wsf', 'msi', 'scr', 'cpl', 'url', 'jar', 'sh', 'node', 'appx', 'msix', 'dmg', 'pkg']) {
    bad(`tools/run.${ext}`, 'path.blocked_extension'); bad(`tools/RUN.${ext.toUpperCase()}`, 'path.blocked_extension');
  }
  for (const n of ['a.exe.', 'a.exe ', 'a.exe:stream', 'a.exe::$DATA']) assert.equal(validateEntryPath(n).ok, false, n);
});
