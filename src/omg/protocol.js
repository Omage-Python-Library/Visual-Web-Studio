// Message protocol between the application (host) and extension frames. Pure functions: no DOM, no Node.
// Every message from an extension is validated here; the host never trusts a message's shape, size or claimed identity.
export const PROTOCOL_VERSION = 1;
export const LIMITS = Object.freeze({ messageBytes: 1024 * 1024, depth: 8, notifyChars: 200, htmlChars: 200000, cssChars: 200000, valueBytes: 200000, rateMax: 120, rateWindowMs: 1000 });

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const KEY = /^[A-Za-z0-9._:-]{1,64}$/;
export const EVENTS = Object.freeze(['document.changed', 'selection.changed']);

/** True when `v` is JSON-like data (plain objects, arrays, strings, finite numbers, booleans, null) within depth and size limits. */
export function isPlainJson(v, { maxDepth = LIMITS.depth, maxBytes = LIMITS.messageBytes } = {}) {
  let bytes = 0;
  const walk = (x, d) => {
    if (d > maxDepth) return false;
    if (x === undefined) return true; // dropped by JSON, same as absent
    if (x === null || typeof x === 'boolean') { bytes += 4; return bytes <= maxBytes; }
    if (typeof x === 'number') { bytes += 8; return Number.isFinite(x) && bytes <= maxBytes; }
    if (typeof x === 'string') { bytes += x.length; return bytes <= maxBytes; }
    if (Array.isArray(x)) { for (const i of x) if (!walk(i, d + 1)) return false; return true; }
    if (isPlain(x)) {
      for (const k of Object.keys(x)) { if (k === '__proto__' || k === 'constructor' || k === 'prototype') return false; bytes += k.length; if (!walk(x[k], d + 1)) return false; }
      return true;
    }
    return false;
  };
  return walk(v, 0);
}

const str = (v, min, max) => typeof v === 'string' && v.length >= min && v.length <= max;
const only = (p, keys) => isPlain(p) && Object.keys(p).every((k) => keys.includes(k));
const POS = ['inside', 'before', 'after', 'replace'];

// method -> { perm (string | (params) => string | null), check(params) => cleaned params | null }
export const METHODS = Object.freeze({
  'ui.notify': { perm: 'ui.notify', check: (p) => (only(p, ['message', 'level']) && str(p.message, 1, LIMITS.notifyChars) && (p.level === undefined || ['info', 'warn', 'error'].includes(p.level)) ? { message: p.message, level: p.level || 'info' } : null) },
  'commands.register': { perm: 'ui.command', check: (p) => (only(p, ['id']) && typeof p.id === 'string' && ID.test(p.id) ? { id: p.id } : null) },
  'exporters.register': { perm: 'export.file', check: (p) => (only(p, ['id']) && typeof p.id === 'string' && ID.test(p.id) ? { id: p.id } : null) },
  'editor.getDocument': { perm: 'editor.read', check: (p) => (only(p, []) ? {} : null) },
  'editor.getSelection': { perm: 'editor.read', check: (p) => (only(p, []) ? {} : null) },
  'editor.insertHtml': { perm: 'editor.write', check: (p) => (only(p, ['html', 'position']) && str(p.html, 1, LIMITS.htmlChars) && (p.position === undefined || POS.includes(p.position)) ? { html: p.html, position: p.position || 'inside' } : null) },
  'editor.appendCss': { perm: 'editor.write', check: (p) => (only(p, ['css']) && str(p.css, 1, LIMITS.cssChars) ? { css: p.css } : null) },
  'editor.setDocument': { perm: 'editor.write', check: (p) => (only(p, ['html', 'css']) && (p.html === undefined || str(p.html, 0, LIMITS.htmlChars)) && (p.css === undefined || str(p.css, 0, LIMITS.cssChars)) && (p.html !== undefined || p.css !== undefined) ? { html: p.html, css: p.css } : null) },
  'storage.get': { perm: 'storage.local', check: (p) => (only(p, ['key']) && typeof p.key === 'string' && KEY.test(p.key) ? { key: p.key } : null) },
  'storage.set': { perm: 'storage.local', check: (p) => (only(p, ['key', 'value']) && typeof p.key === 'string' && KEY.test(p.key) && isPlainJson(p.value ?? null, { maxBytes: LIMITS.valueBytes }) ? { key: p.key, value: p.value ?? null } : null) },
  'storage.remove': { perm: 'storage.local', check: (p) => (only(p, ['key']) && typeof p.key === 'string' && KEY.test(p.key) ? { key: p.key } : null) },
  'storage.keys': { perm: 'storage.local', check: (p) => (only(p, []) ? {} : null) },
  'storage.clear': { perm: 'storage.local', check: (p) => (only(p, []) ? {} : null) },
  'events.subscribe': { perm: 'editor.read', check: (p) => (only(p, ['name']) && EVENTS.includes(p.name) ? { name: p.name } : null) },
  'events.unsubscribe': { perm: 'editor.read', check: (p) => (only(p, ['name']) && EVENTS.includes(p.name) ? { name: p.name } : null) },
  'project.list': { perm: 'project.read', check: (p) => (only(p, ['path']) && (p.path === undefined || str(p.path, 0, 240)) ? { path: p.path || '' } : null) },
  'project.readText': { perm: 'project.read', check: (p) => (only(p, ['path']) && str(p.path, 1, 240) ? { path: p.path } : null) },
});

