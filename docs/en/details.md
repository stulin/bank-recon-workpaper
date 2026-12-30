# Inputs, outputs, boundaries, and tools

> [← Back to English README](../../README.en.md) · [Quick start](quickstart.md) · [中文参考](../zh/details.md)

## Inputs

One bank statement and one general-ledger extract. Each file needs at least a date column and an amount column. The amount may be a **single signed column**, or **two columns** for receipts/payments or debit/credit. English and Chinese headers are supported case-insensitively, ignoring spaces, underscores, and hyphens; unit suffixes such as `金额（元）` are accepted.

| Meaning | Required | Recognized header examples |
|---|---|---|
| Date | Yes | `date`, `transaction_date`, `valuedate`, `日期`, `交易日期`, `记账日期`, `入账日期`, `发生日期`, `业务日期` |
| Signed amount | Required in signed mode | `amount`, `amt`, `transaction_amount`, `金额`, `发生额`, `交易金额`, `记账金额`, `入账金额` |
| Receipt / payment (or debit / credit) | Both columns required in two-column mode | `receipt`, `deposit`, `income`, `收入`, `存入`; `payment`, `withdrawal`, `支出`, `付款`; `debit`, `credit`, `借方`, `贷方` |
| Reference / voucher | No | `reference`, `ref`, `transaction_id`, `voucher`, `voucher_no`, `凭证号`, `凭证编号`, `流水号`, `交易参考号`, `业务参考号`, `单据号`, `参考号` |
| Description / memo | No | `description`, `memo`, `narration`, `particulars`, `details`, `remark`, `摘要`, `备注`, `交易摘要`, `用途`, `附言`, `交易说明`, `说明` |
| Balance | No | `balance`, `running_balance`, `closing_balance`, `current_balance`, `余额`, `账户余额`, `当前余额`, `交易后余额`, `结余` |

Notes:

- **Two-column direction**: on the bank side, credit/receipt/deposit normally means increase and debit/payment/withdrawal means decrease; on the ledger cash side, debit normally means increase and credit means decrease. These are suggestions; the demo lets you override the columns or switch to a single signed column. In two-column mode both columns must be **non-negative**. Both non-zero, either side negative, both empty, or missing required columns are explicit errors; direction is never guessed.
- **XLSX**: reads macro-free `.xlsx`, chooses the visible worksheet with the best header score, and lets the demo switch sheets manually. Supports merged titles/headers, headers on row 3 or later, hidden sheets (not preferred automatically), shared/inline strings, numeric cells, Excel date styles, and 1900/1904 date systems. **Formulas are not evaluated**; formula cells use an existing cached value and are empty when no cached value exists. Legacy `.xls`, macros, PDF, CAMT.053, and MT940 are not supported.
- **CSV**: UTF-8, UTF-8/UTF-16 with BOM; without a BOM it tries UTF-8 then falls back to GB18030. Comma, semicolon, and tab delimiters; RFC 4180 quoting; commas and newlines inside fields.
- Amounts may be written as `1000.00`, `-250.50`, `1,234.50`, `(15.00)`, or `¥-1,000.50`. Fixed decimal places and `BigInt` integer arithmetic; non-zero digits beyond `decimal_places` are rejected with `DECIMAL_PRECISION` and never rounded. Extra all-zero decimal digits are accepted.
- Dates support `YYYY-MM-DD`, `YYYY/MM/DD`, `YYYY.MM.DD`, `YYYYMMDD`, and `YYYY年M月D日`. Trailing times are allowed; matching uses only the date part. Ambiguous formats such as `DD/MM/YYYY` are not guessed.
- Rows are processed in their **original order**; running-balance continuity follows that order too. Provide records in bank/ledger posting order rather than shuffling or re-sorting by amount.
- `Source line` is the physical starting line for CSV and the worksheet row for XLSX, used to trace back to the source file.
- Rows above the header are ignored as titles/export metadata. Blank rows are skipped when every mapped field is empty. If all mapped values are empty but other cells contain content, the row is surfaced as `UNMAPPED_NONEMPTY_ROWS`. A total-like row (an unparseable date plus text such as “合计/总计/小计/total”) is reported rather than treated as a transaction. Missing mapped dates and amounts are `MISSING_DATE` and `MISSING_AMOUNT`; invalid dates/amounts are explicit errors, never silently corrected.
- Default limits: **20 MiB per file, 50,000 data rows per side, 1,000,000 characters per cell**. The XLSX reader also protects against excessive ZIP entries/extracted size, about 50,200 worksheet rows, and about 1.1 million cells. Very long display strings are truncated in XLSX to about 32K characters; the JSON snapshot keeps the normalized value (raw import cells are capped at 1,000,000 characters).
- Both sides must use the same currency and decimal places; no currency conversion is performed. Period labels do not filter input rows; the standard reconciliation and opening roll-forward use all imported rows.

