// Older and other office formats that Sqiril itself cannot open: Word 97-2003 (.doc), and spreadsheets in .xls, .ods, .numbers or .csv.
// Spreadsheets can also be turned into .xlsx, .csv or .ods.
import fs from 'node:fs';
import path from 'node:path';
import { input, output } from '../lib/paths.js';

const DOC = /\.doc$/i, SHEET = /\.(xls|xlsx|xlsm|xlsb|ods|numbers|csv|tsv)$/i, SHEET_OUT = /\.(xlsx|csv|ods)$/i;
const TEXT_MAX = 200000;
// Libraries load on the first call that needs them, so the app stays small in memory until then.
const xlsx = () => import('xlsx');
const SHEET_WHAT = 'spreadsheet (.xls, .xlsx, .ods, .numbers or .csv)';

async function book(f) {
  const XLSX = await xlsx();
  try { return XLSX.read(fs.readFileSync(f), { type: 'buffer', cellDates: true, dense: true }); } catch { throw new Error(`${path.basename(f)} could not be read as a spreadsheet.`); }
}
const pick = (wb, sheet) => {
  if (sheet == null || sheet === '') return wb.SheetNames;
  const name = wb.SheetNames.find((n) => n.toLowerCase() === String(sheet).toLowerCase()) ?? wb.SheetNames[Number(sheet) - 1];
  if (!name) throw new Error(`There is no sheet "${sheet}". The sheets are: ${wb.SheetNames.join(', ')}.`);
  return [name];
};

export default [
  {
    name: 'doc_read', readOnly: true,
    description: 'Read the text of an old Word file (.doc, Word 97-2003), with its headers, footers and footnotes when there are any. For .docx use the Word documents app or Sqiril itself.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Full path of the .doc file.' } }, required: ['path'] },
    run: async ({ path: p }) => {
      const f = input(p, DOC, 'Word 97-2003 (.doc) file');
      let doc; try { const WordExtractor = (await import('word-extractor')).default; doc = await new WordExtractor().extract(fs.readFileSync(f)); } catch { throw new Error(`${path.basename(f)} could not be read as a Word 97-2003 file.`); }
      const parts = [doc.getBody(), doc.getHeaders({ includeFooters: true }) && `Headers and footers:\n${doc.getHeaders({ includeFooters: true })}`, doc.getFootnotes() && `Footnotes:\n${doc.getFootnotes()}`].map((s) => String(s || '').trim()).filter(Boolean);
      const text = parts.join('\n\n');
      if (!text) return 'No text was found in this file.';
      return text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX)}\n[cut: the file is longer than this tool returns]` : text;
    },
  },
  {
    name: 'sheet_read', readOnly: true,
    description: 'Read a spreadsheet in any common format (.xls, .xlsx, .ods, Apple .numbers, .csv) as comma-separated rows, sheet by sheet. Give sheet (a name or number) to read one; rows limits how many rows each sheet returns (default 200).',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Full path of the spreadsheet.' }, sheet: { type: 'string' }, rows: { type: 'integer' } }, required: ['path'] },
    run: async ({ path: p, sheet, rows }) => {
      const XLSX = await xlsx(), f = input(p, SHEET, SHEET_WHAT), wb = await book(f), max = Math.min(5000, Math.max(1, Number(rows) || 200));
      const out = pick(wb, sheet).map((n) => {
        const lines = XLSX.utils.sheet_to_csv(wb.Sheets[n], { blankrows: false }).split('\n');
        return `Sheet: ${n} (${lines.length} rows)\n${lines.slice(0, max).join('\n')}${lines.length > max ? `\n… ${lines.length - max} more rows` : ''}`;
      });
      return `${f}\nSheets: ${wb.SheetNames.join(', ')}\n\n${out.join('\n\n')}`;
    },
  },
  {
    name: 'sheet_convert',
    description: 'Turn a spreadsheet (.xls, .xlsx, .ods, .numbers or .csv) into .xlsx, .ods or .csv, chosen by the ending of `to`. A .csv holds one sheet: the first, or the one given in sheet.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Full path of the spreadsheet.' }, to: { type: 'string', description: 'Full path of the new file, ending in .xlsx, .ods or .csv.' }, sheet: { type: 'string', description: 'For .csv: which sheet (name or number).' }, overwrite: { type: 'boolean' } }, required: ['path', 'to'] },
    run: async ({ path: p, to, sheet, overwrite }) => {
      const XLSX = await xlsx(), f = input(p, SHEET, SHEET_WHAT), wb = await book(f);
      const out = output({ to, overwrite, kind: SHEET_OUT, what: 'spreadsheet (.xlsx, .ods or .csv)' });
      const ext = path.extname(out).slice(1).toLowerCase();
      if (ext === 'csv') { const [n] = pick(wb, sheet || 1); fs.writeFileSync(out, XLSX.utils.sheet_to_csv(wb.Sheets[n])); return `Saved sheet "${n}" as ${out}.`; }
      fs.writeFileSync(out, XLSX.write(wb, { type: 'buffer', bookType: ext, compression: true }));
      return `Saved ${out} (${wb.SheetNames.length} ${wb.SheetNames.length === 1 ? 'sheet' : 'sheets'}).`;
    },
  },
];
