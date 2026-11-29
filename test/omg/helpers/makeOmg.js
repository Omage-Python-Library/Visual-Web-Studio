// Test helpers: build valid .omg packages with yazl, and hand-crafted (malicious/corrupt) ZIPs with a raw writer.
import zlib from 'node:zlib';
import yazl from 'yazl';

export const goodManifest = (over = {}) => ({
  id: 'acme.hello', name: 'Hello', description: 'Says hello', version: '1.0.0', publisher: 'acme',
  engines: { fst: '^1.0.0' }, permissions: ['ui.command'], main: 'main.js',
  contributes: { commands: [{ id: 'hello', title: 'Say hello' }] }, ...over,
});

export function makeValid(files = {}, { manifest = goodManifest(), raw } = {}) {
  return new Promise((resolve, reject) => {
    const z = new yazl.ZipFile();
    z.addBuffer(Buffer.from(raw ?? JSON.stringify(manifest)), 'manifest.json');
    const all = { 'main.js': 'export default {};', ...files };
    for (const [n, d] of Object.entries(all)) if (d !== null) z.addBuffer(Buffer.from(d), n);
    const chunks = [];
    z.outputStream.on('data', (c) => chunks.push(c)).on('end', () => resolve(Buffer.concat(chunks))).on('error', reject);
    z.end();
  });
}

const crcT = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (~c) >>> 0; };

/**
 * Raw ZIP writer. Each entry: { name, data, method=0|8, attr, madeBy, flags, crc, usize, csize, offsetOverride, raw(Buffer of stored bytes) }
 * Lets tests lie in headers on purpose.
 */
export function rawZip(entries, { comment = '' } = {}) {
  const locals = [], centrals = []; let off = 0;
  for (const e of entries) {
    const name = Buffer.isBuffer(e.name) ? e.name : Buffer.from(e.name, 'utf8');
    const data = Buffer.from(e.data ?? '');
    const method = e.method ?? 0;
    const stored = e.stored ?? (method === 8 ? zlib.deflateRawSync(data) : data);
    const crc = e.crc ?? crc32(data);
    const usize = e.usize ?? data.length, csize = e.csize ?? stored.length;
    const flags = e.flags ?? 0x800;
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(flags, 6); lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(csize, 18); lh.writeUInt32LE(usize, 22); lh.writeUInt16LE(name.length, 26);
    const localOff = off;
    locals.push(lh, name, stored); off += 30 + name.length + stored.length;
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(e.madeBy ?? ((3 << 8) | 20), 4); ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(flags, 8); ch.writeUInt16LE(method, 10); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(csize, 20); ch.writeUInt32LE(usize, 24);
    ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE((e.attr ?? 0) >>> 0, 38); ch.writeUInt32LE(e.offsetOverride ?? localOff, 42);
    centrals.push(ch, name);
  }
  const cd = Buffer.concat(centrals), c = Buffer.from(comment);
  const eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(off, 16); eocd.writeUInt16LE(c.length, 20);
  return Buffer.concat([...locals, cd, eocd, c]);
}

export const unixAttr = (mode) => (mode << 16) >>> 0;
export const manifestEntry = (m = goodManifest()) => ({ name: 'manifest.json', data: JSON.stringify(m) });
