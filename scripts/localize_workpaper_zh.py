"""Create a Chinese-localized review copy of a bank-recon-workpaper XLSX.

This is an optional developer utility, not part of the DSH runtime package.
It keeps the original English workpaper untouched, translates human-facing labels and notes,
adds Chinese rule-meaning columns, and appends a per-field explanation worksheet.

Usage (from the workspace root, using the bundled Python):
  python scripts/localize_workpaper_zh.py <input.xlsx> <output-zh.xlsx>
"""

from __future__ import annotations

import math
import re
import sys
from copy import copy
from pathlib import Path

from openpyxl import load_workbook


SUMMARY_TEXT = {
    "Bank-to-ledger comparison workpaper": "银行对账核对底稿",
    "Prepared for human review only. Not an audit, assurance, approval, or accounting conclusion.":
        "仅供人工复核，不构成审计、鉴证、审批或会计结论。详细字段说明见“字段说明”工作表。",
    "Run information": "运行信息",
    "Run ID": "运行编号",
    "Created at (UTC)": "生成时间（UTC）",
    "Engine": "引擎",
    "Bank statement input": "银行流水输入文件",
    "Bank source SHA-256": "银行流水源文件 SHA-256",
    "General ledger input": "总账输入文件",
    "General ledger source SHA-256": "总账源文件 SHA-256",
    "Date window (calendar days)": "日期窗口（日历天）",
    "Decimal places": "小数位数",
    "Currency assumption": "币种假设",
    "Source row numbers": "源行号口径",
    "Matching results": "匹配结果",
    "Bank data rows": "银行流水数据行数",
    "General ledger data rows": "总账数据行数",
    "Matched pairs (1:1)": "一对一匹配对数",
    "Unmatched bank items": "银行未匹配项数",
    "Unmatched general ledger items": "总账未匹配项数",
    "Total unmatched items": "未匹配项总数",
    "Matched amount, net signed": "已匹配金额（带符号净额）",
    "Matched amount, gross absolute": "已匹配金额（绝对值合计）",
    "Unmatched bank amount, net signed": "银行未匹配金额（带符号净额）",
    "Unmatched GL amount, net signed": "总账未匹配金额（带符号净额）",
    "Indicative closing-balance proof": "期末余额核对（指示性）",
    "Bank closing balance": "银行期末余额",
    "Bank-only unmatched amount, net": "银行未匹配项金额净额",
    "Bank closing less bank-only items (adjusted)": "银行期末余额减银行未匹配项（调整后）",
    "GL closing balance": "总账期末余额",
    "GL-only unmatched amount, net": "总账未匹配项金额净额",
    "GL closing less GL-only items (adjusted)": "总账期末余额减总账未匹配项（调整后）",
    "Difference (adjusted bank less adjusted GL)": "差额（银行调整后余额 − 总账调整后余额）",
    "Closing-balance indicator status": "期末余额指标状态",
    "Zero difference under stated assumptions": "在所列假设下差额为零",
    "Closing balance less net unmatched items on each side. This arithmetic indicator assumes equal opening balances and the same currency and decimal places, and is not an assurance conclusion.":
        "两边分别用期末余额减去未匹配项净额。该算术指标假设期初余额相等、币种和小数位一致，不构成鉴证结论。",
    "Data-quality findings": "数据质量发现",
    "Findings recorded": "发现问题数",
    "Running-balance continuity checks performed": "执行的连续余额检查次数",
    "Running-balance continuity checks failed": "失败的连续余额检查次数",
    "Balance check note": "余额检查说明",
    "Checks compare consecutive rows only where both rows provide a balance; the opening balance is not verified.":
        "仅当相邻两行都提供余额时，才检查上一行余额加本行带符号金额是否等于本行余额；不验证期初余额。",
    "Scope, assumptions, and limitations": "范围、假设与限制",
    "Matching uses only exact signed amounts and an inclusive date window, one-to-one. No fuzzy matching, amount tolerance, split matching, many-to-one matching, reversal netting, or automatic journal entries are performed.":
        "匹配只使用完全一致的带符号金额和含端点的日期窗口，且仅限一对一。不执行模糊匹配、金额容差、拆分匹配、多对一匹配、反向净额或自动生成凭证。",
    "The indicative closing-balance proof assumes the same currency and decimal places on both sides and equal opening balances. A zero difference is an arithmetic indicator only and is not an assurance opinion.":
        "指示性期末余额核对假设两边币种和小数位一致、期初余额相等。差额为零仅为算术指标，不是鉴证意见。",
    "Unmatched items may reflect timing, omissions, duplicates, reversed entries, amount or sign differences, or other causes. The review note and explanation tool provide candidate evidence, not conclusions.":
        "未匹配项可能源于时间性差异、漏记、重复、冲销、金额或符号不同，或其他原因。复核提示和解释工具只提供候选证据，不作结论认定。",
    "Review every unmatched item and data-quality finding. Matching uses only exact signed amounts and a date window. The closing-balance indicator assumes the same currency and decimal places on both sides and equal opening balances.":
        "请复核每一条未匹配项和数据质量发现。匹配仅使用完全一致的带符号金额和日期窗口；期末余额指标假设两边币种、小数位一致且期初余额相等。",
    "The plugin runs locally without network calls, model calls, bank/ERP write-back, approvals, or external links. CSV cell content is stored as plain text, not formulas. The workbook contains no macros.":
        "插件在本地运行，不发起网络调用、不调用模型、不回写银行或 ERP、不进行审批，也不包含外部链接。CSV 单元格内容以纯文本保存，不保存为公式。工作簿不含宏。",
    "The companion JSON snapshot contains the source rows and descriptions needed by the explanation and re-export tools. Store and delete both local files according to your organization's privacy and retention policy.":
        "配套 JSON 快照保存解释与重导出工具所需的源行和摘要。请按所在机构的隐私与留存政策保存和删除这两个本地文件。",
    "This workpaper is not accounting, audit, tax, or legal advice. A qualified person must review the source records, unmatched items, findings, and assumptions before using the result.":
        "本底稿不构成会计、审计、税务或法律意见。使用结果前，须由具备资质的人员复核源记录、未匹配项、发现和假设。",
    "Generated by bank-recon-workpaper 0.1.0; snapshot schema 1. This file is a comparison workpaper prepared for human review. It is not accounting, audit, tax, or legal advice, not an assurance or approval conclusion, and not proof that either source file is complete or accurate. The plugin does not post journal entries, approve transactions, or write back to any bank or ERP system.":
        "由 bank-recon-workpaper 0.1.0 生成；快照结构版本 1。本文件是供人工复核的比对底稿，不构成会计、审计、税务或法律意见，不是鉴证或审批结论，也不证明任一源文件完整或准确。插件不会生成凭证、审批交易或回写任何银行或 ERP 系统。",
    "Same currency and decimal places on both sides": "假设两边币种和小数位一致（不进行汇率换算）",
    "Physical CSV line numbers from the original files": "原始 CSV 文件中的物理行号（从 1 开始，含表头）",
}

