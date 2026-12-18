// Runs the built app (dist/) the way Sqiril does: inside Node's permission model, allowed to read its own folder and the test folder and to
// write only the test folder, talking MCP over stdin/stdout. Run `npm run build` first.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Jimp } from 'jimp';
import { PDFDocument } from 'pdf-lib';
import * as XLSX from 'xlsx';

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const app = JSON.parse(fs.readFileSync(path.join(DIST, 'app.json'), 'utf8'));
let dir, outside, client;
const at = (...p) => path.join(dir, ...p);

async function call(name, args) {
  const r = await client.callTool({ name, arguments: args });
  const text = r.content.map((c) => c.text).join('\n');
  return { ok: !r.isError, text };
}
async function ok(name, args) { const r = await call(name, args); assert.ok(r.ok, `${name} failed: ${r.text}`); return r.text; }
async function fails(name, args, rx) { const r = await call(name, args); assert.ok(!r.ok, `${name} should have failed: ${r.text}`); assert.match(r.text, rx); }
async function pdfWith(file, pages) { const d = await PDFDocument.create(); for (let i = 0; i < pages; i++) d.addPage([200 + i, 300]); fs.writeFileSync(file, await d.save()); }
const pageWidths = async (file) => (await PDFDocument.load(fs.readFileSync(file))).getPages().map((p) => p.getSize().width);

before(async () => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-ft-')));
  outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-ft-out-')));
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'not yours');
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--permission', `--allow-fs-read=${DIST}`, `--allow-fs-read=${dir}`, `--allow-fs-write=${dir}`, path.join(DIST, app.run.args[0])],
    env: { PATH: process.env.PATH, HOME: dir, SQIRIL_APP_FOLDERS: dir },
    stderr: 'pipe',
  });
  client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(transport);
});
after(async () => { await client?.close(); fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true }); });

describe('the app', () => {
  test('offers exactly the tools app.json lists', async () => {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), app.tools.map((t) => t.name).sort());
    for (const t of tools) assert.equal(t.annotations.readOnlyHint, !app.tools.find((x) => x.name === t.name).changes, t.name);
  });

  test('cannot reach files outside the allowed folder', async () => {
    await fails('file_preview', { path: path.join(outside, 'secret.txt') }, /outside the folders you allowed/);
    await fails('file_copy', { from: path.join(outside, 'secret.txt'), to: at('stolen.txt') }, /outside the folders you allowed/);
    await fails('folder_create', { path: path.join(outside, 'new') }, /outside the folders you allowed/);
    assert.ok(!fs.existsSync(at('stolen.txt')));
  });
});

describe('files', () => {
  test('list, find, copy, move, delete into "Deleted by Sqiril"', async () => {
    await ok('folder_create', { path: at('notes', 'old') });
    fs.writeFileSync(at('notes', 'a.txt'), 'line one\nline two\n');
    fs.writeFileSync(at('notes', 'old', 'Invoice March 2024.txt'), 'x');
    assert.match(await ok('files_list', { path: at('notes') }), /old\/\s+folder[\s\S]*a\.txt/);
    assert.match(await ok('files_find', { path: dir, name: 'invoice*2024*' }), /Invoice March 2024\.txt/);
    assert.match(await ok('file_copy', { from: at('notes', 'a.txt'), to: at('notes', 'old') }), /Copied/);
    assert.ok(fs.existsSync(at('notes', 'old', 'a.txt')));
    await fails('file_copy', { from: at('notes', 'a.txt'), to: at('notes', 'old', 'a.txt') }, /already exists/);
    await ok('file_move', { from: at('notes', 'a.txt'), to: at('notes', 'b.txt') });
    assert.ok(fs.existsSync(at('notes', 'b.txt')) && !fs.existsSync(at('notes', 'a.txt')));
    await fails('file_move', { from: at('notes'), to: at('notes', 'old', 'inside') }, /cannot go inside itself/);
    assert.match(await ok('file_delete', { path: at('notes', 'b.txt') }), /Deleted by Sqiril/);
    assert.ok(fs.existsSync(at('Deleted by Sqiril', 'b.txt')));
    await fails('file_delete', { path: dir }, /cannot be deleted/);
    assert.match(await ok('file_info', { path: at('notes') }), /Holds: 2 files and 1 folders/);
  });

  test('preview picks the right reader', async () => {
    fs.writeFileSync(at('long.txt'), Array.from({ length: 100 }, (_, i) => `row ${i + 1}`).join('\n'));
    const t = await ok('file_preview', { path: at('long.txt'), lines: 5 });
    assert.match(t, /row 5\n\[first 5 lines shown\]/);
    assert.doesNotMatch(t, /row 6/);
    fs.writeFileSync(at('blob.bin'), Buffer.from([0, 1, 2, 3]));
    assert.match(await ok('file_preview', { path: at('blob.bin') }), /not a text file/);
    assert.match(await ok('file_preview', { path: dir }), /items\)/);
  });
});

