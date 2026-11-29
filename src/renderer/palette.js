// Elements tab: ~90 elements in categories, searchable, with a short explanation on hover.
import { TEMPLATES, CATEGORIES } from '../core/templates.js';
import { describeTag } from '../core/taginfo.js';
import { addTemplate, beginPaletteDrag } from './canvas.js';
import { icon } from './icons.js';
import { h } from './util.js';

const CAT_ICON = { Layout: 'layout', Text: 'type', Lists: 'list', 'Links and media': 'image', Forms: 'input', Tables: 'table', Interactive: 'select', Components: 'wrap' };
const TAG_ICON = {
  div: 'square', section: 'layout', article: 'layout', aside: 'layout', header: 'layout', footer: 'layout', main: 'layout', nav: 'nav', hr: 'minus',
  a: 'link', img: 'image', picture: 'image', figure: 'image', video: 'image', audio: 'image', iframe: 'image', canvas: 'image', svg: 'image',
  ul: 'list', ol: 'list', li: 'list', dl: 'list', button: 'button', input: 'input', textarea: 'paragraph', select: 'select', form: 'form', table: 'table',
  h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', h5: 'heading', h6: 'heading', p: 'paragraph'
};

const grid = document.getElementById('paletteGrid');
const search = document.getElementById('paletteSearch');
const collapsed = new Set(JSON.parse(localStorage.getItem('fst-pal-collapsed') || '[]'));

function render() {
  const q = search.value.trim().toLowerCase();
  grid.textContent = '';
  let shown = 0;
  for (const cat of CATEGORIES) {
    const items = TEMPLATES.filter((t) => t.cat === cat && (!q || t.label.toLowerCase().includes(q) || t.tag.includes(q) || t.id.includes(q) || describeTag(t.tag).toLowerCase().includes(q)));
    if (!items.length) continue;
    const closed = !q && collapsed.has(cat);
    const title = h('button', { class: 'group-title' });
    title.innerHTML = `${icon(closed ? 'chevr' : 'chevd', 12)}<span>${cat}</span><em>${items.length}</em>`;
    title.addEventListener('click', () => {
      if (collapsed.has(cat)) collapsed.delete(cat); else collapsed.add(cat);
      localStorage.setItem('fst-pal-collapsed', JSON.stringify([...collapsed]));
      render();
    });
    grid.appendChild(title);
    if (closed) continue;
    for (const t of items) {
      shown++;
      const b = h('button', { class: 'chipbtn', title: `<${t.tag}>: ${describeTag(t.tag)}` });
      b.innerHTML = icon(TAG_ICON[t.tag] || CAT_ICON[cat] || 'square', 15) + `<span>${t.label}</span>`;
      b.addEventListener('mousedown', (e) => beginPaletteDrag(e, t));
      grid.appendChild(b);
    }
  }
  if (!shown && q) grid.appendChild(h('p', { class: 'tip', text: 'No elements match your search.' }));
}

export function initPalette() {
  search.addEventListener('input', render);
  render();
}

export function focusPaletteSearch() {
  search.value = '';
  render();
  search.focus();
}

export { addTemplate };
