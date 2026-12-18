# File tools for Sqiril Copilot

An app for [Sqiril Copilot](https://github.com/devaraj764/SqirilCopilot) that lets the Copilot preview, manage and edit files in the folders you choose.

It replaces the separate "Word documents" and "Excel spreadsheets" apps, with the same tool names.

## What it can do

| Kind of file | Tools |
|---|---|
| Any file or folder | `file_preview` (picks the right reader), `files_list`, `files_find`, `file_info`, `file_copy`, `file_move` (also renames), `folder_create`, `file_delete` |
| Word (.docx) | `docx_read`, `docx_create`, `docx_replace_text` |
| Excel (.xlsx) | `xlsx_read`, `xlsx_create`, `xlsx_set_cells` |
| Other spreadsheets (.xls, .ods, .numbers, .csv) | `sheet_read`, `sheet_convert` (to .xlsx, .ods or .csv) |
| Old Word (.doc) | `doc_read` |
| PowerPoint (.pptx) | `pptx_read` (with speaker notes), `pptx_create`, `pptx_replace_text` |
| PDF | `pdf_info`, `pdf_merge`, `pdf_pages` (keep, remove or reorder pages), `pdf_split`, `pdf_rotate`, `pdf_from_images` |
| Pictures (PNG, JPEG, GIF, BMP, TIFF) | `image_info`, `image_resize`, `image_crop`, `image_rotate` (and flip), `image_convert` |
| Zip | `zip_list`, `zip_extract`, `zip_create` |

Reading a PDF's text stays in Sqiril itself. WebP and HEIC pictures are not supported yet.

## What it is for, and what it is not

File tools is the Copilot's background worker for files and folders. It has no screen. It finds, copies, moves and deletes files, makes new files from a request, converts between formats, works on PDF pages, pictures and zip files, and reads any common format.

Editing inside a document, by you or by the Copilot with you watching, belongs to the editor apps, each in its own repo:

| App | Edits |
|---|---|
| [Sheets](https://github.com/devaraj764/sqiril-sheets) | Spreadsheets |
| [Docs](https://github.com/devaraj764/sqiril-docs) | Word documents |
| [Slides](https://github.com/devaraj764/sqiril-slides) | Presentations |
| [PDF](https://github.com/devaraj764/sqiril-pdf) | PDF markup, forms and signing (page work stays here) |
| [Notes](https://github.com/devaraj764/sqiril-notes) | Markdown and text |

Until each editor ships, the in-document edits File tools has today stay here: `docx_replace_text`, `xlsx_set_cells` and `pptx_replace_text`. Shared code lives in [sqiril-app-sdk](https://github.com/devaraj764/sqiril-app-sdk).

## How it keeps your files safe

- **Only the folders you choose.** Sqiril runs the app inside Node's sandbox, allowed to read its own code and the folders you chose, and to change only those folders. It cannot start other programs.
- **Copies by default.** Edits are saved as `<name> (edited).<ext>` next to the original unless the Copilot is told to replace the file.
- **Delete never erases.** `file_delete` moves the item into a `Deleted by Sqiril` folder at the top of the allowed folder, so you can get it back.
- **Zip files can't escape.** Unpacking refuses entries that point outside the target folder, and stops above 10,000 files or 1 GB.

## Memory

Each library loads only when a tool first needs it, and Sqiril stops the app after a minute without calls. Measured on Node 24:

- about 56 MB while running but idle
- about 57 MB after using Word and Excel
- about 70 MB once PowerPoint is used
- about 90 MB with every library loaded

## Build, test, install

```sh
npm ci
npm run build   # dist/ is the app folder; release/ holds the zip and its apps-list entry
npm test        # runs dist/ inside Node's sandbox, as Sqiril does
```

To try it in Sqiril, open **Apps**, choose **Install from a folder**, and pick `dist`.

## Releasing

1. Raise `version` in `app.json` and `package.json`.
2. Push a tag such as `v0.1.1`.

The release workflow builds and tests the app, attests the zip (check it with `gh attestation verify file-tools-<version>.zip --repo devaraj764/sqiril-file-tools`), and publishes it with `index-entry.json`, the line that goes into Sqiril's apps list.

## Licence

MIT. `src/office/` is copied from Sqiril Copilot (MIT) so this app runs on its own.