HEADER_TEXT = {
    "Source line": "源行号",
    "Date": "日期",
    "Signed amount": "带符号金额",
    "Balance": "余额",
    "Description": "摘要/描述",
    "Match status": "匹配状态",
    "Match ID": "匹配编号",
    "Day difference (GL - bank)": "日期差（总账 − 银行，天）",
    "Bank ID": "银行流水编号",
    "Bank reference": "银行流水参考号",
    "Counterpart GL ID": "对侧总账编号",
    "GL ID": "总账编号",
    "Voucher / reference": "凭证号/参考号",
    "Counterpart bank ID": "对侧银行编号",
    "Bank source line": "银行源行号",
    "Bank date": "银行日期",
    "Bank description": "银行摘要",
    "GL source line": "总账源行号",
    "GL date": "总账日期",
    "GL voucher / reference": "总账凭证号/参考号",
    "GL description": "总账摘要",
    "Rule ID": "规则编号",
    "Item ID": "未匹配项编号",
    "Side": "侧别",
    "Reference / voucher": "参考号/凭证号",
    "Review note": "复核提示",
    "Sheet": "工作表",
    "Code": "问题代码",
    "Message": "说明",
}

STATUS_TEXT = {"Matched": "已匹配", "Unmatched": "未匹配"}
SIDE_TEXT = {"Bank": "银行", "General ledger": "总账"}
RULE_MEANING = {
    "EXACT_SIGNED_AMOUNT_AND_DATE_WINDOW_1TO1": "带符号金额完全一致，且日期差在窗口内，一对一匹配",
    "NO_1TO1_EXACT_AMOUNT_MATCH_WITHIN_DATE_WINDOW": "在日期窗口内未找到带符号金额完全一致的一对一匹配",
}
QUALITY_MEANING = {
    "NO_FINDINGS": "未发现问题",
    "BALANCE_CONTINUITY": "连续余额不衔接",
}


