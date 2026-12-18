// Builds the app into what Sqiril installs:
//   dist/                      the app folder: app.json, icon.svg, server.mjs and lib-*.mjs (the code and every library it uses, so it
//                              runs on the Node that comes with Sqiril with nothing else installed; each lib file loads only when a tool needs it). "Install from a folder" in Sqiril takes this.
//   release/file-tools-<v>.zip that folder zipped, for the apps list
//   release/index-entry.json   the zip's entry for an apps list (apps-index.json), with its SHA-256 and size
// Usage: node scripts/build.mjs [--url <address of the zip>]  (the address goes into index-entry.json; default: this repo's GitHub release)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';
import { rolldown } from 'rolldown';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist'), REL = path.join(ROOT, 'release');
const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'));
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };

// app.json must list exactly the tools the program offers, with the right "changes" flag: the install screen shows this list.
const offered = [];
for (const f of fs.readdirSync(path.join(ROOT, 'src', 'tools')).sort()) for (const t of (await import(path.join(ROOT, 'src', 'tools', f))).default) offered.push(t);
const listed = new Map(app.tools.map((t) => [t.name, t]));
for (const t of offered) {
  if (!listed.has(t.name)) throw new Error(`app.json does not list the tool ${t.name}.`);
  if (listed.get(t.name).changes !== !t.readOnly) throw new Error(`app.json says ${t.name} ${listed.get(t.name).changes ? 'changes' : 'does not change'} files; the code says otherwise.`);
}
for (const n of listed.keys()) if (!offered.some((t) => t.name === n)) throw new Error(`app.json lists ${n}, which the program does not offer.`);

fs.rmSync(DIST, { recursive: true, force: true }); fs.rmSync(REL, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true }); fs.mkdirSync(REL, { recursive: true });
const bundle = await rolldown({ input: path.join(ROOT, 'src', 'server.js'), platform: 'node', logLevel: 'warn' });
await bundle.write({ dir: DIST, entryFileNames: 'server.mjs', chunkFileNames: 'lib-[hash].mjs', format: 'esm', minify: true });
await bundle.close();
fs.writeFileSync(path.join(DIST, 'app.json'), JSON.stringify({ ...app, run: { command: 'node', args: ['server.mjs'] } }, null, 2) + '\n');
fs.copyFileSync(path.join(ROOT, app.icon), path.join(DIST, app.icon));

const files = Object.fromEntries(fs.readdirSync(DIST).map((n) => [n, new Uint8Array(fs.readFileSync(path.join(DIST, n)))]));
const zipName = `${app.id}-${app.version}.zip`, buf = Buffer.from(zipSync(files, { level: 9 }));
fs.writeFileSync(path.join(REL, zipName), buf);
const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
const url = arg('--url') || `https://github.com/devaraj764/sqiril-file-tools/releases/download/v${app.version}/${zipName}`;
const entry = { id: app.id, name: app.name, version: app.version, description: app.description, author: app.author, license: app.license, homepage: app.homepage, minSqirilVersion: app.minSqirilVersion, icon: `data:image/svg+xml;base64,${fs.readFileSync(path.join(ROOT, app.icon)).toString('base64')}`, url, sha256, size: buf.length };
fs.writeFileSync(path.join(REL, 'index-entry.json'), JSON.stringify(entry, null, 2) + '\n');
const unpacked = Object.values(files).reduce((a, b) => a + b.length, 0);
console.log(`${app.id} ${app.version}: ${offered.length} tools, ${(unpacked / 1024).toFixed(0)} KB unpacked, zip ${(buf.length / 1024).toFixed(0)} KB, sha256 ${sha256.slice(0, 12)}…`);
