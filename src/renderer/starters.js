// Starter pages for File > New, and the Page settings dialog.
import { S, commit } from './state.js';
import { h } from './util.js';
import { createProject, projectFromHtml, ensureHead } from '../core/project.js';
import { createElement, isTag } from '../core/tree.js';
import { contributions } from './omg/state.js';

const BASE_CSS = `*, *::before, *::after { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; line-height: 1.5; color: #1f2430; }
img { max-width: 100%; height: auto; }
a { color: #4f46e5; }
.btn { display: inline-block; padding: 12px 24px; border-radius: 8px; background: #6366f1; color: #fff; font-weight: 700; text-decoration: none; transition: transform .2s ease, box-shadow .2s ease; }
.btn:hover { transform: translateY(-2px); box-shadow: 0 8px 18px rgba(0, 0, 0, .2); }
.container { max-width: 1040px; margin: 0 auto; padding: 0 24px; }
`;
const IMG = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='600' height='400'%3E%3Crect width='100%25' height='100%25' fill='%23d9dde3'/%3E%3C/svg%3E";
const page = (title, body) => `<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="UTF-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${title}</title>\n<link rel="stylesheet" href="style.css">\n</head>\n<body>\n${body}\n</body>\n</html>`;

const STARTERS = [
  { id: 'blank', name: 'Blank page', desc: 'A clean page with a heading. Start from nothing.', color: 'linear-gradient(135deg,#e5e7eb,#f9fafb)' },
  {
    id: 'landing', name: 'Landing page', desc: 'Navbar, hero, three features and a footer.', color: 'linear-gradient(135deg,#6366f1,#d946ef)',
    html: page('My product', `<header class="navbar"><a class="brand" href="#">Brand</a><nav><ul class="nav-links"><li><a href="#features">Features</a></li><li><a href="#contact">Contact</a></li></ul></nav></header>
<main>
<section class="hero"><h1>Build something great</h1><p>A short sentence that explains what you offer.</p><a class="btn" href="#features">Get started</a></section>
<section class="container features" id="features"><h2>Why choose us</h2><div class="grid"><article class="feature"><h3>Fast</h3><p>Explain the first benefit here.</p></article><article class="feature"><h3>Simple</h3><p>Explain the second benefit here.</p></article><article class="feature"><h3>Reliable</h3><p>Explain the third benefit here.</p></article></div></section>
</main>
<footer class="site-footer" id="contact"><p>\u00a9 Your name. Contact: hello@example.com</p></footer>`),
    css: `.navbar { display: flex; align-items: center; justify-content: space-between; padding: 16px 32px; background: #111827; color: #fff; }
.brand { font-weight: 700; font-size: 20px; color: #fff; text-decoration: none; }
.nav-links { display: flex; gap: 24px; margin: 0; padding: 0; list-style: none; }
.nav-links a { color: #d1d5db; text-decoration: none; transition: color .2s ease; }
.nav-links a:hover { color: #fff; }
.hero { padding: 96px 32px; text-align: center; background: linear-gradient(135deg, #6366f1, #d946ef); color: #fff; }
.hero h1 { margin: 0 0 12px; font-size: 44px; }
.hero p { margin: 0 0 24px; font-size: 18px; }
.hero .btn { background: #fff; color: #4f46e5; }
.features { padding-top: 64px; padding-bottom: 64px; }
.grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 24px; }
.feature { padding: 24px; border-radius: 12px; background: #f3f4f6; }
.site-footer { padding: 24px; text-align: center; background: #111827; color: #9ca3af; }
@media (max-width: 1024px) { .grid { grid-template-columns: repeat(2, 1fr); } }
@media (max-width: 640px) { .navbar { flex-direction: column; gap: 12px; } .grid { grid-template-columns: 1fr; } .hero { padding: 56px 20px; } .hero h1 { font-size: 30px; } }`
  },
  {
    id: 'portfolio', name: 'Portfolio', desc: 'Intro, project cards and a contact form.', color: 'linear-gradient(135deg,#22d3ee,#6366f1)',
    html: page('My portfolio', `<header class="intro"><div class="container"><h1>Hi, I'm Your Name</h1><p>Designer and developer. I build clear, friendly websites.</p></div></header>
<main class="container">
<section><h2>Projects</h2><div class="cards"><article class="card"><img src="${IMG}" alt="" width="600" height="400"><div class="card-body"><h3>Project one</h3><p>A short description.</p></div></article><article class="card"><img src="${IMG}" alt="" width="600" height="400"><div class="card-body"><h3>Project two</h3><p>A short description.</p></div></article><article class="card"><img src="${IMG}" alt="" width="600" height="400"><div class="card-body"><h3>Project three</h3><p>A short description.</p></div></article></div></section>
<section><h2>Contact</h2><form class="form"><label>Name <input type="text" name="name" required></label><label>Email <input type="email" name="email" required></label><label>Message <textarea name="message" rows="4"></textarea></label><button class="btn" type="submit">Send</button></form></section>
</main>
<footer class="site-footer"><p>\u00a9 Your name</p></footer>`),
    css: `.intro { padding: 80px 0; background: #0f172a; color: #fff; }
.intro h1 { margin: 0 0 8px; font-size: 40px; }
main section { padding: 48px 0; }
.cards { display: grid; grid-template-columns: repeat(3, 1fr); gap: 24px; }
.card { border-radius: 12px; overflow: hidden; background: #fff; box-shadow: 0 6px 18px rgba(0, 0, 0, .12); transition: transform .2s ease; }
.card:hover { transform: translateY(-4px); }
.card img { display: block; width: 100%; }
.card-body { padding: 16px 20px 20px; }
.form { display: grid; gap: 14px; max-width: 420px; }
.form label { display: grid; gap: 6px; font-weight: 600; }
.form input, .form textarea { padding: 10px 12px; border: 1px solid #d1d5db; border-radius: 8px; font: inherit; }
.site-footer { padding: 24px; text-align: center; color: #6b7280; }
@media (max-width: 900px) { .cards { grid-template-columns: repeat(2, 1fr); } }
@media (max-width: 640px) { .cards { grid-template-columns: 1fr; } .intro { padding: 48px 0; } }`
  },
  {
    id: 'blog', name: 'Blog post', desc: 'Header, article with sidebar and footer.', color: 'linear-gradient(135deg,#f59e0b,#ef4444)',
    html: page('My blog', `<header class="site-header"><div class="container"><a class="brand" href="#">My blog</a></div></header>
<div class="container layout"><main><article><h1>A great title for your post</h1><p class="meta">Published <time datetime="2026-01-01">January 1, 2026</time></p><p>Start writing here. Use headings to break the text into sections.</p><h2>A section heading</h2><p>More text goes here.</p></article></main>
<aside class="side"><h2>About</h2><p>A short note about the author.</p></aside></div>
<footer class="site-footer"><p>\u00a9 Your name</p></footer>`),
    css: `.site-header { padding: 18px 0; border-bottom: 1px solid #e5e7eb; }
.brand { font-weight: 700; font-size: 20px; text-decoration: none; color: #111827; }
.layout { display: grid; grid-template-columns: 1fr 280px; gap: 40px; padding-top: 40px; padding-bottom: 40px; }
article h1 { margin-top: 0; font-size: 36px; line-height: 1.2; }
.meta { color: #6b7280; }
.side { padding: 20px; border-radius: 12px; background: #f9fafb; align-self: start; }
.site-footer { padding: 24px; text-align: center; color: #6b7280; border-top: 1px solid #e5e7eb; }
@media (max-width: 800px) { .layout { grid-template-columns: 1fr; } }`
  }
];

