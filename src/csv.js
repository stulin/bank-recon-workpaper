// Original CSV reader and local source loader for bank-recon-workpaper. See LICENSE.

import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fail } from './errors.js';
import { MAX_CELL_CHARS, MAX_CSV_BYTES, MAX_DATA_ROWS } from './constants.js';
import { parseAmountToMinor } from './decimal.js';
import { parseDateToDay } from './dates.js';

const DELIMITERS = [',', ';', '\t'];

function pickDelimiter(firstLine) {
  const counts = new Map(DELIMITERS.map(value => [value, 0]));
  let quoted = false;
  for (let i = 0; i < firstLine.length; i += 1) {
    const char = firstLine[i];
    if (char === '"') {
      if (quoted && firstLine[i + 1] === '"') i += 1;
      else quoted = !quoted;
    } else if (!quoted && counts.has(char)) {
      counts.set(char, counts.get(char) + 1);
    }
  }
  let winner = ',';
  let best = -1;
  for (const delimiter of DELIMITERS) {
    const count = counts.get(delimiter);
    if (count > best) {
      winner = delimiter;
      best = count;
    }
  }
  return winner;
}

/**
 * RFC 4180-style parser with quoted fields, doubled quote escapes, CRLF/LF handling,
 * physical source-line tracking, and one delimiter chosen from comma, semicolon, or tab.
 */
export function parseCsvRecords(text) {
  if (typeof text !== 'string') fail('INVALID_CSV', 'CSV input must be text');
  const source = text.startsWith('\ufeff') ? text.slice(1) : text;
  const newline = source.indexOf('\n');
  const firstLine = (newline === -1 ? source : source.slice(0, newline)).replace(/\r$/u, '');
  const delimiter = pickDelimiter(firstLine);

  const records = [];
  let cells = [];
  let field = '';
  let fieldQuoted = false;
  let closedQuote = false;
  let quoted = false;
  let recordHasToken = false;
  let index = 0;
  let line = 1;
  let recordLine = 1;

  const pushField = () => {
    cells.push(field);
    field = '';
    fieldQuoted = false;
    closedQuote = false;
  };
  const pushRecord = () => {
    pushField();
    if (!(cells.length === 1 && cells[0] === '' && !recordHasToken)) {
      records.push({ line: recordLine, cells });
    }
    cells = [];
    recordHasToken = false;
  };
  const consumeNewline = () => {
    if (source[index] === '\r' && source[index + 1] === '\n') index += 2;
    else index += 1;
    line += 1;
    recordLine = line;
    cells = [];
    field = '';
    fieldQuoted = false;
    closedQuote = false;
    quoted = false;
    recordHasToken = false;
  };

  while (index < source.length) {
    const char = source[index];
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 2;
        } else {
          quoted = false;
          closedQuote = true;
          index += 1;
        }
      } else if (char === '\r') {
        if (source[index + 1] === '\n') {
          field += '\r\n';
          index += 2;
        } else {
          field += '\r';
          index += 1;
        }
        line += 1;
      } else {
        if (char === '\n') line += 1;
        field += char;
        index += 1;
      }
      continue;
    }

    if (closedQuote) {
      if (char === ' ' || char === '\t') {
        index += 1;
        continue;
      }
      if (char !== delimiter && char !== '\r' && char !== '\n') {
        fail('INVALID_CSV', `unexpected text after a closing quote at line ${line}`);
      }
    }

    if (char === '"') {
      if (field !== '' || fieldQuoted || closedQuote) {
        fail('INVALID_CSV', `unexpected quote at line ${line}`);
      }
      quoted = true;
      fieldQuoted = true;
      recordHasToken = true;
      index += 1;
      continue;
    }
    if (char === delimiter) {
      pushField();
      recordHasToken = true;
      index += 1;
      continue;
    }
    if (char === '\r' || char === '\n') {
      if (cells.length === 0 && field === '' && !recordHasToken) {
        // A physically blank line carries no record.
      } else {
        pushRecord();
      }
      consumeNewline();
      continue;
    }

    field += char;
    recordHasToken = true;
    index += 1;
  }

  if (quoted) fail('INVALID_CSV', `unterminated quoted field starting at line ${recordLine}`);
  if (cells.length > 0 || field !== '' || recordHasToken) pushRecord();
  if (records.length === 0) fail('EMPTY_CSV', 'CSV file contains no records');
  return { delimiter, records };
}

