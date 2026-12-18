// Everyday file management inside the allowed folders: list, find, look at, copy, move or rename, make folders, and delete.
// Delete never erases: it moves the item into a "Deleted by Sqiril" folder at the top of the allowed folder, so it can be put back.
import fs from 'node:fs';
import path from 'node:path';
import { resolveInside } from '../lib/folders.js';
import { folder, kb, rootOf } from '../lib/paths.js';

const TRASH = 'Deleted by Sqiril';
const SKIP = new Set(['node_modules', '.git', TRASH]);
const LIST_MAX = 500, FIND_MAX = 200, WALK_MAX = 20000;
const when = (d) => d.toISOString().slice(0, 16).replace('T', ' ');

function line(dir, d) {
  const f = path.join(dir, d.name);
  let st; try { st = fs.statSync(f); } catch { return `${d.name}  (cannot be read)`; }
  return st.isDirectory() ? `${d.name}/  folder  ${when(st.mtime)}` : `${d.name}  ${kb(st.size)}  ${when(st.mtime)}`;
}

/** A free name: "a.txt", then "a (2).txt", "a (3).txt"… */
function free(target) {
  if (!fs.existsSync(target)) return target;
  const ext = path.extname(target), base = target.slice(0, target.length - ext.length);
  for (let i = 2; i < 1000; i++) { const t = `${base} (${i})${ext}`; if (!fs.existsSync(t)) return t; }
  throw new Error(`Could not find a free name for ${target}.`);
}

function destination(from, to, overwrite) {
  const src = resolveInside(from);
  let dst = resolveInside(to, { mustExist: false });
  if (fs.existsSync(dst) && fs.statSync(dst).isDirectory() && !fs.statSync(src).isDirectory()) dst = resolveInside(path.join(dst, path.basename(src)), { mustExist: false });
  if (dst === src) throw new Error('That is the same place.');
  if (fs.statSync(src).isDirectory() && (dst + path.sep).startsWith(src + path.sep)) throw new Error('A folder cannot go inside itself.');
  if (fs.existsSync(dst)) {
    if (overwrite !== true) throw new Error(`${dst} already exists. Pick another name, or set overwrite to true to replace it.`);
    if (fs.statSync(dst).isDirectory()) throw new Error(`${dst} is a folder that already exists; it is never replaced.`);
  }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  return { src, dst };
}

const pathProp = (d) => ({ type: 'string', description: d });

