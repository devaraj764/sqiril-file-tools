// Zip files: see what is inside, unpack, and make one from files and folders. Unpacking never writes outside the chosen folder,
// and stops on archives that would unpack to more than a set size or number of files.
import fs from 'node:fs';
import path from 'node:path';
import { resolveInside } from '../lib/folders.js';
import { input, kb, output } from '../lib/paths.js';

const ZIP = /\.zip$/i;
const MAX_FILES = 10000, MAX_UNPACKED = 1024 * 1024 * 1024;
// Libraries load on the first call that needs them, so the app stays small in memory until then.
const fflate = () => import('fflate');

async function entries(f) {
  const { unzipSync } = await fflate(), list = [];
  try { unzipSync(fs.readFileSync(f), { filter: (e) => { list.push(e); return false; } }); } catch { throw new Error(`${path.basename(f)} could not be read as a zip file.`); }
  return list;
}

export default [
  {
    name: 'zip_list', readOnly: true,
    description: 'List what is inside a zip file, with each file\'s size.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Full path of the .zip file.' } }, required: ['path'] },
    run: async ({ path: p }) => {
      const f = input(p, ZIP, 'zip file'), list = await entries(f), files = list.filter((e) => !e.name.endsWith('/'));
      const total = files.reduce((a, e) => a + e.originalSize, 0);
      return `${f}: ${files.length} files, ${kb(total)} unpacked\n${files.slice(0, 500).map((e) => `${e.name}  ${kb(e.originalSize)}`).join('\n')}${files.length > 500 ? `\n… and ${files.length - 500} more` : ''}`;
    },
  },
  {
    name: 'zip_extract',
    description: 'Unpack a zip file into a folder: by default a new folder named after the zip, next to it. Files that already exist are left alone unless overwrite is true.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Full path of the .zip file.' }, to: { type: 'string', description: 'Full path of the folder to unpack into.' }, overwrite: { type: 'boolean' } }, required: ['path'] },
    run: async ({ path: p, to, overwrite }) => {
      const { unzipSync } = await fflate(), f = input(p, ZIP, 'zip file');
      const dest = resolveInside(to || path.join(path.dirname(f), path.basename(f, path.extname(f))), { mustExist: false });
      const list = (await entries(f)).filter((e) => !e.name.endsWith('/'));
      if (list.length > MAX_FILES) throw new Error(`It holds ${list.length} files; at most ${MAX_FILES} are unpacked.`);
      if (list.reduce((a, e) => a + e.originalSize, 0) > MAX_UNPACKED) throw new Error('It would unpack to more than 1 GB.');
      const targets = new Map();
      for (const e of list) {
        const t = path.resolve(dest, e.name);
        if (!(t + path.sep).startsWith(dest + path.sep) || e.name.includes('\0')) throw new Error(`The zip has an entry that points outside the folder (${e.name}); nothing was unpacked.`);
        targets.set(e.name, t);
      }
      let size = 0;
      const data = unzipSync(fs.readFileSync(f), { filter: (e) => targets.has(e.name) });
      const skipped = []; let n = 0;
      for (const [name, bytes] of Object.entries(data)) {
        size += bytes.length;
        if (size > MAX_UNPACKED) throw new Error('It unpacks to more than 1 GB; stopped.');
        const t = targets.get(name);
        if (fs.existsSync(t) && overwrite !== true) { skipped.push(name); continue; }
        fs.mkdirSync(path.dirname(t), { recursive: true });
        fs.writeFileSync(t, bytes); n++;
      }
      return `Unpacked ${n} files into ${dest}.${skipped.length ? ` Left ${skipped.length} that already existed (${skipped.slice(0, 5).join(', ')}${skipped.length > 5 ? '…' : ''}).` : ''}`;
    },
  },
  {
    name: 'zip_create',
    description: 'Make a zip file from files and folders (a folder goes in with everything inside it).',
    inputSchema: { type: 'object', properties: { files: { type: 'array', items: { type: 'string' }, description: 'Full paths of the files and folders to put in.' }, to: { type: 'string', description: 'Full path of the new .zip file.' }, overwrite: { type: 'boolean' } }, required: ['files', 'to'] },
    run: async ({ files, to, overwrite }) => {
      if (!Array.isArray(files) || !files.length) throw new Error('Give the files or folders to put in the zip.');
      const { zipSync } = await fflate();
      const out = output({ to, overwrite, kind: ZIP, what: 'zip file' }), tree = {};
      let count = 0, size = 0;
      const add = (f, name) => {
        if (f === out) return;
        const st = fs.statSync(f);
        if (st.isDirectory()) { for (const it of fs.readdirSync(f)) add(path.join(f, it), `${name}/${it}`); return; }
        if (++count > MAX_FILES) throw new Error(`More than ${MAX_FILES} files.`);
        if ((size += st.size) > MAX_UNPACKED) throw new Error('More than 1 GB in all.');
        if (tree[name]) throw new Error(`Two items are both called ${name}.`);
        tree[name] = [new Uint8Array(fs.readFileSync(f)), { mtime: st.mtime }];
      };
      for (const p of files) { const f = resolveInside(p); add(f, path.basename(f)); }
      fs.writeFileSync(out, zipSync(tree, { level: 6 }));
      return `Made ${out}: ${count} files, ${kb(fs.statSync(out).size)}.`;
    },
  },
];