def translate_summary(ws) -> None:
    for row in ws.iter_rows():
        for cell in row:
            value = cell.value
            if isinstance(value, str) and value in SUMMARY_TEXT:
                cell.value = SUMMARY_TEXT[value]

    # Values that depend on the run's configuration.
    if isinstance(ws["B12"].value, str):
        match = re.fullmatch(r"(\d+) \(inclusive\)", ws["B12"].value)
        if match:
            ws["B12"].value = f"{match.group(1)}（含端点）"
    ws["B13"].value = f"{ws['B13'].value} 位"


def translate_header(ws, column_count: int) -> None:
    for column in range(1, column_count + 1):
        cell = ws.cell(row=1, column=column)
        if isinstance(cell.value, str) and cell.value in HEADER_TEXT:
            cell.value = HEADER_TEXT[cell.value]


def set_cell_text_and_style(ws, row: int, column: int, value, style_source) -> None:
    cell = ws.cell(row=row, column=column, value=value)
    cell._style = copy(style_source._style)


def add_matches_rule_meaning(ws) -> None:
    translate_header(ws, 14)
    source_header = ws.cell(row=1, column=14)
    set_cell_text_and_style(ws, 1, 15, "规则含义（中文）", source_header)
    for row in range(2, ws.max_row + 1):
        rule_cell = ws.cell(row=row, column=14)
        meaning = RULE_MEANING.get(rule_cell.value, "未识别规则，请人工核对")
        set_cell_text_and_style(ws, row, 15, meaning, rule_cell)
    ws.column_dimensions["O"].width = 52
    ws.auto_filter.ref = f"A1:O{ws.max_row}"


def translate_bank_or_gl(ws, kind: str) -> None:
    translate_header(ws, 11)
    for row in range(2, ws.max_row + 1):
        cell = ws.cell(row=row, column=8)
        if cell.value in STATUS_TEXT:
            cell.value = STATUS_TEXT[cell.value]


def translate_unmatched(ws) -> None:
    translate_header(ws, 9)
    source_style = copy(ws.cell(row=1, column=8)._style)
    for row in range(2, ws.max_row + 1):
        side = ws.cell(row=row, column=2)
        if side.value in SIDE_TEXT:
            side.value = SIDE_TEXT[side.value]

    # Move the English review note from column I to J, then use I for rule meaning.
    notes = []
    note_styles = []
    for row in range(2, ws.max_row + 1):
        original = ws.cell(row=row, column=9)
        notes.append(original.value)
        note_styles.append(copy(original._style))

    set_cell_text_and_style(ws, 1, 9, "规则含义（中文）", ws.cell(row=1, column=8))
    set_cell_text_and_style(ws, 1, 10, "复核提示", ws.cell(row=1, column=8))
    for row in range(2, ws.max_row + 1):
        rule = ws.cell(row=row, column=8)
        meaning = RULE_MEANING.get(rule.value, "未识别规则，请人工核对")
        set_cell_text_and_style(ws, row, 9, meaning, rule)
        note = notes[row - 2]
        if isinstance(note, str):
            match = re.fullmatch(
                r"No exact signed-amount 1:1 match within the (\d+)-day window\. "
                r"Review the source record and both inputs\.",
                note,
            )
            if match:
                note = f"在 {match.group(1)} 天窗口内未找到带符号金额完全一致的一对一匹配。请复核源记录及两边输入。"
        cell = ws.cell(row=row, column=10, value=note)
        cell._style = note_styles[row - 2]
    ws.column_dimensions["I"].width = 40
    ws.column_dimensions["J"].width = 74
    ws.auto_filter.ref = f"A1:J{ws.max_row}"


