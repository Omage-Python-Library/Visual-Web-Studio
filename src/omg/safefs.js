// Filesystem access that stays inside one authorised folder (the open project, an extension's install folder,
// an export target). Pure Node, no Electron.
//
// Why not path.resolve() + startsWith()? That only compares strings. A symbolic link or Windows junction inside the
// folder (project/link -> C:\Users\me\Documents) passes the string check and then lets reads and writes escape.
// So every path is resolved with realpath (symlinks and junctions followed), the real result must lie inside the real
// root, and, because we do not want to depend on links at all, the path must not contain any link: real === requested.
// File contents are read through an open file descriptor that is re-checked against what was validated, which closes
// the gap in which a file could be swapped for a link between "check" and "use".
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export class SafeFsError extends Error {
  constructor(code, message) { super(message); this.name = 'SafeFsError'; this.code = code; }
}
const fail = (code, message) => { throw new SafeFsError(code, message); };

const WIN = process.platform === 'win32';
const norm = (p) => (WIN ? p.toLowerCase() : p);
const WIN_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;
const C = fs.constants;
const NOFOLLOW = C.O_NOFOLLOW || 0;   // not available on Windows: realpath plus the identity check cover it there
const NONBLOCK = C.O_NONBLOCK || 0;   // so that opening a FIFO that replaced a file cannot hang the app

const isInside = (root, p) => {
  const r = norm(root), q = norm(p);
  return q === r || q.startsWith(r.endsWith(path.sep) ? r : r + path.sep);
};

