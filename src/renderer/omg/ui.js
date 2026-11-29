// Extensions Manager and install flow (modal dialogs), plus the Extensions menu.
import { h, toast, escapeText } from '../util.js';
import { showPanel } from '../dock.js';
import { contributions, omgState, bus } from './state.js';
import { refresh, runCommand, runExporter, insertSnippet, setTheme, runtimeNotes, runtimeStatus, panelIdOf, ensurePanelFrame } from './host.js';

const api = () => window.fstApi.omg;
const RISK = { low: 'Low', medium: 'Medium', high: 'High' };

// ---------- small dialog helpers ----------

function dialog(title, bodyNodes, buttons, { wide = false, label = title } = {}) {
  return new Promise((resolve) => {
    const close = (v) => { back.remove(); document.removeEventListener('keydown', onKey, true); resolve(v); };
    const btns = buttons.map((b) => {
      const el = h('button', { class: b.primary ? 'primary' : b.danger ? 'danger' : '', text: b.text, 'data-value': String(b.value) });
      if (b.disabled) el.disabled = true;
      el.addEventListener('click', () => close(b.value));
      return el;
    });
    const back = h('div', { class: 'modal-back omg-modal' }, [h('div', { class: 'modal ' + (wide ? 'wide' : ''), role: 'dialog', 'aria-label': label }, [
      h('h3', { text: title }), ...bodyNodes, h('div', { class: 'mbtns' }, btns)
    ])]);
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(undefined); } };
    document.addEventListener('keydown', onKey, true);
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(undefined); });
    document.body.appendChild(back);
    resolve.close = close;
    back.__btns = btns;
  });
}

const confirmBox = (title, message, okText, danger = false) => dialog(title, [h('p', { class: 'tip', text: message })], [{ text: 'Cancel', value: false }, { text: okText, value: true, primary: !danger, danger }]).then((v) => v === true);
const info = (title, nodes) => dialog(title, nodes, [{ text: 'Close', value: true, primary: true }], { wide: true });

const riskChip = (risk) => h('span', { class: `omg-risk ${risk}`, text: RISK[risk] || risk });
const when = (t) => (t ? new Date(t).toLocaleString() : 'unknown');

function statusOf(e) {
  const rs = runtimeStatus(e.id);
  if (omgState.safeMode.on && e.enabled && e.status === 'ok') return { key: 'safe', text: 'Enabled, paused by Safe Mode' };
  if (e.status === 'incompatible') return { key: 'incompatible', text: 'Incompatible' };
  if (e.status === 'blocked') return { key: 'blocked', text: 'Stopped (blocked)' };
  if (e.status === 'error') return { key: 'error', text: 'Error' };
  if (rs.failed) return { key: 'error', text: 'Enabled, but has errors' };
  return e.enabled ? { key: 'enabled', text: 'Enabled' } : { key: 'disabled', text: 'Disabled' };
}

const contributionLine = (e) => Object.entries(e.contributes || {}).filter(([, v]) => v.length).map(([k, v]) => `${v.length} ${v.length === 1 ? k.replace(/s$/, '') : k}`).join(', ') || 'No contributions';

// ---------- install flow ----------

function showErrors(title, error) {
  const list = (error.errors && error.errors.length ? error.errors : [error]).slice(0, 8);
  return dialog(title, [
    h('p', { class: 'tip', text: 'This file was not installed. Nothing on your computer was changed.' }),
    h('ul', { class: 'omg-errlist' }, list.map((x) => h('li', { text: x.message + (x.entry ? ` (${x.entry})` : '') })))
  ], [{ text: 'Close', value: true, primary: true }], { label: 'Install error' });
}