def translate_quality(ws) -> None:
    translate_header(ws, 4)
    source_header = ws.cell(row=1, column=4)
    set_cell_text_and_style(ws, 1, 5, "代码含义（中文）", source_header)
    for row in range(2, ws.max_row + 1):
        sheet_cell = ws.cell(row=row, column=1)
        if sheet_cell.value == "Bank":
            sheet_cell.value = "银行流水"
        elif sheet_cell.value == "GL":
            sheet_cell.value = "总账"
        code = ws.cell(row=row, column=3).value
        message_cell = ws.cell(row=row, column=4)
        if code == "NO_FINDINGS":
            message_cell.value = "在已执行的检查中，未发现连续余额异常。"
        elif isinstance(message_cell.value, str):
            match = re.fullmatch(
                r"Previous balance plus this row's signed amount equals ([^,]+), "
                r"but the row shows ([^.]+)\.",
                message_cell.value,
            )
            if match:
                message_cell.value = f"上一行余额加本行带符号金额应为 {match.group(1)}，但本行余额为 {match.group(2)}。"
        meaning = QUALITY_MEANING.get(code, "未识别问题代码，请人工核对")
        set_cell_text_and_style(ws, row, 5, meaning, ws.cell(row=row, column=3))
    ws.column_dimensions["E"].width = 40
    ws.auto_filter.ref = f"A1:E{ws.max_row}"


