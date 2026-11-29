# Contributing to Local PDF Toolkit

Thanks for helping make Local PDF Toolkit better. Bug reports, feature ideas, translations and pull requests are all welcome.

## Ways to help

- 🐛 **Report a bug** — [open an issue](https://github.com/shunichi19990314-oss/local-pdf-toolkit/issues/new?template=bug_report.md) with your browser, OS and what you expected vs. what happened
- 💡 **Suggest a feature** — [feature request](https://github.com/shunichi19990314-oss/local-pdf-toolkit/issues/new?template=feature_request.md)
- 🌐 **Improve docs / translations** — English and 日本語 are both first-class
- 🔧 **Submit a pull request** — see the process below

日本語での報告・提案も大歓迎です（英語を必須にはしていません）。

## Development setup

```bash
git clone https://github.com/shunichi19990314-oss/local-pdf-toolkit.git
cd local-pdf-toolkit
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests (vitest)
npm run build      # type-check + production build
```

Requirements: Node.js 18+.

## Ground rules

1. **Keep the core promise — no network requests, no uploads.** Features that require a server, account or telemetry will not be accepted.
2. **Vanilla TypeScript, no UI framework.** The editor is built around an immutable page-reference sequence (`src/core/sequence.ts`); implement new operations as pure transforms of that sequence.
3. **Every new transform or parser change needs a unit test** in `tests/`.
4. **Keep PRs small and focused.** Screenshots help a lot for UI changes.

## Pull request process

1. Fork or branch from `main`
2. Make your change and add tests
3. Run `npm test && npm run build` (CI runs the same two)
4. Open a PR describing **what** changed and **why**

## Releasing (maintainers)

- Update `CHANGELOG.md` and bump the version in `package.json`
- Tag `vX.Y.Z` and publish a GitHub Release
- The live demo on GitHub Pages deploys via CI on merge to `main`

## License

By contributing, you agree that your contributions will be licensed under the [MIT License](LICENSE).
