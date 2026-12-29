// Generic local table import: CSV/XLSX inspection, header detection, mapping,
// and normalization into the deterministic reconciliation row shape. See LICENSE.

import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fail } from './errors.js';
import {
  MAX_CELL_CHARS,
  MAX_DATA_ROWS,
  MAX_INPUT_BYTES,
} from './constants.js';
import { decodeCsvBuffer, parseCsvRecords } from './csv.js';
import { classifyHeaders, normalizeHeader, normalizeMapping, suggestMappings } from './columns.js';
import { parseAmountToMinor } from './decimal.js';
import { parseDateToDay } from './dates.js';
import { readXlsxWorkbook } from './xlsx-read.js';

const HEADER_SCAN_ROWS = 50;
const TOTAL_ROW_PATTERN = /^(?:合\s*计|总\s*计|小\s*计|total|subtotal|grand\s*total)(?:\s*[:：].*)?$/iu;

function cellText(cells, index) {
  return String(cells[index] ?? '').trim();
}

function paddedCells(cells, width) {
  return Array.from({ length: width }, (_, index) => cellText(cells, index));
}

function widthOf(rows) {
  let width = 0;
  for (const row of rows) width = Math.max(width, row.cells.length);
  return width;
}

function scoreHeaderRow(cells, side) {
  const roles = classifyHeaders(cells);
  const suggestions = suggestMappings(cells, side);
  const hasDate = roles.has('date');
  const hasSigned = roles.has('amount');
  const hasReceipts = roles.has('receipt') && roles.has('payment');
  const hasDebitCredit = roles.has('debit') && roles.has('credit');
  let score = roles.size;
  if (hasDate) score += 2;
  if (hasSigned || hasReceipts || hasDebitCredit) score += 3;
  if (suggestions.length > 0) score += 5;
  return { score, roles, suggestions };
}

function bestHeader(rows, side) {
  let best = null;
  for (const row of rows.slice(0, HEADER_SCAN_ROWS)) {
    if (row.cells.length === 0) continue;
    const scored = scoreHeaderRow(row.cells, side);
    if (scored.score <= 0) continue;
    if (best === null || scored.score > best.score) {
      best = {
        rowNumber: row.rowNumber,
        cells: row.cells,
        score: scored.score,
        suggestions: scored.suggestions,
        roles: scored.roles,
      };
    }
  }
  return best;
}

function recognizedColumns(roles) {
  return Object.fromEntries([...roles.entries()].map(([role, indexes]) => [role, indexes]));
}

function tableMetadata(sheet, side) {
  const candidate = bestHeader(sheet.rows, side);
  const width = widthOf(sheet.rows);
  if (candidate === null) {
    return {
      header_row: null,
      headers: [],
      suggestions: [],
      recognized_columns: {},
      preview_rows: sheet.rows.slice(0, 8).map(row => ({
        row_number: row.rowNumber,
        cells: paddedCells(row.cells, Math.min(width, 16)),
      })),
    };
  }
  const headers = paddedCells(candidate.cells, width);
  const headerIndex = sheet.rows.findIndex(row => row.rowNumber === candidate.rowNumber);
  const previewStart = Math.max(0, headerIndex - 1);
  return {
    header_row: candidate.rowNumber,
    headers,
    suggestions: suggestMappings(headers, side),
    recognized_columns: recognizedColumns(candidate.roles),
    preview_rows: sheet.rows.slice(previewStart, previewStart + 8).map(row => ({
      row_number: row.rowNumber,
      cells: paddedCells(row.cells, Math.min(width, 16)),
    })),
  };
}

async function readFileBytes(filePath, signal) {
  let stat;
  try {
    stat = await fs.stat(filePath);
  } catch {
    fail('INPUT_NOT_FOUND', `Input file does not exist or cannot be read: ${path.basename(filePath)}`);
  }
  if (!stat.isFile()) fail('INPUT_NOT_FILE', `Input must be a regular file: ${path.basename(filePath)}`);
  if (stat.size === 0) fail('EMPTY_INPUT', `Input file is empty: ${path.basename(filePath)}`);
  if (stat.size > MAX_INPUT_BYTES) {
    fail('INPUT_TOO_LARGE', `Input file exceeds the ${MAX_INPUT_BYTES} byte limit: ${path.basename(filePath)}`);
  }
  try {
    return await fs.readFile(filePath, { signal });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    fail('INPUT_READ_FAILED', `Could not read input file: ${path.basename(filePath)}`);
  }
}

