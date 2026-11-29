// Regression tests for the project-folder escape (symlinks, junctions, traversal, races) and for writes through links.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { checkRelPath, resolveInside, readFileInside, listInside, writeFileInside, containedPath, SafeFsError } from '../../src/omg/safefs.js';

const mk = () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'omg-safefs-'));
  const root = path.join(base, 'project'); const secret = path.join(base, 'secret');
  fs.mkdirSync(path.join(root, 'sub'), { recursive: true }); fs.mkdirSync(secret);
  fs.writeFileSync(path.join(root, 'ok.txt'), 'hello'); fs.writeFileSync(path.join(root, 'sub', 'a.txt'), 'A');
  fs.writeFileSync(path.join(secret, 'passwd.txt'), 'TOP-SECRET');
  return { base, root, secret };
};
let canLink = true;
try { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'omg-lk-')); fs.writeFileSync(path.join(d, 'f'), ''); fs.symlinkSync(path.join(d, 'f'), path.join(d, 'l')); fs.rmSync(d, { recursive: true }); } catch { canLink = false; }
const needLink = canLink ? {} : { skip: 'SKIPPED: this system does not allow creating symbolic links (Windows needs Developer Mode or admin). The attack tests below did NOT run here.' };
const code = (fn) => { try { fn(); } catch (e) { assert.ok(e instanceof SafeFsError, `unexpected error type: ${e && e.message}`); return e.code; } return 'NO_ERROR'; };

test('relative path validation', () => {
  for (const [p, c] of [['../x', 'path.traversal'], ['a/../../x', 'path.traversal'], ['a/./b', 'path.traversal'], ['/etc/passwd', 'path.absolute'], ['C:/x', 'path.absolute'], ['c:x', 'path.absolute'], ['a\\b', 'path.backslash'],
    ['a\u0000b', 'path.control'], ['file.txt:stream', 'path.illegal'], ['a//b', 'path.empty_segment'], ['con', 'path.reserved'], ['x/NUL.txt', 'path.reserved'], ['a.', 'path.trailing'], ['a'.repeat(300), 'path.too_long'], [5, 'path.type']]) {
    assert.equal(code(() => checkRelPath(p)), c, String(p).slice(0, 20));
  }
  assert.deepEqual(checkRelPath(''), []); assert.deepEqual(checkRelPath('.'), []); assert.deepEqual(checkRelPath('a/b.txt'), ['a', 'b.txt']);
});

test('normal reads and listing work', () => {
  const { root } = mk();
  assert.equal(readFileInside(root, 'ok.txt').toString(), 'hello');
  assert.equal(readFileInside(root, 'sub/a.txt').toString(), 'A');
  assert.deepEqual(listInside(root, ''), [{ name: 'ok.txt', dir: false }, { name: 'sub', dir: true }]);
  assert.deepEqual(listInside(root, 'sub'), [{ name: 'a.txt', dir: false }]);
});

test('missing, wrong kind, too large', () => {
  const { root } = mk();
  assert.equal(code(() => readFileInside(root, 'nope.txt')), 'path.missing');
  assert.equal(code(() => readFileInside(root, 'sub')), 'file.type');
  assert.equal(code(() => readFileInside(root, '')), 'file.type');
  assert.equal(code(() => listInside(root, 'ok.txt')), 'dir.type');
  fs.writeFileSync(path.join(root, 'big.txt'), 'x'.repeat(2000));
  assert.equal(code(() => readFileInside(root, 'big.txt', { maxBytes: 1000 })), 'file.size');
  assert.equal(code(() => readFileInside(path.join(root, 'missing-root'), 'ok.txt')), 'root.missing');
});

test('REGRESSION: a directory symlink inside the project cannot be used to read or list outside it', needLink, () => {
  const { root, secret } = mk();
  fs.symlinkSync(secret, path.join(root, 'link'), 'dir');
  assert.equal(code(() => readFileInside(root, 'link/passwd.txt')), 'path.outside');
  assert.equal(code(() => listInside(root, 'link')), 'path.outside');
  assert.ok(!listInside(root, '').some((e) => e.name === 'link'), 'the link is not even listed');
});

