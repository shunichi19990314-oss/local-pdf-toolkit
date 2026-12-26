# Changelog

All notable changes to this project are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- After-export metadata note (Discussion #5): exporting or compressing now shows a short note naming the metadata categories that were kept out of the downloaded file (title/author/XMP, photo EXIF, …) — only what the sources actually carried, including EXIF stripped from images on the way in; when the sources carried none, the note says so instead of claiming a removal

- Reorder images before making the PDF (Discussion #5): dropped/selected images now wait on a thumbnail list where they can be dragged, moved with arrow buttons, removed, or sorted by name (scan2 before scan10) before confirming; the PDF is built in the order shown. This is for multi-page phone scans, where the gallery often hands the files over in the wrong order

- Metadata stripping on every export (Discussion #5): document info (title/author/subject/keywords/creator/producer/dates), XMP and the trailer ID are removed from exported/compressed PDFs, and image metadata is stripped before embedding — JPEG EXIF/XMP/Photoshop/comment segments and PNG text/EXIF/time chunks — so a phone scan's GPS/device data cannot ride along inside the PDF; image data itself is still embedded losslessly

- Images to PDF (Discussion #5): drop or choose JPEG/PNG/WebP/GIF/BMP/AVIF images (e.g. phone scans) and they become one PDF, one A4 page per image (landscape images get landscape pages), ready for the same merge/extract/compress-to-target flow; JPEG/PNG are embedded without re-encoding, other formats are converted in the browser

### Changed

- Bumped the service-worker cache name (`local-pdf-toolkit-v7`) so returning offline users pick up the update

## [0.2.0] — 2026-12-20

### Added

- Compress to target size (Discussion #5): enter a budget like `500KB` or `1MB`; the lossless export is used when it already fits, otherwise pages are rasterized to JPEG down a DPI/quality ladder and the first result under the target is downloaded (smallest possible result, with a warning, when nothing fits)
- Page label preservation on export (#3): `/PageLabels` are recomputed from the final page sequence (extract / delete / reorder safe, including `/St` offsets such as `A-10`) and written as a compacted number tree; interleaved merges resume each source's numbering in its own range. The pre-export warning now only fires for label trees that cannot be recomputed
- Pre-export warning when a source PDF defines custom page navigation labels (`/PageLabels`, e.g. `i` or `A-10`): exports rebuild the page tree, so labels cannot carry over — the warning names the affected files and offers Cancel / Export anyway (EN/日本語). Reported in [#1](https://github.com/shunichi19990314-oss/local-pdf-toolkit/discussions/1); full label preservation is tracked separately
- Automated demo deployment: pushes to `main` now build and publish `dist/` to the `gh-pages` branch via CI
- Unit tests for page-label detection (plain/labeled fixtures, sequence scoping, merge case) and for the export limitation itself
- Community health files: contributing guide, security policy, code of conduct, issue templates and pull request template
- This changelog

### Changed

- Bumped the service-worker cache name twice (`local-pdf-toolkit-v2`, then `local-pdf-toolkit-v3` with compression) so returning offline users pick up each update

### Fixed

- Non-ASCII `/P` prefixes (e.g. Japanese text decoded from UTF-16BE hex strings) are no longer corrupted on export: they are written back as hex strings instead of raw-byte literal strings
- An unparseable `/PageLabels` tree now costs only its own file's labels on export (its pages fall back to plain numbering) instead of dropping every source's labels; the pre-export warning says exactly that and still names the affected files

## [0.1.0] — 2026-11-23

### Added

- Initial public release
- Merge, extract, delete and rotate PDF pages — 100% client-side via `pdf-lib` + `pdf.js`
- Page grid with lazily rendered live thumbnails
- Page-range selection (`1-3, 5, 8-` syntax)
- Drag-to-reorder file chips for merges
- Offline-capable PWA (service-worker runtime cache)
- English / 日本語 UI, dark / light theme, fully responsive, installable
- Built-in sample PDFs for trying every feature safely
- 18 unit tests covering the range parser, sequence transforms and pdf-lib round-trips
- CI (build + test) and GitHub Pages live demo

[Unreleased]: https://github.com/shunichi19990314-oss/local-pdf-toolkit/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/shunichi19990314-oss/local-pdf-toolkit/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/shunichi19990314-oss/local-pdf-toolkit/releases/tag/v0.1.0
