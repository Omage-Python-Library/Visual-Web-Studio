// OMG manifest parser and validator. Data only: `main` is checked as a path and is never loaded or run.
import { isValidVersion, isValidRange, satisfies } from './semver.js';
import { validatePermissions } from './permissions.js';
import { validateManifestFilePath } from './paths.js';

export const MANIFEST_FILE = 'manifest.json';
/** Package-relative files a (valid) manifest refers to; the package reader checks they exist. */
export function referencedFiles(manifest) {
  const out = new Set();
  if (manifest.main) out.add(manifest.main);
  for (const [k, list] of Object.entries(manifest.contributes || {})) {
    for (const it of list) for (const ff of ['html', 'css']) if (typeof it[ff] === 'string' && !(k === 'snippets' && ff === 'html')) out.add(it[ff]);
  }
  return [...out];
}

export const FST_API_VERSION = '1.0.0'; // OMG API version this build understands (Phase 0)

const SEGMENT = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
export const ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?\.[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
export const RESERVED_PUBLISHERS = Object.freeze(['fst', 'omg', 'vws', 'visualwebstudio', 'system', 'core', 'builtin']);
const TOP_KEYS = ['id', 'name', 'description', 'version', 'publisher', 'engines', 'permissions', 'main', 'contributes'];
const REQUIRED = ['id', 'name', 'description', 'version', 'publisher', 'engines', 'permissions'];
const CONTRIB_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const SHORTCUT = /^(?:(?:Ctrl|Alt|Shift)\+){1,3}(?:[A-Z0-9]|F(?:[1-9]|1[0-2]))$/;
const MAX_CONTRIB = 100;
const ZONES = ['left', 'right', 'bottom'];
// Per contribution type: allowed fields; `file` = path inside the package; needsMain; permissions required.
export const CONTRIBUTION_TYPES = Object.freeze({
  commands: { fields: ['id', 'title', 'description', 'shortcut'], required: [], needsMain: true, needs: ['ui.command'] },
  panels: { fields: ['id', 'title', 'description', 'html', 'zone'], required: ['html'], needsMain: false, needs: ['ui.panel'] },
  themes: { fields: ['id', 'title', 'description', 'css', 'mode'], required: ['css'], needsMain: false, needs: [] },
  snippets: { fields: ['id', 'title', 'description', 'html'], required: ['html'], needsMain: false, needs: [] },
  templates: { fields: ['id', 'title', 'description', 'html', 'css'], required: ['html'], needsMain: false, needs: [] },
  exporters: { fields: ['id', 'title', 'description', 'extension'], required: [], needsMain: true, needs: ['export.file', 'editor.read'] },
});
const FILE_FIELDS = { html: /\.html?$/i, css: /\.css$/i };
const SNIPPET_MAX = 20000;
// eslint-disable-next-line no-control-regex
const CTRL = /[\u0000-\u001f\u007f]/;
const MAIN_EXT = /\.(js|mjs)$/i;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function parseManifest(input, { maxBytes = 64 * 1024 } = {}) {
  let text = input;
  if (Buffer.isBuffer(input) || input instanceof Uint8Array) {
    if (input.length > maxBytes) return { ok: false, errors: [{ code: 'manifest.too_large', message: 'manifest is too large' }], warnings: [] };
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(input); }
    catch { return { ok: false, errors: [{ code: 'manifest.encoding', message: 'manifest is not valid UTF-8' }], warnings: [] }; }
  } else if (typeof text !== 'string') {
    return { ok: false, errors: [{ code: 'manifest.type', message: 'manifest must be text' }], warnings: [] };
  } else if (Buffer.byteLength(text) > maxBytes) {
    return { ok: false, errors: [{ code: 'manifest.too_large', message: 'manifest is too large' }], warnings: [] };
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  let data;
  try { data = JSON.parse(text); }
  catch (e) { return { ok: false, errors: [{ code: 'manifest.json', message: `manifest is not valid JSON: ${e.message}` }], warnings: [] }; }
  return validateManifest(data, arguments[1]);
}

/** Validate an already-parsed manifest object. Returns { ok, manifest, errors, warnings }. Never throws on bad input. */
export function validateManifest(m, { hostVersion = FST_API_VERSION } = {}) {
  const errors = [], warnings = [];
  const err = (code, message, field) => errors.push(field ? { code, message, field } : { code, message });
  if (!isObj(m)) return { ok: false, errors: [{ code: 'manifest.type', message: 'manifest must be a JSON object' }], warnings };

  for (const k of Object.keys(m)) if (!TOP_KEYS.includes(k)) err('manifest.unknown_field', `unknown field "${k.slice(0, 40)}"`, k.slice(0, 40));
  for (const k of REQUIRED) if (!Object.hasOwn(m, k)) err('manifest.missing_field', `missing required field "${k}"`, k);

  const str = (k, min, max) => {
    if (!Object.hasOwn(m, k)) return false;
    if (typeof m[k] !== 'string') { err('manifest.type', `"${k}" must be a string`, k); return false; }
    if (m[k].trim() !== m[k] || m[k].length < min) { err('manifest.value', `"${k}" must be non-empty and have no leading/trailing spaces`, k); return false; }
    if (m[k].length > max) { err('manifest.value', `"${k}" is longer than ${max} characters`, k); return false; }
    if (CTRL.test(m[k])) { err('manifest.value', `"${k}" contains control characters`, k); return false; }
    return true;
  };

  str('name', 1, 80);
  str('description', 1, 500);
  const okPub = str('publisher', 1, 39);
  if (okPub) {
    if (!SEGMENT.test(m.publisher)) err('manifest.publisher', '"publisher" must be lowercase letters, digits and hyphens', 'publisher');
    else if (RESERVED_PUBLISHERS.includes(m.publisher)) err('manifest.publisher_reserved', `publisher "${m.publisher}" is reserved`, 'publisher');
  }
  if (str('id', 3, 80)) {
    if (!ID_PATTERN.test(m.id)) err('manifest.id', '"id" must look like "publisher.name" (lowercase letters, digits, hyphens)', 'id');
    else if (okPub && SEGMENT.test(m.publisher) && !m.id.startsWith(`${m.publisher}.`)) err('manifest.id_publisher', '"id" must start with "<publisher>."', 'id');
  }
  if (str('version', 1, 64) && !isValidVersion(m.version)) err('manifest.version', '"version" must be a valid semantic version such as 1.2.3', 'version');

  if (Object.hasOwn(m, 'engines')) {
    if (!isObj(m.engines)) err('manifest.type', '"engines" must be an object', 'engines');
    else {
      for (const k of Object.keys(m.engines)) if (k !== 'fst') err('manifest.unknown_field', `unknown engine "${k.slice(0, 40)}"`, 'engines');
      if (!Object.hasOwn(m.engines, 'fst')) err('manifest.missing_field', 'missing "engines.fst"', 'engines.fst');
      else if (typeof m.engines.fst !== 'string' || !isValidRange(m.engines.fst)) err('manifest.engine_range', '"engines.fst" must be a valid version range such as "^1.0.0"', 'engines.fst');
      else if (!satisfies(hostVersion, m.engines.fst)) err('manifest.incompatible', `requires fst ${m.engines.fst}, but this app provides ${hostVersion}`, 'engines.fst');
    }
  }

  let permsOk = false;
  if (Object.hasOwn(m, 'permissions')) {
    const r = validatePermissions(m.permissions);
    permsOk = r.ok;
    for (const e of r.errors) err(e.code, e.message, 'permissions');
  }

  let hasMain = false;
  if (Object.hasOwn(m, 'main')) {
    if (typeof m.main !== 'string') err('manifest.type', '"main" must be a string', 'main');
    else {
      const r = validateManifestFilePath(m.main);
      if (!r.ok) err('manifest.main', `"main" is not a safe file path: ${r.message}`, 'main');
      else if (!MAIN_EXT.test(m.main)) err('manifest.main', '"main" must be a .js or .mjs file', 'main');
      else if (r.path === MANIFEST_FILE) err('manifest.main', '"main" cannot be the manifest', 'main');
      else hasMain = true;
    }
  }

  if (Object.hasOwn(m, 'contributes')) {
    if (!isObj(m.contributes)) err('manifest.type', '"contributes" must be an object', 'contributes');
    else {
      const granted = permsOk ? m.permissions : [];
      for (const [k, v] of Object.entries(m.contributes)) {
        const f = `contributes.${k.slice(0, 40)}`;
        const spec = Object.hasOwn(CONTRIBUTION_TYPES, k) ? CONTRIBUTION_TYPES[k] : null;
        if (!spec) { err('manifest.unknown_field', `unknown contribution type "${k.slice(0, 40)}"`, f); continue; }
        if (!Array.isArray(v)) { err('manifest.type', `"${f}" must be an array`, f); continue; }
        if (v.length > MAX_CONTRIB) { err('manifest.contributes_count', `"${f}" has more than ${MAX_CONTRIB} items`, f); continue; }
        const ids = new Set();
        v.forEach((it, i) => {
          const at = `${f}[${i}]`;
          if (!isObj(it)) return err('manifest.type', `${at} must be an object`, f);
          if (typeof it.id !== 'string' || !CONTRIB_ID.test(it.id)) return err('manifest.contributes_id', `${at}.id is missing or malformed`, f);
          if (ids.has(it.id)) return err('manifest.contributes_duplicate', `${f} has duplicate id "${it.id}"`, f);
          ids.add(it.id);
          for (const kk of Object.keys(it)) if (!spec.fields.includes(kk)) err('manifest.unknown_field', `unknown field "${kk.slice(0, 40)}" in ${at}`, f);
          for (const kk of spec.required) if (!Object.hasOwn(it, kk)) err('manifest.missing_field', `${at}.${kk} is required`, f);
          if (Object.hasOwn(it, 'title') && (typeof it.title !== 'string' || it.title.length === 0 || it.title.length > 80 || CTRL.test(it.title))) err('manifest.value', `${at}.title must be a short string`, f);
          if (Object.hasOwn(it, 'description') && (typeof it.description !== 'string' || it.description.length > 300 || CTRL.test(it.description))) err('manifest.value', `${at}.description must be a short string`, f);
          if (Object.hasOwn(it, 'shortcut') && (typeof it.shortcut !== 'string' || !SHORTCUT.test(it.shortcut) || !/(?:Ctrl|Alt)\+/.test(it.shortcut))) err('manifest.shortcut', `${at}.shortcut must look like "Ctrl+Alt+H" and include Ctrl or Alt`, f);
          if (Object.hasOwn(it, 'zone') && !ZONES.includes(it.zone)) err('manifest.value', `${at}.zone must be left, right or bottom`, f);
          if (Object.hasOwn(it, 'mode') && !['dark', 'light'].includes(it.mode)) err('manifest.value', `${at}.mode must be dark or light`, f);
          if (Object.hasOwn(it, 'extension') && (typeof it.extension !== 'string' || !/^[a-z0-9]{1,10}$/.test(it.extension))) err('manifest.value', `${at}.extension must be a short lowercase file extension`, f);
          for (const [ff, re] of Object.entries(FILE_FIELDS)) {
            if (!Object.hasOwn(it, ff) || (k === 'snippets' && ff === 'html')) continue;
            const r = typeof it[ff] === 'string' ? validateManifestFilePath(it[ff]) : { ok: false, message: 'must be a string' };
            if (!r.ok) err('manifest.file', `${at}.${ff} is not a safe file path: ${r.message}`, f);
            else if (!re.test(it[ff])) err('manifest.file', `${at}.${ff} must be a .${ff} file`, f);
          }
          if (k === 'snippets' && Object.hasOwn(it, 'html') && (typeof it.html !== 'string' || it.html.length === 0 || it.html.length > SNIPPET_MAX)) err('manifest.value', `${at}.html must be 1-${SNIPPET_MAX} characters of HTML`, f);
        });
        if (v.length && spec.needsMain && !hasMain) err('manifest.needs_main', `"${f}" requires a "main" script`, f);
        if (v.length) for (const need of spec.needs) if (!granted.includes(need)) err('manifest.needs_permission', `"${f}" requires the "${need}" permission`, f);
      }
    }
  }

  if (!hasMain && permsOk && m.permissions.length > 0) warnings.push({ code: 'manifest.permissions_without_main', message: 'permissions are declared but there is no "main" script' });
  return { ok: errors.length === 0, manifest: errors.length ? undefined : m, errors, warnings };
}