<a id="templates"></a>
## Sample data templates

The `examples/` directory contains public fictional CSV and XLSX samples. They are also the source of the standalone demo's **sample data template downloads**; the downloaded names match the source files:

| Template | Repository path | Download name |
|---|---|---|
| Bank statement CSV | [`examples/bank-statement.csv`](../../examples/bank-statement.csv) | `bank-statement.csv` |
| Bank statement Excel | [`examples/bank-statement.xlsx`](../../examples/bank-statement.xlsx) | `bank-statement.xlsx` |
| General ledger CSV | [`examples/general-ledger.csv`](../../examples/general-ledger.csv) | `general-ledger.csv` |
| General ledger Excel | [`examples/general-ledger.xlsx`](../../examples/general-ledger.xlsx) | `general-ledger.xlsx` |

They contain headers and a few sample transactions and can be copied and replaced with de-identified data. See [sample notes](../../examples/README.md) for more (Chinese).

## Outputs

### XLSX workpaper

| Worksheet | Contents |
|---|---|
| `Summary` | Run information, context inputs (account/period/currency/opening balances), input files and SHA-256, match counts and amount summary, standard reconciliation summary, legacy indicative bridge (clearly labelled), quality counts, scope/assumptions/limitations, disclaimer |
| `Balance Reconciliation` | Standard bank-to-book reconciliation: bank closing balance, add/less book-side items, adjusted bank balance, book closing balance, add/less bank-side items, adjusted book balance, difference and status; per-side roll-forward of opening + movement = closing |
| `Bank` | Every bank record: source line, ID, date, amount, balance, reference, description, status, match ID, counterpart ID, day difference |
| `GL` | Every general-ledger record; same fields as Bank |
| `Matches` | Each pair: amount, both IDs, source lines, dates, references, descriptions, day difference, rule ID |
| `Unmatched` | Each unmatched item: ID, side, source line, date, amount, reference/voucher, description, rule ID, review note |
| `Data Quality` | Every quality hint actually produced (continuity, roll-forward, duplicates, period, direction, unmapped content, etc.); `NO_FINDINGS` when checks ran and found nothing |

Amounts are numeric cells with number formatting; dates are sortable ISO text; all input-derived text is written as inline strings, so values starting with `=`, `+`, `-`, or `@` never become formulas. The workbook contains no macros, external links, or executable content. Exporting an old schema v1 snapshot still produces seven sheets, but the Balance Reconciliation sheet shows a legacy note instead of values.

### JSON snapshot

The snapshot name is `<output-stem>.workpaper.json` and sits beside the workpaper. It contains normalized rows, matches, unmatched items, amount summaries, rule IDs, source hashes, context inputs, the standard balance reconciliation, and the roll-forward. Snapshot schema version **2** validates arithmetic consistency of the standard reconciliation and roll-forward. Versions **1** snapshots remain readable by the explanation and re-export tools.

### Quality hints

All hints are review cues; none automatically fixes data or determines a cause:

- `BALANCE_CONTINUITY`: adjacent balances do not tie;
- `OPENING_BALANCE_MISMATCH`: opening balance plus movement does not tie to closing;
- `DUPLICATE_EXACT_ROW`: same-side date, signed amount, balance, reference, and description are identical; may be a real repeated transaction or a duplicate;
- `DATE_OUTSIDE_PERIOD`: date lies outside the supplied period, but the row still participates in matching and balances;
- `SIGN_OR_DIRECTION_HINT`: the side has no positive or no negative amounts; confirm the amount column and direction mapping;
- `UNMAPPED_NONEMPTY_ROWS`: unmapped columns contain data, or a total/note-like row is not used as a transaction; the content is surfaced for review, not silently dropped.

