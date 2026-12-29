# Changelog

All notable changes to `bank-recon-workpaper` are documented here.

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