function csvSheets(buffer) {
  const text = decodeCsvBuffer(buffer);
  if (text.includes('\u0000')) fail('INVALID_ENCODING', 'CSV contains NUL characters; check the file encoding');
  const { records, delimiter } = parseCsvRecords(text);
  const rows = records.map(record => ({
    rowNumber: record.line,
    cells: record.cells.map(cell => String(cell).trim()),
  }));
  return {
    delimiter,
    sheets: [{
      name: null,
      displayName: 'CSV',
      hidden: false,
      rows,
      width: widthOf(rows),
    }],
  };
}

function xlsxSheets(buffer) {
  const workbook = readXlsxWorkbook(buffer);
  return {
    delimiter: null,
    sheets: workbook.sheets.map(sheet => ({
      name: sheet.name,
      displayName: sheet.name,
      hidden: sheet.hidden,
      rows: sheet.rows,
      width: widthOf(sheet.rows),
    })),
  };
}

function extensionOf(filePath) {
  return path.extname(filePath).toLowerCase();
}

/**
 * Read a CSV or XLSX file into plain tables without interpreting the header
 * mapping. The caller can inspect sheets/header candidates before loading.
 */
export async function readTableFile(filePath, { signal, displayName } = {}) {
  const extension = extensionOf(filePath);
  if (extension !== '.csv' && extension !== '.xlsx') {
    fail('UNSUPPORTED_EXTENSION', 'Input file must use the .csv or .xlsx extension');
  }
  const buffer = await readFileBytes(filePath, signal);
  const sha256 = createHash('sha256').update(buffer).digest('hex');
  const parsed = extension === '.csv' ? csvSheets(buffer) : xlsxSheets(buffer);
  return {
    filePath,
    fileName: typeof displayName === 'string' && displayName.trim() !== '' ? displayName : path.basename(filePath),
    sha256,
    bytes: buffer.length,
    format: extension === '.csv' ? 'csv' : 'xlsx',
    delimiter: parsed.delimiter,
    sheets: parsed.sheets,
  };
}

function selectSheet(tableFile, sheetName, side) {
  if (tableFile.format === 'csv') {
    if (sheetName !== undefined && sheetName !== null) {
      fail('INVALID_ARGS', 'sheet_name is only supported for .xlsx inputs');
    }
    return tableFile.sheets[0];
  }
  if (sheetName !== undefined && sheetName !== null) {
    if (typeof sheetName !== 'string') fail('INVALID_ARGS', 'sheet_name must be a string');
    const exact = tableFile.sheets.find(sheet => sheet.name === sheetName);
    if (exact === undefined) fail('XLSX_SHEET_NOT_FOUND', `Worksheet not found: ${sheetName}`);
    return exact;
  }
  const visible = tableFile.sheets.filter(sheet => !sheet.hidden);
  const pool = visible.length > 0 ? visible : tableFile.sheets;
  let best = null;
  for (const sheet of pool) {
    const candidate = bestHeader(sheet.rows, side);
    if (candidate === null) continue;
    if (best === null || candidate.score > best.score) best = { sheet, score: candidate.score };
  }
  if (best === null) fail('HEADER_ROW_NOT_FOUND', 'Could not find a plausible header row in any worksheet');
  return best.sheet;
}

function selectedHeader(sheet, side, requestedHeaderRow) {
  let row;
  if (requestedHeaderRow !== undefined && requestedHeaderRow !== null) {
    if (!Number.isInteger(requestedHeaderRow) || requestedHeaderRow < 1) {
      fail('INVALID_ARGS', 'header_row must be a positive integer (worksheet row number or CSV physical line)');
    }
    row = sheet.rows.find(entry => entry.rowNumber === requestedHeaderRow);
    if (row === undefined) fail('HEADER_ROW_NOT_FOUND', `Header row does not exist in ${sheet.name ?? 'CSV'}`);
  } else {
    const best = bestHeader(sheet.rows, side);
    if (best === null) fail('HEADER_ROW_NOT_FOUND', `Could not find a header row in ${sheet.name ?? 'CSV'}`);
    row = sheet.rows.find(entry => entry.rowNumber === best.rowNumber);
  }
  return { row, headers: paddedCells(row.cells, sheet.width) };
}