Import errors include `MISSING_DATE`, `MISSING_AMOUNT`, `DECIMAL_PRECISION`, `AMBIGUOUS_AMOUNT_DIRECTION`, `INVALID_TWO_COLUMN_AMOUNT`, and others.

### Unmatched-item evidence

Unmatched-item results are layered:

1. **Rule facts**: item fields, source line, matched amount/date context, nearest same-amount opposite-side unmatched item;
2. **Candidate causes**: `CANDIDATE_ONLY`, with rule ID, Chinese explanation, original English explanation, and `basis`; not a determination;
3. **Human judgement**: a finance professional checks source documents, bank and book records, and period attribution; the system does not decide.

<a id="tools"></a>
## Tool interface

All paths must be **absolute local paths** with the right extension: `.csv` or `.xlsx` for CSV/XLSX inputs, `.xlsx` for workpaper output, `.json` for snapshots. UNC/double-slash network paths are rejected. Relative paths are not resolved. Through DSH, directory creation, XLSX workpapers, and JSON snapshots are checked against the active session filesystem policy before writes.

### `reconcile_bank_statements`

| Parameter | Required | Default | Description |
|---|---|---|---|
| `bank_file` | Yes | — | Absolute path to the bank statement `.csv` or `.xlsx` |
| `ledger_file` | Yes | — | Absolute path to the general ledger `.csv` or `.xlsx`; must differ from `bank_file` |
| `output_file` | No | New timestamped file beside the bank input | New `.xlsx`; an existing file is rejected |
| `date_window_days` | No | `3` | Integer 0–366, inclusive endpoints |
| `decimal_places` | No | `2` | Integer 0–6, same on both sides |
| `account_label` | No | Not provided | Account/entity label, ≤200 characters; display metadata only |
| `period_start` / `period_end` | No | Not provided | Reporting period (both together, start not after end); labels and out-of-period hints only, does not filter rows or matching |
| `currency` | No | Not provided | Three-letter currency label (e.g. `CNY`); label only, no conversion or two-side currency validation |
| `bank_opening_balance` / `ledger_opening_balance` | No | Not provided | Exact decimal opening balances; no float rounding; used for roll-forward; missing values are never treated as zero |

The result is a bounded Agent summary: run ID, new XLSX and snapshot paths, row/match/unmatched counts, amount summaries, the standard balance reconciliation (four directions, adjusted balances, difference and status), roll-forward status, the legacy indicative bridge (labelled as a compatibility diagnostic), a quality preview, context inputs, up to 12 unmatched sample IDs, `boundary`, and the disclaimer. **Statement descriptions and voucher text are deliberately absent from the summary**; full source facts stay in the local snapshot and are returned for one item only when the explanation tool is called.

### `explain_unmatched_item`

Inputs: `snapshot_file` (absolute path), `item_id` (for example `B000005` or `G000006`), and optional `context` (≤500 characters).

Output: item date, amount, description, source line, matching context, and a **list of candidate causes**. Each includes `rank`, `rule_id`, `category`, `possible_explanation`, `basis`, and `status: CANDIDATE_ONLY`. Current rules:

- `TIMING_WINDOW_CANDIDATE`: an opposite-side unmatched item has the same signed amount but the nearest date distance is outside the window; returns item ID, date, and distance;
- `BANK_FEE_OR_INTEREST_KEYWORD`: bank-side description/reference contains fee, maintenance, interest, or similar wording; text evidence only;
- `TIMING_KEYWORD`: ledger-side description/reference contains timing wording (in transit, outstanding, unpresented); text evidence only;
- `SAME_AMOUNT_ALREADY_MATCHED`: the opposite side has the same amount but those items are already matched; check for duplicates or additional items;
- `NO_UNMATCHED_SAME_AMOUNT_ON_OTHER_SIDE`: no same-amount unmatched opposite-side item; no cause determined;
- `SAME_AMOUNT_COUNTERPART_WITHIN_WINDOW`: only when a manually edited snapshot is inconsistent; regenerate from source;
- `NO_RULE_MATCHED`: no deterministic candidate rule matched; review manually.

