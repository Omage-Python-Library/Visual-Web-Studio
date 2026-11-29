export function escapeText(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Turn stored HTML text (with entities) into plain text for display.
export function decodeText(raw) {
  const t = document.createElement('textarea');
  t.innerHTML = String(raw).replace(/</g, '&lt;');
  return t.value;
}

export function h(tag, attrs, kids) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const c of kids || []) if (c) el.appendChild(c);
  return el;
}

let toastTimer = null;
export function toast(message, ms = 2600) {
  const t = document.getElementById('toast');
  t.textContent = message;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

// Small modal asking for one line of text. Resolves to the string, or null when cancelled.
export function askText({ title, label = '', value = '', placeholder = '', okText = 'OK', validate = null }) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'text', value, placeholder, spellcheck: 'false' });
    const err = h('div', { class: 'errmsg hidden' });
    const ok = h('button', { class: 'primary', text: okText });
    const cancel = h('button', { text: 'Cancel' });
    const back = h('div', { class: 'modal-back' }, [
      h('div', { class: 'modal small', role: 'dialog', 'aria-label': title }, [
        h('h3', { text: title }),
        label ? h('p', { class: 'tip', text: label }) : null,
        input, err,
        h('div', { class: 'mbtns' }, [cancel, ok])
      ])
    ]);
    const close = (v) => { back.remove(); resolve(v); };
    const submit = () => {
      const v = input.value.trim();
      const bad = validate ? validate(v) : '';
      err.textContent = bad || '';
      err.classList.toggle('hidden', !bad);
      if (!bad) close(v);
    };
    ok.addEventListener('click', submit);
    cancel.addEventListener('click', () => close(null));
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(null); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); else if (e.key === 'Escape') close(null); });
    document.body.appendChild(back);
    input.focus();
    input.select();
  });
}

// Focus checks must look at the element's own window (panels can live in separate windows).
export const focused = (el) => !!el && el.ownerDocument.activeElement === el;
export const containsFocus = (el) => !!el && el.contains(el.ownerDocument.activeElement);

// Pointer position in the main window's coordinates, even when the event came from a floating panel window.
export function mainPoint(e) {
  if (!e.view || e.view === window) return { x: e.clientX, y: e.clientY };
  return { x: e.screenX - window.screenX, y: e.screenY - window.screenY - (window.outerHeight - window.innerHeight) };
}
