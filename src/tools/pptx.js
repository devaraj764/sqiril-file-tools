// PowerPoint: read the text of every slide, make a new deck from titles and bullets, and replace text inside a deck.
import fs from 'node:fs';
import { input, output } from '../lib/paths.js';

const PPTX = /\.pptx$/i;
const SLIDES_MAX = 300;
// Libraries load on the first call that needs them, so the app stays small in memory until then.

const decode = (s) => s.replace(/&(lt|gt|quot|apos|amp|#(\d+)|#x([0-9a-f]+));/gi, (m, n, d, h) => (d ? String.fromCodePoint(+d) : h ? String.fromCodePoint(parseInt(h, 16)) : { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[n.toLowerCase()]));
const encode = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const RUN = /<a:t>([^<]*)<\/a:t>|<a:t\/>/g;

async function open(f) {
  try { return await (await import('jszip')).default.loadAsync(fs.readFileSync(f)); } catch { throw new Error(`${f} could not be read as a PowerPoint file.`); }
}
/** The slide files in slide order (ppt/slides/slide1.xml, slide2.xml…; the number in the name is the order PowerPoint saves them in). */
const slideFiles = (zip, dir = 'slides', stem = 'slide') => Object.keys(zip.files).filter((n) => new RegExp(`^ppt/${dir}/${stem}\\d+\\.xml$`).test(n)).sort((a, b) => Number(/(\d+)\.xml$/.exec(a)[1]) - Number(/(\d+)\.xml$/.exec(b)[1]));
const paragraphs = (xml) => [...xml.matchAll(/<a:p>[\s\S]*?<\/a:p>|<a:p [^>]*>[\s\S]*?<\/a:p>/g)].map((m) => [...m[0].matchAll(RUN)].map((r) => decode(r[1] ?? '')).join('')).filter((t) => t.trim());

export default [
  {
    name: 'pptx_read', readOnly: true,
    description: 'Read the text of a PowerPoint (.pptx) file, slide by slide, with the speaker notes when notes is true.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Full path of the .pptx file.' }, notes: { type: 'boolean' } }, required: ['path'] },
    run: async ({ path: p, notes }) => {
      const f = input(p, PPTX, 'PowerPoint (.pptx) file'), zip = await open(f), files = slideFiles(zip);
      if (!files.length) return 'This deck has no slides.';
      const out = [];
      for (const [i, name] of files.entries()) {
        const text = paragraphs(await zip.file(name).async('string'));
        let note = [];
        if (notes === true) {
          const rels = await zip.file(name.replace('slides/', 'slides/_rels/') + '.rels')?.async('string');
          const target = rels && /Target="\.\.\/notesSlides\/(notesSlide\d+\.xml)"/.exec(rels)?.[1];
          if (target && zip.file(`ppt/notesSlides/${target}`)) note = paragraphs(await zip.file(`ppt/notesSlides/${target}`).async('string')).filter((t) => !/^\d+$/.test(t.trim()));
        }
        out.push(`Slide ${i + 1}\n${text.join('\n') || '(no text)'}${note.length ? `\nNotes: ${note.join(' ')}` : ''}`);
      }
      return `${f}: ${files.length} slides\n\n${out.join('\n\n')}`;
    },
  },
  {
    name: 'pptx_create',
    description: 'Make a new PowerPoint (.pptx) deck. Each slide has a title and optionally bullets (a list of lines) and speaker notes. The first slide is laid out as a title slide when it has no bullets. Wide (16:9) layout. It refuses to replace a file that exists unless overwrite is true.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Where to save it: a full path ending in .pptx.' },
        slides: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, bullets: { type: 'array', items: { type: 'string' } }, notes: { type: 'string' } }, required: ['title'] } },
        overwrite: { type: 'boolean' },
      },
      required: ['path', 'slides'],
    },
    run: async ({ path: p, slides, overwrite }) => {
      if (!Array.isArray(slides) || !slides.length) throw new Error('Give at least one slide.');
      if (slides.length > SLIDES_MAX) throw new Error(`At most ${SLIDES_MAX} slides.`);
      const out = output({ to: p, overwrite, kind: PPTX, what: 'PowerPoint (.pptx) file' });
      const PptxGenJS = (await import('pptxgenjs')).default, deck = new PptxGenJS();
      deck.layout = 'LAYOUT_WIDE';
      slides.forEach((s, i) => {
        const slide = deck.addSlide(), title = String(s?.title ?? '').trim(), bullets = (Array.isArray(s?.bullets) ? s.bullets : []).map((b) => String(b)).filter((b) => b.trim());
        if (i === 0 && !bullets.length) slide.addText(title, { x: 0.8, y: 2.6, w: 11.7, h: 1.6, fontSize: 40, bold: true, align: 'center', valign: 'middle' });
        else {
          slide.addText(title, { x: 0.6, y: 0.4, w: 12.1, h: 1.0, fontSize: 30, bold: true, valign: 'middle' });
          if (bullets.length) slide.addText(bullets.map((b) => ({ text: b, options: { bullet: true, breakLine: true } })), { x: 0.8, y: 1.6, w: 11.7, h: 5.4, fontSize: 20, valign: 'top', paraSpaceAfter: 8 });
        }
        if (s?.notes) slide.addNotes(String(s.notes));
      });
      fs.writeFileSync(out, await deck.write({ outputType: 'nodebuffer' }));
      return `Made ${out} with ${slides.length} ${slides.length === 1 ? 'slide' : 'slides'}.`;
    },
  },
  {
    name: 'pptx_replace_text', destructive: true,
    description: 'Replace text on the slides of a PowerPoint (.pptx) file. changes is a list of { find, replace }; each applies everywhere it appears, even when PowerPoint split the words into several styled pieces (that paragraph then takes the style of its first piece). Saved as "<name> (edited).pptx" next to the original unless `to` or overwrite is given.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Full path of the .pptx file.' },
        changes: { type: 'array', items: { type: 'object', properties: { find: { type: 'string' }, replace: { type: 'string' } }, required: ['find', 'replace'] } },
        to: { type: 'string', description: 'Full path to save to.' }, overwrite: { type: 'boolean' },
      },
      required: ['path', 'changes'],
    },
    run: async ({ path: p, changes, to, overwrite }) => {
      const list = (Array.isArray(changes) ? changes : []).filter((c) => c && typeof c.find === 'string' && c.find && typeof c.replace === 'string');
      if (!list.length) throw new Error('Give the changes as a list of { find, replace }.');
      const f = input(p, PPTX, 'PowerPoint (.pptx) file'), zip = await open(f), hits = new Map(list.map((c) => [c, 0]));
      for (const name of slideFiles(zip)) {
        const xml = await zip.file(name).async('string');
        const next = xml.replace(/(<a:p(?: [^>]*)?>)([\s\S]*?)(<\/a:p>)/g, (all, open, body, close) => {
          const runs = [...body.matchAll(RUN)];
          if (!runs.length) return all;
          const before = runs.map((r) => decode(r[1] ?? '')).join('');
          let after = before;
          for (const c of list) if (after.includes(c.find)) { hits.set(c, hits.get(c) + after.split(c.find).length - 1); after = after.split(c.find).join(c.replace); }
          if (after === before) return all;
          let first = true;
          return open + body.replace(RUN, () => { const t = first ? encode(after) : ''; first = false; return `<a:t>${t}</a:t>`; }) + close;
        });
        if (next !== xml) zip.file(name, next);
      }
      const missing = list.filter((c) => !hits.get(c)).map((c) => JSON.stringify(c.find));
      if (missing.length === list.length) return `Nothing was changed: could not find ${missing.join(', ')}.`;
      const out = output({ from: f, to, overwrite, kind: PPTX, what: 'PowerPoint (.pptx) file' });
      fs.writeFileSync(out, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
      const total = [...hits.values()].reduce((a, b) => a + b, 0);
      return `Saved ${out}: ${total} ${total === 1 ? 'replacement' : 'replacements'}${missing.length ? `; did not find ${missing.join(', ')}` : ''}.`;
    },
  },
];
