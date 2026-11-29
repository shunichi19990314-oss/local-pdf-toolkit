# Security Policy

## Supported versions

| Version | Supported |
| ------- | --------- |
| 0.1.x   | ✅        |

## Reporting a vulnerability

Local PDF Toolkit processes files entirely in the browser, but vulnerabilities can still exist in how pages are rendered or how the PWA cache behaves.

Please report vulnerabilities privately — **do not open a public issue**:

- Preferred: open a [private security advisory](https://github.com/shunichi19990314-oss/local-pdf-toolkit/security/advisories/new)

Please include:

- A description of the issue and its potential impact
- Steps to reproduce (browser, OS, and a sample file if possible)
- Any suggested mitigation

You will receive a response within 72 hours. Please avoid public disclosure until a fix is released.

## Scope notes

- The app makes **zero network requests after the page loads**. Any report of file data leaving the device is treated as critical.
- Dependency vulnerabilities (`pdf-lib`, `pdfjs-dist`) are tracked and updated through routine maintenance releases.
