// Minimal, dependency-free OOXML workbook reader for local bank/GL extracts.

import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { MAX_CELL_CHARS, MAX_DATA_ROWS } from './constants.js';
import { fail } from './errors.js';

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const MAX_ZIP_ENTRY_BYTES = 64 * 1024 * 1024;
const MAX_ZIP_TOTAL_BYTES = 128 * 1024 * 1024;
const MAX_SHEET_ROWS = MAX_DATA_ROWS + 200;
const MAX_SHEET_CELLS = 1_100_000;
const DATE_BUILTIN_IDS = new Set([
  14, 15, 16, 17, 18, 19, 20, 21, 22,
  27, 28, 29, 30, 31, 32, 33, 34, 35, 36,
  45, 46, 47,
]);

function bad(message) {
  fail('INVALID_XLSX', `Invalid XLSX file: ${message}`);
}

function crc32(buffer) {
  let value = 0xffffffff;
  for (const byte of buffer) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) !== 0 ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1);
    }
  }
  return (value ^ 0xffffffff) >>> 0;
}

function readZipEntries(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) bad('not a ZIP/OOXML container');
  let eocd = -1;
  const earliest = Math.max(0, buffer.length - 65_557);
  for (let offset = buffer.length - 22; offset >= earliest; offset -= 1) {
    if (buffer.readUInt32LE(offset) === EOCD_SIGNATURE) {
      eocd = offset;
      break;
    }
  }
  if (eocd < 0) bad('missing ZIP end-of-central-directory record');
  if (buffer.readUInt16LE(eocd + 4) !== 0 || buffer.readUInt16LE(eocd + 6) !== 0) {
    fail('UNSUPPORTED_XLSX', 'Multi-disk ZIP/XLSX containers are not supported');
  }
  const count = buffer.readUInt16LE(eocd + 10);
  const centralSize = buffer.readUInt32LE(eocd + 12);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  if (centralOffset + centralSize > buffer.length) bad('central directory is outside the file');
  if (count > 10_000) bad('too many ZIP entries');

  const entries = new Map();
  let cursor = centralOffset;
  let totalUncompressed = 0;
  for (let index = 0; index < count; index += 1) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== CENTRAL_SIGNATURE) {
      bad('central directory entry is malformed');
    }
    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const checksum = buffer.readUInt32LE(cursor + 16);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    if ([compressedSize, uncompressedSize, localOffset].some(value => value === 0xffffffff)) {
      fail('UNSUPPORTED_XLSX', 'ZIP64 XLSX files are not supported');
    }
    if (compressedSize > MAX_ZIP_ENTRY_BYTES || uncompressedSize > MAX_ZIP_ENTRY_BYTES) {
      bad('a ZIP entry exceeds the supported size limit');
    }
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_ZIP_TOTAL_BYTES) bad('uncompressed workbook exceeds the supported size limit');
    const nameStart = cursor + 46;
    const name = buffer.subarray(nameStart, nameStart + nameLength).toString('utf8');
    const next = nameStart + nameLength + extraLength + commentLength;
    if (next > buffer.length) bad('central directory entry exceeds the file');
    if ((flags & 0x1) !== 0) fail('UNSUPPORTED_XLSX', 'Encrypted/password-protected XLSX files are not supported');
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== LOCAL_SIGNATURE) {
      bad(`local header is malformed for ${name}`);
    }
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buffer.length) bad(`compressed data is truncated for ${name}`);
    const payload = buffer.subarray(dataStart, dataEnd);
    let data;
    try {
      data = method === 0 ? Buffer.from(payload) : method === 8
        ? inflateRawSync(payload, { maxOutputLength: MAX_ZIP_ENTRY_BYTES })
        : null;
    } catch {
      data = null;
    }
    if (data === null) fail('UNSUPPORTED_XLSX', `Unsupported or corrupt compression for ${name}`);
    if (data.length !== uncompressedSize) bad(`uncompressed size mismatch for ${name}`);
    if (crc32(data) !== checksum) bad(`CRC mismatch for ${name}`);
    entries.set(name.replace(/^\/+/u, ''), data);
    cursor = next;
  }
  return entries;
}

function decodeXmlText(value) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/giu, (match, entity) => {
    const lower = entity.toLowerCase();
    if (lower === 'amp') return '&';
    if (lower === 'lt') return '<';
    if (lower === 'gt') return '>';
    if (lower === 'quot') return '"';
    if (lower === 'apos') return "'";
    if (lower.startsWith('#x')) return String.fromCodePoint(Number.parseInt(lower.slice(2), 16));
    return String.fromCodePoint(Number.parseInt(lower.slice(1), 10));
  });
}