test('REGRESSION: a file symlink to an outside file is refused', needLink, () => {
  const { root, secret } = mk();
  fs.symlinkSync(path.join(secret, 'passwd.txt'), path.join(root, 'leak.txt'));
  assert.equal(code(() => readFileInside(root, 'leak.txt')), 'path.outside');
});

test('symlinks that stay inside the project are also refused (links are never followed)', needLink, () => {
  const { root } = mk();
  fs.symlinkSync(path.join(root, 'sub'), path.join(root, 'alias'), 'dir');
  fs.symlinkSync(path.join(root, 'ok.txt'), path.join(root, 'alias.txt'));
  assert.equal(code(() => readFileInside(root, 'alias/a.txt')), 'path.link');
  assert.equal(code(() => readFileInside(root, 'alias.txt')), 'path.link');
});

test('a dangling symlink and a link chain are refused', needLink, () => {
  const { root, base } = mk();
  fs.symlinkSync(path.join(base, 'does-not-exist'), path.join(root, 'dangling'));
  assert.equal(code(() => readFileInside(root, 'dangling')), 'path.missing');
  fs.symlinkSync(path.join(base, 'secret'), path.join(base, 'hop'), 'dir');
  fs.symlinkSync(path.join(base, 'hop'), path.join(root, 'chain'), 'dir');
  assert.equal(code(() => readFileInside(root, 'chain/passwd.txt')), 'path.outside');
});

test('the project folder itself may be opened through a link (only links INSIDE are refused)', needLink, () => {
  const { base, root } = mk();
  const viaLink = path.join(base, 'open-me'); fs.symlinkSync(root, viaLink, 'dir');
  assert.equal(readFileInside(viaLink, 'ok.txt').toString(), 'hello');
  assert.equal(listInside(viaLink, '').length, 2);
});

test('REGRESSION (race): a file swapped for a link after validation is not followed', needLink, () => {
  const { root, secret } = mk();
  const swap = (real) => { fs.rmSync(real); fs.symlinkSync(path.join(secret, 'passwd.txt'), real); };
  const c = code(() => readFileInside(root, 'ok.txt', { hook: swap }));
  assert.ok(['path.link', 'file.open', 'file.changed', 'path.outside'].includes(c), `swap must be detected, got ${c}`);
});

test('REGRESSION (race): a file replaced by a different file after validation is detected', () => {
  const { root } = mk();
  const swap = (real) => { fs.rmSync(real); fs.writeFileSync(real, 'EVIL-CONTENT-OF-DIFFERENT-SIZE'); };
  assert.equal(code(() => readFileInside(root, 'ok.txt', { hook: swap })), 'file.changed');
});

test('REGRESSION (race): a folder swapped for a link to the outside after validation is not followed', needLink, () => {
  const { root, secret } = mk();
  fs.writeFileSync(path.join(secret, 'a.txt'), 'OUTSIDE');
  const swap = () => { fs.renameSync(path.join(root, 'sub'), path.join(root, 'sub-moved')); fs.symlinkSync(secret, path.join(root, 'sub'), 'dir'); };
  const c = code(() => readFileInside(root, 'sub/a.txt', { hook: swap }));
  assert.notEqual(c, 'NO_ERROR', 'must not return the outside file');
});

test('a FIFO in place of a file is refused without hanging', { skip: process.platform === 'win32' ? 'not applicable on Windows' : false }, () => {
  const { root } = mk();
  try { execFileSync('mkfifo', [path.join(root, 'pipe')]); } catch { return; }
  assert.equal(code(() => readFileInside(root, 'pipe')), 'file.type');
  assert.ok(!listInside(root, '').some((e) => e.name === 'pipe'));
});

