// Resource limits for .omg archives. Defaults are conservative; callers may lower or raise
// them, but never above the hard caps. All values are validated.
const MiB = 1024 * 1024;

export const DEFAULT_LIMITS = Object.freeze({
  maxArchiveBytes: 10 * MiB,
  maxEntries: 500,
  maxEntryBytes: 5 * MiB,
  maxTotalBytes: 25 * MiB,
  maxManifestBytes: 64 * 1024,
  maxPathLength: 240,
  maxPathDepth: 16,
  maxRatio: 100,            // uncompressed / compressed, per entry and overall
  ratioMinBytes: 64 * 1024, // ratio is only enforced above this uncompressed size
});

export const HARD_CAPS = Object.freeze({
  maxArchiveBytes: 50 * MiB,
  maxEntries: 5000,
  maxEntryBytes: 25 * MiB,
  maxTotalBytes: 100 * MiB,
  maxManifestBytes: 256 * 1024,
  maxPathLength: 512,
  maxPathDepth: 32,
  maxRatio: 1000,
  ratioMinBytes: 1024 * 1024,
});

export function resolveLimits(overrides = {}) {
  if (overrides === null || typeof overrides !== 'object') throw new TypeError('limits must be an object');
  const out = { ...DEFAULT_LIMITS };
  for (const [k, v] of Object.entries(overrides)) {
    if (!Object.hasOwn(DEFAULT_LIMITS, k)) throw new RangeError(`unknown limit "${k}"`);
    if (!Number.isFinite(v) || v <= 0) throw new RangeError(`limit "${k}" must be a positive number`);
    if (v > HARD_CAPS[k]) throw new RangeError(`limit "${k}" exceeds the hard cap ${HARD_CAPS[k]}`);
    out[k] = v;
  }
  return Object.freeze(out);
}