function parseTwoColumnAmount(row, mapping, decimalPlaces, location, cell) {
  const increaseText = cell(mapping.columns.increase);
  const decreaseText = cell(mapping.columns.decrease);
  const increase = increaseText === ''
    ? null
    : parseAmountToMinor(increaseText, decimalPlaces, `${location}, increase`);
  const decrease = decreaseText === ''
    ? null
    : parseAmountToMinor(decreaseText, decimalPlaces, `${location}, decrease`);
  if ((increase !== null && increase < 0n) || (decrease !== null && decrease < 0n)) {
    fail('INVALID_TWO_COLUMN_AMOUNT',
      `${location}: the increase/decrease columns must contain non-negative magnitudes; use signed mode for signed values`);
  }
  if (increase === null && decrease === null) {
    fail('MISSING_AMOUNT', `${location}: amount is empty in both increase and decrease columns`);
  }
  if (increase !== null && decrease !== null && increase !== 0n && decrease !== 0n) {
    fail('AMBIGUOUS_AMOUNT_DIRECTION',
      `${location}: both increase and decrease columns contain non-zero amounts; no direction was guessed`);
  }
  return (increase ?? 0n) - (decrease ?? 0n);
}

function normalizeTableRows(tableFile, sheet, row, headers, mapping, decimalPlaces, side) {
  const rows = [];
  const importFindings = [];
  const sheetLabel = side === 'bank' ? 'Bank' : 'GL';
  const mappedIndexes = new Set(
    Object.values(mapping.columns).filter(index => Number.isInteger(index)),
  );
  const unmappedIndexes = [];
  for (let index = 0; index < headers.length; index += 1) {
    if (!mappedIndexes.has(index)) unmappedIndexes.push(index);
  }
  const unmappedContent = new Map();
  const skippedRows = [];
  const headerRowNumber = row.rowNumber;
  const locationPrefix = tableFile.format === 'xlsx' ? `sheet "${sheet.name}" row` : 'line';
  for (const sourceRow of sheet.rows) {
    if (sourceRow.rowNumber <= headerRowNumber) continue;
    const cell = index => cellText(sourceRow.cells, index);
    const mappedValues = mapping.amount_mode === 'signed'
      ? [mapping.columns.date, mapping.columns.amount, mapping.columns.balance, mapping.columns.reference, mapping.columns.description]
      : [mapping.columns.date, mapping.columns.increase, mapping.columns.decrease, mapping.columns.balance, mapping.columns.reference, mapping.columns.description];
    const totalLike = headers.some((_, index) => TOTAL_ROW_PATTERN.test(cell(index)));
    const dateText = cell(mapping.columns.date);
    if (mappedValues.every(index => cell(index) === '') || totalLike) {
      let dateIsValid = false;
      if (dateText !== '') {
        try {
          parseDateToDay(dateText, 'date');
          dateIsValid = true;
        } catch {
          dateIsValid = false;
        }
      }
      const shouldSkip = mappedValues.every(index => cell(index) === '')
        || (totalLike && !dateIsValid);
      if (shouldSkip) {
        const nonEmpty = [];
        for (let index = 0; index < headers.length; index += 1) {
          const text = cell(index);
          if (text !== '') nonEmpty.push({ index, text });
        }
        if (nonEmpty.length > 0) {
          skippedRows.push({ source_row: sourceRow.rowNumber, cells: nonEmpty, total_like: totalLike });
        }
        continue;
      }
    }
    const location = `${locationPrefix} ${sourceRow.rowNumber}`;
    for (const index of mappedValues) {
      if (cell(index).length > MAX_CELL_CHARS) fail('CELL_TOO_LARGE', `${location}: a mapped cell exceeds ${MAX_CELL_CHARS} characters`);
    }
    for (const index of unmappedIndexes) {
      if (cell(index) === '') continue;
      const existing = unmappedContent.get(index);
      if (existing === undefined) {
        unmappedContent.set(index, { count: 1, first_row: sourceRow.rowNumber });
      } else {
        existing.count += 1;
      }
    }
    if (dateText === '') fail('MISSING_DATE', `${location}: date is missing in the mapped column`);
    const dateDay = parseDateToDay(dateText, location);
    let amountMinor;
    if (mapping.amount_mode === 'signed') {
      const amountText = cell(mapping.columns.amount);
      if (amountText === '') fail('MISSING_AMOUNT', `${location}: amount is missing in the mapped column`);
      amountMinor = parseAmountToMinor(amountText, decimalPlaces, `${location}, amount`);
    } else {
      amountMinor = parseTwoColumnAmount(sourceRow, mapping, decimalPlaces, location, cell);
    }
    const balanceText = mapping.columns.balance === null ? '' : cell(mapping.columns.balance);
    const balanceMinor = balanceText === ''
      ? null
      : parseAmountToMinor(balanceText, decimalPlaces, `${location}, balance`);
    rows.push({
      source_line: sourceRow.rowNumber,
      date_day: dateDay,
      amount_minor: amountMinor,
      balance_minor: balanceMinor,
      reference: mapping.columns.reference === null ? '' : cell(mapping.columns.reference),
      description: mapping.columns.description === null ? '' : cell(mapping.columns.description),
    });
    if (rows.length > MAX_DATA_ROWS) {
      fail('TOO_MANY_ROWS', `Input has more than ${MAX_DATA_ROWS} data rows; split the file into smaller periods`);
    }
  }
  if (rows.length === 0) fail('NO_DATA_ROWS', 'The selected table has a header but no data rows');
  for (const [index, stat] of unmappedContent) {
    importFindings.push({
      sheet: sheetLabel,
      source_line: stat.first_row,
      code: 'UNMAPPED_NONEMPTY_ROWS',
      message:
        `Column ${index + 1} ("${headers[index] || 'empty header'}") is not mapped. ${stat.count} non-empty `
        + `cell(s) in transaction rows were not used; first at source row ${stat.first_row}. Review whether this `
        + 'column contains information you need; no value was inferred.',
    });
  }
  for (const skipped of skippedRows) {
    const shown = skipped.cells.slice(0, 6).map(({ index, text }) =>
      `${headers[index] || `column ${index + 1}`}: "${text.slice(0, 80)}"`).join('; ');
    const more = skipped.cells.length > 6 ? '; ...' : '';
    importFindings.push({
      sheet: sheetLabel,
      source_line: skipped.source_row,
      code: 'UNMAPPED_NONEMPTY_ROWS',
      message:
        `Row ${skipped.source_row} was not used because it has no parseable mapped date/amount values`
        + `${skipped.total_like ? ' and contains total-like text' : ''}. Non-empty cells: ${shown}${more}. `
        + 'It may be a total, subtotal, note, or other non-transaction row; review the mapping and data range. '
        + 'The content was surfaced here, not silently dropped.',
    });
  }
  return { rows, header: headers, importFindings };
}

