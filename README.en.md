# Bank reconciliation workpaper

> [!IMPORTANT]
> **中文文档： [README.md →](README.md)**

A local-first bank-to-ledger reconciliation workpaper tool. It reads local CSV or Excel files, detects headers and column mappings, matches transactions deterministically by exact signed amount and an inclusive date window, and writes a seven-sheet XLSX workpaper with a standard balance reconciliation plus a JSON snapshot. Use it as a DeepSeek Harness plugin or run the standalone browser demo.

[![CI](https://github.com/stulin/bank-recon-workpaper/actions/workflows/ci.yml/badge.svg)](https://github.com/stulin/bank-recon-workpaper/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/bank-recon-workpaper.svg)](https://www.npmjs.com/package/bank-recon-workpaper)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

Current release **0.2.0** · MIT License · No third-party runtime dependencies

[![Example workpaper Summary worksheet](https://stulin.github.io/bank-recon-workpaper/preview.png)](https://stulin.github.io/bank-recon-workpaper/)

## Overview

**What it does**: compares bank transactions with a general ledger transaction by transaction and produces an auditable, review-ready Excel workpaper.

- **CSV / Excel import**: detects header rows and date/amount columns; supports a single signed amount column, separate receipt/payment columns, or separate debit/credit columns.
- **Deterministic matching**: exact signed amount, date difference within an inclusive window, strict one-to-one pairs. No fuzzy matching, split matching, or amount tolerance.
- **Standard balance reconciliation**: adjusts bank and book balances with the four directions of outstanding items, plus an optional opening-balance roll-forward with explicit unavailable states.
- **Review support**: quality hints for duplicate rows, out-of-period dates, opening mismatches, unmapped content, and more; unmatched items show rule facts, `CANDIDATE_ONLY` causes, and the need for human judgement.
- **Local and safe**: no model calls, automatic postings, approvals, or bank/ERP write-back. The runtime makes no network calls and never overwrites existing outputs.
- **Who it is for**: finance, internal audit, accounting-firm, and reconciliation development teams that need a reviewable workpaper and a documented human review trail.

> This is a comparison workpaper generator, not an accounting, audit, tax, or legal opinion. A zero difference only means arithmetic agreement under the stated basis; it does not prove completeness or the absence of unrecorded items. Read [Responsible use and review boundaries](RESPONSIBLE_USE.md) first.

## Inputs / Outputs / Boundaries

| Area | Summary |
|---|---|
| **Inputs** | One bank statement and one general-ledger extract; `.csv` or macro-free `.xlsx`; at least a date column and an amount column on each side. |
| **Matching** | Exact signed amount, date difference within the window (inclusive), one-to-one only; signs never cross. |
| **Outputs** | Seven-sheet XLSX workpaper (Summary, Balance Reconciliation, Bank, GL, Matches, Unmatched, Data Quality) + JSON snapshot. |
| **Workpaper contents** | Matched pairs, unmatched items, standard balance reconciliation, opening roll-forward, quality hints, source rows, rule IDs, and input file SHA-256. |
| **Boundaries** | Local deterministic calculation, human review, no automatic postings, approvals, or write-back. No PDF, CAMT.053, MT940, legacy `.xls`, currency conversion, or fuzzy matching. |

[Read the full input conventions, output structure, tool interface, and boundary details →](docs/en/details.md)

## Quick start

**No need to replace paths in every command**: set `$BaseDir` once in PowerShell; the verification scripts in the quick-start document reuse it. Choose one of the two paths:

| Path | Best for | Entry point |
|---|---|---|
| **DSH plugin index installation** | Calling the three tools through an Agent inside DeepSeek Harness | [DSH plugin index install and verification →](docs/en/quickstart.md#dsh-install) |
| **Standalone local demo** | Seeing the complete flow in a browser without installing DSH | [Standalone local demo and verification →](docs/en/quickstart.md#local-demo) |

Shortest route:

- **DSH**: enable **Custom plugin indexes** on the DSH **Plugins** page, open **Discover → Add index source**, add `https://stulin.github.io/bank-recon-workpaper/index.json`, install the plugin, then create a new session.
- **Local demo**: `node .\bin\bank-recon-workpaper.mjs --open`, then click **Load Excel sample** and **Generate review workpaper** in the browser.

Full installation steps, expected verification results, and troubleshooting are in the [English quick start](docs/en/quickstart.md). A Chinese walkthrough is available in [DEMO_GUIDE_zh.md](DEMO_GUIDE_zh.md).

## More

- [Project homepage](https://stulin.github.io/bank-recon-workpaper/) · [npm package](https://www.npmjs.com/package/bank-recon-workpaper)
- [Quick start (English)](docs/en/quickstart.md) · [快速上手（中文）](docs/zh/quickstart.md)
- [Inputs, outputs, boundaries, and tools (English)](docs/en/details.md) · [输入、输出、边界与工具接口（中文）](docs/zh/details.md)
- [Chinese README](README.md)
- [Sample data and templates](examples/README.md)
- [Manual test guide](manual-test/README.md) (Chinese)
- [Changelog](CHANGELOG.md)
- [Responsible use and review boundaries](RESPONSIBLE_USE.md)
- [Third-party notices](THIRD_PARTY_NOTICES.md)
- [Report an issue](https://github.com/stulin/bank-recon-workpaper/issues)

## License

[MIT License](LICENSE). Code and documentation were written from scratch; there are no third-party runtime dependencies.
