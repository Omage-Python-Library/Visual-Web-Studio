// Problems panel: structure, order, accessibility and SEO issues found in the page.
import { S, subscribe, select } from './state.js';
import { validateDocument } from '../core/validate.js';
import { findByUid } from '../core/tree.js';
import { icon } from './icons.js';
import { h } from './util.js';
import { showPanel } from './dock.js';

const $ = (id) => document.getElementById(id);
let timer = null;
export let issues = [];

function paint() {
  const errors = issues.filter((i) => i.severity === 'error').length;
  const warns = issues.filter((i) => i.severity === 'warning').length;
  const infos = issues.length - errors - warns;
  const btn = $('stProblems');
  btn.innerHTML = icon(errors ? 'warn' : issues.length ? 'info' : 'check', 13) + `<span>${issues.length ? `${errors} errors, ${warns} warnings${infos ? `, ${infos} tips` : ''}` : 'No problems'}</span>`;
  btn.className = 'st stbtn ' + (errors ? 'bad' : warns ? 'warn' : 'good');
  $('problemSummary').textContent = issues.length ? `${issues.length} thing${issues.length > 1 ? 's' : ''} to look at` : 'The page looks good.';
  const list = $('problemList');
  list.textContent = '';
  for (const it of issues) {
    const row = h('div', { class: 'prow ' + it.severity });
    const ic = h('span', { class: 'pico' });
    ic.innerHTML = icon(it.severity === 'error' ? 'warn' : 'info', 14);
    row.append(ic, h('span', { class: 'ptext', text: it.message }));
    if (it.uid != null) {
      const node = findByUid(S.project.body, it.uid);
      if (node) row.appendChild(h('span', { class: 'pwhere', text: `<${node.tag}>` }));
      row.addEventListener('click', () => select(it.uid));
    }
    list.appendChild(row);
  }
}

export function initProblems() {
  const run = () => { if (S.project) { issues = validateDocument(S.project); paint(); } };
  subscribe((kind) => { if (kind === 'change') { clearTimeout(timer); timer = setTimeout(run, 300); } });
  $('stProblems').addEventListener('click', () => showPanel('problems'));
  run();
}
