// Minimal strict SemVer 2.0.0 parser and range matcher for OMG manifests.
// No dependencies. Ranges supported: exact, = > >= < <=, ^, ~, space-separated AND.
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
const MAX_LEN = 64;

export function parseVersion(s) {
  if (typeof s !== 'string' || s.length === 0 || s.length > MAX_LEN) return null;
  const m = SEMVER.exec(s);
  if (!m) return null;
  const v = { major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] ? m[4].split('.') : [] };
  if (![v.major, v.minor, v.patch].every(Number.isSafeInteger)) return null;
  return v;
}

export const isValidVersion = (s) => parseVersion(s) !== null;

function cmpPre(a, b) {
  if (!a.length && !b.length) return 0;
  if (!a.length) return 1;
  if (!b.length) return -1;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] === undefined) return -1;
    if (b[i] === undefined) return 1;
    const an = /^\d+$/.test(a[i]), bn = /^\d+$/.test(b[i]);
    if (an && bn) { const d = +a[i] - +b[i]; if (d) return d < 0 ? -1 : 1; }
    else if (an) return -1;
    else if (bn) return 1;
    else if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return 0;
}

export function compareVersions(x, y) {
  const a = typeof x === 'string' ? parseVersion(x) : x;
  const b = typeof y === 'string' ? parseVersion(y) : y;
  if (!a || !b) throw new TypeError('invalid version');
  for (const k of ['major', 'minor', 'patch']) if (a[k] !== b[k]) return a[k] < b[k] ? -1 : 1;
  return cmpPre(a.pre, b.pre);
}

const bare = (v) => ({ ...v, pre: [] });

// One comparator -> array of [op, version] constraints, or null if invalid.
function expand(tok) {
  const m = /^(\^|~|>=|<=|>|<|=)?(.+)$/.exec(tok);
  if (!m) return null;
  const op = m[1] || '=';
  const v = parseVersion(m[2]);
  if (!v) return null;
  if (op === '^') {
    const hi = v.major > 0 ? { major: v.major + 1, minor: 0, patch: 0, pre: [] }
      : v.minor > 0 ? { major: 0, minor: v.minor + 1, patch: 0, pre: [] }
        : { major: 0, minor: 0, patch: v.patch + 1, pre: [] };
    return [['>=', v], ['<', hi]];
  }
  if (op === '~') return [['>=', v], ['<', { major: v.major, minor: v.minor + 1, patch: 0, pre: [] }]];
  return [[op, v]];
}

export function parseRange(s) {
  if (typeof s !== 'string' || s.length === 0 || s.length > 128) return null;
  const toks = s.trim().split(/\s+/);
  if (toks.length > 4 || toks[0] === '') return null;
  const out = [];
  for (const t of toks) { const e = expand(t); if (!e) return null; out.push(...e); }
  return out;
}

export const isValidRange = (s) => parseRange(s) !== null;

export function satisfies(version, range) {
  const v = typeof version === 'string' ? parseVersion(version) : version;
  const r = typeof range === 'string' ? parseRange(range) : range;
  if (!v || !r) return false;
  // Pre-release hosts only satisfy a range through their release core, so 1.0.0-beta
  // is treated as 1.0.0 for compatibility (documented decision).
  const c = bare(v);
  return r.every(([op, t]) => {
    const d = compareVersions(c, bare(t));
    return op === '=' ? d === 0 : op === '>' ? d > 0 : op === '>=' ? d >= 0 : op === '<' ? d < 0 : d <= 0;
  });
}