function attrValue(attributes, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const match = new RegExp(`(?:^|\\s)${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'iu').exec(attributes);
  return match === null ? undefined : decodeXmlText(match[1] ?? match[2] ?? '');
}

function xmlEntry(entries, name) {
  const bytes = entries.get(name);
  if (bytes === undefined) return undefined;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    bad(`XML part is not UTF-8: ${name}`);
  }
}

function parseRelationships(xml) {
  const map = new Map();
  if (xml === undefined) return map;
  for (const match of xml.matchAll(/<(?:[A-Za-z0-9_]+:)?Relationship\b([^>]*?)\/?>/gu)) {
    const id = attrValue(match[1], 'Id');
    const target = attrValue(match[1], 'Target');
    const type = attrValue(match[1], 'Type');
    if (id !== undefined && target !== undefined) map.set(id, { target, type });
  }
  return map;
}

function resolvePart(baseDir, target) {
  if (/^[a-z]+:/iu.test(target)) fail('UNSUPPORTED_XLSX', 'External XLSX relationships are not supported');
  const normalized = target.startsWith('/')
    ? path.posix.normalize(target.replace(/^\/+/u, ''))
    : path.posix.normalize(path.posix.join(baseDir, target));
  if (normalized === '..' || normalized.startsWith('../')) bad('relationship escapes the workbook package');
  return normalized;
}

function extractTextRuns(xml) {
  const withoutPhonetics = xml.replace(/<(?:[A-Za-z0-9_]+:)?rPh\b[\s\S]*?<\/(?:[A-Za-z0-9_]+:)?rPh>/gu, '');
  let text = '';
  for (const match of withoutPhonetics.matchAll(/<(?:[A-Za-z0-9_]+:)?t\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_]+:)?t>/gu)) {
    text += decodeXmlText(match[1]);
  }
  return text;
}

function parseSharedStrings(xml) {
  const strings = [];
  if (xml === undefined) return strings;
  for (const match of xml.matchAll(/<(?:[A-Za-z0-9_]+:)?si\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_]+:)?si>/gu)) {
    strings.push(extractTextRuns(match[1]));
  }
  return strings;
}

function isDateFormatCode(code) {
  if (typeof code !== 'string' || code.length === 0) return false;
  const cleaned = code
    .replace(/"[^"]*"/gu, '')
    .replace(/\\./gu, '')
    .replace(/\[[^\]]*\]/gu, '');
  // Date/time formats need a year or day token. A time-only "hh:mm" is not a date.
  return /[yd]/iu.test(cleaned);
}

function parseDateStyles(xml) {
  const result = new Set();
  if (xml === undefined) return result;
  const customFormats = new Map();
  for (const match of xml.matchAll(/<(?:[A-Za-z0-9_]+:)?numFmt\b([^>]*?)\/?>/gu)) {
    const id = Number(attrValue(match[1], 'numFmtId'));
    const code = attrValue(match[1], 'formatCode');
    if (Number.isInteger(id) && code !== undefined) customFormats.set(id, code);
  }
  const block = /<(?:[A-Za-z0-9_]+:)?cellXfs\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_]+:)?cellXfs>/u.exec(xml);
  if (block === null) return result;
  const xfs = [...block[1].matchAll(/<(?:[A-Za-z0-9_]+:)?xf\b([^>]*?)(?:\/>|>[\s\S]*?<\/(?:[A-Za-z0-9_]+:)?xf>)/gu)];
  xfs.forEach((match, index) => {
    const id = Number(attrValue(match[1], 'numFmtId') ?? '0');
    if (DATE_BUILTIN_IDS.has(id) || isDateFormatCode(customFormats.get(id))) result.add(index);
  });
  return result;
}

function columnIndexFromRef(ref) {
  const letters = /^([A-Z]+)/iu.exec(ref ?? '');
  if (letters === null) return null;
  let value = 0;
  for (const char of letters[1].toUpperCase()) value = value * 26 + (char.charCodeAt(0) - 64);
  return value - 1;
}

function rowNumberFromRef(ref) {
  const match = /(\d+)$/u.exec(ref ?? '');
  return match === null ? null : Number(match[1]);
}

function expandScientific(raw) {
  if (!/[eE]/u.test(raw)) return raw;
  const match = /^(-?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/u.exec(raw.trim());
  if (match === null) return raw;
  const sign = match[1];
  const digits = match[2] + (match[3] ?? '');
  const exponent = Number(match[4]) - (match[3]?.length ?? 0);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 1000) return raw;
  if (exponent >= 0) return `${sign}${digits}${'0'.repeat(exponent)}`;
  const point = digits.length + exponent;
  if (point > 0) return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`;
  return `${sign}0.${'0'.repeat(-point)}${digits}`;
}

function serialDateToIso(serial, date1904) {
  const number = Number(serial);
  if (!Number.isFinite(number)) return String(serial);
  const days = Math.floor(number);
  const epoch = date1904
    ? Date.UTC(1904, 0, 1)
    : days < 60 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30);
  const date = new Date(epoch + days * 86_400_000);
  const year = date.getUTCFullYear();
  if (!Number.isFinite(date.getTime()) || year < 1900 || year > 2200) return String(serial);
  return date.toISOString().slice(0, 10);
}