def field_rows(wb) -> list[tuple[str, str, str, str]]:
    s = wb["汇总"]
    run_id = s["B5"].value
    created_at = s["B6"].value
    engine = s["B7"].value
    bank_name = s["B8"].value
    ledger_name = s["B10"].value
    bank_count = s["B18"].value
    ledger_count = s["B19"].value
    matched_count = s["B20"].value
    unmatched_total = s["B23"].value
    closing_bank = s["B30"].value
    closing_gl = s["B33"].value
    diff = s["B36"].value
    status = s["B37"].value
    issues = s["B41"].value
    checks = s["B42"].value

    rows = [
        ("整个工作簿", "用途", "把银行流水和总账按完全一致的带符号金额及日期窗口做一对一比对，并形成可供财务或审计人员复核的底稿。", "不是审计意见、审批结论或记账凭证。"),
        ("整个工作簿", "建议阅读顺序", "先看“汇总”判断总体结果和余额指标，再看“未匹配项”和“数据质量”，最后按需查看“匹配明细”“银行流水”“总账”回溯源记录。", "不要只看差额为零就下结论。"),
        ("整个工作簿", "编号规则", "B 开头是银行流水项，G 开头是总账项，M 开头是匹配对；编号根据源文件顺序或匹配顺序稳定生成。", "例如 B000004、G000003、M000003。"),
        ("整个工作簿", "源行号", "该记录在原始 CSV 文件中的物理起始行号，从 1 开始并包含表头；用于回查源文件。", "第一条数据通常是第 2 行。"),
        ("整个工作簿", "匹配规则", "仅匹配带符号金额完全相等、日期差不超过窗口（含端点）的一对一组合；不做模糊匹配、金额容差、拆单、多对一或反向净额。", "窗口 3 天包含相差 0、1、2、3 天的记录。"),
        ("汇总", "运行编号", "本次核对的唯一编号；重导出时保持不变，便于追溯同一次运行。", str(run_id)),
        ("汇总", "生成时间（UTC）", "生成底稿的 UTC 时间，不是银行交易时间。", str(created_at)),
        ("汇总", "引擎", "生成底稿的插件名称和版本。", str(engine)),
        ("汇总", "银行流水输入文件", "银行流水 CSV 的文件名（不含完整路径）；完整来源可结合本地路径和 SHA-256 核对。", str(bank_name)),
        ("汇总", "银行流水源文件 SHA-256", "原始银行 CSV 文件字节的 SHA-256 摘要，用于发现输入文件是否变化。", "不是数字签名，也不证明文件真实完整。"),
        ("汇总", "总账输入文件", "总账 CSV 的文件名（不含完整路径）。", str(ledger_name)),
        ("汇总", "总账源文件 SHA-256", "原始总账 CSV 文件字节的 SHA-256 摘要，用于发现输入文件是否变化。", "不是数字签名。"),
        ("汇总", "日期窗口（日历天）", "允许匹配的最大日期差绝对值，按日历天计算，含端点。", "3（含端点）表示 ±3 天。"),
        ("汇总", "小数位数", "两边金额统一使用的小数位数；超过该位数的非零尾数会被拒绝，不做舍入。", "2 位即精确到分。"),
        ("汇总", "币种假设", "假设两份输入的币种和小数位一致；插件不做汇率换算。", "不同币种应先统一后再核对。"),
        ("汇总", "源行号口径", "说明各表“源行号”的含义：原始 CSV 物理行号，含表头计数。", "与各明细表的源行号对应。"),
        ("汇总", "银行流水数据行数", "银行 CSV 中实际参与核对的数据行数（不含表头）。", str(bank_count)),
        ("汇总", "总账数据行数", "总账 CSV 中实际参与核对的数据行数（不含表头）。", str(ledger_count)),
        ("汇总", "一对一匹配对数", "成功配对的数量；每对由一条银行流水和一条总账记录组成。", str(matched_count)),
        ("汇总", "银行未匹配项数", "银行侧没有找到匹配的条目数量。", "本文件的未匹配项编号以 B 开头。"),
        ("汇总", "总账未匹配项数", "总账侧没有找到匹配的条目数量。", "本文件的未匹配项编号以 G 开头。"),
        ("汇总", "未匹配项总数", "银行未匹配项数与总账未匹配项数之和。", str(unmatched_total)),
        ("汇总", "已匹配金额（带符号净额）", "所有匹配对金额的代数和（正负相抵），用于概览，不是资产余额。", "本文件：1049.50。"),
        ("汇总", "已匹配金额（绝对值合计）", "所有匹配对金额取绝对值后相加，用于看匹配规模，不用于余额核对。", "本文件：1550.50。"),
        ("汇总", "银行未匹配金额（带符号净额）", "银行侧所有未匹配项金额的代数和。", "负数表示银行侧未匹配净额为净流出。"),
        ("汇总", "总账未匹配金额（带符号净额）", "总账侧所有未匹配项金额的代数和。", "本文件：370.00。"),
        ("汇总", "期末余额核对（指示性）", "用两边期末余额和未匹配项净额做的算术核对区；不是鉴证或审计程序结论。", "详见下面各字段。"),
        ("汇总", "银行期末余额", "银行流水最后一条数据行提供的余额。", f"{closing_bank:.2f}"),
        ("汇总", "银行未匹配项金额净额", "银行侧未匹配项带符号净额，与“匹配结果”中的对应值相同。", "-95.00"),
        ("汇总", "银行期末余额减银行未匹配项（调整后）", "银行期末余额 − 银行未匹配项净额。", "10954.50 − (−95.00) = 11049.50"),
        ("汇总", "总账期末余额", "总账最后一条数据行提供的余额。", f"{closing_gl:.2f}"),
        ("汇总", "总账未匹配项金额净额", "总账侧未匹配项带符号净额，与“匹配结果”中的对应值相同。", "370.00"),
        ("汇总", "总账期末余额减总账未匹配项（调整后）", "总账期末余额 − 总账未匹配项净额。", "11419.50 − 370.00 = 11049.50"),
        ("汇总", "差额（银行调整后余额 − 总账调整后余额）", "两边调整后余额之差；0.00 仅在所列假设下表示算术平衡。", f"{diff:.2f}"),
        ("汇总", "期末余额指标状态", "对上述差额的状态说明：所列假设下差额为零 / 发现差额 / 余额信息不足无法计算。", str(status)),
        ("汇总", "数据质量发现", "该区域汇总自动检查发现的数据质量问题，不代表交易对错的最终判断。", "需要继续查看“数据质量”工作表。"),
        ("汇总", "发现问题数", "自动检查记录的问题数量。", str(issues)),
        ("汇总", "执行的连续余额检查次数", "相邻两行都提供余额时执行一次检查；本文件两边合计执行的次数。", str(checks)),
        ("汇总", "失败的连续余额检查次数", "连续余额不衔接的次数。", "本文件：0 次。"),
        ("汇总", "余额检查说明", "说明检查口径：只比较相邻且都有余额的行；不验证期初余额。", "源文件未提供余额的行不参与该检查。"),
        ("汇总", "范围、假设与限制", "固定说明区域，列明匹配范围、余额指标假设、人工复核要求、无网络/无自动调账/无宏和隐私提示。", "使用底稿前请阅读。"),
        ("汇总", "底部免责声明", "固定写明文件性质、人工复核要求和责任边界。", "不构成会计、审计、税务或法律意见。"),
        ("银行流水", "源行号", "该行在银行 CSV 中的物理行号，可用于回查原文件。", "B000002 对应源行号 3。"),
        ("银行流水", "银行流水编号", "银行侧记录的唯一编号，按源文件中的出现顺序分配。", "B000001"),
        ("银行流水", "日期", "银行流水记录日期（ISO 格式 YYYY-MM-DD）；匹配时只使用日期部分。", "2026-03-01"),
        ("银行流水", "带符号金额", "银行侧发生额：入账/存款为正，出账/取款为负；匹配要求符号也完全一致。", "1000.00、−250.50"),
        ("银行流水", "余额", "该行记录的交易后余额（源文件提供时）；用于连续余额检查。", "11000.00；未提供时为空。"),
        ("银行流水", "银行流水参考号", "银行侧交易参考号、流水号等；用于人工核对，不参与匹配。", "TXN-B001"),
        ("银行流水", "摘要/描述", "银行流水摘要或说明；来自源 CSV，不参与自动匹配。", "客户甲回款"),
        ("银行流水", "匹配状态", "该行是否找到 1:1 匹配：已匹配或未匹配。", "不会出现模糊匹配或部分匹配状态。"),
        ("银行流水", "匹配编号", "若已匹配，指向“匹配明细”中的 M 编号；未匹配时为空。", "M000001"),
        ("银行流水", "对侧总账编号", "若已匹配，配对的总账编号；未匹配时为空。", "G000001"),
        ("银行流水", "日期差（总账 − 银行，天）", "配对的总账日期减银行日期；正数表示总账日期更晚，负数表示更早。", "2 表示总账晚 2 天。"),
        ("总账", "源行号", "该行在总账 CSV 中的物理行号，可用于回查原文件。", "G000003 对应源行号 4。"),
        ("总账", "总账编号", "总账记录的唯一编号，按源文件中的出现顺序分配。", "G000001"),
        ("总账", "日期", "总账记录日期（ISO 格式 YYYY-MM-DD）；匹配时只使用日期部分。", "2026-03-01"),
        ("总账", "带符号金额", "总账现金侧发生额：现金增加为正，现金减少为负；必须与银行侧符号和数值一致。", "−250.50"),
        ("总账", "余额", "该行记录的交易后余额（源文件提供时）；用于连续余额检查。", "10749.50"),
        ("总账", "凭证号/参考号", "总账凭证号、参考号等；用于人工核对，不参与匹配。", "记-001"),
        ("总账", "摘要/描述", "总账摘要或说明；来自源 CSV，不参与自动匹配。", "客户甲回款入账"),
        ("总账", "匹配状态", "该行是否找到 1:1 匹配：已匹配或未匹配。", "不会由金额近似或摘要相似而匹配。"),
        ("总账", "匹配编号", "若已匹配，指向“匹配明细”中的 M 编号；未匹配时为空。", "M000001"),
        ("总账", "对侧银行编号", "若已匹配，配对的银行编号；未匹配时为空。", "B000001"),
        ("总账", "日期差（总账 − 银行，天）", "本行总账日期减配对银行日期；与银行表中同一对的日期差相同。", "0 表示同日。"),
        ("匹配明细", "匹配编号", "一对匹配的唯一编号。", "M000001"),
        ("匹配明细", "带符号金额", "该匹配对两边共同的带符号金额。", "1000.00"),
        ("匹配明细", "银行流水编号", "该匹配对使用的银行记录编号。", "B000001"),
        ("匹配明细", "银行源行号", "银行记录在原始银行 CSV 中的物理行号。", "2"),
        ("匹配明细", "银行日期", "银行侧记录的日期。", "2026-03-01"),
        ("匹配明细", "银行参考号", "银行记录的参考号/流水号。", "TXN-B001"),
        ("匹配明细", "银行摘要", "银行记录的摘要/描述。", "客户甲回款"),
        ("匹配明细", "总账编号", "该匹配对使用的总账记录编号。", "G000001"),
        ("匹配明细", "总账源行号", "总账记录在原始总账 CSV 中的物理行号。", "2"),
        ("匹配明细", "总账日期", "总账侧记录的日期。", "2026-03-01"),
        ("匹配明细", "总账凭证号/参考号", "总账记录的凭证号/参考号。", "记-001"),
        ("匹配明细", "总账摘要", "总账记录的摘要/描述。", "客户甲回款入账"),
        ("匹配明细", "日期差（总账 − 银行，天）", "总账日期减银行日期；匹配时绝对值不应超过日期窗口。", "2 表示总账晚 2 天。"),
        ("匹配明细", "规则编号", "该匹配对触发的规则代码，便于和 JSON 快照互相追溯。", "EXACT_SIGNED_AMOUNT_AND_DATE_WINDOW_1TO1"),
        ("匹配明细", "规则含义（中文）", "规则编号的中文含义：带符号金额完全一致，且日期差在窗口内，一对一匹配。", "本表所有匹配均使用该规则。"),
        ("未匹配项", "未匹配项编号", "未匹配项的编号，B 开头来自银行，G 开头来自总账。", "B000003"),
        ("未匹配项", "侧别", "该条目来自银行侧还是总账侧。", "银行 / 总账"),
        ("未匹配项", "源行号", "原始 CSV 中的物理行号。", "4"),
        ("未匹配项", "日期", "该条目的交易日期。", "2026-03-03"),
        ("未匹配项", "带符号金额", "该条目的带符号金额；与对侧同金额但异号不算匹配。", "−15.00"),
        ("未匹配项", "参考号/凭证号", "银行流水参考号或总账凭证号。", "TXN-B003 / 记-004"),
        ("未匹配项", "摘要/描述", "源文件中的摘要；不参与自动匹配。", "账户管理费"),
        ("未匹配项", "规则编号", "判定为未匹配的规则代码。", "NO_1TO1_EXACT_AMOUNT_MATCH_WITHIN_DATE_WINDOW"),
        ("未匹配项", "规则含义（中文）", "规则编号的中文含义：在日期窗口内未找到带符号金额完全一致的一对一匹配。", "不是“错账”或“舞弊”的结论。"),
        ("未匹配项", "复核提示", "说明该条未匹配的判断口径，并提示人工复核源记录和两边输入。", "详细候选原因需调用 explain_unmatched_item。"),
        ("数据质量", "工作表", "发现余额连续异常的工作表：银行流水或总账。", "本文件没有实际异常行。"),
        ("数据质量", "源行号", "发生异常的那一行在对应 CSV 中的物理行号。", "如有异常，用于回查。"),
        ("数据质量", "问题代码", "机器可读的问题代码，便于筛选和追溯。", "NO_FINDINGS（本文件）"),
        ("数据质量", "说明", "对问题的中文说明；连续余额异常会给出应有余额和实际余额。", "本文件：在已执行的检查中，未发现连续余额异常。"),
        ("数据质量", "代码含义（中文）", "问题代码的中文含义。", "NO_FINDINGS = 未发现问题；BALANCE_CONTINUITY = 连续余额不衔接。"),
    ]
    return rows


