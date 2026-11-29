import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inspectPackage } from '../../src/omg/package.js';
import { makeValid, rawZip, unixAttr, manifestEntry, goodManifest, crc32 } from './helpers/makeOmg.js';

const codes = (r) => r.errors.map((e) => e.code);
const M = manifestEntry();
const JS = { name: 'main.js', data: 'export default {};' };
const reject = async (buf, code, opts) => { const r = await inspectPackage(buf, opts); assert.equal(r.ok, false, `expected rejection (${code})`); assert.ok(codes(r).includes(code), `got ${JSON.stringify(r.errors)}`); return r; };

test('valid package is accepted and readable', async () => {
  const r = await inspectPackage(await makeValid({ 'assets/a.css': 'body{}' }));
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.manifest.id, 'acme.hello');
  assert.deepEqual(r.entries.map((e) => e.name).sort(), ['assets/a.css', 'main.js', 'manifest.json']);
  assert.equal(r.readFile('assets/a.css').toString(), 'body{}');
  assert.throws(() => r.readFile('nope'));
  assert.equal(r.stats.fileCount, 3);
});
test('valid package from a file path; non-file paths rejected', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'omg-'));
  const f = path.join(d, 'ok.omg'); fs.writeFileSync(f, await makeValid());
  assert.equal((await inspectPackage(f)).ok, true);
  assert.deepEqual(codes(await inspectPackage(path.join(d, 'missing.omg'))), ['archive.unreadable']);
  assert.deepEqual(codes(await inspectPackage(d)), ['archive.not_file']);
  const link = path.join(d, 'link.omg'); fs.symlinkSync(f, link);
  assert.deepEqual(codes(await inspectPackage(link)), ['archive.not_file']);
  fs.rmSync(d, { recursive: true });
});
test('manifest problems', async () => {
  await reject(await makeValid({}, { manifest: goodManifest({ id: 'BAD' }) }), 'manifest.id');
  await reject(await makeValid({}, { manifest: goodManifest({ engines: { fst: '^9.0.0' } }) }), 'manifest.incompatible');
  await reject(await makeValid({}, { raw: '{oops' }), 'manifest.json');
  await reject(await makeValid({}, { manifest: goodManifest({ main: 'missing.js' }) }), 'package.main_missing');
  await reject(rawZip([JS]), 'package.no_manifest');
  await reject(rawZip([{ name: 'sub/manifest.json', data: '{}' }, JS]), 'package.no_manifest');
  await reject(rawZip([{ name: 'Manifest.json', data: JSON.stringify(goodManifest()) }, JS]), 'package.no_manifest');
  await reject(rawZip([{ ...M, data: 'x'.repeat(70 * 1024) }, JS]), 'manifest.too_large');
});
test('files referenced by the manifest must exist in the package', async () => {
  const m = goodManifest({ permissions: ['ui.panel'], contributes: { panels: [{ id: 'p', html: 'ui/p.html' }] } });
  await reject(await makeValid({}, { manifest: m }), 'package.file_missing');
  assert.equal((await inspectPackage(await makeValid({ 'ui/p.html': '<p>hi</p>' }, { manifest: m }))).ok, true);
});
test('path traversal, absolute and unsafe names', async () => {
  await reject(rawZip([M, JS, { name: '../evil.js', data: 'x' }]), 'path.traversal');
  await reject(rawZip([M, JS, { name: 'a/../../evil.js', data: 'x' }]), 'path.traversal');
  await reject(rawZip([M, JS, { name: '/abs.js', data: 'x' }]), 'path.absolute');
  await reject(rawZip([M, JS, { name: 'C:/win.js', data: 'x' }]), 'path.drive');
  await reject(rawZip([M, JS, { name: 'a\\b.js', data: 'x' }]), 'path.backslash');
  await reject(rawZip([M, JS, { name: 'run.exe', data: 'x' }]), 'path.blocked_extension');
  await reject(rawZip([M, JS, { name: Buffer.from([0x61, 0xff, 0x2e, 0x6a, 0x73]), data: 'x' }]), 'entry.encoding');
});
test('symlinks and special files', async () => {
  await reject(rawZip([M, JS, { name: 'link.js', data: '../../etc/passwd', attr: unixAttr(0o120777) }]), 'entry.symlink');
  await reject(rawZip([M, JS, { name: 'dev', data: '', attr: unixAttr(0o020666) }]), 'entry.special');
  await reject(rawZip([M, JS, { name: 'win.js', data: 'x', madeBy: 0, attr: 0x400 }]), 'entry.symlink');
  assert.equal((await inspectPackage(rawZip([M, JS, { name: 'ok.txt', data: 'x', attr: unixAttr(0o100644) }]))).ok, true);
});
test('duplicates and conflicts', async () => {
  await reject(rawZip([M, JS, { name: 'a.txt', data: '1' }, { name: 'a.txt', data: '2' }]), 'entry.duplicate');
  await reject(rawZip([M, JS, { name: 'a.txt', data: '1' }, { name: 'A.TXT', data: '2' }]), 'entry.duplicate');
  await reject(rawZip([M, JS, { name: 'manifest.json', data: '{}' }]), 'entry.duplicate');
  await reject(rawZip([M, JS, { name: 'a', data: '1' }, { name: 'a/b.txt', data: '2' }]), 'entry.file_dir_conflict');
});
test('encrypted and unsupported compression', async () => {
  await reject(rawZip([M, JS, { name: 'e.txt', data: 'x', method: 8, flags: 0x801 }]), 'entry.encrypted');
  await reject(rawZip([M, JS, { name: 'b.txt', data: 'x', method: 12 }]), 'entry.compression');
  // yauzl itself refuses stored entries whose sizes disagree (fail closed):
  await reject(rawZip([M, JS, { name: 's.txt', data: 'x', flags: 0x801 }]), 'archive.malformed');
});
test('size and count limits', async () => {
  await reject(rawZip([M, JS, { name: 'big.txt', data: Buffer.alloc(2000, 1) }]), 'limit.entry_size', { limits: { maxEntryBytes: 1000 } });
  await reject(rawZip([M, JS, { name: 'a.txt', data: Buffer.alloc(900, 1) }, { name: 'b.txt', data: Buffer.alloc(900, 2) }]), 'limit.total_size', { limits: { maxTotalBytes: 1500 } });
  await reject(rawZip([M, JS, ...Array.from({ length: 10 }, (_, i) => ({ name: `f${i}.txt`, data: 'x' }))]), 'limit.entry_count', { limits: { maxEntries: 5 } });
  await reject(await makeValid({ 'x.bin': Buffer.alloc(5000, 7).toString('latin1') }), 'limit.archive_size', { limits: { maxArchiveBytes: 500 } });
});
test('zip bombs: ratio, lying headers, overlap', async () => {
  const bomb = Buffer.alloc(2 * 1024 * 1024, 0);
  await reject(rawZip([M, JS, { name: 'bomb.txt', data: bomb, method: 8 }]), 'limit.ratio');
  await reject(rawZip([M, JS, { name: 'z.txt', data: 'abc', method: 8, usize: 100, csize: 0 }]), 'limit.ratio');
  await reject(rawZip([M, JS, { name: 'z.txt', data: 'abc', usize: 100, csize: 0 }]), 'archive.malformed');
  // Header declares 10 bytes but the stream inflates to far more.
  const big = Buffer.alloc(100000, 0x41);
  const r = await inspectPackage(rawZip([M, JS, { name: 'liar.txt', data: big, method: 8, usize: 10 }]));
  assert.equal(r.ok, false); assert.ok(codes(r).some((c) => ['archive.corrupt', 'limit.entry_size', 'archive.malformed'].includes(c)), JSON.stringify(r.errors));
  // Two entries pointing at the same local data.
  await reject(rawZip([M, JS, { name: 'a.txt', data: 'hello' }, { name: 'b.txt', data: 'hello', offsetOverride: 0 }]), 'entry.overlap');
});
test('corruption', async () => {
  const good = await makeValid();
  await reject(Buffer.from('this is not a zip file at all, just text'), 'archive.malformed');
  await reject(Buffer.alloc(5), 'archive.malformed');
  await reject(good.subarray(0, good.length - 30), 'archive.malformed');
  await reject(rawZip([M, JS, { name: 'c.txt', data: 'hello', crc: 0xdeadbeef }]), 'archive.crc');
  const stored = rawZip([M, JS]); const i = stored.indexOf('export default'); assert.ok(i > 0); stored[i + 2] ^= 0xff;
  await reject(stored, 'archive.crc');
  for (let n = 0; n < 40; n++) { // random damage must never throw
    const b = Buffer.from(good); for (let k = 0; k < 5; k++) b[Math.floor(Math.random() * b.length)] ^= 1 + Math.floor(Math.random() * 255);
    const r = await inspectPackage(b); assert.equal(typeof r.ok, 'boolean');
  }
});
test('directory entries are allowed; directory with data is not', async () => {
  const d = { name: 'assets/', data: '', attr: unixAttr(0o040755) };
  assert.equal((await inspectPackage(rawZip([M, JS, d]))).ok, true);
  await reject(rawZip([M, JS, { name: 'assets/', data: 'x' }]), 'entry.dir_data');
});
test('invalid limit options are programmer errors', async () => {
  await assert.rejects(() => inspectPackage(Buffer.alloc(30), { limits: { maxEntries: 1e9 } }), RangeError);
  await assert.rejects(() => inspectPackage(Buffer.alloc(30), { limits: { bogus: 1 } }), RangeError);
  await assert.rejects(() => inspectPackage(42), TypeError);
});
test('crc helper sanity', () => assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926));
