# Responsible use and review boundaries

This plugin is an efficiency tool for preparing a **local comparison workpaper**. It is not an accounting, audit, tax, or legal advisor, and it does not provide an assurance opinion, regulatory certification, or approval decision.

## Intended use

- Compare two CSV or macro-free XLSX extracts that you are authorized to process: a bank statement extract and a general-ledger cash-account extract.
- Use the workbook to locate exact signed-amount matches, unmatched items, running-balance discontinuities, optional opening-balance roll-forward differences, and a standard bank-to-book reconciliation for human follow-up.
- Keep the workbook and companion snapshot under the access, privacy, retention, and backup controls that apply to the underlying financial records.

## Explicit non-goals

- The plugin does not log in to a bank, validate that a statement is authentic, or prove that either input is complete.
- It does not post journal entries, adjust balances, approve transactions, or write back to a bank, ERP, accounting system, or approval system.
- It does not perform fuzzy matching, amount-tolerance matching, split matching, many-to-one matching, reversal netting, currency conversion, or automatic reclassification.
- It does not determine the cause of an unmatched item. Explanation output is candidate evidence only.
- It does not automatically fix, remove, reclassify, or conclude on data-quality findings. Unmapped columns and total-like rows are surfaced for review; period labels do not filter rows or matching.
- It does not replace a bank confirmation, audit procedure, control test, reconciliation sign-off, or professional judgment.

## Minimum human review

Before relying on a workpaper, a qualified reviewer should, at a minimum:

1. Confirm that the correct accounts, periods, cut-off dates, currency, and decimal places were supplied and that the two files were lawfully obtained.
2. Check the source-file hashes and file names shown in the Summary, and confirm the inputs are complete and not stale or truncated.
3. Confirm the date and amount column mapping and direction. In two-column mode, the increase column must be non-negative and the decrease column must be non-negative; both sides must use the same currency and decimal places. Confirm the bank/ledger direction conventions rather than relying solely on automatic suggestions.
4. Review every unmatched item, any duplicate or reversed-entry risk, and every data-quality finding, including exact duplicate rows, dates outside the period, one-sided direction hints, unmapped non-empty columns, and total-like rows. A zero difference does not prove that matching is complete or that inputs are accurate.
5. Check the standard reconciliation basis: each side's final reported balance and the four unmatched directions. Check the roll-forward basis: the supplied opening balance plus all imported rows' net movement against the reported closing balance. Missing opening or closing balances are reported as unavailable; period cut-off and prior-period items can affect both checks.
6. Independently approve or reject any proposed accounting treatment. Do not use this plugin as the sole basis for an accounting entry, audit conclusion, tax position, or regulatory filing.

## Local data handling

- The plugin code does not open network connections or call a model provider. It rejects UNC and double-slash network paths, though the operating system may still resolve a mapped network drive as local file I/O.
- Parsing, matching, validation, XLSX generation, and candidate explanations run locally in the DSH host process.
- The standalone local demo workbench uses the same core logic in a local Node process, binds only to loopback, authenticates API calls with a per-process token, and makes no external network or model calls. Uploaded files are stored in an OS temporary directory and removed when the server closes normally; a forced termination may leave temporary files.
- The XLSX workpaper contains the source file names, source-file SHA-256 values, amounts, dates, references, descriptions, and generated findings. The companion JSON snapshot additionally stores the normalized rows used by the explanation and re-export tools. Neither file is encrypted, redacted, access-controlled, or digitally signed by the plugin.
- When an Agent invokes the plugin, the Agent's model may receive the tool arguments, summary values, file paths, and any explanation result it requests. The reconcile tool deliberately omits statement descriptions from its result, but that does not prevent a model from receiving those descriptions when the explanation tool is called. Use an approved local or enterprise model configuration when the data is sensitive.
- Existing files are never overwritten. The plugin writes only to explicitly selected new paths or a new timestamped default path.
- When invoked through DSH tools, each output write resolves the active session filesystem policy before creating any directory, XLSX workpaper, or JSON snapshot. `read-only` rejects all output writes; `workspace-write` allows only the session workspace, explicit additional writable roots, or the platform temporary area; `danger-full-access` is unrestricted. The resolved policy is also passed to the DSH filesystem backend. A denied write must not leave files or newly created parent directories.
- Browser-local mapping suggestions/preferences may be stored in `localStorage`; they are not uploaded. The generated XLSX contains the account/period/opening labels supplied by the user and should be handled like the underlying financial records.

## Security notes

- Input cell values are stored as inline strings, never as spreadsheet formulas. Snapshot numeric cells are validated decimal strings. The workbook contains no macros, external relationships, or active code.
- CSV and XLSX inputs are limited to 20 MiB per file and 50,000 data rows per side; a cell is limited to 1,000,000 characters. The XLSX reader does not evaluate formulas and applies additional ZIP/entry, worksheet-row, and cell-count protections; formula cells without a cached value may be treated as empty. Extremely long display strings are truncated in the XLSX only; the snapshot keeps the normalized value.
- A SHA-256 hash in the workpaper is traceability metadata, not a digital signature or proof of authorship. A person with write access can change the workbook or snapshot. Use your organization's evidence-protection process if integrity is material.
- The snapshot is treated as untrusted JSON input when used by the explanation or re-export tools and is checked for structural and arithmetic consistency. Regenerate from the original CSV/XLSX inputs if a snapshot was edited or is inconsistent.

## No warranty

The software is provided under the MIT License without warranties of accuracy, fitness, compliance, or non-infringement. The user remains responsible for lawful processing, professional review, and any business or reporting decision.