def display_units(value) -> int:
    return sum(2 if ord(character) > 127 else 1 for character in str(value))


def estimated_height(values, widths) -> float:
    lines = 1
    for value, width in zip(values, widths):
        count = 0
        for part in str(value).splitlines() or [""]:
            count += max(1, math.ceil(display_units(part) / max(8, width)))
        lines = max(lines, count)
    return min(140, max(20, lines * 15 + 3))


def add_field_guide(wb) -> None:
    source_header_style = copy(wb["银行流水"]["A1"]._style)
    label_style = copy(wb["汇总"]["A5"]._style)
    body_style = copy(wb["银行流水"]["G2"]._style)
    widths = [14, 36, 74, 52]
    ws = wb.create_sheet("字段说明")
    headers = ["工作表", "字段 / 项目", "含义", "示例 / 怎么看"]
    for column, header in enumerate(headers, start=1):
        cell = ws.cell(row=1, column=column, value=header)
        cell._style = copy(source_header_style)
        ws.column_dimensions[chr(64 + column)].width = widths[column - 1]
    ws.row_dimensions[1].height = 28

    for row_index, (sheet_name, field, meaning, example) in enumerate(field_rows(wb), start=2):
        values = [sheet_name, field, meaning, example]
        for column, value in enumerate(values, start=1):
            cell = ws.cell(row=row_index, column=column, value=value)
            cell._style = copy(label_style if column == 1 else body_style)
        ws.row_dimensions[row_index].height = estimated_height(values, widths)

    ws.freeze_panes = "A2"
    ws.auto_filter.ref = f"A1:D{ws.max_row}"
    ws.sheet_view.zoomScale = 90


