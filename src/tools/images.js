// Pictures: details, resize, crop, turn or flip, and change the format. Works with PNG, JPEG, GIF, BMP and TIFF (not WebP or HEIC).
import fs from 'node:fs';
import path from 'node:path';
import { input, output } from '../lib/paths.js';

const PICTURE = /\.(png|jpe?g|gif|bmp|tiff?)$/i;
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff' };
const WHAT = 'picture (PNG, JPEG, GIF, BMP or TIFF)';
const MAX_SIDE = 20000;
// Libraries load on the first call that needs them, so the app stays small in memory until then.
const jimp = async () => (await import('jimp')).Jimp;

async function open(f) {
  try { return await (await jimp()).read(fs.readFileSync(f)); } catch { throw new Error(`${path.basename(f)} could not be read as a picture.`); }
}
async function save(img, out, quality) {
  const ext = path.extname(out).slice(1).toLowerCase(), mime = MIME[ext];
  if (!mime) throw new Error(`Pictures can be saved as PNG, JPEG, GIF, BMP or TIFF, not .${ext}.`);
  fs.writeFileSync(out, await img.getBuffer(mime, mime === 'image/jpeg' ? { quality: Math.min(100, Math.max(1, Number(quality) || 90)) } : undefined));
  return `${out} (${img.bitmap.width} × ${img.bitmap.height})`;
}
const src = { type: 'string', description: 'Full path of the picture.' };
const saveProps = { to: { type: 'string', description: 'Full path to save to. Leave out to save next to the original as "<name> (edited).<ext>".' }, overwrite: { type: 'boolean' } };
const px = (n, what) => { const v = Math.round(Number(n)); if (!Number.isFinite(v) || v < 1 || v > MAX_SIDE) throw new Error(`${what} must be between 1 and ${MAX_SIDE} pixels.`); return v; };

export default [
  {
    name: 'image_info', readOnly: true,
    description: 'Details of a picture: width and height in pixels, format and file size.',
    inputSchema: { type: 'object', properties: { path: src }, required: ['path'] },
    run: async ({ path: p }) => {
      const f = input(p, PICTURE, WHAT), img = await open(f);
      return `${f}\n${img.bitmap.width} × ${img.bitmap.height} pixels, ${path.extname(f).slice(1).toUpperCase()}, ${(fs.statSync(f).size / 1024).toFixed(0)} KB`;
    },
  },
  {
    name: 'image_resize',
    description: 'Resize a picture. Give width or height (the other follows, keeping the shape), both (fit inside that box, keeping the shape, unless stretch is true), or percent.',
    inputSchema: { type: 'object', properties: { path: src, width: { type: 'integer' }, height: { type: 'integer' }, percent: { type: 'number', description: 'Like 50 for half the size.' }, stretch: { type: 'boolean' }, ...saveProps }, required: ['path'] },
    run: async ({ path: p, width, height, percent, stretch, to, overwrite }) => {
      const f = input(p, PICTURE, WHAT), img = await open(f), { width: w0, height: h0 } = img.bitmap;
      if (percent != null) { const k = Number(percent) / 100; if (!(k > 0)) throw new Error('percent must be more than 0.'); img.resize({ w: px(w0 * k, 'The new width'), h: px(h0 * k, 'The new height') }); }
      else if (width != null && height != null) { if (stretch === true) img.resize({ w: px(width, 'width'), h: px(height, 'height') }); else img.scaleToFit({ w: px(width, 'width'), h: px(height, 'height') }); }
      else if (width != null) img.resize({ w: px(width, 'width'), h: px(h0 * width / w0, 'The new height') });
      else if (height != null) img.resize({ w: px(w0 * height / h0, 'The new width'), h: px(height, 'height') });
      else throw new Error('Give width, height or percent.');
      return `Saved ${await save(img, output({ from: f, to, overwrite, kind: PICTURE, what: WHAT }))}.`;
    },
  },
  {
    name: 'image_crop',
    description: 'Cut out a rectangle of a picture: x and y are its top-left corner in pixels from the top-left of the picture. Use image_info first to know the size.',
    inputSchema: { type: 'object', properties: { path: src, x: { type: 'integer' }, y: { type: 'integer' }, width: { type: 'integer' }, height: { type: 'integer' }, ...saveProps }, required: ['path', 'x', 'y', 'width', 'height'] },
    run: async ({ path: p, x, y, width, height, to, overwrite }) => {
      const f = input(p, PICTURE, WHAT), img = await open(f), { width: W, height: H } = img.bitmap;
      const X = Math.round(Number(x)), Y = Math.round(Number(y)), w = px(width, 'width'), h = px(height, 'height');
      if (!(X >= 0 && Y >= 0 && X + w <= W && Y + h <= H)) throw new Error(`That rectangle goes outside the picture, which is ${W} × ${H}.`);
      img.crop({ x: X, y: Y, w, h });
      return `Saved ${await save(img, output({ from: f, to, overwrite, kind: PICTURE, what: WHAT }))}.`;
    },
  },
  {
    name: 'image_rotate',
    description: 'Turn a picture clockwise by 90, 180 or 270 degrees, and/or flip it (mirror) horizontally or vertically.',
    inputSchema: { type: 'object', properties: { path: src, degrees: { type: 'integer', enum: [90, 180, 270] }, flip: { type: 'string', enum: ['horizontal', 'vertical'] }, ...saveProps }, required: ['path'] },
    run: async ({ path: p, degrees, flip, to, overwrite }) => {
      if (degrees == null && !flip) throw new Error('Give degrees or flip.');
      if (degrees != null && ![90, 180, 270].includes(Number(degrees))) throw new Error('Turn by 90, 180 or 270 degrees.');
      const f = input(p, PICTURE, WHAT), img = await open(f);
      if (degrees != null) img.rotate(-Number(degrees)); // Jimp turns counter-clockwise for a positive angle
      if (flip) img.flip({ horizontal: flip === 'horizontal', vertical: flip === 'vertical' });
      return `Saved ${await save(img, output({ from: f, to, overwrite, kind: PICTURE, what: WHAT }))}.`;
    },
  },
  {
    name: 'image_convert',
    description: 'Save a picture in another format: PNG, JPEG, GIF, BMP or TIFF, chosen by the ending of `to`, or by `format` to save next to the original with the same name. quality (1-100, default 90) applies to JPEG; a transparent background turns white in JPEG.',
    inputSchema: { type: 'object', properties: { path: src, format: { type: 'string', enum: ['png', 'jpg', 'gif', 'bmp', 'tiff'] }, to: { type: 'string', description: 'Full path of the new file.' }, quality: { type: 'integer' }, overwrite: { type: 'boolean' } }, required: ['path'] },
    run: async ({ path: p, format, to, quality, overwrite }) => {
      if (!to && !format) throw new Error('Give format or to.');
      const f = input(p, PICTURE, WHAT), img = await open(f);
      const out = to ? output({ to, overwrite, kind: PICTURE, what: WHAT }) : output({ to: f.replace(/\.[^.]+$/, `.${format}`), overwrite, kind: PICTURE, what: WHAT });
      if (/\.jpe?g$/i.test(out)) { const Jimp = await jimp(), bg = new Jimp({ width: img.bitmap.width, height: img.bitmap.height, color: 0xffffffff }); bg.composite(img, 0, 0); return `Saved ${await save(bg, out, quality)}.`; }
      return `Saved ${await save(img, out, quality)}.`;
    },
  },
];