/** Validate one raw message coming out of an extension frame. Returns { ok, msg } or { ok:false, code, message }. */
export function validateIncoming(raw) {
  const bad = (code, message) => ({ ok: false, code, message });
  if (!isPlain(raw)) return bad('bad_request', 'Message must be an object.');
  if (!isPlainJson(raw)) return bad('bad_request', 'Message is malformed or too large.');
  switch (raw.type) {
    case 'ready': return only(raw, ['type', 'protocol']) && raw.protocol === PROTOCOL_VERSION ? { ok: true, msg: { type: 'ready' } } : bad('bad_request', 'Unsupported protocol version.');
    case 'res': {
      if (!only(raw, ['type', 'id', 'ok', 'result', 'error']) || !Number.isSafeInteger(raw.id) || raw.id < 1 || typeof raw.ok !== 'boolean') return bad('bad_request', 'Malformed response.');
      if (!raw.ok && !(isPlain(raw.error) && typeof raw.error.message === 'string')) return bad('bad_request', 'Malformed error response.');
      return { ok: true, msg: { type: 'res', id: raw.id, ok: raw.ok, result: raw.result ?? null, error: raw.ok ? null : { code: String(raw.error.code || 'failed').slice(0, 40), message: raw.error.message.slice(0, 300) } } };
    }
    case 'req': {
      if (!only(raw, ['type', 'id', 'method', 'params']) || !Number.isSafeInteger(raw.id) || raw.id < 1) return bad('bad_request', 'Malformed request.');
      if (typeof raw.method !== 'string' || !Object.hasOwn(METHODS, raw.method)) return bad('unknown_method', `Unknown method "${String(raw.method).slice(0, 40)}".`);
      const params = METHODS[raw.method].check(raw.params === undefined ? {} : raw.params);
      if (!params) return bad('bad_request', `Invalid parameters for ${raw.method}.`);
      return { ok: true, msg: { type: 'req', id: raw.id, method: raw.method, params, perm: METHODS[raw.method].perm } };
    }
    default: return bad('bad_request', 'Unknown message type.');
  }
}

/** Validate what an exporter returned: { files:[{name, content}] }. */
export function validateExportResult(r) {
  if (!isPlain(r) || !Array.isArray(r.files) || r.files.length < 1 || r.files.length > 20) return null;
  const files = [];
  for (const f of r.files) {
    if (!only(f, ['name', 'content']) || !str(f.name, 1, 240) || typeof f.content !== 'string' || f.content.length > 5 * 1024 * 1024) return null;
    files.push({ name: f.name, content: f.content });
  }
  return { files };
}

/** Fixed-window rate limiter so a noisy extension cannot flood the host. */
export class RateLimiter {
  constructor({ max = LIMITS.rateMax, windowMs = LIMITS.rateWindowMs, now = () => Date.now() } = {}) { Object.assign(this, { max, windowMs, now, start: 0, count: 0 }); }
  allow() {
    const t = this.now();
    if (t - this.start >= this.windowMs) { this.start = t; this.count = 0; }
    return ++this.count <= this.max;
  }
}

/** Content checks for text an extension wants to put into the user's page. Returns an error message or null. */
export { unsafeHtmlReason, unsafeCssReason } from './contentPolicy.js';
