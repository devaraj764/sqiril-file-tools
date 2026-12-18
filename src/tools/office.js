// Word (.docx) and Excel (.xlsx): read, make and change. These were the separate "Word documents" and "Excel spreadsheets" apps;
// the tool names are the same, so the Copilot uses them the same way.
import fs from 'node:fs';
import path from 'node:path';
import { input, output } from '../lib/paths.js';

const DOCX = /\.docx$/i, XLSX = /\.xlsx$/i;
const MAX_CHARS = 20000;
// Loaded on the first call that needs them, like every library in this app.
const office = () => import('../office/office.js');
const view = () => import('../office/xlsx-view.js');
const docxProp = { type: 'string', description: 'The full path of the .docx file.' };
const xlsxProp = { type: 'string', description: 'The full path of the .xlsx file.' };
const saveProps = { to: { type: 'string', description: 'Full path to save to. Leave out to save next to the original as "<name> (edited)".' }, overwrite: { type: 'boolean', description: 'Change the original file (or replace the file at `to`).' } };
const target = (f, to, overwrite, kind, what) => output({ from: f, to: to ?? (overwrite === true ? f : undefined), overwrite, kind, what });

export default [
  {
    name: 'docx_read', readOnly: true,
    description: 'Read the text of a Word (.docx) file. Returns the text, paragraphs separated by blank lines, up to a size limit.',
    inputSchema: { type: 'object', properties: { path: docxProp }, required: ['path'] },
    run: async ({ path: p }) => {
      const f = input(p, DOCX, 'Word (.docx) file');
      const r = (await import('../office/extract.js')).extract(path.basename(f), f);
      if (!r) throw new Error('This file could not be read.');
      return r.note ? r.note : `${r.text}${r.truncated ? '\n[cut: the file is longer than this tool returns]' : ''}`;
    },
  },
  {
    name: 'docx_create',
    description: 'Make a new Word file from simple markdown ("# heading", "- bullet", "1. number", **bold**, *italic*, a blank line between paragraphs). It refuses to replace a file that exists unless overwrite is true.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Where to save it: a full path ending in .docx.' }, text: { type: 'string', description: 'The content, as markdown.' }, overwrite: { type: 'boolean' } }, required: ['path', 'text'] },
    run: async ({ path: p, text, overwrite }) => {
      if (typeof text !== 'string' || !text.trim()) throw new Error('Give the text to put in the file.');
      const f = output({ to: p, overwrite, kind: DOCX, what: 'Word (.docx) file' });
      fs.writeFileSync(f, (await office()).makeDocx(text));
      return `Made ${f}.`;
    },
  },
  {
    name: 'docx_replace_text', destructive: true,
    description: 'Replace text inside a Word file. changes is a list of { find, replace }; each applies to every paragraph that contains the text, even when Word split it into several runs. Saved as "<name> (edited).docx" next to the original unless `to` or overwrite is given.',
    inputSchema: {
      type: 'object',
      properties: { path: docxProp, changes: { type: 'array', items: { type: 'object', properties: { find: { type: 'string' }, replace: { type: 'string' } }, required: ['find', 'replace'] } }, ...saveProps },
      required: ['path', 'changes'],
    },
    run: async ({ path: p, changes, to, overwrite }) => {
      const f = input(p, DOCX, 'Word (.docx) file');
      if (!Array.isArray(changes) || !changes.length) throw new Error('Give the changes as a list of { find, replace }.');
      const r = (await office()).edit(path.basename(f), fs.readFileSync(f), changes);
      if (!r.buf) return `Nothing was changed: could not find ${r.missing.map((m) => JSON.stringify(m)).join(', ') || 'that text'}.`;
      const out = target(f, to, overwrite, DOCX, 'Word (.docx) file');
      fs.writeFileSync(out, r.buf);
      return `Saved ${out}. Made ${r.done.length} of ${changes.length} ${changes.length === 1 ? 'change' : 'changes'}${r.missing?.length ? `; did not find ${r.missing.map((m) => JSON.stringify(m)).join(', ')}` : ''}.`;
    },
  },
  {
    name: 'xlsx_read', readOnly: true,
    description: 'Read an Excel (.xlsx) file: each visible sheet as CSV with the values as Excel shows them. Give sheet to read one sheet only. For .xls, .ods, .numbers or .csv use sheet_read.',
    inputSchema: { type: 'object', properties: { path: xlsxProp, sheet: { type: 'string', description: 'Only this sheet (its name).' } }, required: ['path'] },
    run: async ({ path: p, sheet }) => {
      const f = input(p, XLSX, 'Excel (.xlsx) file'), wb = (await view()).workbook(fs.readFileSync(f));
      if (!wb) throw new Error('This file could not be read as an Excel workbook.');
      const picked = sheet ? wb.sheets.filter((s) => s.name.toLowerCase() === String(sheet).toLowerCase()) : wb.sheets;
      if (!picked.length) throw new Error(`No sheet called ${JSON.stringify(sheet)}. The sheets are: ${wb.sheets.map((s) => s.name).join(', ')}.`);
      let out = picked.map((s) => `--- Sheet: ${s.name} ---\n${s.csv}${s.cut ? '\n[cut: the sheet is larger than this tool reads]' : ''}`).join('\n');
      if (out.length > MAX_CHARS) out = `${out.slice(0, MAX_CHARS)}\n[cut: more than ${MAX_CHARS} characters]`;
      return out;
    },
  },
  {
    name: 'xlsx_create',
    description: 'Make a new Excel file from CSV text. For several sheets put "--- Sheet: Name ---" on a line before each sheet\'s rows. It refuses to replace a file that exists unless overwrite is true.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Where to save it: a full path ending in .xlsx.' }, csv: { type: 'string' }, overwrite: { type: 'boolean' } }, required: ['path', 'csv'] },
    run: async ({ path: p, csv, overwrite }) => {
      if (typeof csv !== 'string' || !csv.trim()) throw new Error('Give the rows as CSV text.');
      const f = output({ to: p, overwrite, kind: XLSX, what: 'Excel (.xlsx) file' });
      fs.writeFileSync(f, (await office()).makeXlsx(csv));
      return `Made ${f}.`;
    },
  },
  {
    name: 'xlsx_set_cells', destructive: true,
    description: 'Change cells in an Excel file. edits is a list of { sheet, ref, value }: sheet is the sheet\'s name, ref like "B2", value what to type (a number becomes a number, a leading = a formula, anything else text). The cells keep their look. Saved as "<name> (edited).xlsx" next to the original unless `to` or overwrite is given.',
    inputSchema: {
      type: 'object',
      properties: { path: xlsxProp, edits: { type: 'array', items: { type: 'object', properties: { sheet: { type: 'string' }, ref: { type: 'string' }, value: { type: 'string' } }, required: ['sheet', 'ref', 'value'] } }, ...saveProps },
      required: ['path', 'edits'],
    },
    run: async ({ path: p, edits, to, overwrite }) => {
      const f = input(p, XLSX, 'Excel (.xlsx) file'), buf = fs.readFileSync(f), wb = (await view()).workbook(buf);
      if (!wb) throw new Error('This file could not be read as an Excel workbook.');
      if (!Array.isArray(edits) || !edits.length) throw new Error('Give the edits as a list of { sheet, ref, value }.');
      const byName = new Map(wb.sheets.map((s) => [s.name.toLowerCase(), s.file]));
      const unknown = [...new Set(edits.map((e) => String(e?.sheet ?? '')).filter((n) => !byName.has(n.toLowerCase())))];
      if (unknown.length) throw new Error(`No sheet called ${unknown.map((n) => JSON.stringify(n)).join(', ')}. The sheets are: ${wb.sheets.map((s) => s.name).join(', ')}.`);
      const r = (await office()).setCells(buf, edits.map((e) => ({ file: byName.get(String(e.sheet).toLowerCase()), ref: String(e.ref), value: e.value })));
      if (!r.buf) return `Nothing was changed: could not set ${r.missing.join(', ') || 'those cells'}.`;
      const out = target(f, to, overwrite, XLSX, 'Excel (.xlsx) file');
      fs.writeFileSync(out, r.buf);
      return `Saved ${out}. Set ${r.done.length} ${r.done.length === 1 ? 'cell' : 'cells'}${r.missing.length ? `; could not set ${r.missing.join(', ')}` : ''}.`;
    },
  },
];