/** Decode UTF-8, UTF-16 with BOM, or fall back to GB18030 when UTF-8 is invalid. */
export function decodeCsvBuffer(buffer) {
  if (!Buffer.isBuffer(buffer)) fail('INVALID_CSV', 'CSV input must be a byte buffer');
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(3));
  }
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return new TextDecoder('utf-16le', { fatal: true }).decode(buffer.subarray(2));
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    return new TextDecoder('utf-16be', { fatal: true }).decode(buffer.subarray(2));
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    try {
      return new TextDecoder('gb18030', { fatal: true }).decode(buffer);
    } catch {
      fail('INVALID_ENCODING', 'CSV must be UTF-8, UTF-16 with BOM, or GB18030-compatible text');
    }
  }
}

function normalizeHeader(raw) {
  return String(raw)
    .normalize('NFKC')
    .replace(/^\ufeff/u, '')
    .trim()
    .toLowerCase()
    .replace(/[（(]\s*(?:元|人民币|cny|rmb)\s*[)）]/gu, '')
    .replace(/[\s_-]+/gu, '');
}

const ROLE_ALIASES = {
  date: [
    'date', 'transactiondate', 'txndate', 'valuedate', 'postingdate', 'bookingdate',
    '日期', '交易日期', '记账日期', '入账日期', '发生日期', '业务日期',
  ],
  amount: [
    'amount', 'amt', 'transactionamount', 'signedamount',
    '金额', '发生额', '交易金额', '记账金额', '入账金额',
  ],
  reference: [
    'reference', 'ref', 'referenceno', 'referencenumber', 'transactionid', 'transactionref',
    'voucher', 'voucherno', 'voucherid', 'documentno',
    '凭证号', '凭证编号', '流水号', '交易流水号', '交易参考号', '业务参考号', '单据号', '参考号',
  ],
  description: [
    'description', 'memo', 'narration', 'particulars', 'details', 'remark', 'remarks',
    '摘要', '备注', '交易摘要', '用途', '附言', '交易说明', '说明',
  ],
  balance: [
    'balance', 'runningbalance', 'closingbalance', 'currentbalance',
    '余额', '账户余额', '当前余额', '交易后余额', '结余',
  ],
};

const ALIAS_TO_ROLE = new Map();
for (const [role, aliases] of Object.entries(ROLE_ALIASES)) {
  for (const alias of aliases) ALIAS_TO_ROLE.set(normalizeHeader(alias), role);
}

function resolveColumns(header) {
  const columns = new Map();
  const normalizedNames = header.map(normalizeHeader);
  for (let index = 0; index < normalizedNames.length; index += 1) {
    const role = ALIAS_TO_ROLE.get(normalizedNames[index]);
    if (role === undefined) continue;
    if (columns.has(role)) {
      fail('AMBIGUOUS_COLUMN', `CSV maps more than one column to "${role}"; keep exactly one supported header for it`);
    }
    columns.set(role, index);
  }
  for (const required of ['date', 'amount']) {
    if (!columns.has(required)) {
      fail('MISSING_COLUMN',
        `CSV is missing a supported "${required}" column. Supported headers are listed in the plugin README`);
    }
  }
  return columns;
}

function valueAt(cells, index) {
  return index === undefined ? '' : String(cells[index] ?? '').trim();
}

