// Secure reader/validator for .omg packages (ZIP with manifest.json at the root).
// The archive is treated as hostile. The whole central directory is validated before any entry
// data is read, then every entry is streamed through size and CRC checks. Nothing is written to disk
// and no extension code is executed.
import fs from 'node:fs';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { Writable } from 'node:stream';
import yauzl from 'yauzl';
import { resolveLimits } from './limits.js';
import { validateEntryPath } from './paths.js';
import { parseManifest, referencedFiles, MANIFEST_FILE } from './manifest.js';

const S_IFMT = 0o170000, S_IFREG = 0o100000, S_IFDIR = 0o040000;
const FAT_REPARSE = 0x400; // FILE_ATTRIBUTE_REPARSE_POINT (symlinks/junctions on Windows-made zips)

let crcTable;
function crc32(buf, prev = 0) {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(buf, prev);
  if (!crcTable) { crcTable = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; } }
  let c = ~prev >>> 0;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

const fail = (errors, warnings = []) => ({ ok: false, errors, warnings });

function openZip(buf) {
  return new Promise((resolve, reject) => yauzl.fromBuffer(buf, { lazyEntries: true, decodeStrings: false, validateEntrySizes: true, strictFileNames: false }, (e, z) => (e ? reject(e) : resolve(z))));
}

function listEntries(zip, max) {
  return new Promise((resolve, reject) => {
    const out = [];
    zip.on('error', reject);
    zip.on('end', () => resolve(out));
    zip.on('entry', (e) => { out.push(e); if (out.length > max) { resolve(out); return; } zip.readEntry(); });
    zip.readEntry();
  });
}

/** Stream an entry fully, enforcing a byte cap and returning { buffer|null, crc, size }. */
function readEntry(zip, entry, cap, keep) {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (err, stream) => {
      if (err) return reject(err);
      const chunks = []; let size = 0, crc = 0, done = false;
      const stop = (e) => { if (done) return; done = true; stream.destroy(); reject(e); };
      stream.on('error', stop);
      stream.pipe(new Writable({
        write(chunk, _enc, cb) {
          size += chunk.length;
          if (size > cap || size > entry.uncompressedSize) { const e = new Error('entry larger than declared'); e.code = 'size'; stop(e); return cb(); }
          crc = crc32(chunk, crc);
          if (keep) chunks.push(chunk);
          cb();
        },
        final(cb) { if (!done) { done = true; resolve({ buffer: keep ? Buffer.concat(chunks) : null, size, crc }); } cb(); },
      }));
    });
  });
}