/** Validate a relative path given by untrusted code. Returns its segments ('' or '.' gives []). */
export function checkRelPath(rel, { maxLength = 240, maxDepth = 32 } = {}) {
  if (rel === undefined || rel === null || rel === '' || rel === '.') return [];
  if (typeof rel !== 'string') fail('path.type', 'The path must be text.');
  if (rel.length > maxLength) fail('path.too_long', 'The path is too long.');
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(rel)) fail('path.control', 'The path contains control characters.');
  if (rel.includes('\\')) fail('path.backslash', 'Use "/" in paths.');
  if (rel.startsWith('/') || /^[A-Za-z]:/.test(rel)) fail('path.absolute', 'Absolute paths are not allowed.');
  if (/[<>:"|?*]/.test(rel)) fail('path.illegal', 'The path contains a character that is not allowed (including ":" which can name hidden NTFS streams).');
  const segs = rel.endsWith('/') ? rel.slice(0, -1).split('/') : rel.split('/');
  if (segs.length > maxDepth) fail('path.too_deep', 'The path is nested too deeply.');
  for (const s of segs) {
    if (s === '' ) fail('path.empty_segment', 'The path has an empty part.');
    if (s === '.' || s === '..') fail('path.traversal', 'The path may not contain "." or "..".');
    if (/[. ]$/.test(s)) fail('path.trailing', 'A path part may not end with a dot or space.');
    if (WIN_RESERVED.test(s)) fail('path.reserved', `"${s.slice(0, 20)}" is a reserved Windows name.`);
  }
  return segs;
}

function realRootOf(root) {
  try { const r = fs.realpathSync.native(root); if (!fs.statSync(r).isDirectory()) fail('root.type', 'The authorised folder is not a folder.'); return r; }
  catch (e) { if (e instanceof SafeFsError) throw e; return fail('root.missing', 'The authorised folder is not available.'); }
}

/**
 * Resolve `rel` inside `root` to a canonical absolute path. Throws SafeFsError when the path leaves the root, does not
 * exist, or passes through any symbolic link or junction.
 */
export function resolveInside(root, rel, opts) {
  const segs = checkRelPath(rel, opts);
  const realRoot = realRootOf(root);
  const candidate = path.join(realRoot, ...segs);
  let real;
  try { real = fs.realpathSync.native(candidate); } catch { return fail('path.missing', 'That path does not exist.'); }
  if (!isInside(realRoot, real)) fail('path.outside', 'That path is outside the allowed folder.');
  if (norm(real) !== norm(candidate)) fail('path.link', 'That path goes through a link (symbolic link or junction), which is not allowed.');
  return { realRoot, real, segs };
}

/**
 * Containment check for the application's own file features (Files panel, preview server) where the target may not exist
 * yet (create, rename). Unlike resolveInside it does not forbid links that stay inside the folder (existing projects may use
 * them); it refuses anything whose real location, or whose nearest existing ancestor's real location, is outside the root,
 * and any dangling link. Returns the absolute path in the caller's terms. This is a check, not a race-free open.
 */
export function containedPath(root, rel) {
  const realRoot = realRootOf(root);
  const top = path.resolve(root);
  const abs = path.resolve(top, rel || '.');
  if (!isInside(top, abs)) fail('path.outside', 'That path is outside the opened folder.');
  let probe = abs;
  for (;;) {
    try {
      if (!isInside(realRoot, fs.realpathSync.native(probe))) fail('path.outside', 'That path leads outside the opened folder (through a link).');
      return abs;
    } catch (e) {
      if (e instanceof SafeFsError) throw e;
      let st = null;
      try { st = fs.lstatSync(probe); } catch { /* does not exist */ }
      if (st && st.isSymbolicLink()) fail('path.link', 'That path is a broken link, which is not allowed.');
      const up = path.dirname(probe);
      if (up === probe) fail('path.outside', 'That path is outside the opened folder.');
      probe = up;
    }
  }
}

const sameFile = (a, b) => a.dev === b.dev && a.ino === b.ino && a.size === b.size;

/** Read a regular file inside `root`. `hook` is a test seam called between validation and opening. */
export function readFileInside(root, rel, { maxBytes = 1024 * 1024, hook } = {}) {
  const { realRoot, real, segs } = resolveInside(root, rel);
  if (!segs.length) fail('file.type', 'That is the folder itself, not a file.');
  const before = fs.lstatSync(real, { bigint: true });
  if (!before.isFile()) fail('file.type', 'Not a regular file.');
  if (before.size > BigInt(maxBytes)) fail('file.size', 'The file is too large.');
  if (hook) hook(real);
  let fd;
  try { fd = fs.openSync(real, C.O_RDONLY | NOFOLLOW | NONBLOCK); }
  catch (e) { return fail(e.code === 'ELOOP' ? 'path.link' : 'file.open', 'The file could not be opened safely.'); }
  try {
    const st = fs.fstatSync(fd, { bigint: true });
    if (!st.isFile() || !sameFile(st, before)) fail('file.changed', 'The file changed while it was being opened.');
    // The folders above it must still lead to the same place, and (Linux) the descriptor must really be inside the root.
    const again = fs.realpathSync.native(path.join(realRoot, ...segs));
    if (norm(again) !== norm(real)) fail('file.changed', 'The path changed while it was being opened.');
    if (process.platform === 'linux') {
      try { if (!isInside(realRoot, fs.readlinkSync(`/proc/self/fd/${fd}`))) fail('path.outside', 'That path is outside the allowed folder.'); } catch (e) { if (e instanceof SafeFsError) throw e; }
    }
    const size = Number(st.size);
    const buf = Buffer.alloc(size);
    let off = 0;
    while (off < size) { const n = fs.readSync(fd, buf, off, size - off, off); if (n <= 0) break; off += n; }
    return buf.subarray(0, off);
  } finally { fs.closeSync(fd); }
}

/** List a folder inside `root` (names and kinds only). Links and junctions are not listed. */
export function listInside(root, rel, { max = 500, hidden = ['.git', 'node_modules'] } = {}) {
  const { real } = resolveInside(root, rel);
  if (!fs.lstatSync(real).isDirectory()) fail('dir.type', 'Not a folder.');
  const out = [];
  for (const d of fs.readdirSync(real, { withFileTypes: true })) {
    if (hidden.includes(d.name) || d.isSymbolicLink()) continue;
    if (!d.isFile() && !d.isDirectory()) continue;
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\\]/.test(d.name)) continue;
    out.push({ name: d.name, dir: d.isDirectory() });
  }
  out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return out.slice(0, max);
}

