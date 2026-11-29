import test from 'node:test';
import assert from 'node:assert/strict';
import { validateIncoming, isPlainJson, METHODS, RateLimiter, validateExportResult, unsafeHtmlReason, unsafeCssReason, LIMITS } from '../../src/omg/protocol.js';
import { PERMISSIONS } from '../../src/omg/permissions.js';

const req = (method, params, id = 1) => validateIncoming({ type: 'req', id, method, params });

test('every protocol method needs a real, available permission', () => {
  for (const [m, spec] of Object.entries(METHODS)) assert.ok(PERMISSIONS[spec.perm] && PERMISSIONS[spec.perm].available, `${m} -> ${spec.perm}`);
});
test('valid requests are accepted and params cleaned', () => {
  assert.deepEqual(req('ui.notify', { message: 'hi' }).msg.params, { message: 'hi', level: 'info' });
  assert.equal(req('ui.notify', { message: 'hi' }).msg.perm, 'ui.notify');
  assert.equal(req('editor.insertHtml', { html: '<p>x</p>' }).msg.params.position, 'inside');
  assert.equal(req('storage.set', { key: 'a', value: { n: [1, 2] } }).ok, true);
  assert.equal(req('editor.getDocument').ok, true);
  assert.equal(validateIncoming({ type: 'ready', protocol: 1 }).ok, true);
  assert.equal(validateIncoming({ type: 'res', id: 3, ok: true, result: { a: 1 } }).ok, true);
});
test('malformed messages are rejected', () => {
  const bad = [null, undefined, 5, 'x', [], { type: 'req' }, { type: 'nope' }, { type: 'req', id: 0, method: 'ui.notify', params: {} },
    { type: 'req', id: 1.5, method: 'ui.notify', params: { message: 'x' } }, { type: 'req', id: 1, method: 'fs.readFile', params: {} },
    { type: 'req', id: 1, method: '__proto__', params: {} }, { type: 'req', id: 1, method: 'constructor', params: {} },
    { type: 'req', id: 1, method: 'ui.notify', params: { message: '' } }, { type: 'req', id: 1, method: 'ui.notify', params: { message: 'x'.repeat(201) } },
    { type: 'req', id: 1, method: 'ui.notify', params: { message: 'x', extra: 1 } }, { type: 'req', id: 1, method: 'ui.notify', params: { message: 'x', level: 'fatal' } },
    { type: 'req', id: 1, method: 'ui.notify', params: 'x' }, { type: 'req', id: 1, method: 'ui.notify', params: [] }, { type: 'req', id: 1, method: 'ui.notify', params: { message: 'x' }, extra: 1 },
    { type: 'req', id: 1, method: 'storage.get', params: { key: '../x' } }, { type: 'req', id: 1, method: 'editor.insertHtml', params: { html: 'x', position: 'top' } },
    { type: 'req', id: 1, method: 'events.subscribe', params: { name: 'keydown' } }, { type: 'ready', protocol: 99 },
    { type: 'res', id: 1, ok: 'yes' }, { type: 'res', id: 1, ok: false }, { type: 'req', id: 1, method: 'editor.setDocument', params: {} }];
  for (const b of bad) assert.equal(validateIncoming(b).ok, false, JSON.stringify(b)?.slice(0, 80));
});
test('prototype pollution, non-JSON and oversized values are refused', () => {
  assert.equal(validateIncoming(JSON.parse('{"type":"req","id":1,"method":"storage.set","params":{"key":"a","value":{"__proto__":{"x":1}}}}')).ok, false);
  assert.equal(req('storage.set', { key: 'a', value: () => 1 }).ok, false);
  assert.equal(req('storage.set', { key: 'a', value: new Map() }).ok, false);
  assert.equal(req('storage.set', { key: 'a', value: new Date() }).ok, false);
  assert.equal(req('storage.set', { key: 'a', value: NaN }).ok, false);
  assert.equal(req('storage.set', { key: 'a', value: 'x'.repeat(LIMITS.valueBytes + 1) }).ok, false);
  let deep = {}; let cur = deep; for (let i = 0; i < 20; i++) { cur.n = {}; cur = cur.n; }
  assert.equal(req('storage.set', { key: 'a', value: deep }).ok, false);
  assert.equal(isPlainJson({ a: [1, 'x', null, true, { b: 2 }] }), true);
  assert.equal(isPlainJson(Object.create({ evil: 1 })), false);
});
test('rate limiter', () => {
  let t = 0; const r = new RateLimiter({ max: 3, windowMs: 100, now: () => t });
  assert.deepEqual([r.allow(), r.allow(), r.allow(), r.allow()], [true, true, true, false]);
  t = 150; assert.equal(r.allow(), true);
});
test('export results are validated', () => {
  assert.deepEqual(validateExportResult({ files: [{ name: 'a.md', content: 'x' }] }), { files: [{ name: 'a.md', content: 'x' }] });
  for (const b of [null, {}, { files: [] }, { files: [{ name: 'a' }] }, { files: [{ name: 'a', content: 1 }] }, { files: [{ name: 'a', content: '', extra: 1 }] }, { files: Array.from({ length: 21 }, (_, i) => ({ name: `f${i}`, content: '' })) }]) assert.equal(validateExportResult(b), null);
});
test('unsafe HTML and CSS detection', () => {
  for (const h of ['<script>x</script>', '<SCRIPT src=a>', '<iframe src=x>', '<p onclick="x">', '<img src=x onerror=alert(1)>', '<a href="javascript:x">', '<object data=x>', '<base href=x>', '<meta http-equiv=refresh>', '<link rel=stylesheet href=x>', '<a href="data:text/html,x">']) assert.ok(unsafeHtmlReason(h), h);
  for (const h of ['<p class="a">hello</p>', '<a href="https://x.y">link</a>', '<button type="button">on</button>', '<section style="color:red"><h1>Title</h1></section>', '<p>online one</p>']) assert.equal(unsafeHtmlReason(h), null, h);
  for (const c of ['@import url(x)', 'a{background:url(javascript:x)}', 'a{width:expression(1)}', '</style><script>']) assert.ok(unsafeCssReason(c), c);
  assert.equal(unsafeCssReason('.a { color: red; background: url(data:image/png;base64,AAA) }'), null);
});