`context` is echoed verbatim as an unverified caller note with `verified: false`; **it never affects matching or rule selection**.

### `export_reconciliation_workpaper`

Inputs: `snapshot_file`, `output_file`. Rebuilds a new XLSX from an existing snapshot without rereading source files, changing the comparison, or overwriting existing files. Re-export is deterministic: the same snapshot produces identical bytes. Old schema v1 snapshots can also be exported.

<a id="boundaries"></a>
## Boundaries and limitations

- **Local comparison and workpaper only**: reads user-provided CSV/XLSX and writes local XLSX and JSON; no bank, ERP, approval, voucher, or treasury integration. The standalone demo uses the same core logic as the DSH plugin.
- **Determinism first**: parsing, matching, balance checks, unmatched-item identification, and workbook writing are all code-driven; no fuzzy matching, amount tolerance, split matching, many-to-one matching, reversal netting, or automatic reclassification.
- **No model in the computation**: the plugin itself calls no model. An Agent may read workpaper facts and explain them; `explain_unmatched_item` still returns rule-based candidates, not determined causes.
- **Humans keep the final decision**: every output carries `requires_human_review` or a disclaimer. Zero differences in the standard reconciliation or the legacy bridge are arithmetic results under stated bases, not audit, approval, or completeness assurance. Quality hints are not automatic corrections or cause determinations.
- **No overwrite or automatic sending**: default output names are new timestamped files; an explicit existing path is refused. Plugin code makes no network requests and contains no telemetry.
- **DSH filesystem policy**: through DSH tools, each write resolves the session sandbox policy. `read-only` rejects all directory creation and XLSX/JSON output; `workspace-write` permits the session workspace, explicit additional writable roots, or the platform temporary area; `danger-full-access` is unrestricted. Denial happens before creating directories or files; no-overwrite protection still applies.
- **Known format limits**: inputs are `.csv` and macro-free `.xlsx` only; no legacy `.xls`, macros, PDF, CAMT.053, or MT940. No multi-currency conversion, split/merge matching, amount tolerance, fuzzy matching, many-to-one, reversal netting, automatic reclassification, automatic postings, or journal generation.
- **Period and balance limits**: period labels do not filter data and do not perform cut-off adjustments; all imported rows participate in matching and balances. If balances appear on only some rows, continuity covers only adjacent rows with balances. Roll-forward uses all imported rows; the chosen opening balance must correspond to the input data range.
- **Quality-hint limits**: unmapped-column and total-like-row hints are content checks, not completeness or accuracy assurance; total detection only targets rows with unparseable dates and text such as “合计/总计/小计/total” and is not an automatic correction or audit procedure.
- **Zero difference is not completeness**: a closed zero difference may result from incomplete data, duplicate rows, cut-off differences, or wrong parameters. The workpaper cannot prove there are no unrecorded items.
- **Ordered balances only**: running-balance checks are meaningful only when balances are supplied in posting order; the tool is not designed for merging multiple accounts, automatic period adjustments, or consolidated reports.
- **Standalone demo scope**: a single-user loopback tool, not a multi-user service, approval system, or cloud product. Each start creates a random token and there is no account login. The DSH plugin remains a Host-only bundle invoked through Agent tools.
- **Snapshot scope**: plain local JSON, not an evidence-preservation system; no signature, trusted timestamp, or tamper-evident chain.

## Local data and privacy