export default [
  {
    name: 'files_list', readOnly: true,
    description: 'List what is in a folder: each file with its size and when it last changed, and each folder (marked with a slash). Hidden items (starting with a dot) are left out unless hidden is true.',
    inputSchema: { type: 'object', properties: { path: pathProp('Full path of the folder.'), hidden: { type: 'boolean' } }, required: ['path'] },
    run: ({ path: p, hidden }) => {
      const dir = folder(p);
      const all = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => hidden === true || !d.name.startsWith('.'))
        .sort((a, b) => (b.isDirectory() - a.isDirectory()) || a.name.localeCompare(b.name));
      if (!all.length) return `${dir} is empty.`;
      const shown = all.slice(0, LIST_MAX).map((d) => line(dir, d));
      return `${dir} (${all.length} ${all.length === 1 ? 'item' : 'items'})\n${shown.join('\n')}${all.length > LIST_MAX ? `\n… and ${all.length - LIST_MAX} more` : ''}`;
    },
  },
  {
    name: 'files_find', readOnly: true,
    description: 'Find files and folders under a folder (and all its subfolders) whose name contains the given text, case ignored. "*" matches any run of characters, so "*.pdf" finds every PDF and "invoice*2024" finds names like "Invoice March 2024.xlsx". Returns full paths with sizes, newest first.',
    inputSchema: { type: 'object', properties: { path: pathProp('Full path of the folder to search in.'), name: { type: 'string', description: 'Text in the name, or a pattern with *.' } }, required: ['path', 'name'] },
    run: ({ path: p, name }) => {
      const dir = folder(p);
      const q = String(name ?? '').trim().toLowerCase();
      if (!q) throw new Error('Give part of the name to look for.');
      const rx = q.includes('*') ? new RegExp(`^${q.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`) : null;
      const hits = []; let seen = 0;
      const walk = (d, depth) => {
        if (depth > 12 || seen > WALK_MAX) return;
        let items; try { items = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
        for (const it of items) {
          if (++seen > WALK_MAX) return;
          const n = it.name.toLowerCase(), f = path.join(d, it.name);
          if (rx ? rx.test(n) : n.includes(q)) { try { const st = fs.statSync(f); hits.push({ f, st }); } catch { /* gone */ } }
          if (it.isDirectory() && !SKIP.has(it.name) && !it.name.startsWith('.')) walk(f, depth + 1);
        }
      };
      walk(dir, 0);
      if (!hits.length) return `Nothing under ${dir} matches "${name}".${seen > WALK_MAX ? ' (The search stopped early: the folder is very large. Search a smaller folder.)' : ''}`;
      hits.sort((a, b) => b.st.mtimeMs - a.st.mtimeMs);
      const rows = hits.slice(0, FIND_MAX).map(({ f, st }) => `${f}${st.isDirectory() ? '/' : `  ${kb(st.size)}`}  ${when(st.mtime)}`);
      return `${hits.length} found${hits.length > FIND_MAX ? ` (the newest ${FIND_MAX} shown)` : ''}:\n${rows.join('\n')}${seen > WALK_MAX ? '\n(The search stopped early: the folder is very large.)' : ''}`;
    },
  },
  {
    name: 'file_info', readOnly: true,
    description: 'Details of one file or folder: kind, size, when it was made and last changed; for a folder, how many items it holds and their total size.',
    inputSchema: { type: 'object', properties: { path: pathProp('Full path.') }, required: ['path'] },
    run: ({ path: p }) => {
      const f = resolveInside(p), st = fs.statSync(f);
      const head = [`Path: ${f}`, `Changed: ${when(st.mtime)}`, `Made: ${when(st.birthtime.getTime() ? st.birthtime : st.ctime)}`];
      if (!st.isDirectory()) return [...head, `Kind: ${path.extname(f).slice(1).toUpperCase() || 'no ending'} file`, `Size: ${kb(st.size)}`].join('\n');
      let files = 0, dirs = 0, bytes = 0, seen = 0;
      const walk = (d) => { for (const it of fs.readdirSync(d, { withFileTypes: true })) { if (++seen > WALK_MAX) return; const g = path.join(d, it.name); if (it.isDirectory()) { dirs++; walk(g); } else { files++; try { bytes += fs.statSync(g).size; } catch { /* gone */ } } } };
      try { walk(f); } catch { /* partly readable */ }
      return [...head, 'Kind: folder', `Holds: ${files} files and ${dirs} folders${seen > WALK_MAX ? ' (at least: counting stopped early)' : ''}`, `Total size: ${kb(bytes)}`].join('\n');
    },
  },
  {
    name: 'file_copy',
    description: 'Copy a file or a whole folder. `to` is the new full path, or an existing folder to copy the file into. An existing file is only replaced when overwrite is true; a folder is never merged into another.',
    inputSchema: { type: 'object', properties: { from: pathProp('Full path of what to copy.'), to: pathProp('Full path of the copy, or a folder to copy into.'), overwrite: { type: 'boolean' } }, required: ['from', 'to'] },
    run: ({ from, to, overwrite }) => {
      const { src, dst } = destination(from, to, overwrite);
      if (fs.statSync(src).isDirectory()) { if (fs.existsSync(dst)) throw new Error(`${dst} already exists.`); fs.cpSync(src, dst, { recursive: true, errorOnExist: true, force: false }); }
      else fs.copyFileSync(src, dst);
      return `Copied to ${dst}.`;
    },
  },
  {
    name: 'file_move', destructive: true,
    description: 'Move or rename a file or folder. To rename, give the same folder with a new name; to move, give another folder (the name is kept) or a new full path. An existing file is only replaced when overwrite is true.',
    inputSchema: { type: 'object', properties: { from: pathProp('Full path of what to move.'), to: pathProp('New full path, or a folder to move it into.'), overwrite: { type: 'boolean' } }, required: ['from', 'to'] },
    run: ({ from, to, overwrite }) => {
      const { src, dst } = destination(from, to, overwrite);
      try { fs.renameSync(src, dst); }
      catch (e) {
        if (e?.code !== 'EXDEV') throw e;
        fs.cpSync(src, dst, { recursive: true, force: overwrite === true }); fs.rmSync(src, { recursive: true }); // another disk: copy, then remove
      }
      return `Moved to ${dst}.`;
    },
  },
  {
    name: 'folder_create',
    description: 'Make a new folder (and any missing folders above it).',
    inputSchema: { type: 'object', properties: { path: pathProp('Full path of the new folder.') }, required: ['path'] },
    run: ({ path: p }) => {
      const f = resolveInside(p, { mustExist: false });
      if (fs.existsSync(f)) {
        if (!fs.statSync(f).isDirectory()) throw new Error(`${f} is a file.`);
        return `${f} already exists.`;
      }
      fs.mkdirSync(f, { recursive: true });
      return `Made ${f}.`;
    },
  },
  {
    name: 'file_delete', destructive: true,
    description: `Delete a file or folder by moving it into the "${TRASH}" folder at the top of the allowed folder, where the user can get it back. Nothing is erased. Ask the user before deleting anything they did not name.`,
    inputSchema: { type: 'object', properties: { path: pathProp('Full path of what to delete.') }, required: ['path'] },
    run: ({ path: p }) => {
      const f = resolveInside(p), root = rootOf(f);
      if (!root || f === root) throw new Error('An allowed folder itself cannot be deleted.');
      const bin = path.join(root, TRASH);
      if ((f + path.sep).startsWith(bin + path.sep)) throw new Error(`${f} is already in "${TRASH}".`);
      fs.mkdirSync(bin, { recursive: true });
      const dst = free(path.join(bin, path.basename(f)));
      fs.renameSync(f, dst);
      return `Moved ${f} to ${dst}. To get it back, move it out of "${TRASH}".`;
    },
  },
];
