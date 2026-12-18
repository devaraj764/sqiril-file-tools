// PDF pages: details, join, pick or remove pages, split, rotate, and turn pictures into a PDF. Reading a PDF's text is already in Sqiril.
import fs from 'node:fs';
import path from 'node:path';
import { folder, input, output, pageList } from '../lib/paths.js';

const PDF = /\.pdf$/i, PICTURE = /\.(png|jpe?g|gif|bmp|tiff?)$/i;
const SPLIT_MAX = 500;
// pdf-lib misreads a small Buffer that Node keeps inside a shared memory pool, so it always gets its own copy of the bytes.
const bytesOf = (f) => new Uint8Array(fs.readFileSync(f));
// Libraries load on the first call that needs them, so the app stays small in memory until then.
const lib = () => import('pdf-lib');
const create = async () => (await lib()).PDFDocument.create();

async function load(f) {
  try { return await (await lib()).PDFDocument.load(bytesOf(f), { updateMetadata: false }); }
  catch (e) {
    if (/encrypt/i.test(String(e?.message))) throw new Error(`${path.basename(f)} is protected with a password, so its pages cannot be changed here.`);
    throw new Error(`${path.basename(f)} could not be read as a PDF.`);
  }
}
const save = async (doc, f) => { fs.writeFileSync(f, await doc.save()); return f; };
const saveProps = { to: { type: 'string', description: 'Full path of the new PDF. Leave out to save next to the original as "<name> (edited).pdf".' }, overwrite: { type: 'boolean', description: 'Replace the file at `to` (or the original, if `to` is the original) when it exists.' } };