describe('Word and Excel', () => {
  test('docx: make, read, replace text into a copy', async () => {
    await ok('docx_create', { path: at('letter.docx'), text: '# Offer\n\nDear Priya,\n\nThe price is **100**.' });
    assert.match(await ok('docx_read', { path: at('letter.docx') }), /Dear Priya[\s\S]*The price is 100/);
    await fails('docx_create', { path: at('letter.docx'), text: 'x' }, /already exists/);
    assert.match(await ok('docx_replace_text', { path: at('letter.docx'), changes: [{ find: '100', replace: '120' }] }), /letter \(edited\)\.docx/);
    assert.match(await ok('docx_read', { path: at('letter (edited).docx') }), /The price is 120/);
    assert.match(await ok('docx_read', { path: at('letter.docx') }), /The price is 100/); // original untouched
    assert.match(await ok('file_preview', { path: at('letter.docx') }), /Dear Priya/);
  });

  test('xlsx: make, read, set cells', async () => {
    await ok('xlsx_create', { path: at('sales.xlsx'), csv: '--- Sheet: Q1 ---\nItem,Amount\nTea,10\nCake,5' });
    assert.match(await ok('xlsx_read', { path: at('sales.xlsx') }), /Tea,10/);
    await ok('xlsx_set_cells', { path: at('sales.xlsx'), edits: [{ sheet: 'Q1', ref: 'B2', value: '12' }], overwrite: true });
    assert.match(await ok('xlsx_read', { path: at('sales.xlsx'), sheet: 'Q1' }), /Tea,12/);
    await fails('xlsx_set_cells', { path: at('sales.xlsx'), edits: [{ sheet: 'Nope', ref: 'A1', value: '1' }] }, /No sheet called "Nope"/);
  });

  test('old and other spreadsheets: read and convert', async () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Name', 'Age'], ['Ana', 31]]), 'People');
    fs.writeFileSync(at('old.xls'), XLSX.write(wb, { type: 'buffer', bookType: 'xls' }));
    assert.match(await ok('sheet_read', { path: at('old.xls') }), /Sheet: People[\s\S]*Ana,31/);
    await ok('sheet_convert', { path: at('old.xls'), to: at('new.xlsx') });
    assert.match(await ok('xlsx_read', { path: at('new.xlsx') }), /Ana,31/);
    await ok('sheet_convert', { path: at('old.xls'), to: at('people.csv') });
    assert.equal(fs.readFileSync(at('people.csv'), 'utf8').trim(), 'Name,Age\nAna,31');
  });

  test('old Word (.doc) text', { skip: spawnSync('soffice', ['--version']).status !== 0 && 'LibreOffice is not installed to make a .doc' }, async () => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sqiril-ft-doc-'));
    try {
      fs.writeFileSync(path.join(work, 'memo.txt'), 'Quarterly memo\nBudget approved.');
      const r = spawnSync('soffice', ['--headless', `-env:UserInstallation=file://${work}/profile`, '--convert-to', 'doc:MS Word 97', '--outdir', dir, path.join(work, 'memo.txt')], { timeout: 60000 });
      assert.equal(r.status, 0, String(r.stderr));
      assert.match(await ok('doc_read', { path: at('memo.doc') }), /Quarterly memo[\s\S]*Budget approved/);
    } finally { fs.rmSync(work, { recursive: true, force: true }); }
  });
});

describe('PowerPoint', () => {
  test('make, read with notes, replace text', async () => {
    await ok('pptx_create', { path: at('deck.pptx'), slides: [{ title: 'Launch plan' }, { title: 'Steps', bullets: ['Build the app', 'Ship in May'], notes: 'Say it slowly' }] });
    const text = await ok('pptx_read', { path: at('deck.pptx'), notes: true });
    assert.match(text, /2 slides[\s\S]*Slide 1\nLaunch plan[\s\S]*Slide 2\nSteps\nBuild the app\nShip in May\nNotes: Say it slowly/);
    assert.match(await ok('pptx_replace_text', { path: at('deck.pptx'), changes: [{ find: 'May', replace: 'June' }, { find: 'absent', replace: 'x' }] }), /1 replacement; did not find "absent"/);
    assert.match(await ok('pptx_read', { path: at('deck (edited).pptx') }), /Ship in June/);
  });
});