/** Check everything knowable from the central directory. Returns { errors, files } */
function checkDirectory(entries, L) {
  const errors = [];
  const err = (code, message, entry) => errors.push(entry ? { code, message, entry } : { code, message });
  const seen = new Map();
  const files = [];
  const dirs = new Set();
  let total = 0;
  for (const e of entries) {
    let name;
    try { name = new TextDecoder('utf-8', { fatal: true }).decode(e.fileName); }
    catch { err('entry.encoding', 'entry name is not valid UTF-8'); continue; }
    const label = name.slice(0, 80);
    const p = validateEntryPath(name, { maxLength: L.maxPathLength, maxDepth: L.maxPathDepth });
    if (!p.ok) { err(p.code, p.message, label); continue; }
    if (e.isEncrypted()) { err('entry.encrypted', 'encrypted entries are not allowed', label); continue; }
    if (e.compressionMethod !== 0 && e.compressionMethod !== 8) { err('entry.compression', `unsupported compression method ${e.compressionMethod}`, label); continue; }
    if (e.generalPurposeBitFlag & 0x40) { err('entry.encrypted', 'strong encryption is not allowed', label); continue; }

    const host = e.versionMadeBy >>> 8;
    const attr = e.externalFileAttributes >>> 0;
    if (host === 3) { // Unix
      const type = (attr >>> 16) & S_IFMT;
      if (type === 0o120000) { err('entry.symlink', 'symbolic links are not allowed', label); continue; }
      if (type !== 0 && type !== S_IFREG && type !== S_IFDIR) { err('entry.special', 'special files are not allowed', label); continue; }
      if (type === S_IFDIR && !p.isDir) { err('entry.type_mismatch', 'directory attribute on a file name', label); continue; }
      if (type === S_IFREG && p.isDir) { err('entry.type_mismatch', 'file attribute on a directory name', label); continue; }
    } else if (attr & FAT_REPARSE) { err('entry.symlink', 'reparse points (links) are not allowed', label); continue; }

    if (seen.has(p.key)) { err('entry.duplicate', 'duplicate entry name (case-insensitive)', label); continue; }
    seen.set(p.key, name);

    if (p.isDir) {
      if (e.uncompressedSize !== 0) err('entry.dir_data', 'directory entry has data', label);
      dirs.add(p.key.slice(0, -1));
      continue;
    }
    if (e.uncompressedSize > L.maxEntryBytes) { err('limit.entry_size', `entry larger than ${L.maxEntryBytes} bytes`, label); continue; }
    if (e.uncompressedSize > 0 && e.compressedSize === 0) { err('limit.ratio', 'entry claims data with no compressed bytes', label); continue; }
    if (e.uncompressedSize > L.ratioMinBytes && e.uncompressedSize / e.compressedSize > L.maxRatio) { err('limit.ratio', 'suspicious compression ratio', label); continue; }
    total += e.uncompressedSize;
    files.push({ entry: e, name, key: p.key });
  }
  // A path cannot be both a file and a directory prefix.
  const prefixes = new Set();
  for (const k of seen.keys()) { const parts = k.replace(/\/$/, '').split('/'); for (let i = 1; i < parts.length; i++) prefixes.add(parts.slice(0, i).join('/')); }
  for (const f of files) if (prefixes.has(f.key)) err('entry.file_dir_conflict', 'name is used as both a file and a directory', f.name.slice(0, 80));
  if (total > L.maxTotalBytes) err('limit.total_size', `total extracted size exceeds ${L.maxTotalBytes} bytes`);
  const compTotal = files.reduce((s, f) => s + f.entry.compressedSize, 0);
  if (total > L.ratioMinBytes && compTotal > 0 && total / compTotal > L.maxRatio) err('limit.ratio', 'suspicious overall compression ratio');

  // Overlapping / shared local data (zip-bomb technique): sort by local header offset.
  const byOff = entries.map((e) => e).sort((a, b) => a.relativeOffsetOfLocalHeader - b.relativeOffsetOfLocalHeader);
  for (let i = 1; i < byOff.length; i++) {
    const a = byOff[i - 1], b = byOff[i];
    if (b.relativeOffsetOfLocalHeader < a.relativeOffsetOfLocalHeader + 30 + a.compressedSize) { err('entry.overlap', 'entries overlap in the archive'); break; }
  }
  return { errors, files };
}

/**
 * Inspect and fully validate a package. `source` is a file path or a Buffer.
 * Never throws for bad input; returns { ok, errors, warnings, manifest?, entries?, stats?, readFile? }.
 * `readFile(name)` returns an already-verified entry's bytes from memory (only valid entries).
 */