/** Convert parsed CSV records into normalized statement rows without any model or network step. */
export function parseStatementCsv(text, decimalPlaces) {
  const { records, delimiter } = parseCsvRecords(text);
  const headerRow = records[0];
  const header = headerRow.cells.map(cell => String(cell).trim());
  const columns = resolveColumns(header);
  const rows = [];

  for (let recordIndex = 1; recordIndex < records.length; recordIndex += 1) {
    const record = records[recordIndex];
    if (record.cells.length > header.length) {
      const extra = record.cells.slice(header.length);
      if (extra.some(cell => String(cell).trim() !== '')) {
        fail('CSV_COLUMN_MISMATCH', `line ${record.line}: row has more non-empty fields than the header`);
      }
    }
    const values = header.map((_, index) => String(record.cells[index] ?? '').trim());
    if (values.every(value => value === '')) continue;

    const location = `line ${record.line}`;
    if (values.some(value => value.length > MAX_CELL_CHARS)) {
      fail('CELL_TOO_LARGE', `${location}: a cell exceeds ${MAX_CELL_CHARS} characters`);
    }
    const dateText = valueAt(record.cells, columns.get('date'));
    const amountText = valueAt(record.cells, columns.get('amount'));
    const balanceText = valueAt(record.cells, columns.get('balance'));
    const dateDay = parseDateToDay(dateText, location);
    const amountMinor = parseAmountToMinor(amountText, decimalPlaces, `${location}, amount`);
    const balanceMinor = balanceText === ''
      ? null
      : parseAmountToMinor(balanceText, decimalPlaces, `${location}, balance`);
    rows.push({
      source_line: record.line,
      date_day: dateDay,
      amount_minor: amountMinor,
      balance_minor: balanceMinor,
      reference: valueAt(record.cells, columns.get('reference')),
      description: valueAt(record.cells, columns.get('description')),
    });
    if (rows.length > MAX_DATA_ROWS) {
      fail('TOO_MANY_ROWS', `CSV has more than ${MAX_DATA_ROWS} data rows; split the file into smaller periods`);
    }
  }

  if (rows.length === 0) fail('NO_DATA_ROWS', 'CSV has a header but no data rows');
  return {
    rows,
    delimiter,
    header,
    columns: Object.fromEntries(columns),
    physicalHeaderLine: headerRow.line,
  };
}

/**
 * Read one local CSV, hash its original bytes, decode it, and normalize its rows.
 * The caller must have validated that filePath is an allowed absolute local path.
 */
export async function loadStatement(filePath, { decimalPlaces, signal }) {
  let stat;
  try {
    stat = await fs.stat(filePath);
  } catch {
    fail('INPUT_NOT_FOUND', `CSV file does not exist or cannot be read: ${path.basename(filePath)}`);
  }
  if (!stat.isFile()) fail('INPUT_NOT_FILE', `CSV input must be a regular file: ${path.basename(filePath)}`);
  if (stat.size === 0) fail('EMPTY_CSV', `CSV file is empty: ${path.basename(filePath)}`);
  if (stat.size > MAX_CSV_BYTES) fail('CSV_TOO_LARGE', `CSV file exceeds the ${MAX_CSV_BYTES} byte limit`);

  let buffer;
  try {
    buffer = await fs.readFile(filePath, { signal });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    fail('INPUT_READ_FAILED', `Could not read CSV file: ${path.basename(filePath)}`);
  }
  const sha256 = createHash('sha256').update(buffer).digest('hex');
  const text = decodeCsvBuffer(buffer);
  if (text.includes('\u0000')) fail('INVALID_ENCODING', 'CSV contains NUL characters; check the file encoding');
  const parsed = parseStatementCsv(text, decimalPlaces);
  return {
    filePath,
    fileName: path.basename(filePath),
    sha256,
    bytes: buffer.length,
    delimiter: parsed.delimiter,
    header: parsed.header,
    rows: parsed.rows,
  };
}
