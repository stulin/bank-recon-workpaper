# Changelog

All notable changes to `bank-recon-workpaper` are documented here.

## [0.2.1] - 2026-12-31

### Added

- Local demo sample-template downloads for bank and ledger inputs (CSV and XLSX), with documentation in the demo guide and examples README.

### Changed

- Restructured the documentation into a concise Chinese README, a separate English README, and dedicated Chinese and English quick-start and details documents; the npm package now ships these files so the npm README matches the GitHub README.
- Updated the DSH plugin index to publish `bank-recon-workpaper@0.2.1`.
- Bumped the package and engine version to 0.2.1; the deterministic reconciliation rules, output format, and human-review boundaries are unchanged from 0.2.0.

## [0.2.0] - 2026-12-29

### Added

- Dependency-free local XLSX reader (OOXML ZIP/OPC, shared and inline strings, numeric cells, cached formula values, Excel date styles, 1900/1904 date systems, merged headers, multiple worksheets) alongside the existing CSV support.
- Deterministic header-row detection and side-aware column mapping for signed amounts, receipts/payments, and debit/credit pairs, with explicit mapping validation and no silent direction guessing.
- Local demonstration workbench (`node ./bin/bank-recon-workpaper.mjs`) served on loopback only: CSV/XLSX upload or drag-and-drop, sample files, worksheet switching, mapping previews, browser-local mapping reuse, standard reconciliation display, quality hints, candidate evidence, and XLSX/JSON downloads. No CDN, telemetry, external fonts, or model calls.
- Standard bank-to-book balance reconciliation using the four directions of unmatched items, plus a per-side opening-balance roll-forward (`Balance Reconciliation` worksheet). Missing balances remain `UNAVAILABLE`; no opening balance is assumed to be zero.
- Optional account/entity, period start/end, currency label, and bank/book opening balances on `reconcile_bank_statements`. Period labels do not filter rows or matching.
- Snapshot schema version 2 with strict validation of contextual inputs, expected closing balances, statement arithmetic, and roll-forward consistency. Version 1 snapshots remain explainable and exportable with an explicit legacy note.
- Data-quality hints for opening roll-forward mismatches, exact same-side duplicate rows, dates outside the supplied period, one-sided amount direction, and non-empty unmapped columns or total-like rows. Missing dates/amounts and excess non-zero precision are explicit import errors (`MISSING_DATE`, `MISSING_AMOUNT`, `DECIMAL_PRECISION`); no row is silently fixed.
- Evidence panel layers rule facts, matching context, `CANDIDATE_ONLY` causes, and human judgement; Chinese labels and explanations are shown alongside the original rule output.
- Chinese quick-start/demo guide (`DEMO_GUIDE_zh.md`), sample-file notes (`examples/README.md`), and expanded tests (29 Node tests, including legacy v1 compatibility and independent seven-sheet XLSX validation).

### Changed

- XLSX workpapers now contain seven worksheets: Summary, Balance Reconciliation, Bank, GL, Matches, Unmatched, and Data Quality. The original indicative closing-balance bridge is retained but clearly labelled as a legacy diagnostic that assumes equal opening balances.
- DSH tool output now includes the standard reconciliation statement and contextual inputs; input validation rejects incomplete period labels, invalid currency labels, and over-precision opening balances before creating output.
- The local demo server validates every API call with a per-process token and strict CSP; uploaded temporary files are removed when the server closes.

### Boundaries

- Still local and deterministic: no network or model calls in the plugin runtime, no automated postings, approvals, or bank/ERP write-back. Output files are never overwritten.
- A zero difference is arithmetic agreement on the stated basis, not an audit, assurance, or approval conclusion. Human review remains required.
- Period labels are descriptive; no automatic period filtering, reclassification, or cut-off adjustment is performed.

## [0.1.2] - 2026-12-29

### Security

- Enforced DSH's per-call session filesystem policy before creating any output directory, XLSX workpaper, or JSON snapshot.
- `read-only` sessions now reject all output writes; `workspace-write` sessions are confined to the session workspace, explicit additional writable roots, and the platform temporary area; `danger-full-access` remains unrestricted.
- Routed DSH-context output writes through the mounted DSH filesystem backend with a `createIfAbsent` guard; the existing no-overwrite checks are retained.

### Added

- Regression tests for read-only denial, explicit and default out-of-scope writes, in-workspace writes, overwrite refusal, DSH backend guard forwarding, and per-call session-policy wiring. Tests also verify that denied writes leave no files or parent directories.
- Documented the session filesystem-policy behavior in the README and `RESPONSIBLE_USE.md`.
- Bumped the package and engine version to 0.1.2; reconciliation behavior is unchanged from 0.1.1.

## [0.1.1] - 2026-12-29

### Changed

- Added cross-platform GitHub Actions CI for Ubuntu, Windows, and macOS, including independent XLSX validation.
- Added Trusted Publishing based npm release workflow with tag/version verification and provenance.
- Bumped package and engine version to 0.1.1; reconciliation behavior is unchanged from 0.1.0.

## [0.1.0] - 2026-12-29

### Added

- DSH Host-only bundle with three tools: `reconcile_bank_statements`, `explain_unmatched_item`, and `export_reconciliation_workpaper`.
- Local CSV parsing for UTF-8, UTF-16 with BOM, and GB18030-compatible input, including quoted fields and newlines.
- Fixed-point signed-amount matching in integer minor units, using an inclusive date window and deterministic one-to-one pairing.
- XLSX workpaper with Summary, Bank, GL, Matches, Unmatched, and Data Quality worksheets.
- Companion versioned JSON snapshot for item explanations and byte-stable XLSX re-export.
- Running-balance continuity checks and an indicative closing-balance bridge with explicit assumptions.
- Chinese-localized review copy utility and a manual test suite covering success, boundary, invalid-input, explanation, re-export, and overwrite-refusal cases.
- Bilingual plugin metadata, an original icon, usage documentation, responsible-use guidance, and third-party/originality notices.
- Published to npm as `bank-recon-workpaper@0.1.0` and used as the DSH plugin-index install source.

### Security and boundaries

- No network calls, model calls, telemetry, automatic postings, approvals, or bank/ERP write-back in the plugin runtime.
- No third-party runtime dependencies.
- Existing output files are never overwritten.
- CSV-derived cells are written as inline strings, never spreadsheet formulas; the workbook has no macros or external links.
- Generated workpapers and snapshots require qualified human review and are not audit, assurance, approval, accounting, tax, or legal conclusions.

### Known limitations

- CSV input only; CAMT.053, MT940, PDF, and XLSX statement import are not supported.
- One signed-amount column per side is required; separate debit/credit columns and multi-currency conversion are not supported.
- Matching is exact signed amount plus date window only; no fuzzy, tolerance, split, many-to-one, reversal-netting, or automatic reclassification is performed.
- Opening balances are not verified; the closing-balance indicator assumes equal opening balances and the same currency and decimal places.
- No OpenClaw package is included in this release.