export async function inspectPackage(source, options = {}) {
  let L;
  try { L = resolveLimits(options.limits); } catch (e) { throw e; } // programmer error
  let buf;
  if (Buffer.isBuffer(source)) buf = source;
  else if (typeof source === 'string') {
    let st;
    try { st = fs.lstatSync(source); } catch { return fail([{ code: 'archive.unreadable', message: 'cannot read the package file' }]); }
    if (st.isSymbolicLink() || !st.isFile()) return fail([{ code: 'archive.not_file', message: 'package must be a regular file' }]);
    if (st.size > L.maxArchiveBytes) return fail([{ code: 'limit.archive_size', message: `package larger than ${L.maxArchiveBytes} bytes` }]);
    try { buf = fs.readFileSync(source); } catch { return fail([{ code: 'archive.unreadable', message: 'cannot read the package file' }]); }
  } else throw new TypeError('source must be a path or Buffer');
  if (buf.length > L.maxArchiveBytes) return fail([{ code: 'limit.archive_size', message: `package larger than ${L.maxArchiveBytes} bytes` }]);
  if (buf.length < 22) return fail([{ code: 'archive.malformed', message: 'not a ZIP archive' }]);

  let zip;
  try { zip = await openZip(buf); }
  catch (e) { return fail([{ code: 'archive.malformed', message: `malformed archive: ${String(e.message).slice(0, 120)}` }]); }

  try {
    if (zip.entryCount > L.maxEntries) return fail([{ code: 'limit.entry_count', message: `more than ${L.maxEntries} entries` }]);
    let entries;
    try { entries = await listEntries(zip, L.maxEntries); }
    catch (e) { return fail([{ code: 'archive.malformed', message: `malformed archive: ${String(e.message).slice(0, 120)}` }]); }
    if (entries.length > L.maxEntries) return fail([{ code: 'limit.entry_count', message: `more than ${L.maxEntries} entries` }]);
    if (entries.length !== zip.entryCount) return fail([{ code: 'archive.malformed', message: 'entry count does not match the central directory' }]);

    const { errors, files } = checkDirectory(entries, L);
    if (!files.some((f) => f.name === MANIFEST_FILE)) errors.push({ code: 'package.no_manifest', message: 'manifest.json not found at the package root' });
    if (errors.length) return fail(errors);

    // Phase 2: read every entry, verifying size and CRC. Data is kept only for allowed use.
    const data = new Map();
    for (const f of files) {
      let r;
      try { r = await readEntry(zip, f.entry, L.maxEntryBytes, true); }
      catch (e) { return fail([{ code: e.code === 'size' ? 'limit.entry_size' : 'archive.corrupt', message: `cannot read entry: ${String(e.message).slice(0, 100)}`, entry: f.name.slice(0, 80) }]); }
      if (r.size !== f.entry.uncompressedSize) return fail([{ code: 'archive.corrupt', message: 'entry size does not match its header', entry: f.name.slice(0, 80) }]);
      if (r.crc !== (f.entry.crc32 >>> 0)) return fail([{ code: 'archive.crc', message: 'checksum mismatch (corrupted entry)', entry: f.name.slice(0, 80) }]);
      data.set(f.name, r.buffer);
    }

    const mf = files.find((f) => f.name === MANIFEST_FILE);
    if (mf.entry.uncompressedSize > L.maxManifestBytes) return fail([{ code: 'manifest.too_large', message: 'manifest is too large' }]);
    const parsed = parseManifest(data.get(MANIFEST_FILE), { maxBytes: L.maxManifestBytes, hostVersion: options.hostVersion });
    if (!parsed.ok) return fail(parsed.errors, parsed.warnings);
    const warnings = [...parsed.warnings];
    for (const ref of referencedFiles(parsed.manifest)) {
      if (!files.some((f) => f.name === ref)) return fail([{ code: ref === parsed.manifest.main ? 'package.main_missing' : 'package.file_missing', message: `"${ref}" is referenced by the manifest but is not in the package` }], warnings);
    }

    const list = files.map((f) => ({ name: f.name, size: f.entry.uncompressedSize, compressedSize: f.entry.compressedSize }));
    return {
      ok: true, errors: [], warnings, manifest: parsed.manifest, entries: list,
      stats: { sha256: crypto.createHash('sha256').update(buf).digest('hex'), archiveBytes: buf.length, entryCount: entries.length, fileCount: files.length, totalBytes: list.reduce((s, f) => s + f.size, 0) },
      readFile: (name) => { const b = data.get(name); if (!b) throw new Error(`no such file in package: ${name}`); return Buffer.from(b); },
    };
  } finally { try { zip.close(); } catch { /* ignore */ } }
}