export default [
  {
    name: 'pdf_info', readOnly: true,
    description: 'Details of a PDF: number of pages, page size, title and author when set.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Full path of the PDF.' } }, required: ['path'] },
    run: async ({ path: p }) => {
      const f = input(p, PDF, 'PDF'), doc = await load(f), first = doc.getPageCount() ? doc.getPage(0).getSize() : null;
      const mm = (pt) => Math.round(pt / 72 * 25.4);
      return [
        `File: ${f}`, `Pages: ${doc.getPageCount()}`,
        first && `Page size: ${mm(first.width)} × ${mm(first.height)} mm`,
        doc.getTitle() && `Title: ${doc.getTitle()}`, doc.getAuthor() && `Author: ${doc.getAuthor()}`,
      ].filter(Boolean).join('\n');
    },
  },
  {
    name: 'pdf_merge',
    description: 'Join several PDFs into one, in the order given.',
    inputSchema: { type: 'object', properties: { files: { type: 'array', items: { type: 'string' }, description: 'Full paths of the PDFs, in order.' }, to: { type: 'string', description: 'Full path of the new PDF.' }, overwrite: { type: 'boolean' } }, required: ['files', 'to'] },
    run: async ({ files, to, overwrite }) => {
      if (!Array.isArray(files) || files.length < 2) throw new Error('Give at least two PDFs to join.');
      const ins = files.map((p) => input(p, PDF, 'PDF'));
      const out = output({ to, overwrite, kind: PDF, what: 'PDF' }), doc = await create();
      let n = 0;
      for (const f of ins) { const src = await load(f); for (const pg of await doc.copyPages(src, src.getPageIndices())) { doc.addPage(pg); n++; } }
      await save(doc, out);
      return `Made ${out}: ${n} pages from ${ins.length} PDFs.`;
    },
  },
  {
    name: 'pdf_pages',
    description: 'Make a new PDF from some pages of one: keep only the pages listed, in the order listed (so it can also reorder or repeat pages), or with remove true, everything except them. Pages look like "1-3, 7, 10-" ("10-" means 10 to the end, "5-1" means 5 down to 1).',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Full path of the PDF.' }, pages: { type: 'string' }, remove: { type: 'boolean', description: 'Take these pages out instead of keeping only them.' }, ...saveProps }, required: ['path', 'pages'] },
    run: async ({ path: p, pages, remove, to, overwrite }) => {
      const f = input(p, PDF, 'PDF'), src = await load(f), count = src.getPageCount();
      const listed = pageList(pages, count);
      const keep = remove === true ? Array.from({ length: count }, (_, i) => i + 1).filter((n) => !listed.includes(n)) : listed;
      if (!keep.length) throw new Error('That would leave no pages.');
      const out = output({ from: f, to, overwrite, kind: PDF, what: 'PDF' }), doc = await create();
      for (const pg of await doc.copyPages(src, keep.map((n) => n - 1))) doc.addPage(pg);
      await save(doc, out);
      return `Made ${out} with ${keep.length} of ${count} pages.`;
    },
  },
  {
    name: 'pdf_split',
    description: 'Split a PDF into several files of `every` pages each (1 = one file per page), saved as "<name> - part 1.pdf"… in the given folder (the PDF\'s own folder when left out).',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Full path of the PDF.' }, every: { type: 'integer', minimum: 1, description: 'Pages per file. Default 1.' }, folder: { type: 'string', description: 'Full path of the folder to save the parts in.' } }, required: ['path'] },
    run: async ({ path: p, every = 1, folder: dir }) => {
      const f = input(p, PDF, 'PDF'), src = await load(f), count = src.getPageCount();
      const size = Math.max(1, Math.floor(Number(every) || 1)), parts = Math.ceil(count / size);
      if (parts > SPLIT_MAX) throw new Error(`That would make ${parts} files; at most ${SPLIT_MAX}. Use a larger "every".`);
      const into = dir ? folder(dir) : path.dirname(f), base = path.basename(f, path.extname(f)), made = [];
      for (let i = 0; i < parts; i++) {
        const out = output({ to: path.join(into, `${base} - part ${i + 1}.pdf`), kind: PDF, what: 'PDF' });
        const doc = await create(), idx = Array.from({ length: Math.min(size, count - i * size) }, (_, k) => i * size + k);
        for (const pg of await doc.copyPages(src, idx)) doc.addPage(pg);
        made.push(await save(doc, out));
      }
      return `Made ${made.length} files in ${into}:\n${made.map((m) => path.basename(m)).join('\n')}`;
    },
  },
  {
    name: 'pdf_rotate',
    description: 'Turn pages of a PDF by 90, 180 or 270 degrees clockwise: all pages, or only those listed (like "2, 4-6").',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Full path of the PDF.' }, degrees: { type: 'integer', enum: [90, 180, 270] }, pages: { type: 'string', description: 'Which pages. Leave out for all.' }, ...saveProps }, required: ['path', 'degrees'] },
    run: async ({ path: p, degrees: by, pages, to, overwrite }) => {
      if (![90, 180, 270, -90].includes(Number(by))) throw new Error('Turn by 90, 180 or 270 degrees.');
      const f = input(p, PDF, 'PDF'), doc = await load(f), count = doc.getPageCount();
      const which = pages ? [...new Set(pageList(pages, count))] : Array.from({ length: count }, (_, i) => i + 1);
      for (const n of which) { const pg = doc.getPage(n - 1); pg.setRotation((await lib()).degrees((pg.getRotation().angle + Number(by) + 360) % 360)); }
      const out = output({ from: f, to, overwrite, kind: PDF, what: 'PDF' });
      await save(doc, out);
      return `Turned ${which.length} ${which.length === 1 ? 'page' : 'pages'} by ${by}° in ${out}.`;
    },
  },
  {
    name: 'pdf_from_images',
    description: 'Make a PDF from pictures (PNG, JPEG, GIF, BMP or TIFF), one picture per page, in the order given. Each page takes the picture\'s own size.',
    inputSchema: { type: 'object', properties: { images: { type: 'array', items: { type: 'string' }, description: 'Full paths of the pictures, in order.' }, to: { type: 'string', description: 'Full path of the new PDF.' }, overwrite: { type: 'boolean' } }, required: ['images', 'to'] },
    run: async ({ images, to, overwrite }) => {
      if (!Array.isArray(images) || !images.length) throw new Error('Give at least one picture.');
      const ins = images.map((p) => input(p, PICTURE, 'picture (PNG, JPEG, GIF, BMP or TIFF)'));
      const out = output({ to, overwrite, kind: PDF, what: 'PDF' }), doc = await create();
      for (const f of ins) {
        const bytes = bytesOf(f);
        const img = /\.jpe?g$/i.test(f) ? await doc.embedJpg(bytes) : /\.png$/i.test(f) ? await doc.embedPng(bytes) : await doc.embedPng(await (await (await import('jimp')).Jimp.read(bytes)).getBuffer('image/png'));
        const pg = doc.addPage([img.width, img.height]);
        pg.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
      }
      await save(doc, out);
      return `Made ${out} with ${ins.length} ${ins.length === 1 ? 'page' : 'pages'}.`;
    },
  },
];