describe('PDF', () => {
  test('info, merge, pick pages, split, rotate', async () => {
    await pdfWith(at('a.pdf'), 3); await pdfWith(at('b.pdf'), 2);
    assert.match(await ok('pdf_info', { path: at('a.pdf') }), /Pages: 3/);
    await ok('pdf_merge', { files: [at('a.pdf'), at('b.pdf')], to: at('ab.pdf') });
    assert.deepEqual(await pageWidths(at('ab.pdf')), [200, 201, 202, 200, 201]);
    await ok('pdf_pages', { path: at('a.pdf'), pages: '3-1', to: at('rev.pdf') });
    assert.deepEqual(await pageWidths(at('rev.pdf')), [202, 201, 200]);
    await ok('pdf_pages', { path: at('a.pdf'), pages: '2', remove: true });
    assert.deepEqual(await pageWidths(at('a (edited).pdf')), [200, 202]);
    await fails('pdf_pages', { path: at('a.pdf'), pages: '9' }, /does not exist: the document has 3 pages/);
    fs.mkdirSync(at('parts'));
    assert.match(await ok('pdf_split', { path: at('ab.pdf'), every: 2, folder: at('parts') }), /Made 3 files/);
    assert.deepEqual(fs.readdirSync(at('parts')).sort(), ['ab - part 1.pdf', 'ab - part 2.pdf', 'ab - part 3.pdf']);
    await ok('pdf_rotate', { path: at('b.pdf'), degrees: 90, pages: '2', to: at('b.pdf'), overwrite: true });
    assert.deepEqual((await PDFDocument.load(fs.readFileSync(at('b.pdf')))).getPages().map((p) => p.getRotation().angle), [0, 90]);
  });
});

describe('pictures', () => {
  test('info, resize, crop, rotate, convert, into a PDF', async () => {
    await new Jimp({ width: 400, height: 200, color: 0x3366ccff }).write(at('photo.png'));
    assert.match(await ok('image_info', { path: at('photo.png') }), /400 × 200 pixels/);
    assert.match(await ok('image_resize', { path: at('photo.png'), width: 100 }), /100 × 50/);
    assert.match(await ok('image_crop', { path: at('photo.png'), x: 10, y: 10, width: 50, height: 40, to: at('crop.png') }), /50 × 40/);
    await fails('image_crop', { path: at('photo.png'), x: 390, y: 0, width: 50, height: 10 }, /outside the picture/);
    assert.match(await ok('image_rotate', { path: at('photo.png'), degrees: 90, to: at('turned.png') }), /200 × 400/);
    await ok('image_convert', { path: at('photo.png'), format: 'jpg' });
    assert.equal((await Jimp.read(at('photo.jpg'))).bitmap.width, 400);
    await ok('pdf_from_images', { images: [at('photo.png'), at('photo.jpg'), at('crop.png')], to: at('album.pdf') });
    assert.deepEqual(await pageWidths(at('album.pdf')), [400, 400, 50]);
  });
});

describe('zip files', () => {
  test('make, list, unpack, and refuse entries that lead out', async () => {
    fs.mkdirSync(at('pack', 'inner'), { recursive: true });
    fs.writeFileSync(at('pack', 'one.txt'), '1'); fs.writeFileSync(at('pack', 'inner', 'two.txt'), '22');
    await ok('zip_create', { files: [at('pack')], to: at('pack.zip') });
    assert.match(await ok('zip_list', { path: at('pack.zip') }), /2 files[\s\S]*pack\/inner\/two\.txt/);
    assert.match(await ok('zip_extract', { path: at('pack.zip'), to: at('out') }), /Unpacked 2 files/);
    assert.equal(fs.readFileSync(at('out', 'pack', 'inner', 'two.txt'), 'utf8'), '22');
    assert.match(await ok('zip_extract', { path: at('pack.zip'), to: at('out') }), /Unpacked 0 files[\s\S]*Left 2/);
    const { zipSync } = await import('fflate');
    fs.writeFileSync(at('evil.zip'), zipSync({ '../../escape.txt': new TextEncoder().encode('x') }));
    await fails('zip_extract', { path: at('evil.zip') }, /points outside the folder/);
  });
});
