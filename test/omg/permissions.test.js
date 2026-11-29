import test from 'node:test';
import assert from 'node:assert/strict';
import { PERMISSIONS, validatePermissions, isKnownPermission, MAX_PERMISSIONS } from '../../src/omg/permissions.js';

test('catalogue is frozen and well formed', () => {
  assert.ok(Object.isFrozen(PERMISSIONS));
  for (const p of Object.values(PERMISSIONS)) { assert.ok(['low', 'medium', 'high'].includes(p.risk)); assert.ok(p.description.length > 5); }
  assert.ok(isKnownPermission('editor.read')); assert.equal(isKnownPermission('constructor'), false); assert.equal(isKnownPermission('__proto__'), false);
});
test('valid lists and risk summary', () => {
  assert.deepEqual(validatePermissions([]), { ok: true, errors: [], risk: 'low' });
  assert.equal(validatePermissions(['ui.panel', 'editor.read']).risk, 'medium');
  assert.equal(validatePermissions(['editor.read', 'editor.write']).risk, 'high');
});
test('invalid lists', () => {
  const code = (v) => validatePermissions(v).errors.map((e) => e.code);
  assert.deepEqual(code('ui.panel'), ['permissions.type']);
  assert.deepEqual(code(null), ['permissions.type']);
  assert.deepEqual(code([5]), ['permissions.type']);
  assert.deepEqual(code(['made.up']), ['permissions.unknown']);
  assert.deepEqual(code(['ui.panel', 'ui.panel']), ['permissions.duplicate']);
  assert.deepEqual(code(['UI.Panel']), ['permissions.format']);
  assert.deepEqual(code(['network.fetch']), ['permissions.unavailable']);
  assert.deepEqual(code(['process.spawn']), ['permissions.unavailable']);
  assert.deepEqual(code(['project.write']), ['permissions.unavailable']);
  assert.deepEqual(code(['__proto__']), ['permissions.format']);
  assert.ok(code(Array.from({ length: MAX_PERMISSIONS + 1 }, (_, i) => `ui.p${i}`)).includes('permissions.count'));
});