test('WINDOWS ONLY: a junction inside the project cannot be used to escape', { skip: process.platform === 'win32' ? false : 'SKIPPED: junctions exist only on Windows. This test has NOT been run; it must be run on a real Windows PC (docs/omg/windows-testing.md).' }, () => {
  const { root, secret } = mk();
  fs.symlinkSync(secret, path.join(root, 'junc'), 'junction');
  assert.ok(['path.outside', 'path.link'].includes(code(() => readFileInside(root, 'junc/passwd.txt'))));
  assert.ok(!listInside(root, '').some((e) => e.name === 'junc'));
  assert.ok(['path.outside', 'path.link'].includes(code(() => listInside(root, 'junc'))));
});

test('writes: new files, nested folders, no overwrite by default', () => {
  const { base } = mk(); const out = path.join(base, 'out'); fs.mkdirSync(out);
  writeFileInside(out, 'a.txt', 'one'); writeFileInside(out, 'deep/er/b.txt', 'two');
  assert.equal(fs.readFileSync(path.join(out, 'deep/er/b.txt'), 'utf8'), 'two');
  assert.equal(code(() => writeFileInside(out, 'a.txt', 'x')), 'export.exists');
  writeFileInside(out, 'a.txt', 'three', { overwrite: true });
  assert.equal(fs.readFileSync(path.join(out, 'a.txt'), 'utf8'), 'three');
  assert.equal(code(() => writeFileInside(out, '../escape.txt', 'x')), 'path.traversal');
});

test('REGRESSION: export cannot write through a file link, a dangling link, or a folder link', needLink, () => {
  const { base, secret } = mk(); const out = path.join(base, 'out'); fs.mkdirSync(out);
  const target = path.join(secret, 'passwd.txt');
  fs.symlinkSync(target, path.join(out, 'page.html'));
  fs.symlinkSync(path.join(secret, 'new-file.txt'), path.join(out, 'dangling.txt'));
  fs.symlinkSync(secret, path.join(out, 'folder'), 'dir');
  for (const overwrite of [false, true]) {
    assert.ok(['path.link', 'export.exists'].includes(code(() => writeFileInside(out, 'page.html', 'PWNED', { overwrite }))));
    assert.ok(['path.link', 'export.exists'].includes(code(() => writeFileInside(out, 'dangling.txt', 'PWNED', { overwrite }))));
    assert.equal(code(() => writeFileInside(out, 'folder/x.txt', 'PWNED', { overwrite })), 'path.link');
  }
  assert.equal(fs.readFileSync(target, 'utf8'), 'TOP-SECRET');
  assert.ok(!fs.existsSync(path.join(secret, 'new-file.txt')));
  assert.ok(!fs.existsSync(path.join(secret, 'x.txt')));
});

test('REGRESSION (race): destination swapped for a link between check and write is not followed', needLink, () => {
  const { base, secret } = mk(); const out = path.join(base, 'out'); fs.mkdirSync(out);
  fs.writeFileSync(path.join(out, 'f.txt'), 'old');
  const target = path.join(secret, 'passwd.txt');
  const swap = (dest) => { fs.rmSync(dest); fs.symlinkSync(target, dest); };
  const c = code(() => writeFileInside(out, 'f.txt', 'PWNED', { overwrite: true, hook: swap }));
  if (process.platform !== 'win32') assert.equal(c, 'path.link');
  assert.equal(fs.readFileSync(target, 'utf8'), 'TOP-SECRET');
});