/**
 * Inspect a CSV/XLSX file for UI/manual mapping. Returns only the tables,
 * header suggestions and bounded previews; no output files are created.
 */
export async function inspectTableFile(filePath, { side = 'bank', signal, displayName } = {}) {
  if (side !== 'bank' && side !== 'ledger') fail('INVALID_ARGS', 'side must be "bank" or "ledger"');
  const tableFile = await readTableFile(filePath, { signal, displayName });
  return {
    file_name: tableFile.fileName,
    format: tableFile.format,
    sha256: tableFile.sha256,
    bytes: tableFile.bytes,
    delimiter: tableFile.delimiter,
    sheets: tableFile.sheets.map(sheet => ({
      name: sheet.name,
      display_name: sheet.displayName,
      hidden: sheet.hidden,
      row_count: sheet.rows.length,
      ...tableMetadata(sheet, side),
    })),
  };
}

/**
 * Load one local CSV/XLSX statement and normalize its rows using auto-detected
 * or caller-confirmed mapping. No formula is evaluated and no network is used.
 */
export async function loadStatementFile(filePath, {
  decimalPlaces,
  side,
  sheetName,
  headerRow,
  mapping,
  signal,
  displayName,
} = {}) {
  if (side !== 'bank' && side !== 'ledger') fail('INVALID_ARGS', 'side must be "bank" or "ledger"');
  const tableFile = await readTableFile(filePath, { signal, displayName });
  const sheet = selectSheet(tableFile, sheetName, side);
  const selected = selectedHeader(sheet, side, headerRow);
  let resolvedMapping;
  if (mapping !== undefined && mapping !== null) {
    resolvedMapping = normalizeMapping(mapping, selected.headers.length);
  } else {
    const suggestions = suggestMappings(selected.headers, side);
    if (suggestions.length === 0) {
      const roles = [...classifyHeaders(selected.headers).keys()];
      fail('MAPPING_REQUIRED',
        `Could not automatically determine date/amount columns in ${sheet.displayName}`
        + `${roles.length ? ` (recognized roles: ${roles.join(', ')})` : ''}; provide a mapping or use the local UI`);
    }
    resolvedMapping = suggestions[0];
  }
  const normalized = normalizeTableRows(
    tableFile, sheet, selected.row, selected.headers, resolvedMapping, decimalPlaces, side,
  );
  return {
    filePath: tableFile.filePath,
    fileName: tableFile.fileName,
    sha256: tableFile.sha256,
    bytes: tableFile.bytes,
    format: tableFile.format,
    delimiter: tableFile.delimiter,
    sheetName: sheet.name,
    headerRow: selected.row.rowNumber,
    header: normalized.header,
    mapping: resolvedMapping,
    rows: normalized.rows,
    importFindings: normalized.importFindings,
  };
}

export { normalizeHeader };
