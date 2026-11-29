# Changelog

All notable changes to this project are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Community health files: contributing guide, security policy, code of conduct, issue templates and pull request template
- This changelog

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

[Unreleased]: https://github.com/shunichi19990314-oss/local-pdf-toolkit/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/shunichi19990314-oss/local-pdf-toolkit/releases/tag/v0.1.0