test('REGRESSION (app Files panel and preview server): containedPath refuses escapes but keeps working for normal use', needLink, () => {
  const { base, root, secret } = mk();
  fs.symlinkSync(secret, path.join(root, 'link'), 'dir');
  fs.symlinkSync(path.join(secret, 'passwd.txt'), path.join(root, 'leak.txt'));
  fs.symlinkSync(path.join(base, 'nowhere'), path.join(root, 'dangling'));
  fs.symlinkSync(path.join(root, 'sub'), path.join(root, 'inner-link'), 'dir');
  assert.equal(containedPath(root, 'ok.txt'), path.join(root, 'ok.txt'));
  assert.equal(containedPath(root, 'new/folder/file.txt'), path.join(root, 'new/folder/file.txt'), 'not-yet-existing paths are fine');
  assert.equal(containedPath(root, 'inner-link/a.txt'), path.join(root, 'inner-link/a.txt'), 'a link that stays inside keeps working (existing projects)');
  for (const bad of ['link', 'link/passwd.txt', 'link/new.txt', 'leak.txt', '../secret/passwd.txt', '../x']) assert.ok(['path.outside', 'path.link'].includes(code(() => containedPath(root, bad))), bad);
  assert.equal(code(() => containedPath(root, 'dangling')), 'path.link');
  assert.equal(code(() => containedPath(root, 'dangling/x.txt')), 'path.link');
  assert.equal(containedPath(root, ''), root);
});

// ---- Windows write race (CI finding): overwrite must never open the destination for writing ----
test('REGRESSION (race, all platforms): overwrite never writes through a link swapped in after the checks; no temp files left', needLink, () => {
  const { base, secret } = mk(); const out = path.join(base, 'out2'); fs.mkdirSync(out);
  fs.writeFileSync(path.join(out, 'f.txt'), 'old');
  const target = path.join(secret, 'passwd.txt');
  const swap = (dest) => { fs.rmSync(dest); fs.symlinkSync(target, dest); };
  code(() => writeFileInside(out, 'f.txt', 'PWNED', { overwrite: true, hook: swap }));
  assert.equal(fs.readFileSync(target, 'utf8'), 'TOP-SECRET', 'the file behind the link must be untouched');
  assert.deepEqual(fs.readdirSync(out).filter((n) => n.startsWith('.omg-tmp-')), [], 'no temporary file is left behind');
});
test('REGRESSION (race): non-overwrite create with a link swapped in is refused, target untouched', needLink, () => {
  const { base, secret } = mk(); const out = path.join(base, 'out3'); fs.mkdirSync(out);
  const target = path.join(secret, 'passwd.txt');
  const c = code(() => writeFileInside(out, 'n.txt', 'PWNED', { overwrite: false, hook: (d) => fs.symlinkSync(target, d) }));
  assert.equal(c, 'export.exists');
  assert.equal(fs.readFileSync(target, 'utf8'), 'TOP-SECRET');
});
test('overwrite: legitimate files are replaced, new files created, nothing else left in the folder', () => {
  const { base } = mk(); const out = path.join(base, 'out4'); fs.mkdirSync(out);
  writeFileInside(out, 'a.txt', 'one');
  writeFileInside(out, 'a.txt', 'two', { overwrite: true });
  writeFileInside(out, 'sub/b.txt', 'new', { overwrite: true });
  assert.equal(fs.readFileSync(path.join(out, 'a.txt'), 'utf8'), 'two');
  assert.equal(fs.readFileSync(path.join(out, 'sub/b.txt'), 'utf8'), 'new');
  assert.deepEqual(fs.readdirSync(out).sort(), ['a.txt', 'sub']);
  assert.equal(code(() => writeFileInside(out, 'a.txt', 'x')), 'export.exists');
});
test('overwrite does not write through a hard link to a file outside the folder', () => {
  const { base, secret } = mk(); const out = path.join(base, 'out5'); fs.mkdirSync(out);
  const target = path.join(secret, 'passwd.txt');
  try { fs.linkSync(target, path.join(out, 'h.txt')); } catch { return; /* hard links unavailable here */ }
  writeFileInside(out, 'h.txt', 'PWNED', { overwrite: true });
  assert.equal(fs.readFileSync(target, 'utf8'), 'TOP-SECRET');
  assert.equal(fs.readFileSync(path.join(out, 'h.txt'), 'utf8'), 'PWNED');
});