- The plugin runs in the DSH Host process, reads only the two explicitly supplied CSV/XLSX files, and writes only the requested XLSX and adjacent JSON snapshot. The plugin has no network client, model client, telemetry, or write-back logic. The standalone demo uses the same core logic in a local Node process, binds only to loopback, and uses a per-process random token plus strict CSP.
- In DSH tool calls, the pre-write check resolves the active session sandbox policy and hands it to the host's managed filesystem. `read-only` creates no output directory, XLSX, or JSON; `workspace-write` rejects out-of-scope writes before side effects. Calling the internal service API directly from a script is not a DSH session and requires the caller to constrain paths.
- The standalone demo writes uploads to an OS temporary directory (`bank-recon-ui-uploads-*`) and removes it on normal server shutdown. A forced kill may leave the directory; clean it per local policy. Outputs go to `--output` or the default user directory. The browser stores mapping convenience settings (side + headers) in `localStorage`; nothing is uploaded.
- It **does not encrypt, redact, sign, or set access controls**. XLSX and snapshots contain financial data; store them in controlled directories and follow organizational backup, retention, and deletion requirements.
- If your DSH session uses a cloud model, Agent tool calls may send tool arguments, summaries, paths, and requested explanation results to the model. `reconcile_bank_statements` deliberately omits transaction descriptions, but `explain_unmatched_item` returns one description and summary. For sensitive data, use an approved local or enterprise model configuration and call explanation only for items that need it.
- The standalone demo calls no model; do not use real client data during a demo, and confirm that browser extensions, sync, or organizational policies cannot exfiltrate page content.
- UNC paths are rejected, but the OS may still treat a mapped network drive as a local drive; network-filesystem access control is your environment's responsibility.
- SHA-256 is stored to trace input changes, not as a digital signature or proof that inputs are authentic, complete, or bank-confirmed.

## Development and verification

The repository has no third-party runtime dependencies; runtime uses Node built-ins (provided by the DSH 0.4 host runtime).

```powershell
# Unit and end-to-end tests
node --test .\test\run-tests.mjs

# Optional browser-script syntax check
node --check .\public\app.js

# Regenerate the example workpaper from CSV (delete old example outputs first)
node .\scripts\generate-example.mjs

# Optional independent XLSX validation (dev needs Python + openpyxl; not needed at runtime)
python .\test\verify_workbook.py .\examples\reconciliation-workpaper.xlsx

# Start the standalone demo
node .\bin\bank-recon-workpaper.mjs --port 3217 --open
```

Tested on DSH `0.4.0-rc.1` and Node `24.22.3`; `openpyxl 3.1.5` independently validates the seven-sheet example during development. The 29 Node tests cover fixed-point precision, dates, CSV quoting/encoding, window boundaries, sample reconciliation, balance discontinuities, XLSX reading/multiple sheets/merged headers/date styles, canonical mappings and two-column debit/credit direction, standard reconciliation and four-way outstanding items, roll-forward/missing/mismatch cases, old schema v1 compatibility, quality hints and import error codes, XLSX ZIP/OPC structure and formula-injection protection, snapshot consistency and tamper rejection, overwrite refusal, local demo server API/CSP/token/download/evidence, and DSH `read-only`/`workspace-write` policy behavior including no side effects, in-workspace writes, and session policy wiring. Samples, guides, tests, and scripts ship with the release package; the plugin does not run them at runtime and users do not need Python. `openpyxl` is only an optional development validator.

The npm package includes runtime files, `examples/`, `DEMO_GUIDE_zh.md`, the manual test guide and fixtures, and sample/localization scripts; it excludes generated workpapers under `manual-test/out`, localized copies, temporary files, preview screenshots, and credentials.

- GitHub Actions **CI** runs tests on Ubuntu, Windows, and macOS and independently validates the sample XLSX with `openpyxl`.
- GitHub Actions **Publish to npm** runs only on a pushed `v*` tag or manual dispatch; the tag version must match `package.json`.
- npm publishing uses GitHub OIDC **Trusted Publishing** and provenance; no npm token is stored in the repository.

## Support and feedback

- GitHub Issues: <https://github.com/stulin/bank-recon-workpaper/issues>
- Include the DSH version, OS, input headers (de-identified), actual tool name, full error message, and expected result. Do not upload real client statements or unredacted financial data.
- See [CHANGELOG.md](../../CHANGELOG.md) for changes and [DEMO_GUIDE_zh.md](../../DEMO_GUIDE_zh.md) (Chinese) for the full walkthrough.
