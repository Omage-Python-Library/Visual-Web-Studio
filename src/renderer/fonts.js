// Fonts: pick a font for the selected element, add Google Fonts (a <link> in <head>), or use font files
// from the project folder (@font-face). Fonts installed on this computer are listed with a warning,
// because visitors may not have them.
import { S, commit } from './state.js';
import { createElement, isTag } from '../core/tree.js';
import { parseCss } from '../core/cssParser.js';
import { h, toast } from './util.js';
import { icon } from './icons.js';

export const WEB_SAFE = [
  ['System UI', 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'],
  ['Arial', 'Arial, Helvetica, sans-serif'],
  ['Verdana', 'Verdana, Geneva, sans-serif'],
  ['Tahoma', 'Tahoma, Geneva, sans-serif'],
  ['Trebuchet MS', '"Trebuchet MS", sans-serif'],
  ['Georgia', 'Georgia, "Times New Roman", serif'],
  ['Times New Roman', '"Times New Roman", Times, serif'],
  ['Courier New', '"Courier New", Consolas, monospace'],
  ['Monospace', 'ui-monospace, "Cascadia Code", Consolas, monospace']
];

const POPULAR = [
  'Inter', 'Roboto', 'Open Sans', 'Poppins', 'Montserrat', 'Lato', 'Nunito', 'Playfair Display', 'Merriweather', 'Lora', 'Fira Code', 'JetBrains Mono',
  'Vazirmatn', 'Noto Sans Arabic', 'Noto Naskh Arabic', 'Cairo', 'Tajawal', 'Amiri', 'Lalezar', 'Harmattan'
];
const SERIFS = new Set(['playfair display', 'merriweather', 'lora', 'noto serif', 'noto naskh arabic', 'amiri', 'scheherazade new', 'markazi text', 'georgia', 'times new roman', 'garamond', 'cambria']);
const MONOS = new Set(['fira code', 'jetbrains mono', 'source code pro', 'roboto mono', 'courier new', 'consolas', 'cascadia code', 'space mono']);

export const genericFor = (name) => (SERIFS.has(name.toLowerCase()) ? 'serif' : MONOS.has(name.toLowerCase()) ? 'monospace' : 'sans-serif');
export const stackFor = (name) => `"${name}", ${genericFor(name)}`;

// ---------- Google Fonts <link> in the page head ----------
const GF = 'https://fonts.googleapis.com/css2';
const isGoogleLink = (n) => isTag(n, 'link') && String(n.attrs.href || '').startsWith(GF);

export function googleFonts(project) {
  const link = project.head.find(isGoogleLink);
  if (!link) return [];
  const out = [];
  for (const part of String(link.attrs.href).split('?')[1].split('&')) {
    if (!part.startsWith('family=')) continue;
    const [rawName, spec] = part.slice(7).split(':');
    const weights = spec && spec.includes('@') ? spec.split('@')[1].split(';') : ['400'];
    out.push({ name: decodeURIComponent(rawName.replace(/\+/g, ' ')), weights });
  }
  return out;
}

function writeGoogleFonts(project, fonts) {
  project.head = project.head.filter((n) => !isGoogleLink(n) && !(isTag(n, 'link') && n.attrs.rel === 'preconnect' && /fonts\.(googleapis|gstatic)\.com/.test(n.attrs.href || '')));
  if (!fonts.length) return;
  const q = fonts.map((f) => `family=${encodeURIComponent(f.name).replace(/%20/g, '+')}:wght@${[...new Set(f.weights)].sort().join(';')}`).join('&');
  project.head.push(
    createElement('link', { rel: 'preconnect', href: 'https://fonts.googleapis.com' }),
    createElement('link', { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: '' }),
    createElement('link', { rel: 'stylesheet', href: `${GF}?${q}&display=swap` })
  );
}

export function addGoogleFont(name, weights) {
  commit(() => {
    const list = googleFonts(S.project).filter((f) => f.name.toLowerCase() !== name.toLowerCase());
    list.push({ name, weights });
    writeGoogleFonts(S.project, list);
  });
}
export function removeGoogleFont(name) {
  commit(() => writeGoogleFonts(S.project, googleFonts(S.project).filter((f) => f.name !== name)));
}

// ---------- @font-face rules from font files ----------
export function projectFontFaces(project) {
  const out = [];
  for (const it of project.sheet) {
    if (it.type !== 'raw' || !/^@font-face/i.test(it.text)) continue;
    const fam = /font-family\s*:\s*["']?([^"';}]+)["']?/i.exec(it.text);
    if (fam) out.push(fam[1].trim());
  }
  return out;
}

const FORMATS = { woff2: 'woff2', woff: 'woff', ttf: 'truetype', otf: 'opentype' };
export function addFontFace(project, family, relPath) {
  const ext = relPath.split('.').pop().toLowerCase();
  const text = `@font-face {\n  font-family: "${family}";\n  src: url("${relPath}") format("${FORMATS[ext] || 'truetype'}");\n  font-weight: 400;\n  font-style: normal;\n  font-display: swap;\n}`;
  if (!project.sheet.some((it) => it.type === 'raw' && it.text.includes(`"${family}"`) && /^@font-face/i.test(it.text))) {
    const first = project.sheet.findIndex((it) => it.type === 'rule' || it.type === 'at');
    const item = { type: 'raw', text };
    if (first < 0) project.sheet.push(item); else project.sheet.splice(first, 0, item);
  }
}

// ---------- fonts installed on this computer ----------
let installedCache = null;
export async function installedFonts() {
  if (installedCache) return installedCache;
  if (!window.queryLocalFonts) return (installedCache = []);
  try {
    const list = await window.queryLocalFonts();
    installedCache = [...new Set(list.map((f) => f.family))].sort((a, b) => a.localeCompare(b));
  } catch { installedCache = []; }
  return installedCache;
}

// Names for the font-family suggestion list.
export function knownFamilies(project) {
  return [...new Set([
    ...projectFontFaces(project), ...googleFonts(project).map((f) => f.name), ...WEB_SAFE.map(([n]) => n), ...(installedCache || [])
  ])];
}

// ---------- the dialog ----------
export function openFontManager({ onPick }) {
  const body = h('div', { class: 'fm-body' });
  const tabs = ['Google Fonts', 'Your fonts', 'This computer'];
  let tab = 0;
  const tabBar = h('div', { class: 'ltabs' }, tabs.map((t, i) => {
    const b = h('button', { class: 'ltab' + (i === 0 ? ' active' : ''), text: t });
    b.addEventListener('click', () => { tab = i; [...tabBar.children].forEach((x, k) => x.classList.toggle('active', k === i)); draw(); });
    return b;
  }));
  const close = h('button', { text: 'Close' });
  const back = h('div', { class: 'modal-back' }, [
    h('div', { class: 'modal fm', role: 'dialog', 'aria-label': 'Fonts' }, [
      h('h3', { text: 'Fonts' }), tabBar, body, h('div', { class: 'mbtns' }, [close])
    ])
  ]);
  const shut = () => back.remove();
  close.addEventListener('click', shut);
  back.addEventListener('mousedown', (e) => { if (e.target === back) shut(); });

  const pickBtn = (name, extra) => {
    const b = h('button', { class: 'fm-item' }, [h('span', { class: 'fm-name', text: name }), extra ? h('span', { class: 'fm-sub', text: extra }) : null]);
    b.style.fontFamily = stackFor(name);
    b.addEventListener('click', () => { onPick(stackFor(name)); shut(); });
    return b;
  };

  function draw() {
    body.textContent = '';
    if (tab === 0) drawGoogle();
    else if (tab === 1) drawProject();
    else drawInstalled();
  }

  function drawGoogle() {
    body.appendChild(h('p', { class: 'tip', text: 'Google Fonts load from the internet. They are added to your page as one <link> tag, so visitors get them too.' }));
    const nameIn = h('input', { type: 'text', placeholder: 'Font name, e.g. Vazirmatn', spellcheck: 'false' });
    const weights = ['300', '400', '500', '600', '700', '800'];
    const checks = weights.map((w) => {
      const c = h('input', { type: 'checkbox', value: w });
      c.checked = w === '400' || w === '700';
      return h('label', { class: 'wchk' }, [c, h('span', { text: w })]);
    });
    const add = h('button', { class: 'primary', text: 'Add and use' });
    add.addEventListener('click', () => {
      const name = nameIn.value.trim();
      if (!name) { nameIn.classList.add('err'); return; }
      const w = checks.map((l) => l.firstChild).filter((c) => c.checked).map((c) => c.value);
      addGoogleFont(name, w.length ? w : ['400']);
      onPick(stackFor(name));
      toast(`${name} added to the page`);
      shut();
    });
    body.appendChild(h('div', { class: 'line' }, [nameIn]));
    body.appendChild(h('div', { class: 'wrow' }, [h('span', { text: 'Weights' }), ...checks]));
    body.appendChild(h('div', { class: 'mbtns left' }, [add]));
    body.appendChild(h('div', { class: 'group-title', text: 'Popular' }));
    const grid = h('div', { class: 'fm-grid' });
    for (const n of POPULAR) {
      const b = h('button', { class: 'fm-item small' }, [h('span', { class: 'fm-name', text: n })]);
      b.addEventListener('click', () => { nameIn.value = n; });
      grid.appendChild(b);
    }
    body.appendChild(grid);
    const used = googleFonts(S.project);
    if (used.length) {
      body.appendChild(h('div', { class: 'group-title', text: 'Used in this page' }));
      for (const f of used) {
        const rm = h('button', { class: 'mini', title: 'Remove from the page' });
        rm.innerHTML = icon('trash', 13);
        rm.addEventListener('click', () => { removeGoogleFont(f.name); draw(); });
        body.appendChild(h('div', { class: 'line' }, [pickBtn(f.name, f.weights.join(', ')), rm]));
      }
    }
  }

  function drawProject() {
    const faces = projectFontFaces(S.project);
    if (!faces.length) body.appendChild(h('p', { class: 'tip', text: 'No font files yet. Open a folder, then right-click a .woff2 / .ttf / .otf file in the Files panel and choose "Use as font".' }));
    faces.forEach((n) => body.appendChild(pickBtn(n, '@font-face')));
  }

  async function drawInstalled() {
    body.appendChild(h('p', { class: 'tip warn', text: 'These fonts are on your computer only. Visitors will see a fallback unless you also add the font file or a Google Font.' }));
    const list = await installedFonts();
    if (tab !== 2) return;
    if (!list.length) { body.appendChild(h('p', { class: 'tip', text: 'Installed fonts could not be listed on this system.' })); return; }
    const filter = h('input', { type: 'text', placeholder: 'Search installed fonts', spellcheck: 'false' });
    const box = h('div', { class: 'fm-list' });
    const fill = () => {
      box.textContent = '';
      const q = filter.value.toLowerCase();
      list.filter((n) => n.toLowerCase().includes(q)).slice(0, 200).forEach((n) => box.appendChild(pickBtn(n)));
    };
    filter.addEventListener('input', fill);
    body.appendChild(filter);
    body.appendChild(box);
    fill();
  }

  document.body.appendChild(back);
  draw();
}

export { parseCss };
