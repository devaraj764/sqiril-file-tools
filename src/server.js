// File tools: a Sqiril Copilot app that previews, manages and edits files in the folders the user allows: Word, Excel, PowerPoint, PDF
// pages, pictures, zip files, old Office files and any spreadsheet. Each library loads only when a tool needs it, so idle memory stays low.
import archives from './tools/archives.js';
import files from './tools/files.js';
import images from './tools/images.js';
import legacy from './tools/legacy.js';
import pdf from './tools/pdf.js';
import office from './tools/office.js';
import pptx from './tools/pptx.js';
import preview from './tools/preview.js';
import { serveApp } from './lib/serve.js';
import app from '../app.json' with { type: 'json' };

await serveApp({ name: app.id, version: app.version, tools: [...preview, ...files, ...office, ...pdf, ...pptx, ...images, ...archives, ...legacy] });