export async function installFlow() {
  const r = await api().pick();
  if (!r.ok) { await showErrors('This extension cannot be installed', r.error); return false; }
  if (r.value.cancelled) return false;
  const p = r.value;
  const m = p.manifest;
  const checks = p.requested.map((perm) => {
    const cb = h('input', { type: 'checkbox', checked: p.existing ? !!perm.previouslyGranted : true, 'data-perm': perm.name }); // on an update only what is still granted is pre-ticked: new and revoked permissions need an explicit tick
    return { perm, cb, row: h('label', { class: 'omg-perm' }, [cb, h('span', { class: 'omg-perm-name', text: perm.name }), riskChip(perm.risk), h('span', { class: 'omg-perm-desc', text: perm.description }), p.existing && !perm.previouslyGranted ? h('span', { class: 'omg-new', text: 'New' }) : null]) };
  });
  const high = p.requested.some((x) => x.risk === 'high');
  const heading = p.kind === 'upgrade' ? `Update ${m.name} from ${p.existing.version} to ${m.version}` : p.kind === 'reinstall' ? `Reinstall ${m.name} ${m.version}` : `Install ${m.name}`;
  const contrib = Object.entries(m.contributes).filter(([, v]) => v.length).map(([k, v]) => `${k}: ${v.join(', ')}`);
  const body = [
    h('div', { class: 'omg-meta' }, [h('b', { text: m.name }), h('span', { text: ` ${m.version} by ${m.publisher}` }), h('div', { class: 'tip nomargin', text: m.id })]),
    h('p', { text: m.description }),
    h('p', { class: 'tip', text: m.hasCode ? 'This extension contains code. It runs in an isolated sandbox and can only use the permissions you approve below.' : 'This extension contains no code (declarative only).' }),
    contrib.length ? h('p', { class: 'tip', text: 'Adds ' + contrib.join(' · ') }) : null,
    h('h4', { text: checks.length ? 'Permissions it asks for' : 'It asks for no permissions' }),
    ...checks.map((c) => c.row),
    high ? h('p', { class: 'tip warn', text: 'High-risk permissions can change your page. Only approve them for extensions you trust.' }) : null,
    p.existing && p.kind === 'upgrade' ? h('p', { class: 'tip', text: `It is currently ${p.existing.enabled ? 'enabled' : 'disabled'} and will stay that way. Permissions marked New need your approval.` }) : null,
  ];
  const v = await dialog(heading, body, [
    { text: 'Cancel', value: 'cancel' },
    { text: p.kind === 'upgrade' ? 'Update' : 'Install', value: 'install' },
    { text: p.kind === 'upgrade' ? 'Update and enable' : 'Install and enable', value: 'enable', primary: true },
  ], { wide: true, label: 'Install extension' });
  if (v !== 'install' && v !== 'enable') { await api().cancelInstall(p.token); return false; }
  const approved = checks.filter((c) => c.cb.checked).map((c) => c.perm.name);
  const res = await api().confirmInstall(p.token, { approved, enable: v === 'enable' });
  if (!res.ok) { await showErrors('Installation failed', res.error); return false; }
  await refresh();
  toast(`${m.name} ${p.kind === 'upgrade' ? 'updated' : 'installed'}${v === 'enable' ? ' and enabled' : ''}`, 3500);
  return true;
}

// ---------- details, permissions, errors ----------

async function showDetails(e) {
  const notes = runtimeNotes(e.id);
  const conflicts = contributions.conflicts(e.id);
  const rows = [['Id', e.id], ['Version', e.version], ['Publisher', e.publisher], ['Installed', when(e.installedAt)], ['Updated', when(e.updatedAt)], ['Status', statusOf(e).text + (e.statusDetail ? `: ${e.statusDetail}` : '')], ['Contributes', contributionLine(e)], ['Code', e.main ? `Yes (${e.main}), sandboxed` : 'No (declarative)']];
  await dialog(e.name, [
    h('p', { text: e.description }),
    h('table', { class: 'omg-table' }, rows.map(([k, v]) => h('tr', {}, [h('th', { text: k }), h('td', { text: v })]))),
    conflicts.length ? h('div', {}, [h('h4', { text: 'Conflicts' }), h('ul', { class: 'omg-errlist' }, conflicts.map((c) => h('li', { text: c.message })))]) : null,
    notes.length ? h('div', {}, [h('h4', { text: 'Notes' }), h('ul', { class: 'omg-errlist' }, notes.map((n) => h('li', { text: n })))]) : null,
    h('p', { class: 'tip', text: 'Disabling keeps the extension, its settings and its stored data. Uninstalling removes them.' })
  ], [{ text: 'Close', value: true, primary: true }], { wide: true, label: 'Extension details' });
}

async function showPermissions(e) {
  const boxes = e.requested.map((p) => ({ p, cb: h('input', { type: 'checkbox', checked: p.granted, 'data-perm': p.name }) }));
  const v = await dialog(`Permissions: ${e.name}`, [
    h('p', { class: 'tip', text: 'Changes apply immediately. A revoked permission stops working at once and the extension restarts without it.' }),
    ...(boxes.length ? boxes.map(({ p, cb }) => h('label', { class: 'omg-perm' }, [cb, h('span', { class: 'omg-perm-name', text: p.name }), riskChip(p.risk), h('span', { class: 'omg-perm-desc', text: p.description })])) : [h('p', { class: 'tip', text: 'This extension asks for no permissions.' })])
  ], [{ text: 'Cancel', value: false }, { text: 'Save', value: true, primary: true }], { wide: true, label: 'Extension permissions' });
  if (v !== true) return;
  const r = await api().setGranted(e.id, boxes.filter((b) => b.cb.checked).map((b) => b.p.name));
  if (!r.ok) toast(r.error.message, 4000);
  await refresh();
}

