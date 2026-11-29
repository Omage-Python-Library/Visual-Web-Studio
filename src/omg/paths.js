// Validation of paths used inside .omg archives and manifests. Pure string checks, no I/O.
const WIN_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;
const BLOCKED_EXT = new Set(['.exe', '.dll', '.bat', '.cmd', '.com', '.scr', '.msi', '.ps1', '.vbs', '.lnk', '.sh', '.so', '.dylib', '.node', '.app', '.jar', '.reg', '.hta', '.vbe', '.wsf', '.wsh', '.jse', '.msc', '.cpl', '.pif', '.scf', '.url', '.inf', '.gadget', '.appx', '.msix', '.dmg', '.pkg', '.ocx', '.sys', '.drv']);

/**
 * Validate an archive entry path. Directories end with "/".
 * Returns { ok:true, path, isDir, key } or { ok:false, code, message }.
 * `key` is the case-insensitive, NFC-normalised form used for duplicate detection.
 */
export function validateEntryPath(name, { maxLength = 240, maxDepth = 16 } = {}) {
  const bad = (code, message) => ({ ok: false, code, message });
  if (typeof name !== 'string' || name.length === 0) return bad('path.empty', 'empty path');
  if (name.length > maxLength) return bad('path.too_long', 'path is too long');
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) return bad('path.control_char', 'path contains control characters');
  if (name.includes('\\')) return bad('path.backslash', 'path contains a backslash');
  if (name.startsWith('/')) return bad('path.absolute', 'absolute path');
  if (/^[A-Za-z]:/.test(name)) return bad('path.drive', 'path has a drive letter');
  if (name.includes('//')) return bad('path.empty_segment', 'path has an empty segment');
  if (/[<>:"|?*]/.test(name)) return bad('path.illegal_char', 'path contains a character not allowed on Windows');
  const isDir = name.endsWith('/');
  const segs = (isDir ? name.slice(0, -1) : name).split('/');
  if (segs.length > maxDepth) return bad('path.too_deep', 'path is nested too deeply');
  for (const s of segs) {
    if (s === '') return bad('path.empty_segment', 'path has an empty segment');
    if (s === '.' || s === '..') return bad('path.traversal', 'path contains "." or ".." segments');
    if (/[. ]$/.test(s)) return bad('path.trailing_dot_space', 'path segment ends with a dot or space');
    if (WIN_RESERVED.test(s)) return bad('path.reserved_name', `reserved Windows name "${s}"`);
    if (s.length > 100) return bad('path.segment_too_long', 'path segment is too long');
  }
  const base = segs[segs.length - 1];
  const dot = base.lastIndexOf('.');
  if (!isDir && dot > 0 && BLOCKED_EXT.has(base.slice(dot).toLowerCase())) return bad('path.blocked_extension', `files of type "${base.slice(dot)}" are not allowed in packages`);
  return { ok: true, path: name, isDir, key: name.normalize('NFC').toLowerCase() };
}

/** Validate a path stored in a manifest (e.g. `main`): a relative file path, never a directory. */
export function validateManifestFilePath(p) {
  const r = validateEntryPath(p);
  if (!r.ok) return r;
  if (r.isDir) return { ok: false, code: 'path.is_dir', message: 'must be a file, not a directory' };
  return r;
}

export { BLOCKED_EXT };
