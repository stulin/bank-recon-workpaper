"""Build the small XLSX demo inputs from the public example data.

This is a development/demo helper, not a runtime dependency. It uses openpyxl
so the generated files contain real Excel date styles, merged title cells and
separate debit/credit columns to exercise the local XLSX importer.
"""

from datetime import date
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter


ROOT = Path(__file__).resolve().parent.parent
EXAMPLES = ROOT / "examples"

NAVY = "17365D"
TEAL = "2B857B"
LIGHT = "EAF3F2"
THIN = Side(style="thin", color="C9D6DF")


def style_sheet(ws, widths, header_row):
    ws.freeze_panes = f"A{header_row + 1}"
    ws["A1"].font = Font(name="微软雅黑", size=14, bold=True, color="FFFFFF")
    ws["A1"].fill = PatternFill("solid", fgColor=NAVY)
    ws["A1"].alignment = Alignment(horizontal="left", vertical="center")
    ws.row_dimensions[1].height = 28
    for cell in ws[header_row]:
        cell.font = Font(name="微软雅黑", size=10, bold=True, color=NAVY)
        cell.fill = PatternFill("solid", fgColor=LIGHT)
        cell.alignment = Alignment(horizontal="center", vertical="center")
        cell.border = Border(bottom=THIN)
    ws.row_dimensions[header_row].height = 22
    for index, width in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(index)].width = width
    for row in ws.iter_rows(min_row=header_row + 1):
        for cell in row:
            cell.font = Font(name="微软雅黑", size=10)
            cell.border = Border(bottom=Side(style="hair", color="E4EBF0"))


def add_note_sheet(wb, lines):
    ws = wb.create_sheet("说明")
    ws["A1"] = "示例说明"
    ws["A1"].font = Font(name="微软雅黑", size=14, bold=True, color=NAVY)
    ws.column_dimensions["A"].width = 96
    for index, line in enumerate(lines, start=3):
        cell = ws.cell(row=index, column=1, value=line)
        cell.font = Font(name="微软雅黑", size=10, color="303846")
        cell.alignment = Alignment(wrap_text=True, vertical="top")
    return ws


def build_bank_workbook():
    wb = Workbook()
    ws = wb.active
    ws.title = "银行流水"
    ws.merge_cells("A1:F1")
    ws["A1"] = "银行交易明细（公开示例）"
    headers = ["交易日期", "摘要", "借方发生额", "贷方发生额", "余额", "流水号"]
    for column, value in enumerate(headers, start=1):
        ws.cell(row=3, column=column, value=value)
    rows = [
        (date(2026, 3, 1), "客户甲回款", None, 1000.00, 11000.00, "TXN-B001"),
        (date(2026, 3, 2), "支付供应商乙", 250.50, None, 10749.50, "TXN-B002"),
        (date(2026, 3, 3), "账户管理费", 15.00, None, 10734.50, "TXN-B003"),
        (date(2026, 3, 4), "客户丙回款", None, 300.00, 11034.50, "TXN-B004"),
        (date(2026, 3, 5), "支付差旅报销", 80.00, None, 10954.50, "TXN-B005"),
    ]
    for row_index, values in enumerate(rows, start=4):
        for column, value in enumerate(values, start=1):
            cell = ws.cell(row=row_index, column=column, value=value)
            if column == 1:
                cell.number_format = "yyyy-mm-dd"
            elif column in (3, 4, 5):
                cell.number_format = "#,##0.00"
        ws.cell(row=row_index, column=5).number_format = "#,##0.00"
    style_sheet(ws, [14, 22, 14, 14, 14, 18], 3)
    add_note_sheet(wb, [
        "这是公开示例，不代表任何真实客户。",
        "银行侧：贷方发生额视为资金增加（正数），借方发生额视为资金减少（负数）。",
        "演示时可在插件中把“减少列”设为借方发生额，把“增加列”设为贷方发生额。",
        "插件不会执行公式、联网或自动调账；所有结果都需要人工复核。",
    ])
    wb.save(EXAMPLES / "bank-statement.xlsx")


def build_ledger_workbook():
    wb = Workbook()
    ws = wb.active
    ws.title = "总账"
    ws.merge_cells("A1:F1")
    ws["A1"] = "总账现金科目明细（公开示例）"
    headers = ["记账日期", "摘要", "借方金额", "贷方金额", "余额", "凭证号"]
    for column, value in enumerate(headers, start=1):
        ws.cell(row=3, column=column, value=value)
    rows = [
        (date(2026, 3, 1), "客户甲回款入账", 1000.00, None, 11000.00, "记-001"),
        (date(2026, 3, 2), "供应商乙付款", None, 250.50, 10749.50, "记-002"),
        (date(2026, 3, 6), "客户丙回款入账", 300.00, None, 11049.50, "记-003"),
        (date(2026, 3, 7), "分部费用", None, 50.00, 10999.50, "记-004"),
        (date(2026, 3, 9), "差旅报销入账", None, 80.00, 10919.50, "记-005"),
        (date(2026, 3, 10), "在途资金入账", 500.00, None, 11419.50, "记-006"),
    ]
    for row_index, values in enumerate(rows, start=4):
        for column, value in enumerate(values, start=1):
            cell = ws.cell(row=row_index, column=column, value=value)
            if column == 1:
                cell.number_format = "yyyy-mm-dd"
            elif column in (3, 4, 5):
                cell.number_format = "#,##0.00"
    style_sheet(ws, [14, 22, 14, 14, 14, 14], 3)
    add_note_sheet(wb, [
        "这是公开示例，不代表任何真实客户。",
        "总账侧：借方金额视为现金增加（正数），贷方金额视为现金减少（负数）。",
        "演示时可在插件中把“增加列”设为借方金额，把“减少列”设为贷方金额。",
        "该示例用于验证确定性匹配和人工复核流程，不构成会计或审计结论。",
    ])
    wb.save(EXAMPLES / "general-ledger.xlsx")


if __name__ == "__main__":
    build_bank_workbook()
    build_ledger_workbook()
    print("wrote examples/bank-statement.xlsx and examples/general-ledger.xlsx")
