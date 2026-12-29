# Third-party notices and originality

This package's runtime code was written from scratch for this project. It does not copy,
vendor, wrap, or depend on third-party source code or runtime libraries.

## Runtime

- The plugin imports only Node.js built-in modules: `node:crypto`, `node:fs`, `node:path`, and `node:zlib`.
- The DeepSeek Harness is used only as the extension host. Its packages are not bundled or redistributed by this package.
- The ZIP container writer, OOXML SpreadsheetML writer, CSV reader, fixed-point amount parser, matching engine, snapshot validator, and explanation rules are original implementations in this repository. They were written against public file-format and extension-host contracts rather than copied from another plugin or project.

## Development and validation only

- The workspace's bundled Node.js runtime ran the unit and integration tests.
- The workspace's bundled Python and `openpyxl` were used only by the development validation script to independently open and inspect the generated XLSX. `openpyxl` is not imported, bundled, or required at runtime.
- LibreOffice was used only to render the sample workbook for visual inspection during development.

## Names and marks

No bank, accounting firm, audit network, or software-vendor logo or brand artwork is included. The icon is an original geometric drawing. Names such as DeepSeek, Excel, and LibreOffice are used only to describe compatibility or development verification; no affiliation or endorsement is implied.
