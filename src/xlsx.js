// Original OOXML SpreadsheetML writer for bank-recon-workpaper. Built from scratch on
// Node built-ins and the public OPC/OOXML ZIP package layout. No third-party code is used.

import { buildZip } from './zip.js';
import {
  DISCLAIMER,
  REVIEW_NOTICE,
} from './constants.js';

const STYLE = Object.freeze({
  DEFAULT: 0,
  TITLE: 1,
  HEADER: 2,
  WRAP: 3,
  AMOUNT: 4,
  WARN: 5,
  WARN_AMOUNT: 6,
  GOOD: 7,
  NOTE: 8,
  LABEL: 9,
  LABEL_FILL: 10,
  TOTAL_AMOUNT: 11,
  INTEGER: 12,
});

const MAX_CELL_TEXT = 32_750;

function wellFormed(value) {
  const text = String(value ?? '');
  return typeof text.toWellFormed === 'function' ? text.toWellFormed() : text.replace(
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/gu,
    '\ufffd',
  );
}

function prepareText(value) {
  let text = wellFormed(value).replace(
    /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/gu,
    '',
  );
  if (text.length > MAX_CELL_TEXT) text = `${text.slice(0, MAX_CELL_TEXT)}[truncated]`;
  return text;
}

function escapeXml(value) {
  return prepareText(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function columnName(index) {
  let number = index + 1;
  let result = '';
  while (number > 0) {
    const remainder = (number - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    number = Math.floor((number - 1) / 26);
  }
  return result;
}

function displayUnits(value) {
  let units = 0;
  for (const character of prepareText(value)) {
    units += /[\u1100-\uFFFF]/u.test(character) ? 2 : 1;
  }
  return units;
}

function estimatedRowHeight(values, widths) {
  let lines = 1;
  for (let index = 0; index < values.length; index += 1) {
    const parts = prepareText(values[index]).split(/\r\n|\r|\n/u);
    let count = 0;
    for (const part of parts) count += Math.max(1, Math.ceil(displayUnits(part) / Math.max(8, widths[index])));
    lines = Math.max(lines, count);
  }
  return Math.min(140, Math.max(15, lines * 14.5 + 2));
}

class SheetWriter {
  constructor({ widths, freezeHeader = false, autoFilter = false, merges = [] }) {
    this.widths = widths;
    this.freezeHeader = freezeHeader;
    this.autoFilter = autoFilter;
    this.merges = merges;
    this.rows = [];
    this.rowCount = 0;
  }

  addRow(cells, height) {
    this.rowCount += 1;
    const rowNumber = this.rowCount;
    const pieces = [`<row r="${rowNumber}"${height === undefined ? '' : ` ht="${height}" customHeight="1"`}>`];
    for (let column = 0; column < cells.length; column += 1) {
      const cell = cells[column];
      if (cell === null || cell === undefined) continue;
      const [value, style = STYLE.DEFAULT, type = 's'] = cell;
      const reference = `${columnName(column)}${rowNumber}`;
      if (value === null || value === undefined || value === '') {
        pieces.push(`<c r="${reference}" s="${style}"/>`);
      } else if (type === 's') {
        const text = prepareText(value);
        pieces.push(
          `<c r="${reference}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`,
        );
      } else {
        const numeric = typeof value === 'number' ? String(value) : String(value);
        pieces.push(`<c r="${reference}" s="${style}"><v>${escapeXml(numeric)}</v></c>`);
      }
    }
    pieces.push('</row>');
    this.rows.push(pieces.join(''));
    return rowNumber;
  }

  get lastRow() {
    return this.rowCount;
  }

  toXml() {
    const lastColumn = columnName(this.widths.length - 1);
    const dimension = this.rowCount === 0 ? 'A1' : `A1:${lastColumn}${this.rowCount}`;
    const columns = this.widths.map((width, index) =>
      `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`,
    ).join('');
    const pane = this.freezeHeader
      ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>'
        + '<selection pane="bottomLeft" activeCell="A2" sqref="A2"/>'
      : '<selection activeCell="A1" sqref="A1"/>';
    const filter = this.autoFilter && this.rowCount > 0
      ? `<autoFilter ref="A1:${lastColumn}${this.rowCount}"/>`
      : '';
    const merges = this.merges.length === 0
      ? ''
      : `<mergeCells count="${this.merges.length}">${this.merges.map(range => `<mergeCell ref="${range}"/>`).join('')}</mergeCells>`;
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
      + 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
      + `<dimension ref="${dimension}"/>`
      + `<sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews>`
      + '<sheetFormatPr defaultRowHeight="15"/>'
      + `<cols>${columns}</cols>`
      + `<sheetData>${this.rows.join('')}</sheetData>`
      + filter
      + merges
      + '<pageMargins left="0.35" right="0.35" top="0.5" bottom="0.5" header="0.2" footer="0.2"/>'
      + '<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>'
      + '</worksheet>';
  }
}

function stylesXml(decimalPlaces) {
  const decimals = `.${'0'.repeat(decimalPlaces)}`;
  const formatCode = decimalPlaces === 0
    ? '#,##0;[Red](#,##0);-'
    : `#,##0${decimals};[Red](#,##0${decimals});-`;
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + `<numFmts count="1"><numFmt numFmtId="164" formatCode="${formatCode}"/></numFmts>`
    + '<fonts count="7">'
    + '<font><sz val="11"/><color rgb="FF1F2937"/><name val="Calibri"/><family val="2"/></font>'
    + '<font><b/><sz val="16"/><color rgb="FF1F3A5F"/><name val="Calibri"/><family val="2"/></font>'
    + '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>'
    + '<font><b/><sz val="11"/><color rgb="FF1F3A5F"/><name val="Calibri"/><family val="2"/></font>'
    + '<font><i/><sz val="9"/><color rgb="FF4B5563"/><name val="Calibri"/><family val="2"/></font>'
    + '<font><b/><sz val="11"/><color rgb="FF166534"/><name val="Calibri"/><family val="2"/></font>'
    + '<font><sz val="11"/><color rgb="FF92400E"/><name val="Calibri"/><family val="2"/></font>'
    + '</fonts>'
    + '<fills count="6">'
    + '<fill><patternFill patternType="none"/></fill>'
    + '<fill><patternFill patternType="gray125"/></fill>'
    + '<fill><patternFill patternType="solid"><fgColor rgb="FF1F3A5F"/><bgColor indexed="64"/></patternFill></fill>'
    + '<fill><patternFill patternType="solid"><fgColor rgb="FFFFF7E6"/><bgColor indexed="64"/></patternFill></fill>'
    + '<fill><patternFill patternType="solid"><fgColor rgb="FFECFDF5"/><bgColor indexed="64"/></patternFill></fill>'
    + '<fill><patternFill patternType="solid"><fgColor rgb="FFEFF6FF"/><bgColor indexed="64"/></patternFill></fill>'
    + '</fills>'
    + '<borders count="2">'
    + '<border><left/><right/><top/><bottom/><diagonal/></border>'
    + '<border><left/><right/><top/><bottom style="thin"><color rgb="FFCBD5E1"/></bottom><diagonal/></border>'
    + '</borders>'
    + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    + '<cellXfs count="13">'
    + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top"/></xf>'
    + '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>'
    + '<xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>'
    + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>'
    + '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="right" vertical="top"/></xf>'
    + '<xf numFmtId="0" fontId="6" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>'
    + '<xf numFmtId="164" fontId="6" fillId="3" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="right" vertical="top"/></xf>'
    + '<xf numFmtId="0" fontId="5" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="top"/></xf>'
    + '<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>'
    + '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="top"/></xf>'
    + '<xf numFmtId="0" fontId="3" fillId="5" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="top"/></xf>'
    + '<xf numFmtId="164" fontId="3" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyAlignment="1"><alignment horizontal="right" vertical="top"/></xf>'
    + '<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="right" vertical="top"/></xf>'
    + '</cellXfs>'
    + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
    + '<dxfs count="0"/>'
    + '<tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/>'
    + '</styleSheet>';
}

function section(writer, title, merges, range) {
  writer.addRow([[title, STYLE.HEADER]], 20);
  merges.push(range);
}

function kv(writer, label, value, type = 's', style = STYLE.DEFAULT, note = '') {
  const cells = [[label, STYLE.LABEL], [value, style, type]];
  if (note !== '') cells.push([note, STYLE.NOTE]);
  writer.addRow(cells);
}

function summarySheet(snapshot) {
  const merges = [];
  const writer = new SheetWriter({ widths: [52, 38, 84], merges });
  writer.addRow([['Bank-to-ledger comparison workpaper', STYLE.TITLE]], 26);
  merges.push('A1:C1');
  writer.addRow([['Prepared for human review only. Not an audit, assurance, approval, or accounting conclusion.', STYLE.NOTE]], 24);
  merges.push('A2:C2');
  writer.addRow([]);

  section(writer, 'Run information', merges, 'A4:C4');
  kv(writer, 'Run ID', snapshot.run_id);
  kv(writer, 'Created at (UTC)', snapshot.created_at);
  kv(writer, 'Engine', `${snapshot.engine.name} ${snapshot.engine.version}`);
  kv(writer, 'Bank statement input', snapshot.inputs.bank.file_name);
  kv(writer, 'Bank source SHA-256', snapshot.inputs.bank.sha256, 's', STYLE.WRAP);
  kv(writer, 'General ledger input', snapshot.inputs.ledger.file_name);
  kv(writer, 'General ledger source SHA-256', snapshot.inputs.ledger.sha256, 's', STYLE.WRAP);
  kv(writer, 'Date window (calendar days)', `${snapshot.inputs.date_window_days} (inclusive)`);
  kv(writer, 'Decimal places', snapshot.inputs.decimal_places);
  kv(writer, 'Currency assumption', 'Same currency and decimal places on both sides');
  kv(writer, 'Account / entity', snapshot.inputs.account_label ?? 'Not provided');
  kv(writer, 'Period start', snapshot.inputs.period_start ?? 'Not provided');
  kv(writer, 'Period end', snapshot.inputs.period_end ?? 'Not provided');
  kv(writer, 'Currency label', snapshot.inputs.currency ?? 'Not provided');
  kv(writer, 'Bank opening balance', snapshot.inputs.bank_opening_balance ?? 'Not provided');
  kv(writer, 'Book opening balance', snapshot.inputs.ledger_opening_balance ?? 'Not provided');
  kv(writer, 'Source row numbers', 'Worksheet row numbers for XLSX; physical line numbers for CSV');
  writer.addRow([]);

  const c = snapshot.counts;
  section(writer, 'Matching results', merges, `A${writer.lastRow + 1}:C${writer.lastRow + 1}`);
  kv(writer, 'Bank data rows', c.bank_rows, 'i', STYLE.INTEGER);
  kv(writer, 'General ledger data rows', c.ledger_rows, 'i', STYLE.INTEGER);
  kv(writer, 'Matched pairs (1:1)', c.matched_pairs, 'i', STYLE.INTEGER);
  kv(writer, 'Unmatched bank items', c.bank_unmatched, 'i', STYLE.INTEGER);
  kv(writer, 'Unmatched general ledger items', c.ledger_unmatched, 'i', STYLE.INTEGER);
  kv(writer, 'Total unmatched items', c.unmatched_total, 'i', STYLE.INTEGER);
  kv(writer, 'Matched amount, net signed', snapshot.amounts.matched_net, 'n', STYLE.AMOUNT);
  kv(writer, 'Matched amount, gross absolute', snapshot.amounts.matched_gross_absolute, 'n', STYLE.AMOUNT);
  kv(writer, 'Unmatched bank amount, net signed', snapshot.amounts.bank_unmatched_net, 'n', STYLE.AMOUNT);
  kv(writer, 'Unmatched GL amount, net signed', snapshot.amounts.ledger_unmatched_net, 'n', STYLE.AMOUNT);
  writer.addRow([]);

  const proof = snapshot.closing_proof;
  const amountOrText = value => value === null
    ? ['Not available', 's', STYLE.DEFAULT]
    : [value, 'n', STYLE.AMOUNT];
  section(writer, 'Standard bank reconciliation statement', merges, `A${writer.lastRow + 1}:C${writer.lastRow + 1}`);
  const standard = snapshot.balance_reconciliation;
  const standardStatusText = {
    BALANCED: 'Balanced on the stated basis; review still required',
    DIFFERENCE_DETECTED: 'Difference detected; review required',
    UNAVAILABLE: 'Not available (a closing balance is missing)',
  };
  if (standard === undefined) {
    writer.addRow([[
      'Not available: this snapshot uses legacy schema version 1 and did not record period, opening balances, or '
      + 'the standard reconciliation. Re-run from the original source files to produce it.',
      STYLE.NOTE,
    ]], 30);
    merges.push(`A${writer.lastRow}:C${writer.lastRow}`);
  } else {
    kv(writer, 'Bank statement closing balance', ...amountOrText(standard.bank_statement_closing_balance));
    kv(writer, 'Add: book receipts not yet on bank statement', standard.add_book_receipts_not_bank, 'n', STYLE.AMOUNT);
    kv(writer, 'Less: book payments not yet on bank statement', standard.less_book_payments_not_bank, 'n', STYLE.AMOUNT);
    kv(writer, 'Adjusted bank balance', ...amountOrText(standard.adjusted_bank_balance));
    kv(writer, 'Book (general ledger) closing balance', ...amountOrText(standard.book_closing_balance));
    kv(writer, 'Add: bank receipts not yet in books', standard.add_bank_receipts_not_book, 'n', STYLE.AMOUNT);
    kv(writer, 'Less: bank payments not yet in books', standard.less_bank_payments_not_book, 'n', STYLE.AMOUNT);
    kv(writer, 'Adjusted book balance', ...amountOrText(standard.adjusted_book_balance));
    kv(writer, 'Standard reconciliation difference (adjusted bank less adjusted book)',
      ...amountOrText(standard.difference));
    kv(writer, 'Standard reconciliation status', standardStatusText[standard.status], 's', STYLE.WRAP);
    kv(writer, 'Bank opening roll-forward status', {
      TIES: 'Opening + movement ties to reported closing',
      MISMATCH: 'Opening + movement does not tie to reported closing',
      UNAVAILABLE: 'Not available (opening or closing balance missing)',
    }[standard.roll_forward.bank.status], 's', STYLE.WRAP);
    kv(writer, 'Book opening roll-forward status', {
      TIES: 'Opening + movement ties to reported closing',
      MISMATCH: 'Opening + movement does not tie to reported closing',
      UNAVAILABLE: 'Not available (opening or closing balance missing)',
    }[standard.roll_forward.book.status], 's', STYLE.WRAP);
    writer.addRow([[standard.basis, STYLE.NOTE]], 42);
    merges.push(`A${writer.lastRow}:C${writer.lastRow}`);
  }
  writer.addRow([]);

  section(writer, 'Legacy indicative closing-balance proof (assumes equal opening balances)',
    merges, `A${writer.lastRow + 1}:C${writer.lastRow + 1}`);
  const statusText = {
    ZERO_DIFFERENCE_UNDER_ASSUMPTIONS: 'Zero difference under stated assumptions',
    DIFFERENCE_DETECTED: 'Difference detected; review required',
    UNAVAILABLE: 'Not available',
  }[proof.status];
  kv(writer, 'Bank closing balance', ...amountOrText(proof.bank_closing_balance));
  kv(writer, 'Bank-only unmatched amount, net', proof.bank_unmatched_net, 'n', STYLE.AMOUNT);
  kv(writer, 'Bank closing less bank-only items (adjusted)', ...amountOrText(proof.bank_adjusted_balance));
  kv(writer, 'GL closing balance', ...amountOrText(proof.ledger_closing_balance));
  kv(writer, 'GL-only unmatched amount, net', proof.ledger_unmatched_net, 'n', STYLE.AMOUNT);
  kv(writer, 'GL closing less GL-only items (adjusted)', ...amountOrText(proof.ledger_adjusted_balance));
  kv(writer, 'Difference (adjusted bank less adjusted GL)', ...amountOrText(proof.difference));
  kv(writer, 'Closing-balance indicator status', statusText, 's', STYLE.WRAP);
  writer.addRow([[proof.basis, STYLE.NOTE]], 30);
  merges.push(`A${writer.lastRow}:C${writer.lastRow}`);
  writer.addRow([]);

  section(writer, 'Data-quality findings', merges, `A${writer.lastRow + 1}:C${writer.lastRow + 1}`);
  kv(writer, 'Findings recorded', snapshot.quality.issue_count, 'i', STYLE.INTEGER);
  kv(writer, 'Running-balance continuity checks performed', snapshot.quality.balance_checks_performed, 'i', STYLE.INTEGER);
  kv(writer, 'Running-balance continuity checks failed', snapshot.quality.balance_checks_failed, 'i', STYLE.INTEGER);
  kv(writer, 'Balance check note',
    'Checks compare consecutive rows only where both rows provide a balance; the opening balance is not verified.');
  writer.addRow([]);

  section(writer, 'Scope, assumptions, and limitations', merges, `A${writer.lastRow + 1}:C${writer.lastRow + 1}`);
  const notes = [
    'Matching uses only exact signed amounts and an inclusive date window, one-to-one. No fuzzy matching, amount tolerance, split matching, many-to-one matching, reversal netting, or automatic journal entries are performed.',
    'The standard bank reconciliation uses each side\'s final reported balance and the unmatched items from that matching result. Period labels do not filter rows or matching. Opening balances are not assumed to be zero; a missing opening or closing balance is reported as not available.',
    'The indicative closing-balance proof assumes the same currency and decimal places on both sides and equal opening balances. A zero difference is an arithmetic indicator only and is not an assurance opinion.',
    'Unmatched items may reflect timing, omissions, duplicates, reversed entries, amount or sign differences, or other causes. The review note and explanation tool provide candidate evidence, not conclusions.',
    REVIEW_NOTICE,
    'The plugin runs locally without network calls, model calls, bank/ERP write-back, approvals, or external links. CSV cell content is stored as plain text, not formulas. The workbook contains no macros.',
    'The companion JSON snapshot contains the source rows and descriptions needed by the explanation and re-export tools. Store and delete both local files according to your organization\'s privacy and retention policy.',
    'This workpaper is not accounting, audit, tax, or legal advice. A qualified person must review the source records, unmatched items, findings, and assumptions before using the result.',
  ];
  for (const note of notes) {
    writer.addRow([[note, STYLE.NOTE]], 24);
    merges.push(`A${writer.lastRow}:C${writer.lastRow}`);
  }
  writer.addRow([]);
  writer.addRow(
    [[`Generated by ${snapshot.engine.name} ${snapshot.engine.version}; snapshot schema ${snapshot.schema_version}. ${DISCLAIMER}`, STYLE.NOTE]],
    30,
  );
  merges.push(`A${writer.lastRow}:C${writer.lastRow}`);
  return writer.toXml();
}

function statusStyle(row) {
  return row.status === 'MATCHED' ? STYLE.DEFAULT : STYLE.WARN;
}

function textForRow(row, value, wrap = false) {
  const style = row.status === 'MATCHED' ? (wrap ? STYLE.WRAP : STYLE.DEFAULT) : STYLE.WARN;
  return [value, style, 's'];
}

function amountForRow(row, value) {
  return [value, row.status === 'MATCHED' ? STYLE.AMOUNT : STYLE.WARN_AMOUNT, 'n'];
}

function bankSheet(snapshot) {
  const writer = new SheetWriter({
    widths: [11, 12, 12, 16, 16, 24, 48, 14, 12, 16, 20],
    freezeHeader: true,
    autoFilter: true,
  });
  writer.addRow([
    ['Source line', STYLE.HEADER],
    ['Bank ID', STYLE.HEADER],
    ['Date', STYLE.HEADER],
    ['Signed amount', STYLE.HEADER],
    ['Balance', STYLE.HEADER],
    ['Bank reference', STYLE.HEADER],
    ['Description', STYLE.HEADER],
    ['Match status', STYLE.HEADER],
    ['Match ID', STYLE.HEADER],
    ['Counterpart GL ID', STYLE.HEADER],
    ['Day difference (GL - bank)', STYLE.HEADER],
  ], 34);
  for (const row of snapshot.bank) {
    const matched = row.status === 'MATCHED';
    writer.addRow([
      [row.source_line, matched ? STYLE.INTEGER : STYLE.WARN, 'i'],
      textForRow(row, row.id),
      textForRow(row, row.date),
      amountForRow(row, row.amount),
      row.balance === null ? [null, matched ? STYLE.AMOUNT : STYLE.WARN_AMOUNT, 'n'] : amountForRow(row, row.balance),
      textForRow(row, row.reference, true),
      textForRow(row, row.description, true),
      [matched ? 'Matched' : 'Unmatched', matched ? STYLE.GOOD : STYLE.WARN, 's'],
      textForRow(row, row.match_id ?? ''),
      textForRow(row, row.counterpart_id ?? ''),
      row.day_difference === null ? [null, STYLE.DEFAULT, 'i'] : [row.day_difference, matched ? STYLE.INTEGER : STYLE.WARN, 'i'],
    ], estimatedRowHeight([row.reference, row.description], [24, 48]));
  }
  return writer.toXml();
}

function ledgerSheet(snapshot) {
  const writer = new SheetWriter({
    widths: [11, 12, 12, 16, 16, 24, 48, 14, 12, 16, 20],
    freezeHeader: true,
    autoFilter: true,
  });
  writer.addRow([
    ['Source line', STYLE.HEADER],
    ['GL ID', STYLE.HEADER],
    ['Date', STYLE.HEADER],
    ['Signed amount', STYLE.HEADER],
    ['Balance', STYLE.HEADER],
    ['Voucher / reference', STYLE.HEADER],
    ['Description', STYLE.HEADER],
    ['Match status', STYLE.HEADER],
    ['Match ID', STYLE.HEADER],
    ['Counterpart bank ID', STYLE.HEADER],
    ['Day difference (GL - bank)', STYLE.HEADER],
  ], 34);
  for (const row of snapshot.ledger) {
    const matched = row.status === 'MATCHED';
    writer.addRow([
      [row.source_line, matched ? STYLE.INTEGER : STYLE.WARN, 'i'],
      textForRow(row, row.id),
      textForRow(row, row.date),
      amountForRow(row, row.amount),
      row.balance === null ? [null, matched ? STYLE.AMOUNT : STYLE.WARN_AMOUNT, 'n'] : amountForRow(row, row.balance),
      textForRow(row, row.reference, true),
      textForRow(row, row.description, true),
      [matched ? 'Matched' : 'Unmatched', matched ? STYLE.GOOD : STYLE.WARN, 's'],
      textForRow(row, row.match_id ?? ''),
      textForRow(row, row.counterpart_id ?? ''),
      row.day_difference === null ? [null, STYLE.DEFAULT, 'i'] : [row.day_difference, matched ? STYLE.INTEGER : STYLE.WARN, 'i'],
    ], estimatedRowHeight([row.reference, row.description], [24, 48]));
  }
  return writer.toXml();
}

function matchesSheet(snapshot) {
  const writer = new SheetWriter({
    widths: [12, 16, 12, 14, 12, 24, 46, 12, 14, 12, 24, 46, 20, 50],
    freezeHeader: true,
    autoFilter: true,
  });
  writer.addRow([
    ['Match ID', STYLE.HEADER], ['Signed amount', STYLE.HEADER], ['Bank ID', STYLE.HEADER],
    ['Bank source line', STYLE.HEADER], ['Bank date', STYLE.HEADER], ['Bank reference', STYLE.HEADER],
    ['Bank description', STYLE.HEADER], ['GL ID', STYLE.HEADER], ['GL source line', STYLE.HEADER],
    ['GL date', STYLE.HEADER], ['GL voucher / reference', STYLE.HEADER], ['GL description', STYLE.HEADER],
    ['Day difference (GL - bank)', STYLE.HEADER], ['Rule ID', STYLE.HEADER],
  ], 34);
  for (const match of snapshot.matches) {
    writer.addRow([
      [match.match_id, STYLE.DEFAULT, 's'],
      [match.amount, STYLE.AMOUNT, 'n'],
      [match.bank_id, STYLE.DEFAULT, 's'],
      [match.bank_source_line, STYLE.INTEGER, 'i'],
      [match.bank_date, STYLE.DEFAULT, 's'],
      [match.bank_reference, STYLE.WRAP, 's'],
      [match.bank_description, STYLE.WRAP, 's'],
      [match.ledger_id, STYLE.DEFAULT, 's'],
      [match.ledger_source_line, STYLE.INTEGER, 'i'],
      [match.ledger_date, STYLE.DEFAULT, 's'],
      [match.ledger_reference, STYLE.WRAP, 's'],
      [match.ledger_description, STYLE.WRAP, 's'],
      [match.day_difference, STYLE.INTEGER, 'i'],
      [match.rule, STYLE.NOTE, 's'],
    ], estimatedRowHeight(
      [match.bank_reference, match.bank_description, match.ledger_reference, match.ledger_description],
      [24, 46, 24, 46],
    ));
  }
  return writer.toXml();
}

function unmatchedSheet(snapshot) {
  const writer = new SheetWriter({
    widths: [12, 16, 12, 12, 16, 26, 48, 58, 74],
    freezeHeader: true,
    autoFilter: true,
  });
  writer.addRow([
    ['Item ID', STYLE.HEADER], ['Side', STYLE.HEADER], ['Source line', STYLE.HEADER],
    ['Date', STYLE.HEADER], ['Signed amount', STYLE.HEADER], ['Reference / voucher', STYLE.HEADER],
    ['Description', STYLE.HEADER], ['Rule ID', STYLE.HEADER], ['Review note', STYLE.HEADER],
  ], 34);
  for (const item of snapshot.unmatched) {
    const reviewNote =
      `No exact signed-amount 1:1 match within the ${snapshot.inputs.date_window_days}-day window. `
      + 'Review the source record and both inputs.';
    writer.addRow([
      [item.item_id, STYLE.WARN, 's'],
      [item.side === 'BANK' ? 'Bank' : 'General ledger', STYLE.WARN, 's'],
      [item.source_line, STYLE.WARN, 'i'],
      [item.date, STYLE.WARN, 's'],
      [item.amount, STYLE.WARN_AMOUNT, 'n'],
      [item.reference, STYLE.WARN, 's'],
      [item.description, STYLE.WARN, 's'],
      [item.rule, STYLE.NOTE, 's'],
      [reviewNote, STYLE.WARN, 's'],
    ], estimatedRowHeight([item.reference, item.description, reviewNote], [26, 48, 74]));
  }
  return writer.toXml();
}

function qualitySheet(snapshot) {
  const writer = new SheetWriter({
    widths: [12, 14, 28, 110],
    freezeHeader: true,
    autoFilter: true,
  });
  writer.addRow([
    ['Sheet', STYLE.HEADER], ['Source line', STYLE.HEADER], ['Code', STYLE.HEADER], ['Message', STYLE.HEADER],
  ], 28);
  if (snapshot.quality.issues.length === 0) {
    writer.addRow([
      ['—', STYLE.NOTE, 's'],
      ['—', STYLE.NOTE, 's'],
      ['NO_FINDINGS', STYLE.NOTE, 's'],
      ['No data-quality findings were produced by the checks actually performed.', STYLE.NOTE, 's'],
    ]);
  } else {
    for (const issue of snapshot.quality.issues) {
      writer.addRow([
        [issue.sheet, STYLE.WARN, 's'],
        [issue.source_line, STYLE.WARN, 'i'],
        [issue.code, STYLE.WARN, 's'],
        [issue.message, STYLE.WARN, 's'],
      ], estimatedRowHeight([issue.message], [110]));
    }
  }
  return writer.toXml();
}

function reconciliationSheet(snapshot) {
  const writer = new SheetWriter({
    widths: [54, 20, 22, 20, 20, 22, 34],
  });
  writer.addRow([['Standard bank reconciliation statement', STYLE.TITLE]], 26);
  writer.addRow([[
    'Prepared for human review only. Arithmetic agreement on the stated basis is not an audit, assurance, or approval conclusion.',
    STYLE.NOTE,
  ]], 24);
  writer.addRow([]);
  const balance = snapshot.balance_reconciliation;
  if (balance === undefined) {
    writer.addRow([[
      'Not available: this snapshot uses legacy schema version 1 and did not record period, opening balances, or '
      + 'the standard reconciliation. Re-run from the original source files to produce it.',
      STYLE.NOTE,
    ]], 30);
    return writer.toXml();
  }
  const inputs = snapshot.inputs;
  const metadata = [
    ['Account / entity', inputs.account_label ?? 'Not provided'],
    ['Period start', inputs.period_start ?? 'Not provided'],
    ['Period end', inputs.period_end ?? 'Not provided'],
    ['Currency label (no conversion)', inputs.currency ?? 'Not provided'],
    ['Period scope', 'Labels the statement only; all imported rows are used for matching and balances.'],
  ];
  for (const [label, value] of metadata) {
    writer.addRow([[label, STYLE.LABEL], [value, STYLE.WRAP]]);
  }
  writer.addRow([]);
  writer.addRow([
    ['Statement line', STYLE.HEADER], ['Amount', STYLE.HEADER], ['Review basis', STYLE.WRAP],
  ], 28);
  const numeric = value => [value, STYLE.AMOUNT, 'n'];
  const nullableAmount = value => value === null
    ? ['Not available', STYLE.DEFAULT, 's']
    : numeric(value);
  const line = (label, amountCell, note) => writer.addRow([[label, STYLE.LABEL], amountCell, [note, STYLE.WRAP]]);
  line('Bank statement closing balance', nullableAmount(balance.bank_statement_closing_balance),
    'Final reported balance on the bank data rows.');
  line('Add: book receipts not yet on bank statement', numeric(balance.add_book_receipts_not_bank),
    'Positive general-ledger unmatched items (book receipts not yet recorded by the bank).');
  line('Less: book payments not yet on bank statement', numeric(balance.less_book_payments_not_bank),
    'Absolute value of negative general-ledger unmatched items (book payments not yet recorded by the bank).');
  line('Adjusted bank balance', nullableAmount(balance.adjusted_bank_balance),
    'Bank closing balance plus book receipts not yet on the bank statement less book payments not yet on it.');
  writer.addRow([]);
  line('Book (general ledger) closing balance', nullableAmount(balance.book_closing_balance),
    'Final reported balance on the general-ledger data rows.');
  line('Add: bank receipts not yet in books', numeric(balance.add_bank_receipts_not_book),
    'Positive bank unmatched items (bank receipts not yet recorded in the books).');
  line('Less: bank payments not yet in books', numeric(balance.less_bank_payments_not_book),
    'Absolute value of negative bank unmatched items (bank payments not yet recorded in the books).');
  line('Adjusted book balance', nullableAmount(balance.adjusted_book_balance),
    'Book closing balance plus bank receipts not yet in books less bank payments not yet in books.');
  writer.addRow([]);
  line('Difference (adjusted bank less adjusted book)', nullableAmount(balance.difference),
    'Zero means the two arithmetic bridges agree on the stated basis; it is not an assurance conclusion.');
  const statusText = {
    BALANCED: 'Balanced on the stated basis; review still required',
    DIFFERENCE_DETECTED: 'Difference detected; review required',
    UNAVAILABLE: 'Not available (a closing balance is missing)',
  };
  writer.addRow([['Standard reconciliation status', STYLE.LABEL], [statusText[balance.status], STYLE.WRAP]]);
  writer.addRow([]);

  writer.addRow([[`Opening-balance roll-forward (all imported rows; schema ${snapshot.schema_version})`, STYLE.HEADER]], 22);
  writer.addRow([
    ['Side', STYLE.HEADER], ['Opening balance', STYLE.HEADER],
    ['Movement (all imported rows)', STYLE.HEADER], ['Opening + movement', STYLE.HEADER],
    ['Reported closing balance', STYLE.HEADER], ['Difference (computed - reported)', STYLE.HEADER],
    ['Roll-forward status', STYLE.HEADER],
  ], 34);
  const openingCell = value => value === null
    ? ['Not provided', STYLE.DEFAULT, 's']
    : numeric(value);
  const rollStatusText = {
    TIES: 'Ties',
    MISMATCH: 'Does not tie; review required',
    UNAVAILABLE: 'Not available',
  };
  for (const [side, label] of [['bank', 'Bank statement'], ['book', 'Book (general ledger)']]) {
    const entry = balance.roll_forward[side];
    writer.addRow([
      [label, STYLE.LABEL],
      openingCell(entry.opening_balance),
      numeric(entry.movement),
      nullableAmount(entry.computed_closing_balance),
      nullableAmount(entry.reported_closing_balance),
      nullableAmount(entry.difference),
      [rollStatusText[entry.status],
        entry.status === 'TIES' ? STYLE.GOOD : entry.status === 'MISMATCH' ? STYLE.WARN : STYLE.NOTE, 's'],
    ]);
  }
  writer.addRow([]);
  writer.addRow([[
    'A missing opening balance is never treated as zero. Movement is the sum of all imported rows on that side; '
    + 'the supplied period does not filter rows or matching. Negative movement is allowed.',
    STYLE.NOTE,
  ]], 28);
  writer.addRow([[balance.basis, STYLE.NOTE]], 42);
  return writer.toXml();
}

function workbookXml(sheets) {
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
    + 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
    + '<sheets>'
    + sheets.map((sheet, index) =>
      `<sheet name="${escapeXml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`,
    ).join('')
    + '</sheets>'
    + '</workbook>';
}

function workbookRels(sheets, styleRelId) {
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + sheets.map((_, index) =>
      `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`,
    ).join('')
    + `<Relationship Id="rId${styleRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`
    + '</Relationships>';
}

function contentTypesXml(sheets) {
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
    + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
    + sheets.map((_, index) =>
      `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    ).join('')
    + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
    + '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>'
    + '</Types>';
}

function rootRelsXml() {
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
    + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>'
    + '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>'
    + '</Relationships>';
}

function corePropsXml(snapshot) {
  const created = snapshot.created_at;
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" '
    + 'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" '
    + 'xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
    + '<dc:title>Bank-to-ledger comparison workpaper</dc:title>'
    + '<dc:subject>Local review workpaper; not an assurance or approval conclusion</dc:subject>'
    + '<dc:creator>bank-recon-workpaper</dc:creator>'
    + '<cp:keywords>bank reconciliation, workpaper, human review</cp:keywords>'
    + `<dc:description>${escapeXml(DISCLAIMER)}</dc:description>`
    + `<dcterms:created xsi:type="dcterms:W3CDTF">${escapeXml(created)}</dcterms:created>`
    + `<dcterms:modified xsi:type="dcterms:W3CDTF">${escapeXml(snapshot.created_at)}</dcterms:modified>`
    + '</cp:coreProperties>';
}

function appPropsXml() {
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" '
    + 'xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">'
    + '<Application>bank-recon-workpaper</Application>'
    + '<DocSecurity>0</DocSecurity><ScaleCrop>false</ScaleCrop><Company></Company><LinksUpToDate>false</LinksUpToDate>'
    + '<SharedDoc>false</SharedDoc><HyperlinksChanged>false</HyperlinksChanged>'
    + '</Properties>';
}

/** Build a complete .xlsx byte buffer from a validated snapshot. */
export function buildXlsx(snapshot) {
  const sheets = [
    { name: 'Summary', xml: summarySheet(snapshot) },
    { name: 'Balance Reconciliation', xml: reconciliationSheet(snapshot) },
    { name: 'Bank', xml: bankSheet(snapshot) },
    { name: 'GL', xml: ledgerSheet(snapshot) },
    { name: 'Matches', xml: matchesSheet(snapshot) },
    { name: 'Unmatched', xml: unmatchedSheet(snapshot) },
    { name: 'Data Quality', xml: qualitySheet(snapshot) },
  ];
  const styleRelId = sheets.length + 1;
  const entries = [
    { name: '[Content_Types].xml', data: contentTypesXml(sheets) },
    { name: '_rels/.rels', data: rootRelsXml() },
    { name: 'docProps/core.xml', data: corePropsXml(snapshot) },
    { name: 'docProps/app.xml', data: appPropsXml() },
    { name: 'xl/workbook.xml', data: workbookXml(sheets) },
    { name: 'xl/_rels/workbook.xml.rels', data: workbookRels(sheets, styleRelId) },
    { name: 'xl/styles.xml', data: stylesXml(snapshot.inputs.decimal_places) },
    ...sheets.map((sheet, index) => ({
      name: `xl/worksheets/sheet${index + 1}.xml`,
      data: sheet.xml,
    })),
  ];
  const created = new Date(snapshot.created_at);
  return buildZip(entries, Number.isNaN(created.getTime()) ? new Date() : created);
}

export { columnName };
