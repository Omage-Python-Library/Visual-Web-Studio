// OMG permission catalogue. Least privilege: an extension gets only what it declares.
// Phase 0 only DEFINES and VALIDATES permissions; nothing enforces or grants them yet.
export const RISK = Object.freeze({ LOW: 'low', MEDIUM: 'medium', HIGH: 'high' });

const defs = [
  ['ui.command', RISK.LOW, 'Add commands to the command list', true],
  ['ui.panel', RISK.LOW, 'Show its own panel inside the app', true],
  ['ui.notify', RISK.LOW, 'Show notifications', true],
  ['storage.local', RISK.LOW, 'Keep small private settings for itself', true],
  ['editor.read', RISK.MEDIUM, 'Read the text of the file open in the editor', true],
  ['editor.write', RISK.HIGH, 'Change the text of the file open in the editor', true],
  ['export.file', RISK.MEDIUM, 'Offer an export format that saves files to a folder you choose', true],
  ['project.read', RISK.MEDIUM, 'Read text files of the opened project folder', true],
  ['project.write', RISK.HIGH, 'Create or change project files (not available yet)', false],
  // Reserved: known names that cannot be requested in this API version.
  ['network.fetch', RISK.HIGH, 'Access the network (not available: the app is offline-first)', false],
  ['fs.external', RISK.HIGH, 'Access files outside the project (not available)', false],
  ['process.spawn', RISK.HIGH, 'Run programs (not available)', false],
];

export const PERMISSIONS = Object.freeze(Object.fromEntries(
  defs.map(([name, risk, description, available]) => [name, Object.freeze({ name, risk, description, available })])));

export const MAX_PERMISSIONS = 32;
const NAME = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$/;

export const isKnownPermission = (n) => typeof n === 'string' && Object.hasOwn(PERMISSIONS, n);

/** Returns { ok, errors:[{code,message}], risk } for a manifest `permissions` value. */
export function validatePermissions(list) {
  const errors = [];
  const err = (code, message) => errors.push({ code, message });
  if (!Array.isArray(list)) { err('permissions.type', '"permissions" must be an array of strings'); return { ok: false, errors, risk: null }; }
  if (list.length > MAX_PERMISSIONS) err('permissions.count', `at most ${MAX_PERMISSIONS} permissions are allowed`);
  const seen = new Set();
  let risk = RISK.LOW;
  for (const p of list.slice(0, MAX_PERMISSIONS + 1)) {
    if (typeof p !== 'string') { err('permissions.type', 'every permission must be a string'); continue; }
    if (seen.has(p)) { err('permissions.duplicate', `duplicate permission "${p}"`); continue; }
    seen.add(p);
    if (!NAME.test(p) || p.length > 40) { err('permissions.format', `malformed permission name "${p.slice(0, 40)}"`); continue; }
    if (!isKnownPermission(p)) { err('permissions.unknown', `unknown permission "${p}"`); continue; }
    if (!PERMISSIONS[p].available) { err('permissions.unavailable', `permission "${p}" is not available in this API version`); continue; }
    if (PERMISSIONS[p].risk === RISK.HIGH) risk = RISK.HIGH;
    else if (PERMISSIONS[p].risk === RISK.MEDIUM && risk === RISK.LOW) risk = RISK.MEDIUM;
  }
  return { ok: errors.length === 0, errors, risk: errors.length ? null : risk };
}
