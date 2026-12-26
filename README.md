# Local PDF Toolkit

**Merge, split, extract, rotate and reorganize PDFs — without uploading them anywhere.** Everything runs in your browser: no server, no account, no file size queue, and it keeps working offline.

[![CI](https://github.com/shunichi19990314-oss/local-pdf-toolkit/actions/workflows/ci.yml/badge.svg)](https://github.com/shunichi19990314-oss/local-pdf-toolkit/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-00e5ff.svg)](LICENSE)
[![Live demo](https://img.shields.io/badge/Live_demo-GitHub_Pages-ff6b6b.svg)](https://shunichi19990314-oss.github.io/local-pdf-toolkit/)

| Drop PDFs — nothing leaves your device | Select · rotate · reorganize pages |
| --- | --- |
| ![Landing page](docs/screenshots/landing-dark.png) | ![Page editor with selection and rotation](docs/screenshots/editor-dark.png) |

## Why

Most "free PDF tools" ask you to **upload contracts, invoices and IDs to their servers** first. The self-hosted alternative (Stirling-PDF) is excellent but wants a Docker box. **Local PDF Toolkit is the middle path**: open a URL, drop files, get results — with the processing happening entirely on your own device.

- 🔒 **Zero upload** — files are read with the browser's File API and processed in-page by [pdf-lib](https://github.com/Hopding/pdf-lib) + [pdf.js](https://github.com/mozilla/pdf.js)
- 📴 **Offline-capable PWA** — after the first visit it works with the network off
- 🌐 **Runs anywhere** — no special browser API needed: Chrome, Edge, Firefox and Safari all work
- 🧾 **No limits by design** — no queue, no "upgrade to merge bigger files"; the only ceiling is your device's memory

## Features

- **Merge** any number of PDFs — drag the file chips to set the order
- **Extract** selected pages into a new document (click, shift-click, or type `1-3, 5, 8-`)
- **Delete** selected pages
- **Rotate** pages left/right in 90° steps (rotation stacks on the page's original orientation)
- **Page grid with live thumbnails** rendered by pdf.js, lazily as you scroll
- **Images to PDF** — drop phone scans or photos (JPEG/PNG/WebP/GIF/BMP/AVIF), check the order on the thumbnail list (drag, arrow buttons, or sort by name — handy when a phone gallery scrambles a multi-page scan), then make one PDF with an A4 page per image and merge/extract/compress it like any other PDF; JPEG/PNG are embedded losslessly
- **Metadata stripped from every export** — title/author/dates/XMP are removed from output PDFs, and photo EXIF (GPS, device, timestamps) is stripped from JPEG/PNG images before embedding, so scans are safe to upload; after each export a note names exactly what was kept out (or says the sources carried none)
- **Compress to target size** — type the upload limit (`500KB`, `1MB`, …) and get the best-looking PDF that fits: lossless when the export already fits, otherwise pages are rasterized down a quality ladder to the first rung under your target
- **One-click reset** back to the original page order
- **Custom page labels preserved** — if a source PDF defines `/PageLabels` (navigation labels like `i` or `A-10`), export recomputes them from the final page sequence so every page keeps its label; you are warned before export only when a label tree is in a form that cannot be recomputed
- **Sample PDFs included** — try every feature before dropping anything real
- English / 日本語 UI, dark / light theme, fully responsive, installable as an app

## Try it

- **Hosted:** https://shunichi19990314-oss.github.io/local-pdf-toolkit/ — press **✨ Load sample PDFs** if you don't have a file at hand
- **Local:** `npm install && npm run dev` → http://localhost:5173
- **Self-host:** `npm run build` and serve `dist/` from any static host (the build is fully relative — works in any sub-path)

### Typical workflows

| Goal | Steps |
| --- | --- |
| Merge two PDFs | Drop both → drag chips into order → **Export PDF** |
| Keep only pages 1, 4–6 | Type `1, 4-6` → Select → **⬇ Extract selected** → Export |
| Remove a blank page | Click its card → **✕ Delete selected** → Export |
| Fix a sideways scan | Select the page (empty selection = all) → **⟳ 90°** → Export |

## Known limitations

- **Custom page navigation labels are preserved by recomputation, with one exception.** A source file's `/PageLabels` (e.g. `i`, `A-10`) are rebuilt from the final page sequence — each exported page keeps the label it had in its source, and when labeled files are interleaved in a merge, each source's numbering resumes in its own range. Label trees in a form the tool cannot parse (unknown numbering style, malformed number tree) are dropped instead, and you get a warning naming the affected files before export.

## Privacy

- No network requests at all after the page loads (check the Network tab — your PDFs never appear in it)
- No cookies, no analytics, no localStorage beyond your UI preferences (language/theme)
- Exports carry no metadata: document info/XMP are removed and image EXIF/text chunks are stripped before embedding
- Want proof? Disconnect from the internet, reload, and keep editing

## 日本語

**アップロード不要のPDF編集ツール**です。結合・抽出・削除・回転・並べ替えを、すべてブラウザ内で処理します。ファイルが端末の外に出ることはありません。

| ページ編集画面(日本語UI) |
| --- |
| ![Japanese UI](docs/screenshots/editor-ja.png) |

- **結合**: 複数PDFをドラッグで順番を指定して1つに
- **抽出・削除**: ページをクリック、または `1-3, 5, 8-` のような範囲指定で選択
- **回転**: 90°ステップで回転(元の向きに加算されます)
- **サムネイル付きページグリッド**(pdf.js描画・スクロールに応じた遅延描画)
- **サンプルPDF同梱** — 実ファイルを置く前に全機能を試せます
- **オフライン対応PWA** — 一度開けばネットワークを切っても動作します

大手の無料PDFツールは「まずサーバーへアップロード」が前提です。本ツールは契約書・請求書・身分証のような機密文書を手元のまま処理したい人のための、もう一つの選択肢です。

## Technical notes

- Vanilla TypeScript + Vite; **no UI framework** — the editor state is a pure page-reference sequence (`src/core/sequence.ts`), every operation is an immutable transform, and export rebuilds the PDF from that sequence with `pdf-lib`
- 63 unit tests cover the range parser, sequence transforms, page-label detection/preservation, compression, metadata stripping and real pdf-lib round-trips (extract/reorder/rotate/merge) — `npm test`
- Service worker (`public/sw.js`) is a small runtime cache — no build-time asset list to maintain

## Related projects

- [pdf-lib](https://github.com/Hopding/pdf-lib) — the PDF engine used for merging, extracting, rotating and writing output (MIT)
- [pdf.js](https://github.com/mozilla/pdf.js) — the renderer behind the page thumbnails (Apache-2.0)
- [Stirling-PDF](https://github.com/Stirling-Tools/Stirling-PDF) — a self-hosted PDF toolbox, when you'd rather run your own server

More tools from this account (same "your data stays in your browser" philosophy): [OpenSCQ30 Web](../openscq30-web) · [Web Serial Console](../web-serial-console)

MIT License · © 2026 The Local PDF Toolkit Contributors · PDF handling by [pdf-lib](https://github.com/Hopding/pdf-lib) (MIT) and [pdf.js](https://github.com/mozilla/pdf.js) (Apache-2.0)

⭐ If this saved you an upload, a star helps others find it.