function parseSheet(xml, sharedStrings, dateStyles, date1904) {
  const dataBlock = /<(?:[A-Za-z0-9_]+:)?sheetData\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_]+:)?sheetData>/u.exec(xml);
  if (dataBlock === null) return { rows: [], merges: [] };
  const cellsByRow = new Map();
  let lastRow = 0;
  let cellCount = 0;
  for (const rowMatch of dataBlock[1].matchAll(
    /<(?:[A-Za-z0-9_]+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[A-Za-z0-9_]+:)?row>)/gu,
  )) {
    const rowNumber = Number(attrValue(rowMatch[1], 'r') ?? String(lastRow + 1));
    if (!Number.isSafeInteger(rowNumber) || rowNumber < 1) bad('worksheet has an invalid row number');
    lastRow = rowNumber;
    if (rowNumber > MAX_SHEET_ROWS) fail('XLSX_TOO_LARGE', `Worksheet has more than ${MAX_SHEET_ROWS} rows`);
    const cells = new Map();
    let lastColumn = -1;
    const rowBody = rowMatch[2] ?? '';
    for (const cellMatch of rowBody.matchAll(
      /<(?:[A-Za-z0-9_]+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[A-Za-z0-9_]+:)?c>)/gu,
    )) {
      const attrs = cellMatch[1];
      const ref = attrValue(attrs, 'r');
      const column = columnIndexFromRef(ref) ?? lastColumn + 1;
      if (!Number.isInteger(column) || column < 0 || column > 16_384) bad('worksheet has an invalid cell reference');
      lastColumn = column;
      cellCount += 1;
      if (cellCount > MAX_SHEET_CELLS) fail('XLSX_TOO_LARGE', 'Worksheet contains too many cells');
      const type = attrValue(attrs, 't') ?? 'n';
      const styleIndex = attrValue(attrs, 's');
      const body = cellMatch[2] ?? '';
      const valueMatch = /<(?:[A-Za-z0-9_]+:)?v\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_]+:)?v>/u.exec(body);
      const raw = valueMatch === null ? '' : decodeXmlText(valueMatch[1]);
      let value = '';
      if (type === 's') {
        const index = Number(raw);
        if (!Number.isInteger(index) || index < 0 || index >= sharedStrings.length) {
          bad('shared string index is out of range');
        }
        value = sharedStrings[index];
      } else if (type === 'inlineStr') {
        const inline = /<(?:[A-Za-z0-9_]+:)?is\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_]+:)?is>/u.exec(body);
        value = inline === null ? '' : extractTextRuns(inline[1]);
      } else if (type === 'n' && styleIndex !== undefined && dateStyles.has(Number(styleIndex))) {
        value = serialDateToIso(raw, date1904);
      } else if (type === 'n') {
        value = expandScientific(raw.replace(/\s+/gu, ''));
      } else if (type === 'b') {
        value = raw === '1' ? 'TRUE' : raw === '0' ? 'FALSE' : raw;
      } else {
        value = raw;
      }
      if (value.length > MAX_CELL_CHARS) fail('CELL_TOO_LARGE', `A worksheet cell exceeds ${MAX_CELL_CHARS} characters`);
      cells.set(column, value);
    }
    if (cells.size > 0) cellsByRow.set(rowNumber, cells);
  }

  const merges = [];
  for (const match of xml.matchAll(/<(?:[A-Za-z0-9_]+:)?mergeCell\b([^>]*?)\/?>/gu)) {
    const ref = attrValue(match[1], 'ref');
    const pieces = ref?.split(':') ?? [];
    if (pieces.length !== 2) continue;
    const startCol = columnIndexFromRef(pieces[0]);
    const startRow = rowNumberFromRef(pieces[0]);
    const endCol = columnIndexFromRef(pieces[1]);
    const endRow = rowNumberFromRef(pieces[1]);
    if (![startCol, startRow, endCol, endRow].every(Number.isInteger) || endCol < startCol || endRow < startRow) continue;
    if ((endCol - startCol + 1) * (endRow - startRow + 1) > 10_000) {
      fail('XLSX_TOO_LARGE', 'A merged-cell range is too large');
    }
    merges.push({ startCol, startRow, endCol, endRow });
  }

  for (const merge of merges) {
    const anchor = cellsByRow.get(merge.startRow)?.get(merge.startCol);
    if (anchor === undefined) continue;
    for (let rowNumber = merge.startRow; rowNumber <= merge.endRow; rowNumber += 1) {
      let row = cellsByRow.get(rowNumber);
      if (row === undefined) {
        row = new Map();
        cellsByRow.set(rowNumber, row);
      }
      for (let column = merge.startCol; column <= merge.endCol; column += 1) {
        if (!row.has(column)) row.set(column, anchor);
      }
    }
  }

  const rowNumbers = [...cellsByRow.keys()].sort((a, b) => a - b);
  let maxColumn = -1;
  for (const row of cellsByRow.values()) {
    for (const column of row.keys()) maxColumn = Math.max(maxColumn, column);
  }
  if (maxColumn < 0) return { rows: [], merges };
  const rows = rowNumbers.map(rowNumber => {
    const cells = Array.from({ length: maxColumn + 1 }, (_, column) => String(cellsByRow.get(rowNumber)?.get(column) ?? '').trim());
    while (cells.length > 0 && cells[cells.length - 1] === '') cells.pop();
    return { rowNumber, cells };
  }).filter(row => row.cells.length > 0);
  return { rows, merges };
}

