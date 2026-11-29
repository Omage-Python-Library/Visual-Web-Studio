// Finds problems in the whole page: impossible structure, order, accessibility and SEO basics.
import { walk, isElement, getClasses } from './tree.js';
import { canContain, checkPlacement } from './rules.js';

const HEADINGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'];

export function validateDocument(project) {
  const issues = [];
  const add = (node, severity, message) => issues.push({ uid: node ? node.uid : null, severity, message });
  const body = project.body;
  const ids = new Map();
  const h1s = [];
  let lastHeading = 0;
  const labelFor = new Set();
  const allIds = new Set();

  walk(body, (n) => {
    if (!isElement(n)) return;
    if (n.attrs.id) allIds.add(n.attrs.id);
    if (n.tag.toLowerCase() === 'label' && n.attrs.for) labelFor.add(n.attrs.for);
  });

  walk(body, (n) => {
    if (!isElement(n)) return;
    const tag = n.tag.toLowerCase();

    // structure
    for (const child of n.children) {
      if (!isElement(child)) continue;
      const v = canContain(n.tag, child.tag);
      if (!v.ok) add(child, 'error', v.reason);
    }
    const kids = n.children.filter(isElement);
    if (tag === 'body' || ['div', 'article', 'section', 'main'].includes(tag)) {
      let footerAt = -1;
      kids.forEach((k, i) => {
        const t = k.tag.toLowerCase();
        if (t === 'footer' && footerAt < 0) footerAt = i;
        if (footerAt >= 0 && i > footerAt && (t === 'header' || t === 'main')) add(k, 'error', `<${t}> comes after the footer. Move it above.`);
      });
      const mainAt = kids.findIndex((k) => k.tag.toLowerCase() === 'main');
      const headerAt = kids.findIndex((k) => k.tag.toLowerCase() === 'header');
      if (mainAt >= 0 && headerAt > mainAt) add(kids[headerAt], 'error', 'The header comes after the main content. Move it above.');
    }

    // ids
    if (n.attrs.id) {
      if (ids.has(n.attrs.id)) add(n, 'error', `The id "${n.attrs.id}" is used more than once. Ids must be unique.`);
      ids.set(n.attrs.id, n);
    }

    // accessibility and SEO
    if (tag === 'img' && !('alt' in n.attrs)) add(n, 'warning', 'Image has no alt text.');
    if (tag === 'a' && (!n.attrs.href || n.attrs.href === '#')) add(n, 'warning', 'Link has no real destination (href).');
    if (tag === 'a' && !n.children.length && !n.attrs['aria-label']) add(n, 'warning', 'Link has no text.');
    if (tag === 'button' && !n.children.length && !n.attrs['aria-label']) add(n, 'warning', 'Button has no text.');
    if (tag === 'h1') h1s.push(n);
    if (HEADINGS.includes(tag)) {
      const level = Number(tag[1]);
      if (lastHeading && level > lastHeading + 1) add(n, 'warning', `Heading jumps from h${lastHeading} to h${level}. Do not skip levels.`);
      lastHeading = level;
    }
    if (tag === 'input') {
      const type = String(n.attrs.type || 'text').toLowerCase();
      if (!['submit', 'button', 'reset', 'hidden', 'image'].includes(type)) {
        if (!n.attrs.name) add(n, 'warning', 'Input has no name, so its value will not be sent with the form.');
        const labelled = (n.attrs.id && labelFor.has(n.attrs.id)) || n.attrs['aria-label'] || n.attrs.placeholder;
        if (!labelled) add(n, 'info', 'Input has no label. Wrap it in a label or add aria-label.');
      }
    }
    if (tag === 'label' && n.attrs.for && !allIds.has(n.attrs.for)) add(n, 'warning', `Label points to "#${n.attrs.for}" but no element has that id.`);
    if (tag === 'form' && !walkHas(n, (x) => (x.tag.toLowerCase() === 'button' && String(x.attrs.type || 'submit') === 'submit') || (x.tag.toLowerCase() === 'input' && x.attrs.type === 'submit'))) {
      add(n, 'info', 'Form has no submit button.');
    }
  });

  if (h1s.length > 1) h1s.slice(1).forEach((n) => add(n, 'warning', `This page has ${h1s.length} h1 headings. Keep just one.`));
  if (!h1s.length) add(null, 'info', 'The page has no h1 heading.');
  if (!project.title || !project.title.trim()) add(null, 'warning', 'The page has no title (shown in the browser tab and search results).');
  return issues;
}

function walkHas(node, pred) {
  let found = false;
  walk(node, (n) => { if (!found && isElement(n) && n !== node && pred(n)) found = true; });
  return found;
}

export { checkPlacement, getClasses };