async function showErrorLog(e) {
  const fresh = omgState.extensions.find((x) => x.id === e.id) || e;
  const v = await dialog(`Errors: ${e.name}`, [
    fresh.errors.length ? h('ul', { class: 'omg-errlist' }, [...fresh.errors].reverse().map((x) => h('li', { text: `${when(x.t)}: ${x.message}` }))) : h('p', { class: 'tip', text: 'No errors recorded.' })
  ], [{ text: 'Clear', value: 'clear' }, { text: 'Close', value: 'close', primary: true }], { wide: true, label: 'Extension errors' });
  if (v === 'clear') { await api().clearErrors(e.id); await refresh(); }
}

// ---------- manager ----------

let managerEl = null;

function card(e) {
  const st = statusOf(e);
  const canToggle = e.status !== 'incompatible' && e.status !== 'error';
  const toggle = h('button', { class: 'omg-toggle' + (e.enabled ? ' on' : ''), role: 'switch', 'aria-checked': String(e.enabled), 'data-act': 'toggle', title: e.enabled ? 'Disable' : 'Enable', text: e.enabled ? 'Disable' : 'Enable' });
  if (!canToggle) toggle.disabled = true;
  toggle.addEventListener('click', async () => {
    const r = await api().setEnabled(e.id, !e.enabled);
    if (!r.ok) toast(r.error.message, 4500);
    await refresh();
  });
  const btn = (text, act, fn, cls = '') => { const b = h('button', { class: 'omg-btn ' + cls, text, 'data-act': act }); b.addEventListener('click', fn); return b; };
  const granted = e.requested.filter((p) => p.granted).length;
  return h('div', { class: `omg-card ${st.key}`, 'data-ext': e.id }, [
    h('div', { class: 'omg-card-main' }, [
      h('div', { class: 'omg-title' }, [h('b', { text: e.name }), h('span', { class: 'omg-ver', text: ` ${e.version}` }), h('span', { class: `omg-status ${st.key}`, text: st.text })]),
      h('div', { class: 'omg-desc', text: e.description }),
      h('div', { class: 'omg-sub', text: `${e.publisher} · ${contributionLine(e)} · permissions ${granted}/${e.requested.length}` }),
      e.statusDetail ? h('div', { class: 'omg-warn', text: e.statusDetail }) : null,
    ]),
    h('div', { class: 'omg-actions' }, [
      toggle,
      btn('Details', 'details', () => showDetails(e)),
      btn('Permissions', 'permissions', () => showPermissions(e)),
      btn(`Errors${e.errors.length ? ` (${e.errors.length})` : ''}`, 'errors', () => showErrorLog(e)),
      btn('Uninstall', 'uninstall', async () => {
        if (!(await confirmBox(`Uninstall ${e.name}?`, 'Its files, settings and stored data are removed. Your own pages are not touched.', 'Uninstall', true))) return;
        const r = await api().uninstall(e.id);
        if (!r.ok) toast(r.error.message, 4000); else toast(`${e.name} uninstalled`);
        await refresh();
      }, 'danger'),
    ]),
  ]);
}

function renderManager() {
  if (!managerEl) return;
  const list = managerEl.querySelector('#extList');
  const banner = managerEl.querySelector('#extBanner');
  list.textContent = ''; banner.textContent = '';
  if (omgState.safeMode.on) {
    const why = { 'crash-loop': 'The app did not start correctly twice in a row, so extensions were paused.', menu: 'You restarted in Safe Mode.', requested: 'Safe Mode was requested at startup.' }[omgState.safeMode.reason] || '';
    banner.appendChild(h('div', { class: 'omg-safe' }, [h('b', { text: 'Safe Mode. ' }), h('span', { text: `No extension is running. ${why} Nothing was uninstalled.` }), h('button', { class: 'omg-btn', id: 'extLeaveSafe', text: 'Restart normally', onclick: () => api().restart(false) })]));
  }
  for (const note of omgState.recovery) banner.appendChild(h('div', { class: 'omg-note', text: note }));
  const exts = omgState.extensions;
  if (!exts.length) { list.appendChild(h('div', { class: 'empty' }, [h('b', { text: 'No extensions installed' }), h('p', { text: 'Install a .omg file to add themes, snippets, panels, commands or exporters. Extensions stay installed until you remove them.' })])); return; }
  const groups = [['Enabled', (e) => e.enabled && e.status === 'ok'], ['Disabled', (e) => !e.enabled && e.status === 'ok'], ['Needs attention', (e) => e.status !== 'ok']];
  for (const [title, test] of groups) {
    const items = exts.filter(test);
    if (!items.length) continue;
    list.appendChild(h('h4', { class: 'omg-group', text: `${title} (${items.length})` }));
    for (const e of items) list.appendChild(card(e));
  }
}

