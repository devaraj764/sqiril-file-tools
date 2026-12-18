// One tool to look at any file before working on it: it picks the right reader for the kind of file and returns a short preview.
import fs from 'node:fs';
import path from 'node:path';
import { resolveInside } from '../lib/folders.js';
import { kb } from '../lib/paths.js';
import archives from './archives.js';
import files from './files.js';
import images from './images.js';
import legacy from './legacy.js';
import office from './office.js';
import pdf from './pdf.js';
import pptx from './pptx.js';

const tool = Object.fromEntries([...files, ...pdf, ...pptx, ...images, ...archives, ...legacy, ...office].map((t) => [t.name, t.run]));
const READER = [
  [/\.docx$/i, 'docx_read'], [/\.xlsx$/i, 'xlsx_read'], [/\.(xls|xlsm|xlsb|ods|numbers)$/i, 'sheet_read'], [/\.pptx$/i, 'pptx_read'], [/\.doc$/i, 'doc_read'],
  [/\.pdf$/i, 'pdf_info'], [/\.(png|jpe?g|gif|bmp|tiff?)$/i, 'image_info'], [/\.zip$/i, 'zip_list'],
];
const OPEN_DOC = /\.(odt|odp)$/i;
const BIG = 4000;

function looksText(f) {
  const fd = fs.openSync(f, 'r'), buf = Buffer.alloc(8192), n = fs.readSync(fd, buf, 0, buf.length, 0);
  fs.closeSync(fd);
  return !buf.subarray(0, n).includes(0);
}
const cut = (s, max) => (s.length > max ? `${s.slice(0, max)}\n[preview cut here: ${kb(s.length)} in all]` : s);

export default [
  {
    name: 'file_preview', readOnly: true,
    description: 'Look at any file or folder quickly, whatever its kind: the first lines of a text or code file, the text of a Word, PowerPoint, OpenDocument or old .doc file, the first rows of any spreadsheet, the details of a PDF or picture, what is inside a zip, or what is in a folder. Use it first when you do not know what a file holds; then use the tool for that kind to read all of it or change it.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Full path of the file or folder.' }, lines: { type: 'integer', description: 'For text files: how many lines (default 60).' } }, required: ['path'] },
    run: async ({ path: p, lines }) => {
      const f = resolveInside(p), st = fs.statSync(f);
      if (st.isDirectory()) return tool.files_list({ path: f });
      const head = `${path.basename(f)} · ${kb(st.size)}\n`;
      const reader = READER.find(([rx]) => rx.test(f))?.[1];
      if (reader === 'sheet_read' || reader === 'xlsx_read') return head + cut(await tool.sheet_read({ path: f, rows: 30 }), BIG);
      if (reader === 'pdf_info') return `${head}${await tool.pdf_info({ path: f })}\n(Sqiril reads a PDF's text itself: attach it or open it in My files.)`;
      if (reader) return head + cut(String(await tool[reader]({ path: f })), BIG);
      if (OPEN_DOC.test(f)) { const r = (await import('../office/extract.js')).extract(path.basename(f), f); return head + (r?.text ? cut(r.text, BIG) : r?.note || 'No text was found.'); }
      if (st.size === 0) return `${head}(empty)`;
      if (!looksText(f)) return `${head}${await tool.file_info({ path: f })}\nThis is not a text file, and this app has no reader for .${path.extname(f).slice(1) || '(no ending)'} files.`;
      const max = Math.min(1000, Math.max(1, Number(lines) || 60));
      const fd = fs.openSync(f, 'r'), buf = Buffer.alloc(Math.min(st.size, 256 * 1024)); fs.readSync(fd, buf, 0, buf.length, 0); fs.closeSync(fd);
      const all = buf.toString('utf8').split(/\r?\n/), shown = all.slice(0, max);
      return `${head}${shown.join('\n')}${all.length > max || buf.length < st.size ? `\n[first ${shown.length} lines shown]` : ''}`;
    },
  },
];
