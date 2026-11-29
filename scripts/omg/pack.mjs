// Developer tool: pack an extension folder into a .omg file and validate it with the same reader the app uses.
//   node scripts/omg/pack.mjs <folder> [out.omg]     pack one extension
//   node scripts/omg/pack.mjs --all [outDir]         pack every folder under examples/omg (default out: examples/omg/dist)
import fs from 'node:fs';
import path from 'node:path';
import yazl from 'yazl';
import { fileURLToPath } from 'node:url';
import { inspectPackage } from '../../src/omg/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXED = new Date(Date.UTC(2026, 0, 1)); // reproducible archives

function files(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.name.startsWith('.') || e.name === 'node_modules') return [];
    return e.isDirectory() ? files(p, base) : [path.relative(base, p).split(path.sep).join('/')];
  }).sort();
}

export async function pack(dir, out) {
  const zip = new yazl.ZipFile();
  for (const rel of files(dir)) zip.addFile(path.join(dir, rel), rel, { mtime: FIXED, mode: 0o100644 });
  const chunks = [];
  const done = new Promise((res, rej) => { zip.outputStream.on('data', (c) => chunks.push(c)).on('end', res).on('error', rej); });
  zip.end();
  await done;
  const buf = Buffer.concat(chunks);
  const r = await inspectPackage(buf);
  if (!r.ok) throw new Error(`${path.basename(dir)} is not a valid package:\n  ` + r.errors.map((e) => `${e.code}: ${e.message}`).join('\n  '));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, buf);
  return { id: r.manifest.id, version: r.manifest.version, bytes: buf.length, out };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [a, b] = process.argv.slice(2);
  try {
    if (a === '--all') {
      const src = path.join(here, '../../examples/omg');
      const outDir = path.resolve(b || path.join(src, 'dist'));
      for (const d of fs.readdirSync(src, { withFileTypes: true }).filter((x) => x.isDirectory() && x.name !== 'dist')) {
        const dir = path.join(src, d.name);
        const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
        const r = await pack(dir, path.join(outDir, `${m.id}-${m.version}.omg`));
        console.log(`packed ${r.id} ${r.version} (${r.bytes} bytes) -> ${r.out}`);
      }
    } else if (a) {
      const r = await pack(path.resolve(a), path.resolve(b || `${path.basename(a)}.omg`));
      console.log(`packed ${r.id} ${r.version} (${r.bytes} bytes) -> ${r.out}`);
    } else { console.log('usage: node scripts/omg/pack.mjs <folder> [out.omg] | --all [outDir]'); process.exit(1); }
  } catch (e) { console.error(String(e.message || e)); process.exit(1); }
}
