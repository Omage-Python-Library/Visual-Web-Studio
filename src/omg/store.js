// Persistent, application-wide extension store. Lives under <userData>/omg, completely separate from
// website projects. Handles install / upgrade / uninstall, enable state, approved permissions,
// per-extension storage, crash-loop detection (Safe Mode) and recovery from damaged metadata.
//
// All file writes of the OMG system are in this module. Every path is built from a validated extension id
// and validated archive entry names, and checked to stay inside the store root.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { inspectPackage } from './package.js';
import { validateManifest, parseManifest, ID_PATTERN, FST_API_VERSION, MANIFEST_FILE } from './manifest.js';
import { PERMISSIONS } from './permissions.js';
import { compareVersions, isValidVersion } from './semver.js';
import { validateEntryPath } from './paths.js';
import { readFileInside, writeFileInside, checkWriteInside, SafeFsError } from './safefs.js';

const SCHEMA = 1;
const MAX_ERRORS = 20;
const STORAGE_MAX_BYTES = 256 * 1024;
const KEY_RE = /^[A-Za-z0-9._:-]{1,64}$/;
const TOKEN_TTL = 10 * 60 * 1000;
const MAX_PENDING = 5;
const CRASH_LIMIT = 2;

const rid = () => crypto.randomBytes(6).toString('hex');
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fail = (code, message) => ({ ok: false, error: { code, message } });

function rmrf(p) { try { fs.rmSync(p, { recursive: true, force: true }); } catch { /* best effort */ } }