/** Dry run of writeFileInside: throws if the write would be refused, creates nothing. Lets callers refuse a whole batch first. */
export function checkWriteInside(root, rel, { overwrite = false } = {}) {
  const segs = checkRelPath(rel);
  if (!segs.length) fail('path.empty', 'A file name is required.');
  let cur = realRootOf(root);
  for (let i = 0; i < segs.length; i++) {
    cur = path.join(cur, segs[i]);
    let st = null;
    try { st = fs.lstatSync(cur); } catch { return; } // nothing further exists, so nothing further can be a link
    if (st.isSymbolicLink()) fail('path.link', `"${segs[i]}" is a link, which is not allowed.`);
    if (i < segs.length - 1 && !st.isDirectory()) fail('path.link', `"${segs[i]}" is not a folder.`);
    if (i === segs.length - 1) { if (!overwrite) fail('export.exists', 'The file already exists.'); if (!st.isFile()) fail('file.type', 'The target is not a regular file.'); }
  }
}

/**
 * Write a text file under `root` (a folder the user picked). Creates missing folders one level at a time and refuses to
 * go through or onto links. With overwrite=false an existing entry of any kind (even a dangling link) is refused.
 */
export function writeFileInside(root, rel, content, { overwrite = false, hook } = {}) {
  const segs = checkRelPath(rel);
  if (!segs.length) fail('path.empty', 'A file name is required.');
  const realRoot = realRootOf(root);
  let dir = realRoot;
  for (const s of segs.slice(0, -1)) {
    dir = path.join(dir, s);
    let st = null;
    try { st = fs.lstatSync(dir); } catch { /* not there yet */ }
    if (!st) { fs.mkdirSync(dir); st = fs.lstatSync(dir); }
    if (st.isSymbolicLink() || !st.isDirectory()) fail('path.link', `"${s}" is a link or not a folder.`);
  }
  const real = fs.realpathSync.native(dir);
  if (!isInside(realRoot, real) || norm(real) !== norm(dir)) fail('path.outside', 'That path is outside the chosen folder.');
  const dest = path.join(dir, segs[segs.length - 1]);
  let st = null;
  try { st = fs.lstatSync(dest); } catch { /* new file */ }
  if (st && st.isSymbolicLink()) fail('path.link', 'The target is a link, which is not allowed.');
  if (st && !overwrite) fail('export.exists', 'The file already exists.');
  if (st && !st.isFile()) fail('file.type', 'The target is not a regular file.');
  if (hook) hook(dest);
  const data = Buffer.from(content, 'utf8');
  if (!overwrite) {
    // O_EXCL never opens an existing entry of any kind (file, symlink, dangling link) on any OS, so nothing can be followed.
    let fd;
    try { fd = fs.openSync(dest, C.O_WRONLY | C.O_CREAT | C.O_EXCL, 0o644); }
    catch (e) { return fail(e.code === 'EEXIST' ? 'export.exists' : 'file.open', e.code === 'EEXIST' ? 'The file already exists.' : 'The file could not be written safely.'); }
    try { fs.writeSync(fd, data); } finally { fs.closeSync(fd); }
    return;
  }
  // Overwrite: never open the destination for writing. Truncating "dest" in place would follow a link that was swapped in
  // after the checks above, and Windows has no O_NOFOLLOW to stop that. Instead write a brand-new file (O_EXCL, so it cannot
  // be an existing link) in the verified folder and rename it over the destination. rename replaces the directory entry
  // itself: if dest has become a symlink or junction, the link is replaced and its target is never opened or modified.
  const tmp = path.join(dir, `.omg-tmp-${process.pid}-${crypto.randomBytes(8).toString('hex')}`);
  let fd;
  try { fd = fs.openSync(tmp, C.O_WRONLY | C.O_CREAT | C.O_EXCL, 0o644); }
  catch { return fail('file.open', 'The file could not be written safely.'); }
  let done = false;
  try {
    try { fs.writeSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    // The folder must still be the verified one (a parent swapped for a junction would redirect the temp file and the rename).
    const realDir = fs.realpathSync.native(dir);
    if (!isInside(realRoot, realDir) || norm(realDir) !== norm(dir)) fail('path.outside', 'That path is outside the chosen folder.');
    let now = null;
    try { now = fs.lstatSync(dest); } catch { /* removed meanwhile: just create it */ }
    if (now && now.isSymbolicLink()) fail('path.link', 'The target became a link, which is not allowed.');
    if (now && !now.isFile()) fail('file.type', 'The target is not a regular file.');
    fs.renameSync(tmp, dest);
    done = true;
  } finally {
    if (!done) { try { fs.unlinkSync(tmp); } catch { /* already gone */ } }
  }
}