export function showStarters() {
  return new Promise((resolve) => {
    const close = (v) => { back.remove(); resolve(v); };
    const fromExtensions = contributions.list('templates').map((c) => ({ id: 'ext:' + c.fullId, name: c.data.title || c.id, desc: c.data.description || `Template from ${c.ext}`, color: 'linear-gradient(135deg,#0ea5e9,#22d3ee)', html: c.data.htmlText, css: c.data.cssText, ext: true }));
    const grid = h('div', { class: 'starters' }, [...STARTERS, ...fromExtensions].map((s) => {
      const t = h('div', { class: 'thumb' });
      t.style.background = s.color;
      const b = h('button', { class: 'starter' }, [t, h('b', { text: s.name }), h('span', { text: s.desc })]);
      b.addEventListener('click', () => {
        if (s.id === 'blank') close(createProject());
        else { const { project } = projectFromHtml(s.html, (s.ext ? '' : BASE_CSS) + s.css, { name: 'Untitled' }); if (!s.ext) project.title = s.name; close(project); }
      });
      return b;
    }));
    const cancel = h('button', { text: 'Cancel' });
    cancel.addEventListener('click', () => close(null));
    const back = h('div', { class: 'modal-back' }, [h('div', { class: 'modal wide', role: 'dialog', 'aria-label': 'New project' }, [
      h('h3', { text: 'Start a new page' }), h('p', { class: 'tip', text: 'Pick a starting point. You can change everything afterwards.' }), grid, h('div', { class: 'mbtns' }, [cancel])
    ])]);
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(null); });
    document.body.appendChild(back);
  });
}