/**
 * Read a local .xlsx OOXML workbook into plain sheet rows. Formulas are not
 * evaluated; cached values are used. No network or external linkage is followed.
 */
export function readXlsxWorkbook(buffer) {
  const entries = readZipEntries(buffer);
  const rootRels = parseRelationships(xmlEntry(entries, '_rels/.rels'));
  let workbookPath = 'xl/workbook.xml';
  for (const relation of rootRels.values()) {
    if ((relation.type ?? '').endsWith('/officeDocument')) {
      workbookPath = resolvePart('', relation.target);
      break;
    }
  }
  const workbookXml = xmlEntry(entries, workbookPath);
  if (workbookXml === undefined) bad('workbook.xml is missing');
  const workbookDir = path.posix.dirname(workbookPath);
  const workbookRelsPath = path.posix.join(workbookDir, '_rels', `${path.posix.basename(workbookPath)}.rels`);
  const workbookRels = parseRelationships(xmlEntry(entries, workbookRelsPath));
  const workbookPr = /<(?:[A-Za-z0-9_]+:)?workbookPr\b([^>]*?)\/?>/u.exec(workbookXml);
  const date1904 = (attrValue(workbookPr?.[1] ?? '', 'date1904') ?? '').toLowerCase() === '1'
    || (attrValue(workbookPr?.[1] ?? '', 'date1904') ?? '').toLowerCase() === 'true';

  let sharedStrings = [];
  let stylesXml;
  for (const relation of workbookRels.values()) {
    if ((relation.type ?? '').endsWith('/sharedStrings')) {
      const xml = xmlEntry(entries, resolvePart(workbookDir, relation.target));
      if (xml !== undefined) sharedStrings = parseSharedStrings(xml);
    } else if ((relation.type ?? '').endsWith('/styles')) {
      stylesXml = xmlEntry(entries, resolvePart(workbookDir, relation.target));
    }
  }
  if (sharedStrings.length === 0) {
    const fallback = xmlEntry(entries, path.posix.join(workbookDir, 'sharedStrings.xml'));
    if (fallback !== undefined) sharedStrings = parseSharedStrings(fallback);
  }
  if (stylesXml === undefined) stylesXml = xmlEntry(entries, path.posix.join(workbookDir, 'styles.xml'));
  const dateStyles = parseDateStyles(stylesXml);

  const sheets = [];
  for (const match of workbookXml.matchAll(/<(?:[A-Za-z0-9_]+:)?sheet\b([^>]*?)\/?>/gu)) {
    const name = attrValue(match[1], 'name');
    const relationId = attrValue(match[1], 'r:id') ?? attrValue(match[1], 'id');
    if (name === undefined || relationId === undefined) continue;
    const relation = workbookRels.get(relationId);
    if (relation === undefined) continue;
    if (relation.type !== undefined && !relation.type.endsWith('/worksheet')) continue;
    const sheetPath = resolvePart(workbookDir, relation.target);
    const xml = xmlEntry(entries, sheetPath);
    if (xml === undefined) bad(`worksheet part is missing: ${sheetPath}`);
    const parsed = parseSheet(xml, sharedStrings, dateStyles, date1904);
    const state = attrValue(match[1], 'state');
    sheets.push({
      name,
      hidden: state === 'hidden' || state === 'veryHidden',
      rows: parsed.rows,
      merges: parsed.merges,
    });
  }
  if (sheets.length === 0) bad('workbook has no readable worksheets');
  return { sheets };
}