export function openManager() {
  if (managerEl) return;
  const close = () => { managerEl.remove(); managerEl = null; bus.removeEventListener('omg-changed', renderManager); };
  managerEl = h('div', { class: 'modal-back omg-manager' }, [h('div', { class: 'modal omg-wide', role: 'dialog', 'aria-label': 'Extensions Manager' }, [
    h('div', { class: 'omg-head' }, [h('h3', { text: 'Extensions' }), h('span', { class: 'spacer' }),
      h('button', { class: 'primary', id: 'extInstall', text: 'Install Extension...', onclick: () => installFlow() }),
      h('button', { id: 'extClose', text: 'Close', onclick: close })]),
    h('div', { id: 'extBanner' }), h('div', { id: 'extList' }),
    h('p', { class: 'tip', text: 'Extensions are installed for the whole app, not for one project, and stay installed and enabled when you restart or switch projects.' })
  ])]);
  managerEl.addEventListener('mousedown', (e) => { if (e.target === managerEl) close(); });
  document.body.appendChild(managerEl);
  bus.addEventListener('omg-changed', renderManager);
  refresh();
  renderManager();
}

// ---------- menu ----------

export function extensionMenuItems() {
  const items = [['Manage extensions...', 'settings', '', 'ext:manage'], ['Install extension...', 'upload', '', 'ext:install']];
  const sec = [];
  const lbl = (t, ext) => `${escapeText(t)} <em class="omg-from">${escapeText(ext)}</em>`;
  for (const c of contributions.list('commands')) sec.push([lbl(c.data.title || c.id, c.data.extName || c.ext), 'play', c.data.shortcut || '', 'ext:cmd:' + c.fullId]);
  for (const c of contributions.list('exporters')) sec.push([lbl(`Export: ${c.data.title || c.id}`, c.data.extName || c.ext), 'code', '', 'ext:export:' + c.fullId]);
  for (const c of contributions.list('snippets')) sec.push([lbl(`Insert: ${c.data.title || c.id}`, c.ext), 'plus', '', 'ext:snippet:' + c.fullId]);
  for (const c of contributions.list('panels')) sec.push([lbl(`Panel: ${c.data.title || c.id}`, c.ext), 'layout', '', 'ext:panel:' + c.fullId]);
  const themes = contributions.list('themes');
  if (themes.length) {
    sec.push([`${omgState.settings.activeTheme ? '  ' : '✓ '}Default theme`, 'moon', '', 'ext:theme:']);
    for (const c of themes) sec.push([lbl(`${omgState.settings.activeTheme === c.fullId ? '✓ ' : '  '}Theme: ${c.data.title || c.id}`, c.ext), 'moon', '', 'ext:theme:' + c.fullId]);
  }
  if (sec.length) items.push('sep', ...sec);
  items.push('sep', ['Restart in Safe Mode', 'refresh', '', 'ext:safe']);
  return items;
}

export function runExtAction(name) {
  const rest = name.slice(4);
  if (rest === 'manage') openManager();
  else if (rest === 'install') installFlow();
  else if (rest === 'safe') confirmBox('Restart in Safe Mode?', 'The app restarts with all extensions switched off. They stay installed and enabled; restart normally to use them again.', 'Restart').then((ok) => { if (ok) api().restart(true); });
  else if (rest.startsWith('cmd:')) runCommand(rest.slice(4));
  else if (rest.startsWith('export:')) runExporter(rest.slice(7));
  else if (rest.startsWith('snippet:')) insertSnippet(rest.slice(8));
  else if (rest.startsWith('theme:')) setTheme(rest.slice(6) || null);
  else if (rest.startsWith('panel:')) { const pid = panelIdOf(rest.slice(6)); showPanel(pid); ensurePanelFrame(pid); }
}

export function syncSafeBadge() {
  const el = document.getElementById('stSafe');
  if (!el) return;
  el.classList.toggle('hidden', !omgState.safeMode.on);
}
export function initExtensionsUi() {
  const el = document.getElementById('stSafe');
  if (el) el.addEventListener('click', openManager);
  bus.addEventListener('omg-changed', syncSafeBadge);
}