function writeFileAtomic(file, text) {
  const tmp = `${file}.${rid()}.tmp`;
  const fd = fs.openSync(tmp, 'w');
  try { fs.writeSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
}

export class OmgStore {
  constructor({ rootDir, hostVersion = FST_API_VERSION, now = () => Date.now(), log = () => {} }) {
    if (!rootDir || !path.isAbsolute(rootDir)) throw new TypeError('rootDir must be an absolute path');
    this.root = rootDir;
    this.hostVersion = hostVersion;
    this.now = now;
    this.log = log;
    this.extDir = path.join(rootDir, 'extensions');
    this.dataDir = path.join(rootDir, 'data');
    this.stageDir = path.join(rootDir, '.staging');
    this.trashDir = path.join(rootDir, '.trash');
    this.file = path.join(rootDir, 'registry.json');
    this.reg = { schema: SCHEMA, order: [], extensions: {}, settings: { activeTheme: null }, boot: { pending: 0, safeModeNext: false } };
    this.manifests = new Map();
    this.pending = new Map();
    this.recovery = [];      // human-readable notes about anything repaired at startup
    this.safeMode = { on: false, reason: null };
  }

  // ---------- loading and recovery ----------

  load() {
    for (const d of [this.root, this.extDir, this.dataDir]) fs.mkdirSync(d, { recursive: true });
    rmrf(this.stageDir); // half-written installs from an interrupted run
    const loaded = this.#readRegistry();
    if (loaded) this.reg = loaded;
    this.#restoreFromTrash();
    this.#rescanOrphans();
    this.#healthCheck();
    rmrf(this.trashDir);
    this.#save();
    return this;
  }

  #readRegistry() {
    for (const f of [this.file, `${this.file}.bak`]) {
      let text;
      try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
      try {
        const reg = this.#sanitizeRegistry(JSON.parse(text));
        if (f !== this.file) this.recovery.push('The extension list was damaged and was restored from its backup copy.');
        return reg;
      } catch { /* try next */ }
    }
    if (fs.existsSync(this.file)) {
      try { fs.renameSync(this.file, `${this.file}.corrupt-${this.now()}`); } catch { /* ignore */ }
      this.recovery.push('The extension list was damaged. Installed extensions were found again but are switched off until you enable them.');
    }
    return null;
  }

  #sanitizeRegistry(raw) {
    if (!isObj(raw) || raw.schema !== SCHEMA || !isObj(raw.extensions)) throw new Error('bad registry');
    const out = { schema: SCHEMA, order: [], extensions: {}, settings: { activeTheme: null }, boot: { pending: 0, safeModeNext: false } };
    for (const [id, r] of Object.entries(raw.extensions)) {
      if (!ID_PATTERN.test(id) || !isObj(r) || r.id !== id || !isValidVersion(r.version)) continue;
      const requested = (Array.isArray(r.requested) ? r.requested : []).filter((p) => typeof p === 'string' && Object.hasOwn(PERMISSIONS, p));
      const granted = (Array.isArray(r.granted) ? r.granted : []).filter((p) => requested.includes(p) && PERMISSIONS[p].available);
      out.extensions[id] = {
        id, version: r.version, name: String(r.name || id).slice(0, 80), publisher: String(r.publisher || '').slice(0, 40), description: String(r.description || '').slice(0, 500),
        enabled: r.enabled === true, granted: [...new Set(granted)], requested: [...new Set(requested)],
        installedAt: Number(r.installedAt) || 0, updatedAt: Number(r.updatedAt) || 0,
        status: ['ok', 'blocked'].includes(r.status) ? r.status : 'ok', statusDetail: typeof r.statusDetail === 'string' ? r.statusDetail.slice(0, 300) : '',
        errors: (Array.isArray(r.errors) ? r.errors : []).filter((e) => isObj(e) && typeof e.message === 'string').slice(-MAX_ERRORS).map((e) => ({ t: Number(e.t) || 0, message: e.message.slice(0, 300) })),
      };
    }
    out.order = (Array.isArray(raw.order) ? raw.order : []).filter((id, i, a) => out.extensions[id] && a.indexOf(id) === i);
    for (const id of Object.keys(out.extensions)) if (!out.order.includes(id)) out.order.push(id);
    if (isObj(raw.settings) && (raw.settings.activeTheme === null || typeof raw.settings.activeTheme === 'string')) out.settings.activeTheme = raw.settings.activeTheme;
    if (isObj(raw.boot)) out.boot = { pending: Math.max(0, Math.min(10, Number(raw.boot.pending) || 0)), safeModeNext: raw.boot.safeModeNext === true };
    return out;
  }

  #restoreFromTrash() {
    let names = [];
    try { names = fs.readdirSync(this.trashDir); } catch { return; }
    for (const n of names) {
      const id = n.replace(/-[0-9a-f]{12}$/, '');
      if (this.reg.extensions[id] && !fs.existsSync(path.join(this.extDir, id))) {
        try { fs.renameSync(path.join(this.trashDir, n), path.join(this.extDir, id)); this.recovery.push(`Finished or undid an interrupted update of "${id}".`); } catch { /* ignore */ }
      }
    }
  }

  #rescanOrphans() {
    let names = [];
    try { names = fs.readdirSync(this.extDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { return; }
    for (const id of names) {
      if (this.reg.extensions[id] || !ID_PATTERN.test(id)) continue;
      const m = this.#readDiskManifest(id);
      if (!m || m.manifest.id !== id) continue;
      this.reg.extensions[id] = this.#newRecord(m.manifest, [], false);
      this.reg.order.push(id);
      this.recovery.push(`Found "${id}" on disk and listed it again. It is switched off and has no permissions until you enable it.`);
    }
  }

  #readDiskManifest(id) {
    try {
      const file = path.join(this.extDir, id, MANIFEST_FILE);
      if (fs.lstatSync(file).isSymbolicLink()) return null;
      const r = parseManifest(fs.readFileSync(file), { hostVersion: this.hostVersion });
      if (r.ok) return { manifest: r.manifest, compatible: true };
      const incompatibleOnly = r.errors.every((e) => e.code === 'manifest.incompatible');
      if (!incompatibleOnly) return { error: r.errors[0] };
      return { manifest: JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')), compatible: false };
    } catch { return null; }
  }

  #healthCheck() {
    this.manifests.clear();
    for (const id of this.reg.order) {
      const rec = this.reg.extensions[id];
      const d = this.#readDiskManifest(id);
      if (!d) { rec.status = 'error'; rec.statusDetail = 'Its files are missing or damaged. Install it again.'; continue; }
      if (d.error) { rec.status = 'error'; rec.statusDetail = `Its manifest is no longer valid: ${d.error.message}`; continue; }
      if (d.manifest.version !== rec.version) { rec.status = 'error'; rec.statusDetail = 'Its files do not match the recorded version. Install it again.'; continue; }
      this.manifests.set(id, d.manifest);
      if (!d.compatible) { rec.status = 'incompatible'; rec.statusDetail = `Needs fst ${d.manifest.engines.fst}; this app provides ${this.hostVersion}.`; }
      else if (rec.status === 'incompatible' || rec.status === 'error') { rec.status = 'ok'; rec.statusDetail = ''; }
    }
  }

  #save() {
    const text = JSON.stringify(this.reg, null, 1);
    try { if (fs.existsSync(this.file)) fs.copyFileSync(this.file, `${this.file}.bak`); } catch { /* ignore */ }
    writeFileAtomic(this.file, text);
  }

  #newRecord(manifest, granted, enabled) {
    const t = this.now();
    return {
      id: manifest.id, version: manifest.version, name: manifest.name, publisher: manifest.publisher, description: manifest.description,
      enabled, granted: [...granted], requested: [...manifest.permissions], installedAt: t, updatedAt: t, status: 'ok', statusDetail: '', errors: [],
    };
  }

  // ---------- boot, Safe Mode ----------

  /** Call once at startup. Returns { safeMode, reason }. */
  beginBoot({ requestedSafe = false } = {}) {
    const anyEnabled = Object.values(this.reg.extensions).some((r) => r.enabled);
    let reason = null;
    if (requestedSafe) reason = 'requested';
    else if (this.reg.boot.safeModeNext) reason = 'menu';
    else if (anyEnabled && this.reg.boot.pending >= CRASH_LIMIT) reason = 'crash-loop';
    this.reg.boot.safeModeNext = false;
    this.safeMode = { on: !!reason, reason };
    if (!reason && anyEnabled) this.reg.boot.pending += 1;
    if (reason === 'crash-loop') this.reg.boot.pending = 0;
    this.#save();
    return this.safeMode;
  }

  markBootOk() { if (this.reg.boot.pending !== 0) { this.reg.boot.pending = 0; this.#save(); } return true; }
  requestSafeModeNext(on = true) { this.reg.boot.safeModeNext = !!on; this.#save(); return true; }

  // ---------- reading ----------

  #public(rec) {
    const m = this.manifests.get(rec.id);
    const active = rec.enabled && rec.status === 'ok' && !this.safeMode.on;
    return {
      id: rec.id, name: rec.name, version: rec.version, publisher: rec.publisher, description: rec.description,
      enabled: rec.enabled, active, status: rec.status, statusDetail: rec.statusDetail, installedAt: rec.installedAt, updatedAt: rec.updatedAt,
      requested: rec.requested.map((n) => ({ name: n, risk: PERMISSIONS[n].risk, description: PERMISSIONS[n].description, granted: rec.granted.includes(n) })),
      granted: [...rec.granted], errors: rec.errors.map((e) => ({ ...e })),
      main: m ? m.main || null : null, contributes: m ? m.contributes || {} : {},
    };
  }

  list() { return this.reg.order.map((id) => this.#public(this.reg.extensions[id])); }
  get(id) { const r = this.reg.extensions[id]; return r ? this.#public(r) : null; }
  has(id) { return Object.hasOwn(this.reg.extensions, id); }
  state() { return { extensions: this.list(), safeMode: { ...this.safeMode }, settings: { ...this.reg.settings }, recovery: [...this.recovery] }; }

  // ---------- install ----------

  async prepareInstall(source) {
    const pkg = await inspectPackage(source, { hostVersion: this.hostVersion });
    if (!pkg.ok) return { ok: false, errors: pkg.errors };
    const m = pkg.manifest;
    const existing = this.reg.extensions[m.id] || null;
    let kind = 'new';
    if (existing) {
      const c = compareVersions(m.version, existing.version);
      if (c < 0) return { ok: false, errors: [{ code: 'install.downgrade', message: `Version ${existing.version} is already installed; it will not be replaced by the older ${m.version}. Uninstall it first to go back.` }] };
      kind = c === 0 ? 'reinstall' : 'upgrade';
    }
    for (const [t, tok] of this.pending) if (this.now() - tok.t > TOKEN_TTL) this.pending.delete(t);
    while (this.pending.size >= MAX_PENDING) this.pending.delete(this.pending.keys().next().value);
    const token = crypto.randomBytes(16).toString('hex');
    this.pending.set(token, { t: this.now(), pkg });
    const before = existing ? existing.granted : [];
    return {
      ok: true, token, kind, warnings: pkg.warnings,
      manifest: { id: m.id, name: m.name, version: m.version, publisher: m.publisher, description: m.description, hasCode: !!m.main, contributes: Object.fromEntries(Object.entries(m.contributes || {}).map(([k, v]) => [k, v.map((x) => x.title || x.id)])) },
      requested: m.permissions.map((n) => ({ name: n, risk: PERMISSIONS[n].risk, description: PERMISSIONS[n].description, previouslyGranted: before.includes(n) })),
      existing: existing ? { version: existing.version, enabled: existing.enabled } : null,
      stats: { files: pkg.stats.fileCount, bytes: pkg.stats.totalBytes, sha256: pkg.stats.sha256 },
    };
  }

  cancelInstall(token) { this.pending.delete(token); return true; }

  confirmInstall(token, { approved = [], enable = false } = {}) {
    const p = this.pending.get(token);
    if (!p) return fail('install.expired', 'This installation request expired. Choose the file again.');
    this.pending.delete(token);
    const m = p.pkg.manifest;
    if (!Array.isArray(approved) || approved.some((a) => typeof a !== 'string' || !m.permissions.includes(a) || !PERMISSIONS[a].available)) return fail('install.permissions', 'The approved permissions do not match what the extension asked for.');
    const existing = this.reg.extensions[m.id] || null;
    const stage = path.join(this.stageDir, `${m.id}-${rid()}`);
    const final = path.join(this.extDir, m.id);
    let trashed = null;
    try {
      this.#extract(p.pkg, stage);
      if (fs.existsSync(final)) {
        fs.mkdirSync(this.trashDir, { recursive: true });
        trashed = path.join(this.trashDir, `${m.id}-${rid()}`);
        fs.renameSync(final, trashed);
      }
      fs.renameSync(stage, final);
      const rec = this.#newRecord(m, [...new Set(approved)], existing ? existing.enabled : !!enable);
      if (existing) { rec.installedAt = existing.installedAt; rec.errors = []; }
      const prev = existing; const prevOrder = [...this.reg.order];
      this.reg.extensions[m.id] = rec;
      if (!this.reg.order.includes(m.id)) this.reg.order.push(m.id);
      try { this.#save(); } catch (e) {
        if (prev) this.reg.extensions[m.id] = prev; else delete this.reg.extensions[m.id];
        this.reg.order = prevOrder;
        rmrf(final);
        if (trashed) fs.renameSync(trashed, final);
        throw e;
      }
      this.manifests.set(m.id, m);
      if (trashed) rmrf(trashed);
      return { ok: true, extension: this.get(m.id), kind: existing ? 'upgrade' : 'new' };
    } catch (e) {
      rmrf(stage);
      return fail('install.failed', `Could not install: ${String(e.message || e).slice(0, 200)}`);
    } finally { rmrf(this.stageDir); }
  }

  #extract(pkg, stage) {
    fs.mkdirSync(stage, { recursive: true });
    for (const e of pkg.entries) {
      const v = validateEntryPath(e.name);
      if (!v.ok) throw new Error('unsafe path');
      const dest = path.resolve(stage, ...e.name.split('/'));
      if (!dest.startsWith(path.resolve(stage) + path.sep)) throw new Error('path escapes the install folder');
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, pkg.readFile(e.name), { flag: 'wx' });
    }
  }

  uninstall(id) {
    const rec = this.reg.extensions[id];
    if (!rec) return fail('ext.unknown', 'That extension is not installed.');
    const prev = JSON.stringify(this.reg);
    delete this.reg.extensions[id];
    this.reg.order = this.reg.order.filter((x) => x !== id);
    if (this.reg.settings.activeTheme && this.reg.settings.activeTheme.startsWith(`${id}.`)) this.reg.settings.activeTheme = null;
    try { this.#save(); } catch (e) { this.reg = JSON.parse(prev); return fail('uninstall.failed', String(e.message || e)); }
    this.manifests.delete(id);
    rmrf(path.join(this.extDir, id));
    rmrf(path.join(this.dataDir, id));
    return { ok: true };
  }

  // ---------- state changes ----------

  #mutate(id, fn) {
    const rec = this.reg.extensions[id];
    if (!rec) return fail('ext.unknown', 'That extension is not installed.');
    const prev = JSON.stringify(rec);
    const r = fn(rec);
    if (r && r.ok === false) return r;
    try { this.#save(); } catch (e) { this.reg.extensions[id] = JSON.parse(prev); return fail('save.failed', String(e.message || e)); }
    return { ok: true, extension: this.get(id) };
  }

  setEnabled(id, enabled) {
    return this.#mutate(id, (rec) => {
      if (enabled && rec.status === 'incompatible') return fail('ext.incompatible', rec.statusDetail);
      if (enabled && rec.status === 'error') return fail('ext.error', rec.statusDetail);
      rec.enabled = !!enabled;
      if (enabled && rec.status === 'blocked') { rec.status = 'ok'; rec.statusDetail = ''; rec.errors = []; }
      return null;
    });
  }

  setGranted(id, granted) {
    return this.#mutate(id, (rec) => {
      if (!Array.isArray(granted) || granted.some((p) => typeof p !== 'string' || !rec.requested.includes(p) || !PERMISSIONS[p].available)) return fail('permissions.invalid', 'Those permissions were not requested by this extension.');
      rec.granted = [...new Set(granted)];
      return null;
    });
  }

  recordError(id, message) {
    return this.#mutate(id, (rec) => { rec.errors.push({ t: this.now(), message: String(message).slice(0, 300) }); rec.errors = rec.errors.slice(-MAX_ERRORS); return null; });
  }

  clearErrors(id) { return this.#mutate(id, (rec) => { rec.errors = []; return null; }); }

  /** Safely stop an extension that misbehaves. It stays installed with its data; the user can enable it again. */
  block(id, reason) {
    return this.#mutate(id, (rec) => {
      rec.enabled = false; rec.status = 'blocked'; rec.statusDetail = String(reason).slice(0, 300);
      rec.errors.push({ t: this.now(), message: `Blocked: ${rec.statusDetail}` }); rec.errors = rec.errors.slice(-MAX_ERRORS);
      return null;
    });
  }

  setSetting(key, value) {
    if (key !== 'activeTheme' || !(value === null || (typeof value === 'string' && value.length <= 140))) return fail('settings.invalid', 'Unknown setting.');
    this.reg.settings.activeTheme = value;
    this.#save();
    return { ok: true };
  }

  // ---------- files and storage ----------

  readFile(id, rel, { maxBytes = 2 * 1024 * 1024 } = {}) {
    if (!this.has(id)) return fail('ext.unknown', 'That extension is not installed.');
    const v = validateEntryPath(String(rel));
    if (!v.ok || v.isDir) return fail('file.path', 'Invalid file path.');
    try { return { ok: true, data: readFileInside(path.resolve(this.extDir, id), rel, { maxBytes }) }; }
    catch (e) {
      if (!(e instanceof SafeFsError)) return fail('file.missing', 'File not found in the extension.');
      if (e.code === 'path.missing') return fail('file.missing', 'File not found in the extension.');
      return fail(e.code === 'file.size' ? 'file.size' : e.code === 'file.type' ? 'file.type' : 'file.path', 'That file cannot be read.');
    }
  }

  #storageFile(id) { return path.join(this.dataDir, id, 'storage.json'); }
  #readStorage(id) {
    try { const o = JSON.parse(fs.readFileSync(this.#storageFile(id), 'utf8')); return isObj(o) ? o : {}; } catch { return {}; }
  }
  #writeStorage(id, obj) {
    const text = JSON.stringify(obj);
    if (Buffer.byteLength(text) > STORAGE_MAX_BYTES) return fail('storage.full', `Extension storage is limited to ${STORAGE_MAX_BYTES / 1024} KB.`);
    fs.mkdirSync(path.join(this.dataDir, id), { recursive: true });
    writeFileAtomic(this.#storageFile(id), text);
    return { ok: true };
  }
  storageGet(id, key) {
    if (!this.has(id) || !KEY_RE.test(String(key))) return fail('storage.key', 'Invalid storage key.');
    const o = this.#readStorage(id);
    return { ok: true, value: Object.hasOwn(o, key) ? o[key] : null };
  }
  storageSet(id, key, value) {
    if (!this.has(id) || !KEY_RE.test(String(key))) return fail('storage.key', 'Invalid storage key.');
    let clean;
    try { clean = JSON.parse(JSON.stringify(value === undefined ? null : value)); } catch { return fail('storage.value', 'Value must be JSON.'); }
    const o = this.#readStorage(id); o[key] = clean;
    return this.#writeStorage(id, o);
  }
  storageRemove(id, key) {
    if (!this.has(id) || !KEY_RE.test(String(key))) return fail('storage.key', 'Invalid storage key.');
    const o = this.#readStorage(id); delete o[key];
    return this.#writeStorage(id, o);
  }
  storageKeys(id) { return this.has(id) ? { ok: true, keys: Object.keys(this.#readStorage(id)) } : fail('ext.unknown', 'That extension is not installed.'); }
  storageClear(id) { if (!this.has(id)) return fail('ext.unknown', 'That extension is not installed.'); rmrf(path.join(this.dataDir, id)); return { ok: true }; }
}

/** Write exporter output into a folder the user picked. Names are validated; existing files are never overwritten unless allowed.
 *  Links (symbolic links, junctions) inside that folder are never followed: the whole batch is checked before anything is written. */
export function writeExportFiles(dir, files, { overwrite = false } = {}) {
  if (!Array.isArray(files) || files.length === 0 || files.length > 20) return fail('export.count', 'An export must contain between 1 and 20 files.');
  const plan = [];
  const seen = new Set();
  for (const f of files) {
    if (!isObj(f) || typeof f.name !== 'string' || typeof f.content !== 'string') return fail('export.shape', 'Each file needs a name and text content.');
    const v = validateEntryPath(f.name);
    if (!v.ok || v.isDir) return fail('export.name', `Unsafe file name "${String(f.name).slice(0, 60)}".`);
    if (seen.has(v.key)) return fail('export.duplicate', 'Two files have the same name.');
    seen.add(v.key);
    if (Buffer.byteLength(f.content) > 5 * 1024 * 1024) return fail('export.size', 'A file is larger than 5 MB.');
    try { checkWriteInside(dir, f.name, { overwrite }); }
    catch (e) {
      if (!(e instanceof SafeFsError)) throw e;
      if (e.code === 'export.exists') return fail('export.exists', `"${f.name}" already exists in that folder.`);
      return fail(e.code.startsWith('path.') ? 'export.link' : 'export.name', `"${f.name}" cannot be written: ${e.message}`);
    }
    plan.push([f.name, f.content]);
  }
  try { for (const [name, content] of plan) writeFileInside(dir, name, content, { overwrite }); }
  catch (e) {
    if (!(e instanceof SafeFsError)) throw e;
    return fail(e.code === 'export.exists' ? 'export.exists' : 'export.link', `Writing stopped: ${e.message}`);
  }
  return { ok: true, written: plan.length };
}
