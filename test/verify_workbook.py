"""Independent XLSX validation for the bank-recon-workpaper sample.

This script is a development check only. It uses the workspace's bundled openpyxl and is
not a runtime dependency of the plugin. Usage: python verify_workbook.py <workbook.xlsx>
"""

from __future__ import annotations

import sys
from pathlib import Path

from openpyxl import load_workbook


def main() -> int:
    if len(sys.argv) != 2:
        raise SystemExit("usage: verify_workbook.py <workbook.xlsx>")
    target = Path(sys.argv[1])
    workbook = load_workbook(target, data_only=False, read_only=False)
    expected_sheets = [
        "Summary",
        "Balance Reconciliation",
        "Bank",
        "GL",
        "Matches",
        "Unmatched",
        "Data Quality",
    ]
    assert workbook.sheetnames == expected_sheets, workbook.sheetnames

    formula_cells = []
    for sheet in workbook.worksheets:
        for row in sheet.iter_rows():
            for cell in row:
                if cell.data_type == "f":
                    formula_cells.append(f"{sheet.title}!{cell.coordinate}")
    assert not formula_cells, formula_cells
    assert not getattr(workbook, "_external_links", []), "workbook must not contain external links"

    summary = workbook["Summary"]
    labels = {summary.cell(row=row, column=1).value: row for row in range(1, summary.max_row + 1)}
    for label in [
        "Run ID",
        "Bank statement input",
        "General ledger input",
        "Matched pairs (1:1)",
        "Unmatched bank items",
        "Unmatched general ledger items",
        "Closing-balance indicator status",
        "Difference (adjusted bank less adjusted GL)",
        "Standard reconciliation status",
        "Standard reconciliation difference (adjusted bank less adjusted book)",
        "Account / entity",
        "Period start",
        "Period end",
        "Currency label",
        "Bank opening balance",
        "Book opening balance",
    ]:
        assert label in labels, f"missing Summary label: {label}"
    assert summary.cell(row=labels["Matched pairs (1:1)"], column=2).value == 3
    assert summary.cell(row=labels["Unmatched bank items"], column=2).value == 2
    assert summary.cell(row=labels["Unmatched general ledger items"], column=2).value == 3
    assert summary.cell(row=labels["Difference (adjusted bank less adjusted GL)"], column=2).value == 0
    assert summary.cell(row=labels["Standard reconciliation status"], column=2).value == (
        "Balanced on the stated basis; review still required"
    )
    assert summary.cell(
        row=labels["Standard reconciliation difference (adjusted bank less adjusted book)"],
        column=2,
    ).value == 0

    reconciliation = workbook["Balance Reconciliation"]
    statement = {
        reconciliation.cell(row=row, column=1).value: reconciliation.cell(row=row, column=2).value
        for row in range(1, reconciliation.max_row + 1)
    }
    assert statement["Bank statement closing balance"] == 10954.5
    assert statement["Add: book receipts not yet on bank statement"] == 500
    assert statement["Less: book payments not yet on bank statement"] == 130
    assert statement["Adjusted bank balance"] == 11324.5
    assert statement["Book (general ledger) closing balance"] == 11419.5
    assert statement["Add: bank receipts not yet in books"] == 0
    assert statement["Less: bank payments not yet in books"] == 95
    assert statement["Adjusted book balance"] == 11324.5
    assert statement["Difference (adjusted bank less adjusted book)"] == 0
    roll_forward_header = [
        reconciliation.cell(row=row, column=1).value for row in range(1, reconciliation.max_row + 1)
    ]
    assert "Side" in roll_forward_header, "roll-forward header must be present"
    assert "Bank statement" in roll_forward_header
    assert "Book (general ledger)" in roll_forward_header

    bank = workbook["Bank"]
    assert bank.freeze_panes == "A2"
    assert bank.auto_filter.ref == f"A1:K{bank.max_row}"
    assert bank.cell(row=2, column=2).value == "B000001"
    assert bank.cell(row=2, column=4).value == 1000
    assert bank.cell(row=4, column=8).value == "Unmatched"
    assert bank.cell(row=4, column=7).value == "账户管理费"

    ledger = workbook["GL"]
    gl_status = {
        ledger.cell(row=row, column=2).value: ledger.cell(row=row, column=8).value
        for row in range(2, ledger.max_row + 1)
    }
    assert gl_status["G000005"] == "Unmatched"
    assert gl_status["G000006"] == "Unmatched"

    matches = workbook["Matches"]
    pairs = [
        (matches.cell(row=row, column=3).value, matches.cell(row=row, column=8).value)
        for row in range(2, matches.max_row + 1)
    ]
    assert pairs == [("B000001", "G000001"), ("B000002", "G000002"), ("B000004", "G000003")], pairs
    assert matches.cell(row=4, column=13).value == 2

    unmatched = workbook["Unmatched"]
    ids = [unmatched.cell(row=row, column=1).value for row in range(2, unmatched.max_row + 1)]
    assert ids == ["B000003", "B000005", "G000004", "G000005", "G000006"], ids
    assert unmatched.cell(row=2, column=5).value == -15

    quality = workbook["Data Quality"]
    assert quality.cell(row=2, column=3).value == "NO_FINDINGS"
    assert summary.merged_cells.ranges, "Summary should have merged title and note bands"

    print(
        "XLSX_OK",
        f"sheets={len(workbook.sheetnames)}",
        f"dimensions={','.join(f'{s.title}:{s.max_row}x{s.max_column}' for s in workbook.worksheets)}",
        "formulas=0",
        "external_links=0",
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
