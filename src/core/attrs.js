// Which attributes the editor offers for each tag, with simple validation.
// Types: text | bool | number (0 or more) | int (negative allowed) | select

const text = (name, extra = {}) => ({ name, type: 'text', ...extra });
const bool = (name) => ({ name, type: 'bool' });
const num = (name) => ({ name, type: 'number' });
const int = (name) => ({ name, type: 'int' });
const select = (name, options) => ({ name, type: 'select', options });

const INPUT_TYPES = ['', 'text', 'email', 'password', 'number', 'tel', 'url', 'search', 'date', 'time', 'datetime-local', 'month', 'week', 'checkbox', 'radio', 'file', 'color', 'range', 'submit', 'reset', 'button', 'hidden'];
const LOADING = select('loading', ['', 'lazy', 'eager']);
const TF = (n) => select(n, ['', 'true', 'false']);

export const GLOBAL_ATTRS = [
  text('title'), text('lang'), select('dir', ['', 'ltr', 'rtl', 'auto']), bool('hidden'), int('tabindex'),
  select('contenteditable', ['', 'true', 'false']), TF('draggable'), TF('spellcheck'), text('aria-label'), text('role')
];

export const TAG_ATTRS = {
  a: [text('href'), select('target', ['', '_blank', '_self', '_parent', '_top']), text('rel'), bool('download'), text('hreflang'), text('type')],
  img: [text('src'), text('alt'), num('width'), num('height'), LOADING, text('srcset'), text('sizes'), select('decoding', ['', 'async', 'sync', 'auto'])],
  input: [
    select('type', INPUT_TYPES), text('name'), text('value'), text('placeholder'),
    bool('required'), bool('disabled'), bool('readonly'), bool('checked'), bool('autofocus'), bool('multiple'),
    num('minlength'), num('maxlength'), text('min'), text('max'), text('step'),
    text('pattern', { regex: true }), text('autocomplete'), text('list'), text('accept'), num('size')
  ],
  button: [select('type', ['', 'button', 'submit', 'reset']), text('name'), text('value'), bool('disabled'), bool('autofocus')],
  form: [text('action'), select('method', ['', 'get', 'post']), bool('novalidate'), text('autocomplete'), text('name'), select('enctype', ['', 'application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain']), select('target', ['', '_blank', '_self'])],
  label: [text('for')],
  select: [text('name'), bool('required'), bool('disabled'), bool('multiple'), bool('autofocus'), num('size')],
  option: [text('value'), bool('selected'), bool('disabled'), text('label')],
  optgroup: [text('label'), bool('disabled')],
  datalist: [],
  textarea: [text('name'), text('placeholder'), num('rows'), num('cols'), bool('required'), bool('disabled'), bool('readonly'), bool('autofocus'), num('minlength'), num('maxlength'), select('wrap', ['', 'soft', 'hard'])],
  fieldset: [text('name'), bool('disabled')],
  output: [text('name'), text('for')],
  progress: [text('value'), text('max')],
  meter: [text('value'), text('min'), text('max'), text('low'), text('high'), text('optimum')],
  video: [text('src'), text('poster'), num('width'), num('height'), bool('controls'), bool('autoplay'), bool('loop'), bool('muted'), bool('playsinline'), select('preload', ['', 'none', 'metadata', 'auto'])],
  audio: [text('src'), bool('controls'), bool('autoplay'), bool('loop'), bool('muted'), select('preload', ['', 'none', 'metadata', 'auto'])],
  source: [text('src'), text('srcset'), text('type'), text('media'), text('sizes')],
  track: [text('src'), select('kind', ['', 'subtitles', 'captions', 'descriptions', 'chapters']), text('srclang'), text('label'), bool('default')],
  iframe: [text('src'), text('title'), num('width'), num('height'), LOADING, bool('allowfullscreen'), text('sandbox')],
  canvas: [num('width'), num('height')],
  ol: [num('start'), bool('reversed'), select('type', ['', '1', 'a', 'A', 'i', 'I'])],
  li: [int('value')],
  td: [num('colspan'), num('rowspan'), text('headers')],
  th: [num('colspan'), num('rowspan'), select('scope', ['', 'row', 'col', 'rowgroup', 'colgroup'])],
  col: [num('span')],
  colgroup: [num('span')],
  time: [text('datetime')],
  blockquote: [text('cite')],
  q: [text('cite')],
  del: [text('cite'), text('datetime')],
  ins: [text('cite'), text('datetime')],
  abbr: [],
  data: [text('value')],
  details: [bool('open')],
  dialog: [bool('open')],
  meta: [text('name'), text('content'), text('charset')]
};

export function attrsFor(tag) {
  const t = tag.toLowerCase();
  const own = TAG_ATTRS[t] || [];
  const names = new Set(own.map((a) => a.name));
  return [...own, ...GLOBAL_ATTRS.filter((a) => !names.has(a.name))];
}

// Names handled elsewhere (id/class/style) or already shown: used to list "custom" attributes.
export function knownAttrNames(tag) {
  return new Set([...attrsFor(tag).map((a) => a.name), 'id', 'class', 'style']);
}

// Returns an error message, or '' when the value is acceptable.
export function validateAttr(def, value) {
  if (value === '' || value == null) return '';
  if (def.type === 'number' && !/^\d+$/.test(value)) return 'Use a whole number (0 or more)';
  if (def.type === 'int' && !/^-?\d+$/.test(value)) return 'Use a whole number';
  if (def.regex) {
    try { new RegExp(value); } catch { return 'Not a valid pattern'; }
  }
  return '';
}

export function validAttrName(name) {
  return /^[a-zA-Z_:][\w:.-]*$/.test(name) && !/^on/i.test(name);
}

// Tags the "Change tag" dropdown offers.
export const TAG_CHOICES = [
  'div', 'section', 'article', 'aside', 'header', 'footer', 'nav', 'main', 'form', 'fieldset', 'ul', 'ol', 'li',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'span', 'a', 'button', 'label', 'blockquote', 'figure', 'figcaption',
  'strong', 'em', 'small', 'pre', 'address', 'details', 'summary'
];
