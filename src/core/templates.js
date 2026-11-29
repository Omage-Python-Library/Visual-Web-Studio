import { createElement as el, createText as t } from './tree.js';

const IMG =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='600' height='400'%3E%3Crect width='100%25' height='100%25' fill='%23d9dde3'/%3E%3C/svg%3E";

const h = (tag, text, attrs) => el(tag, attrs || {}, text ? [t(text)] : []);
const input = (type, extra = {}) => el('input', { type, name: type, ...extra });
const field = (labelText, control) => el('label', {}, [t(labelText + ' '), control]);

// A template: { id, label, cat, tag (for the info text), make(), css? }
// `css` is merged into the stylesheet when the template is added (existing selectors are kept).
const T = (id, label, cat, tag, make, css) => ({ id, label, cat, tag, make, css });

export const CATEGORIES = ['Layout', 'Text', 'Lists', 'Links and media', 'Forms', 'Tables', 'Interactive', 'Components'];

export const TEMPLATES = [
  // ---- Layout ----
  T('container', 'Container', 'Layout', 'div', () => el('div')),
  T('section', 'Section', 'Layout', 'section', () => el('section', {}, [h('h2', 'Section title'), h('p', 'Section text goes here.')])),
  T('article', 'Article', 'Layout', 'article', () => el('article', {}, [h('h2', 'Article title'), h('p', 'Article text goes here.')])),
  T('aside', 'Aside', 'Layout', 'aside', () => el('aside', {}, [h('p', 'Side note.')])),
  T('header', 'Header', 'Layout', 'header', () => el('header', {}, [h('h1', 'Site title')])),
  T('nav', 'Nav', 'Layout', 'nav', () => el('nav', {}, [h('a', 'Home', { href: '#' }), h('a', 'About', { href: '#' }), h('a', 'Contact', { href: '#' })])),
  T('main', 'Main', 'Layout', 'main', () => el('main', {}, [h('h2', 'Main content')])),
  T('footer', 'Footer', 'Layout', 'footer', () => el('footer', {}, [h('p', '\u00a9 Your name')])),
  T('hgroup', 'Heading group', 'Layout', 'hgroup', () => el('hgroup', {}, [h('h2', 'Title'), h('p', 'Tagline')])),
  T('divider', 'Divider', 'Layout', 'hr', () => el('hr')),

  // ---- Text ----
  ...[1, 2, 3, 4, 5, 6].map((n) => T('h' + n, 'Heading ' + n, 'Text', 'h' + n, () => h('h' + n, 'Heading ' + n))),
  T('paragraph', 'Paragraph', 'Text', 'p', () => h('p', 'Write something here.')),
  T('span', 'Text (span)', 'Text', 'span', () => h('span', 'Text')),
  T('strong', 'Strong', 'Text', 'strong', () => h('strong', 'Important')),
  T('em', 'Emphasis', 'Text', 'em', () => h('em', 'Emphasis')),
  T('small', 'Small print', 'Text', 'small', () => h('small', 'Fine print')),
  T('mark', 'Highlight', 'Text', 'mark', () => h('mark', 'Highlighted')),
  T('code', 'Code', 'Text', 'code', () => h('code', 'const x = 1;')),
  T('pre', 'Preformatted', 'Text', 'pre', () => h('pre', 'Line one\n  Line two')),
  T('kbd', 'Keyboard key', 'Text', 'kbd', () => h('kbd', 'Ctrl+S')),
  T('blockquote', 'Block quote', 'Text', 'blockquote', () => el('blockquote', {}, [h('p', 'A memorable quotation.')])),
  T('q', 'Inline quote', 'Text', 'q', () => h('q', 'A short quote')),
  T('cite', 'Citation', 'Text', 'cite', () => h('cite', 'Title of a work')),
  T('abbr', 'Abbreviation', 'Text', 'abbr', () => h('abbr', 'HTML', { title: 'HyperText Markup Language' })),
  T('time', 'Date / time', 'Text', 'time', () => h('time', 'January 1, 2026', { datetime: '2026-01-01' })),
  T('sub', 'Subscript', 'Text', 'sub', () => h('sub', '2')),
  T('sup', 'Superscript', 'Text', 'sup', () => h('sup', '2')),
  T('del', 'Deleted text', 'Text', 'del', () => h('del', 'Old text')),
  T('ins', 'Inserted text', 'Text', 'ins', () => h('ins', 'New text')),
  T('br', 'Line break', 'Text', 'br', () => el('br')),
  T('address', 'Address', 'Text', 'address', () => el('address', {}, [t('Your Street 1, Your City')])),

  // ---- Lists ----
  T('ul', 'Bullet list', 'Lists', 'ul', () => el('ul', {}, [h('li', 'Item one'), h('li', 'Item two'), h('li', 'Item three')])),
  T('ol', 'Numbered list', 'Lists', 'ol', () => el('ol', {}, [h('li', 'First'), h('li', 'Second'), h('li', 'Third')])),
  T('li', 'List item', 'Lists', 'li', () => h('li', 'List item')),
  T('dl', 'Description list', 'Lists', 'dl', () => el('dl', {}, [h('dt', 'Term'), h('dd', 'Description')])),

  // ---- Links and media ----
  T('link', 'Link', 'Links and media', 'a', () => h('a', 'Link', { href: '#' })),
  T('image', 'Image', 'Links and media', 'img', () => el('img', { src: IMG, alt: '', width: '600', height: '400' })),
  T('picture', 'Picture', 'Links and media', 'picture', () => el('picture', {}, [el('source', { srcset: IMG, media: '(min-width: 800px)' }), el('img', { src: IMG, alt: '', width: '600', height: '400' })])),
  T('figure', 'Figure + caption', 'Links and media', 'figure', () => el('figure', {}, [el('img', { src: IMG, alt: '', width: '600', height: '400' }), h('figcaption', 'Caption')])),
  T('video', 'Video', 'Links and media', 'video', () => el('video', { controls: '', width: '640' }, [t('Your browser does not support video.')])),
  T('audio', 'Audio', 'Links and media', 'audio', () => el('audio', { controls: '' }, [t('Your browser does not support audio.')])),
  T('iframe', 'Embed (iframe)', 'Links and media', 'iframe', () => el('iframe', { src: 'about:blank', title: 'Embedded content', width: '600', height: '400', loading: 'lazy' })),
  T('canvas', 'Canvas', 'Links and media', 'canvas', () => el('canvas', { width: '300', height: '150' })),
  T('svgicon', 'SVG icon', 'Links and media', 'svg', () => {
    const circle = el('circle', { cx: '12', cy: '12', r: '9' });
    const hands = el('path', { d: 'M12 7v5l3 2' });
    circle.selfClosing = true;
    hands.selfClosing = true;
    return el('svg', { xmlns: 'http://www.w3.org/2000/svg', viewBox: '0 0 24 24', width: '24', height: '24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'aria-hidden': 'true' }, [circle, hands]);
  }),

  // ---- Forms ----
  T('form', 'Form', 'Forms', 'form', () => el('form', {}, [input('email', { placeholder: 'Email', required: '' }), h('button', 'Send', { type: 'submit' })])),
  T('label', 'Label', 'Forms', 'label', () => h('label', 'Label')),
  T('input-text', 'Text input', 'Forms', 'input', () => input('text', { name: 'text', placeholder: 'Type here' })),
  T('input-email', 'Email input', 'Forms', 'input', () => input('email', { placeholder: 'name@example.com' })),
  T('input-password', 'Password', 'Forms', 'input', () => input('password', { placeholder: 'Password', autocomplete: 'current-password' })),
  T('input-number', 'Number input', 'Forms', 'input', () => input('number', { min: '0', max: '100' })),
  T('input-tel', 'Phone input', 'Forms', 'input', () => input('tel', { placeholder: 'Phone' })),
  T('input-url', 'URL input', 'Forms', 'input', () => input('url', { placeholder: 'https://' })),
  T('input-search', 'Search input', 'Forms', 'input', () => input('search', { placeholder: 'Search' })),
  T('input-date', 'Date picker', 'Forms', 'input', () => input('date')),
  T('input-time', 'Time picker', 'Forms', 'input', () => input('time')),
  T('input-color', 'Color picker', 'Forms', 'input', () => input('color')),
  T('input-range', 'Slider', 'Forms', 'input', () => input('range', { min: '0', max: '100' })),
  T('input-file', 'File upload', 'Forms', 'input', () => input('file')),
  T('checkbox', 'Checkbox', 'Forms', 'input', () => el('label', {}, [input('checkbox', { name: 'agree' }), t(' I agree')])),
  T('radio', 'Radio button', 'Forms', 'input', () => el('label', {}, [input('radio', { name: 'choice' }), t(' Option')])),
  T('textarea', 'Text area', 'Forms', 'textarea', () => el('textarea', { name: 'message', rows: '4', placeholder: 'Message' })),
  T('select', 'Dropdown', 'Forms', 'select', () => el('select', { name: 'choice' }, [h('option', 'Option A', { value: 'a' }), h('option', 'Option B', { value: 'b' })])),
  T('datalist', 'Suggestions list', 'Forms', 'datalist', () => el('datalist', { id: 'suggestions' }, [h('option', '', { value: 'One' }), h('option', '', { value: 'Two' })])),
  T('button', 'Button', 'Forms', 'button', () => h('button', 'Button', { type: 'button' })),
  T('submit', 'Submit button', 'Forms', 'button', () => h('button', 'Submit', { type: 'submit' })),
  T('fieldset', 'Fieldset', 'Forms', 'fieldset', () => el('fieldset', {}, [h('legend', 'Group title'), input('text', { name: 'item', placeholder: 'Item' })])),
  T('progress', 'Progress bar', 'Forms', 'progress', () => el('progress', { value: '40', max: '100' })),
  T('meter', 'Meter', 'Forms', 'meter', () => el('meter', { value: '0.6', min: '0', max: '1' })),
  T('output', 'Output', 'Forms', 'output', () => h('output', '0', { name: 'result' })),

  // ---- Tables ----
  T('table', 'Table', 'Tables', 'table', () => el('table', {}, [
    h('caption', 'Table title'),
    el('thead', {}, [el('tr', {}, [h('th', 'Name', { scope: 'col' }), h('th', 'Value', { scope: 'col' })])]),
    el('tbody', {}, [el('tr', {}, [h('td', 'Item'), h('td', '0')]), el('tr', {}, [h('td', 'Item'), h('td', '0')])])
  ])),
  T('tr', 'Table row', 'Tables', 'tr', () => el('tr', {}, [h('td', 'Cell'), h('td', 'Cell')])),
  T('td', 'Table cell', 'Tables', 'td', () => h('td', 'Cell')),
  T('th', 'Header cell', 'Tables', 'th', () => h('th', 'Header', { scope: 'col' })),

  // ---- Interactive ----
  T('details', 'Show / hide box', 'Interactive', 'details', () => el('details', {}, [h('summary', 'Click to open'), h('p', 'Hidden content.')])),
  T('dialog', 'Dialog (popup)', 'Interactive', 'dialog', () => el('dialog', { open: '' }, [h('p', 'Dialog content'), h('button', 'Close', { type: 'button' })])),

  // ---- Components (several elements plus their CSS) ----
  T('c-navbar', 'Navbar', 'Components', 'nav', () => el('nav', { class: 'navbar' }, [
    h('a', 'Brand', { class: 'brand', href: '#' }),
    el('ul', { class: 'nav-links' }, [el('li', {}, [h('a', 'Home', { href: '#' })]), el('li', {}, [h('a', 'About', { href: '#' })]), el('li', {}, [h('a', 'Contact', { href: '#' })])])
  ]), `.navbar { display: flex; align-items: center; justify-content: space-between; padding: 16px 32px; background: #111827; color: #fff; }
.navbar .brand { font-weight: 700; font-size: 20px; color: #fff; text-decoration: none; }
.nav-links { display: flex; gap: 24px; margin: 0; padding: 0; list-style: none; }
.nav-links a { color: #d1d5db; text-decoration: none; transition: color .2s ease; }
.nav-links a:hover { color: #fff; }
@media (max-width: 640px) { .navbar { flex-direction: column; gap: 12px; } }`),
  T('c-hero', 'Hero', 'Components', 'section', () => el('section', { class: 'hero' }, [
    h('h1', 'Build something great'), h('p', 'A short sentence that explains what you offer.'), h('a', 'Get started', { class: 'btn', href: '#' })
  ]), `.hero { padding: 96px 32px; text-align: center; background: linear-gradient(135deg, #6366f1, #d946ef); color: #fff; }
.hero h1 { margin: 0 0 12px; font-size: 44px; }
.hero p { margin: 0 0 24px; font-size: 18px; }
.btn { display: inline-block; padding: 12px 24px; border-radius: 8px; background: #6366f1; color: #fff; font-weight: 700; text-decoration: none; transition: transform .2s ease, box-shadow .2s ease; }
.btn:hover { transform: translateY(-2px); box-shadow: 0 8px 18px rgba(0, 0, 0, .2); }
.hero .btn { background: #fff; color: #4f46e5; }
@media (max-width: 640px) { .hero { padding: 56px 20px; } .hero h1 { font-size: 30px; } }`),
  T('c-card', 'Card', 'Components', 'article', () => el('article', { class: 'card' }, [
    el('img', { src: IMG, alt: '', width: '600', height: '400' }),
    el('div', { class: 'card-body' }, [h('h3', 'Card title'), h('p', 'Short description of this card.'), h('a', 'Learn more', { class: 'btn', href: '#' })])
  ]), `.card { max-width: 340px; border-radius: 12px; overflow: hidden; background: #fff; box-shadow: 0 6px 18px rgba(0, 0, 0, .12); }
.card img { display: block; width: 100%; height: auto; }
.card-body { padding: 20px; }
.card-body h3 { margin: 0 0 8px; }
.card-body p { margin: 0 0 16px; color: #4b5563; }
.btn { display: inline-block; padding: 12px 24px; border-radius: 8px; background: #6366f1; color: #fff; font-weight: 700; text-decoration: none; transition: transform .2s ease, box-shadow .2s ease; }
.btn:hover { transform: translateY(-2px); box-shadow: 0 8px 18px rgba(0, 0, 0, .2); }`),
  T('c-columns', 'Two columns', 'Components', 'div', () => el('div', { class: 'columns' }, [
    el('div', { class: 'column' }, [h('h3', 'Column one'), h('p', 'Text for the first column.')]),
    el('div', { class: 'column' }, [h('h3', 'Column two'), h('p', 'Text for the second column.')])
  ]), `.columns { display: flex; gap: 24px; padding: 32px; }
.column { flex: 1; }
@media (max-width: 640px) { .columns { flex-direction: column; } }`),
  T('c-grid', 'Three-column grid', 'Components', 'div', () => el('div', { class: 'grid' }, [
    el('div', { class: 'grid-item' }, [h('h3', 'One'), h('p', 'Text')]), el('div', { class: 'grid-item' }, [h('h3', 'Two'), h('p', 'Text')]), el('div', { class: 'grid-item' }, [h('h3', 'Three'), h('p', 'Text')])
  ]), `.grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 24px; padding: 32px; }
.grid-item { padding: 24px; border-radius: 12px; background: #f3f4f6; }
@media (max-width: 900px) { .grid { grid-template-columns: repeat(2, 1fr); } }
@media (max-width: 640px) { .grid { grid-template-columns: 1fr; } }`),
  T('c-button', 'Styled button', 'Components', 'a', () => h('a', 'Click me', { class: 'btn', href: '#' }),
    `.btn { display: inline-block; padding: 12px 24px; border-radius: 8px; background: #6366f1; color: #fff; font-weight: 700; text-decoration: none; transition: transform .2s ease, box-shadow .2s ease; }
.btn:hover { transform: translateY(-2px); box-shadow: 0 8px 18px rgba(0, 0, 0, .2); }`),
  T('c-form', 'Contact form', 'Components', 'form', () => el('form', { class: 'form' }, [
    field('Name', input('text', { name: 'name', required: '' })), field('Email', input('email', { name: 'email', required: '' })),
    field('Message', el('textarea', { name: 'message', rows: '4' })), h('button', 'Send', { type: 'submit', class: 'btn' })
  ]), `.form { display: grid; gap: 16px; max-width: 420px; padding: 32px; }
.form label { display: grid; gap: 6px; font-weight: 600; }
.form input, .form textarea { padding: 10px 12px; border: 1px solid #d1d5db; border-radius: 8px; font: inherit; }
.form input:focus, .form textarea:focus { outline: 2px solid #6366f1; outline-offset: 1px; }
.btn { display: inline-block; padding: 12px 24px; border-radius: 8px; background: #6366f1; color: #fff; font-weight: 700; text-decoration: none; border: 0; cursor: pointer; }`),
  T('c-testimonial', 'Testimonial', 'Components', 'blockquote', () => el('blockquote', { class: 'testimonial' }, [h('p', '"This tool made building my page easy."'), h('cite', 'Happy customer')]),
    `.testimonial { margin: 32px; padding: 24px; border-left: 4px solid #6366f1; background: #f9fafb; font-size: 18px; }
.testimonial cite { display: block; margin-top: 12px; font-size: 14px; color: #6b7280; font-style: normal; }`)
];

export const templateById = (id) => TEMPLATES.find((x) => x.id === id);
