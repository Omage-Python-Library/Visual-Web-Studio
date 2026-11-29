import test from 'node:test';
import assert from 'node:assert/strict';
import { parseVersion, isValidVersion, compareVersions, satisfies, isValidRange } from '../../src/omg/semver.js';

test('valid and invalid versions', () => {
  for (const v of ['0.0.0', '1.2.3', '1.0.0-beta.1', '1.0.0+build.5', '10.20.30']) assert.ok(isValidVersion(v), v);
  for (const v of ['1', '1.2', 'v1.2.3', '01.2.3', '1.2.3.4', '1.2.x', '', ' 1.2.3', '1.2.3-', 1, null, undefined, {}, '9'.repeat(400)]) assert.equal(isValidVersion(v), false, String(v).slice(0, 20));
  assert.equal(parseVersion('99999999999999999999.0.0'), null);
});
test('ordering, including pre-releases', () => {
  const order = ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0', '1.0.1', '1.1.0', '2.0.0'];
  for (let i = 1; i < order.length; i++) assert.equal(compareVersions(order[i - 1], order[i]), -1, order[i]);
  assert.equal(compareVersions('1.0.0+a', '1.0.0+b'), 0);
});
test('ranges', () => {
  const t = (v, r) => satisfies(v, r);
  assert.ok(t('1.2.3', '^1.0.0')); assert.ok(!t('2.0.0', '^1.0.0')); assert.ok(!t('0.9.0', '^1.0.0'));
  assert.ok(t('0.2.5', '^0.2.0')); assert.ok(!t('0.3.0', '^0.2.0'));
  assert.ok(t('1.2.9', '~1.2.0')); assert.ok(!t('1.3.0', '~1.2.0'));
  assert.ok(t('1.5.0', '>=1.0.0 <2.0.0')); assert.ok(!t('2.0.0', '>=1.0.0 <2.0.0'));
  assert.ok(t('1.0.0', '1.0.0')); assert.ok(!t('1.0.1', '1.0.0'));
  assert.ok(t('1.0.0-beta', '^1.0.0'), 'pre-release host counts as its release core');
});
test('invalid ranges are rejected', () => {
  for (const r of ['', '^', 'latest', '*', '1.x', '>=1.0.0 || <0.5.0', '^1.0.0 ^2.0.0 ^3.0.0 ^4.0.0 ^5.0.0', 5, null]) assert.equal(isValidRange(r), false, String(r));
  assert.equal(satisfies('1.0.0', 'nonsense'), false);
});
