# Quick start

> [← Back to English README](../../README.en.md) · [Inputs / outputs / boundaries](details.md) · [中文快速上手](../zh/quickstart.md)

Choose **one** of two paths: install the plugin inside DeepSeek Harness (Option 1), or run the standalone browser demo without DSH (Option 2).

**Set `$BaseDir` once before verification.** Every command below reuses it; you do not need to replace paths one command at a time.

## Prepare: set `$BaseDir` once

Clone or download this repository, then open PowerShell in the repository root.

```powershell
$BaseDir = (Get-Location).Path
if (-not (Test-Path (Join-Path $BaseDir 'examples/bank-statement.xlsx'))) {
    throw 'Run this from the bank-recon-workpaper repository root (it should contain examples and bin)'
}
Write-Output "BaseDir = $BaseDir"
```

- Keep using the same PowerShell session for the commands below.
- The samples are public fictional data and do not represent a real client.
- The examples use Windows PowerShell. On macOS / Linux, use the equivalent path variable and clipboard command.

<a id="dsh-install"></a>
## Option 1: DSH plugin index install and verification

Requires DSH `^0.4.0-rc.1` (verified on `0.4.0-rc.1`). **Install from the public plugin index.**

### Install

1. Open DSH → **Plugins**.
2. Find the experimental plugin **Custom plugin indexes** and enable it. A **Discover** tab appears on the Plugins page.
3. Open **Discover → Add index source** and paste:
   ```text
   https://stulin.github.io/bank-recon-workpaper/index.json
   ```
4. Find **Bank reconciliation workpaper / 银行对账底稿**, confirm the source is `bank-recon-workpaper@0.2.0`, and install it.
5. Create a **new session** after installation so the Agent reloads the three tools.

### Verify all three tools

1. Add this repository as a workspace in DSH so that `$BaseDir\output` is inside the writable range (the DSH “modify in workspace” permission).
2. Run the whole block below in the PowerShell session where `$BaseDir` is already set. It generates a verification prompt with real absolute paths and copies it to the clipboard. You do not need to replace paths one by one:

```powershell
$Stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$OutputDir = Join-Path $BaseDir 'output'
$OutFile = Join-Path $OutputDir "quickstart-dsh-$Stamp.xlsx"
$Reexport = Join-Path $OutputDir "quickstart-reexport-$Stamp.xlsx"
$Snapshot = [IO.Path]::ChangeExtension($OutFile, '.workpaper.json')
$BankFile = Join-Path $BaseDir 'examples/bank-statement.xlsx'
$LedgerFile = Join-Path $BaseDir 'examples/general-ledger.xlsx'

$Prompt = @"
Call these three tools in order, using the absolute paths below. Do not substitute other tools, and keep the human-review boundary in the final answer:

1) reconcile_bank_statements
   bank_file = "$BankFile"
   ledger_file = "$LedgerFile"
   output_file = "$OutFile"
   date_window_days = 3
   decimal_places = 2
   account_label = "Public sample: company bank account"
   period_start = 2026-03-01
   period_end = 2026-03-31
   currency = CNY
   bank_opening_balance = 10000.00
   ledger_opening_balance = 10000.00

2) explain_unmatched_item
   snapshot_file = "$Snapshot"
   item_id = "B000003"

3) export_reconciliation_workpaper
   snapshot_file = "$Snapshot"
   output_file = "$Reexport"

Then reply briefly in English with:
- the number of matched pairs, unmatched items, standard reconciliation difference, and opening roll-forward statuses;
- whether all three tools succeeded and the generated XLSX and JSON paths;
- the candidate rule IDs for B000003 (CANDIDATE_ONLY), while keeping the human-review boundary.
"@

Set-Clipboard -Value $Prompt
Write-Host 'Verification prompt copied. Paste it into a DSH conversation and send it.'
```

3. Switch to the new DSH session, paste, and send the prompt.

**Expected result**

- **3 matched pairs** and **5 unmatched items** (2 bank, 3 general ledger).
- Standard balance reconciliation difference **0.00**; opening roll-forward on both bank and book shows `TIES`.
- `B000003` returns candidate rules including `BANK_FEE_OR_INTEREST_KEYWORD` and `NO_UNMATCHED_SAME_AMOUNT_ON_OTHER_SIDE`; the status is `CANDIDATE_ONLY`, not a determined cause.
- `$BaseDir\output\` contains `quickstart-dsh-*.xlsx`, its `.workpaper.json` snapshot, and `quickstart-reexport-*.xlsx`.

If DSH rejects the output path, confirm the repository directory is added as a workspace. If the three tools are missing, confirm the plugin is installed and create a new session.

<a id="local-demo"></a>
## Option 2: Standalone local demo

Requires **Node.js 24 or newer**; DSH is not required. Run this from the repository root, reusing the `$BaseDir` above:

```powershell
node (Join-Path $BaseDir 'bin/bank-recon-workpaper.mjs') --port 3217 --output (Join-Path $BaseDir 'output') --open
```

- Default URL: `http://127.0.0.1:3217/`. If the port is busy, change `--port` to `3218`.
- The server binds only to loopback and loads no external scripts, fonts, CDNs, or analytics; it makes no model calls.
- Stop it with `Ctrl+C` in PowerShell.

**Verification steps**

1. Click **Load Excel sample**. The page loads the bank and ledger Excel files and fills the sample period `2026-03-01` to `2026-03-31`, currency `CNY`, and opening balances `10000.00` on both sides.
2. Check the previews and mappings: the header is on row 3; on the bank side credit = increase and debit = decrease; on the ledger side debit = increase and credit = decrease. You can change columns or switch the amount mode.
3. Click **Generate review workpaper**.
4. Check the result: **3 matched pairs, 5 unmatched items, standard reconciliation difference 0.00, and roll-forward “matches” on both sides**. Both adjusted balances are `11324.50`.
5. Open the evidence for unmatched item `B000003`: you should see rule facts, matching context, `CANDIDATE_ONLY` causes, and the human-judgement section.
6. Click **Download XLSX** and **Download JSON**; the XLSX contains seven worksheets, including `Balance Reconciliation`.

The page also provides four **sample template downloads** (bank and ledger, each as CSV and Excel). For template paths and detailed reference, see [Inputs, outputs, boundaries, and tools](details.md#templates). A Chinese walkthrough and FAQ are in [DEMO_GUIDE_zh.md](../../DEMO_GUIDE_zh.md).

---

**A passing verification is not an audit conclusion.** A zero difference is an arithmetic result under the stated basis; quality hints and candidate causes still require human review. See [Boundaries and limitations](details.md#boundaries).
