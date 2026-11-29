import test from 'node:test';
import assert from 'node:assert/strict';
import { Contributions, normalizeShortcut } from '../../src/omg/contributions.js';
import { validateThemeCss } from '../../src/omg/safeCss.js';

test('normalizeShortcut', () => {
  assert.equal(normalizeShortcut('alt+ctrl+h'), 'Ctrl+Alt+H'); assert.equal(normalizeShortcut('Shift+Ctrl+7'), 'Ctrl+Shift+7');
  assert.equal(normalizeShortcut('Cmd+K'), 'Ctrl+K'); assert.equal(normalizeShortcut('Ctrl+f5'), 'Ctrl+f5'.replace('f5', 'f5')); assert.equal(normalizeShortcut(''), null); assert.equal(normalizeShortcut(5), null);
});
test('full ids keep extensions apart; duplicates never overwrite', () => {
  const c = new Contributions();
  assert.equal(c.add('a.x', 'commands', { id: 'run', title: 'Run A' }).ok, true);
  assert.equal(c.add('b.y', 'commands', { id: 'run', title: 'Run B' }).ok, true);
  assert.equal(c.add('a.x', 'commands', { id: 'run', title: 'Evil' }).ok, false);
  assert.equal(c.get('a.x.run').data.title, 'Run A'); assert.equal(c.list('commands').length, 2);
  assert.equal(c.conflicts('a.x')[0].kind, 'duplicate');
});
test('shortcut policy: app wins, first extension wins, loser keeps the command', () => {
  const c = new Contributions();
  c.add('a.x', 'commands', { id: 'one', shortcut: 'Ctrl+Alt+H' });
  c.add('b.y', 'commands', { id: 'two', shortcut: 'alt+ctrl+h' });
  c.add('b.y', 'commands', { id: 'save', shortcut: 'Ctrl+S' });
  assert.equal(c.forShortcut('Ctrl+Alt+H').fullId, 'a.x.one');
  assert.equal(c.get('b.y.two').data.shortcut, null); assert.ok(c.get('b.y.two'));
  assert.equal(c.get('b.y.save').data.shortcut, null); assert.equal(c.forShortcut('Ctrl+S'), null);
  assert.equal(c.conflicts().filter((p) => p.kind === 'shortcut').length, 2);
});
test('removing an extension frees its shortcuts for waiting commands and clears its conflicts', () => {
  const c = new Contributions();
  c.add('a.x', 'commands', { id: 'one', shortcut: 'Ctrl+Alt+H' });
  c.add('b.y', 'commands', { id: 'two', shortcut: 'Ctrl+Alt+H' });
  c.removeExtension('a.x');
  assert.equal(c.get('a.x.one'), null); assert.equal(c.forShortcut('Ctrl+Alt+H').fullId, 'b.y.two'); assert.deepEqual(c.conflicts(), []);
  c.removeExtension('b.y'); assert.equal(c.list('commands').length, 0); assert.equal(c.forShortcut('Ctrl+Alt+H'), null);
});
test('removal only affects that extension; re-adding works (re-enable)', () => {
  const c = new Contributions(); let n = 0; c.onChange(() => n++);
  c.add('a.x', 'themes', { id: 't' }); c.add('b.y', 'panels', { id: 'p' }); c.add('b.y', 'snippets', { id: 's' });
  c.removeExtension('b.y');
  assert.deepEqual(c.list('themes').map((i) => i.fullId), ['a.x.t']); assert.equal(c.byExtension('b.y').length, 0);
  assert.equal(c.add('b.y', 'panels', { id: 'p' }).ok, true); assert.ok(n >= 5);
});
test('bad input is rejected', () => {
  const c = new Contributions();
  assert.equal(c.add('a.x', 'bogus', { id: 'x' }).ok, false); assert.equal(c.add('a.x', 'commands', {}).ok, false); assert.equal(c.add('a.x', 'commands', null).ok, false);
  c.onChange(() => { throw new Error('listener bug'); }); assert.equal(c.add('a.x', 'themes', { id: 't' }).ok, true);
});
test('theme CSS may only set custom properties on the root', () => {
  assert.equal(validateThemeCss(':root { --bg: #111; --text: #eee; }\n[data-theme="dark"] { --accent: tomato }').ok, true);
  for (const c of ['body { display: none }', '.modal { opacity: 0 }', ':root { color: red }', '@import url(x.css);', '@media (max-width:1px){:root{--a:1}}', ':root { --a: url(https://x.y/a.png) }',
    ':root { --a: expression(1) }', '#permissionPrompt { --a: 1 }', 'x'.repeat(200000), 5]) assert.equal(validateThemeCss(c).ok, false, String(c).slice(0, 40));
  assert.match(validateThemeCss(':root{--a:1}').css, /:root \{ --a: 1; \}/);
});