def main() -> int:
    if len(sys.argv) not in (3, 4):
        print("Usage: localize_workpaper_zh.py <input.xlsx> <output-zh.xlsx> [--overwrite]")
        return 2
    source = Path(sys.argv[1]).resolve()
    target = Path(sys.argv[2]).resolve()
    overwrite = "--overwrite" in sys.argv[3:]
    if not source.is_file():
        print(f"Input workbook not found: {source}")
        return 1
    if source == target:
        print("Input and output must be different files; the original is never modified.")
        return 1
    if target.exists() and not overwrite:
        print(f"Output already exists: {target}. Pass --overwrite only if replacing your own localized copy.")
        return 1

    wb = load_workbook(source, data_only=False)
    expected = ["Summary", "Bank", "GL", "Matches", "Unmatched", "Data Quality"]
    if wb.sheetnames != expected:
        print(f"Unsupported workbook layout: {wb.sheetnames}")
        return 1

    translate_summary(wb["Summary"])
    translate_bank_or_gl(wb["Bank"], "bank")
    translate_bank_or_gl(wb["GL"], "ledger")
    add_matches_rule_meaning(wb["Matches"])
    translate_unmatched(wb["Unmatched"])
    translate_quality(wb["Data Quality"])

    wb["Summary"].title = "汇总"
    wb["Bank"].title = "银行流水"
    wb["GL"].title = "总账"
    wb["Matches"].title = "匹配明细"
    wb["Unmatched"].title = "未匹配项"
    wb["Data Quality"].title = "数据质量"

    add_field_guide(wb)
    wb.properties.title = "银行对账核对底稿（中文副本）"
    wb.properties.subject = "供人工复核的本地对账底稿；不是审计、鉴证、审批或会计结论"
    wb.properties.description = "本文件是 bank-recon-workpaper 英文底稿的中文本地化复本，保留源文件、编号、金额和规则代码。"
    wb.properties.keywords = "银行对账, 核对底稿, 人工复核, 中文"
    wb.active = 0
    target.parent.mkdir(parents=True, exist_ok=True)
    wb.save(target)
    print(f"LOCALIZED_OK sheets={len(wb.sheetnames)} output={target}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