export function pageSettings() {
  const p = S.project;
  const meta = p.head.find((n) => isTag(n, 'meta') && String(n.attrs.name).toLowerCase() === 'description');
  const title = h('input', { type: 'text', value: p.title, spellcheck: 'false' });
  const lang = h('input', { type: 'text', value: p.lang || 'en', spellcheck: 'false', placeholder: 'en, fa, ar, de ...' });
  const dir = h('select');
  [['', 'Left to right (default)'], ['rtl', 'Right to left (Persian, Arabic, Hebrew)'], ['auto', 'Automatic']].forEach(([v, l]) => dir.appendChild(h('option', { value: v, text: l })));
  dir.value = p.htmlAttrs.dir || '';
  const desc = h('input', { type: 'text', value: meta ? meta.attrs.content || '' : '', spellcheck: 'false', placeholder: 'A sentence shown in search results' });
  const row = (l, c) => h('div', { class: 'setrow' }, [h('label', { text: l }), c]);
  const ok = h('button', { class: 'primary', text: 'Apply' });
  const cancel = h('button', { text: 'Cancel' });
  const back = h('div', { class: 'modal-back' }, [h('div', { class: 'modal', role: 'dialog', 'aria-label': 'Page settings' }, [
    h('h3', { text: 'Page settings' }), row('Title', title), row('Language', lang), row('Direction', dir), row('Description', desc),
    h('p', { class: 'tip', text: 'For Persian or Arabic pages choose "Right to left": text, lists and layout flip automatically.' }),
    h('div', { class: 'mbtns' }, [cancel, ok])
  ])]);
  const close = () => back.remove();
  cancel.addEventListener('click', close);
  back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
  ok.addEventListener('click', () => {
    commit(() => {
      p.title = title.value;
      p.lang = lang.value.trim() || 'en';
      if (dir.value) p.htmlAttrs.dir = dir.value; else delete p.htmlAttrs.dir;
      const m = p.head.find((n) => isTag(n, 'meta') && String(n.attrs.name).toLowerCase() === 'description');
      if (desc.value.trim()) { if (m) m.attrs.content = desc.value.trim(); else p.head.push(createElement('meta', { name: 'description', content: desc.value.trim() })); }
      else if (m) p.head = p.head.filter((n) => n !== m);
      ensureHead(p);
    });
    close();
  });
  document.body.appendChild(back);
  title.focus();
}
