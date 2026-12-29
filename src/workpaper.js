// Original snapshot construction and validation for bank-recon-workpaper. See LICENSE.

import { fail } from './errors.js';
import {
  DISCLAIMER,
  ENGINE_VERSION,
  MAX_CELL_CHARS,
  MATCH_RULE,
  PACKAGE_NAME,
  REVIEW_NOTICE,
  SNAPSHOT_FORMAT,
  SNAPSHOT_VERSION,
  UNMATCHED_RULE,
} from './constants.js';
import { AMOUNT_PATTERN } from './decimal.js';
import { dayToIso, parseDateToDay } from './dates.js';
import { reconcileStatements } from './reconcile.js';
import { normalizeMapping } from './columns.js';

const RUN_ID_PATTERN = /^BR-\d{8}T\d{6}Z-[0-9A-F]{8}$/u;
const SHA256_PATTERN = /^[0-9a-f]{64}$/u;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;
const BANK_ID_PATTERN = /^B\d{6,}$/u;
const LEDGER_ID_PATTERN = /^G\d{6,}$/u;
const MATCH_ID_PATTERN = /^M\d{6,}$/u;

function bad(message) {
  fail('INVALID_SNAPSHOT', `Invalid workpaper snapshot: ${message}`);
}

function check(condition, message) {
  if (!condition) bad(message);
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function record(value, label) {
  check(isRecord(value), `${label} must be an object`);
  return value;
}

function text(value, label, maxLength = 1_000_000) {
  check(typeof value === 'string' && value.length <= maxLength, `${label} must be text up to ${maxLength} characters`);
  return value;
}

function nonEmptyText(value, label, maxLength = 500) {
  text(value, label, maxLength);
  check(value.length > 0, `${label} must not be empty`);
  return value;
}

function integer(value, label, minimum = -Number.MAX_SAFE_INTEGER) {
  check(typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum, `${label} must be a safe integer >= ${minimum}`);
  return value;
}

function canonicalAmount(value, scale, label, nullable = false) {
  if (value === null && nullable) return value;
  check(typeof value === 'string' && AMOUNT_PATTERN.test(value), `${label} must be a canonical decimal string`);
  check(!/^-0(?:\.0+)?$/u.test(value), `${label} must not be negative zero`);
  if (scale === 0) {
    check(!value.includes('.'), `${label} must not have a decimal point at scale 0`);
  } else {
    const dot = value.indexOf('.');
    check(dot > 0 && value.length - dot - 1 === scale, `${label} must have exactly ${scale} decimal places`);
  }
  return value;
}

function validateDateFields(entry, label) {
  check(typeof entry.date === 'string' && DATE_PATTERN.test(entry.date), `${label}.date must be YYYY-MM-DD`);
  let parsedDay;
  try {
    parsedDay = parseDateToDay(entry.date, label);
  } catch {
    bad(`${label}.date is not a valid calendar date`);
  }
  check(entry.date_day === parsedDay, `${label}.date_day does not match its date`);
  check(dayToIso(entry.date_day) === entry.date, `${label}.date_day is out of range`);
}

function validateStatementRow(row, side, scale, label) {
  record(row, label);
  const isBank = side === 'BANK';
  check(typeof row.id === 'string' && (isBank ? BANK_ID_PATTERN : LEDGER_ID_PATTERN).test(row.id),
    `${label}.id has the wrong prefix or format`);
  integer(row.source_line, `${label}.source_line`, 1);
  validateDateFields(row, label);
  canonicalAmount(row.amount, scale, `${label}.amount`);
  canonicalAmount(row.balance, scale, `${label}.balance`, true);
  text(row.reference, `${label}.reference`, MAX_CELL_CHARS);
  text(row.description, `${label}.description`, MAX_CELL_CHARS);
  check(row.status === 'MATCHED' || row.status === 'UNMATCHED', `${label}.status must be MATCHED or UNMATCHED`);
  if (row.status === 'MATCHED') {
    check(typeof row.match_id === 'string' && MATCH_ID_PATTERN.test(row.match_id), `${label}.match_id is invalid`);
    check(typeof row.counterpart_id === 'string'
      && (isBank ? LEDGER_ID_PATTERN : BANK_ID_PATTERN).test(row.counterpart_id),
    `${label}.counterpart_id is invalid`);
    integer(row.day_difference, `${label}.day_difference`);
  } else {
    check(row.match_id === null, `${label}.match_id must be null when unmatched`);
    check(row.counterpart_id === null, `${label}.counterpart_id must be null when unmatched`);
    check(row.day_difference === null, `${label}.day_difference must be null when unmatched`);
  }
  return row;
}

function validateMatch(match, scale, label) {
  record(match, label);
  check(typeof match.match_id === 'string' && MATCH_ID_PATTERN.test(match.match_id), `${label}.match_id is invalid`);
  canonicalAmount(match.amount, scale, `${label}.amount`);
  check(typeof match.bank_id === 'string' && BANK_ID_PATTERN.test(match.bank_id), `${label}.bank_id is invalid`);
  integer(match.bank_source_line, `${label}.bank_source_line`, 1);
  check(typeof match.bank_date === 'string' && DATE_PATTERN.test(match.bank_date), `${label}.bank_date is invalid`);
  try {
    parseDateToDay(match.bank_date, label);
  } catch {
    bad(`${label}.bank_date is not a valid calendar date`);
  }
  text(match.bank_reference, `${label}.bank_reference`, MAX_CELL_CHARS);
  text(match.bank_description, `${label}.bank_description`, MAX_CELL_CHARS);
  check(typeof match.ledger_id === 'string' && LEDGER_ID_PATTERN.test(match.ledger_id), `${label}.ledger_id is invalid`);
  integer(match.ledger_source_line, `${label}.ledger_source_line`, 1);
  check(typeof match.ledger_date === 'string' && DATE_PATTERN.test(match.ledger_date), `${label}.ledger_date is invalid`);
  try {
    parseDateToDay(match.ledger_date, label);
  } catch {
    bad(`${label}.ledger_date is not a valid calendar date`);
  }
  text(match.ledger_reference, `${label}.ledger_reference`, MAX_CELL_CHARS);
  text(match.ledger_description, `${label}.ledger_description`, MAX_CELL_CHARS);
  integer(match.day_difference, `${label}.day_difference`);
  check(match.rule === MATCH_RULE, `${label}.rule must be ${MATCH_RULE}`);
  return match;
}

function validateUnmatchedItem(item, scale, label) {
  record(item, label);
  check(typeof item.item_id === 'string'
    && (BANK_ID_PATTERN.test(item.item_id) || LEDGER_ID_PATTERN.test(item.item_id)),
  `${label}.item_id is invalid`);
  check(item.side === 'BANK' || item.side === 'LEDGER', `${label}.side is invalid`);
  integer(item.source_line, `${label}.source_line`, 1);
  validateDateFields(item, label);
  canonicalAmount(item.amount, scale, `${label}.amount`);
  text(item.reference, `${label}.reference`, MAX_CELL_CHARS);
  text(item.description, `${label}.description`, MAX_CELL_CHARS);
  check(item.rule === UNMATCHED_RULE, `${label}.rule must be ${UNMATCHED_RULE}`);
  return item;
}

function validateInputSource(input, label, expectedRows, scale) {
  record(input, label);
  nonEmptyText(input.file_name, `${label}.file_name`, 500);
  check(typeof input.sha256 === 'string' && SHA256_PATTERN.test(input.sha256), `${label}.sha256 is invalid`);
  integer(input.bytes, `${label}.bytes`, 1);
  integer(input.data_rows, `${label}.data_rows`, 1);
  check(input.data_rows === expectedRows, `${label}.data_rows does not match the stored rows`);
  const extendedKeys = ['input_format', 'sheet_name', 'header_row', 'header', 'mapping'];
  const hasExtended = extendedKeys.some(key => input[key] !== undefined);
  if (!hasExtended) {
    check(typeof input.delimiter === 'string' && [',', ';', '\t'].includes(input.delimiter),
      `${label}.delimiter is invalid`);
  } else {
    check(input.input_format === 'csv' || input.input_format === 'xlsx', `${label}.input_format is invalid`);
    if (input.input_format === 'xlsx') {
      check(input.delimiter === null, `${label}.delimiter must be null for xlsx input`);
      nonEmptyText(input.sheet_name, `${label}.sheet_name`, 200);
    } else {
      check(typeof input.delimiter === 'string' && [',', ';', '\t'].includes(input.delimiter),
        `${label}.delimiter is invalid`);
      check(input.sheet_name === null || input.sheet_name === undefined, `${label}.sheet_name must be null for csv input`);
    }
    integer(input.header_row, `${label}.header_row`, 1);
    check(Array.isArray(input.header), `${label}.header must be an array`);
    input.header.forEach((entry, index) => text(entry, `${label}.header[${index}]`, MAX_CELL_CHARS));
    check(input.mapping !== null && typeof input.mapping === 'object', `${label}.mapping must be an object`);
    try {
      normalizeMapping(input.mapping, input.header.length);
    } catch (error) {
      bad(`${label}.mapping is invalid: ${error.message}`);
    }
  }
  integer(scale, `${label}.decimal_places`);
}

/** Assert that a parsed JSON value has the exact shape and internal consistency this plugin writes. */
export function validateSnapshot(raw) {
  record(raw, 'snapshot');
  check(raw.format === SNAPSHOT_FORMAT, `format must be ${SNAPSHOT_FORMAT}`);
  check(raw.schema_version === SNAPSHOT_VERSION, `schema_version must be ${SNAPSHOT_VERSION}`);
  check(typeof raw.run_id === 'string' && RUN_ID_PATTERN.test(raw.run_id), 'run_id is invalid');
  check(typeof raw.created_at === 'string', 'created_at must be an ISO UTC timestamp');
  let resolvedCreatedAt;
  try {
    resolvedCreatedAt = new Date(raw.created_at).toISOString();
  } catch {
    bad('created_at must be an ISO UTC timestamp');
  }
  check(resolvedCreatedAt === raw.created_at, 'created_at must be an ISO UTC timestamp');

  record(raw.engine, 'engine');
  check(raw.engine.name === PACKAGE_NAME, `engine.name must be ${PACKAGE_NAME}`);
  nonEmptyText(raw.engine.version, 'engine.version', 80);

  const inputs = record(raw.inputs, 'inputs');
  const dateWindowDays = integer(inputs.date_window_days, 'inputs.date_window_days', 0);
  const decimalPlaces = integer(inputs.decimal_places, 'inputs.decimal_places', 0);
  check(dateWindowDays <= 366, 'inputs.date_window_days exceeds 366');
  check(decimalPlaces <= 6, 'inputs.decimal_places exceeds 6');
  nonEmptyText(inputs.currency_assumption, 'inputs.currency_assumption', 500);

  check(Array.isArray(raw.bank), 'bank must be an array');
  check(Array.isArray(raw.ledger), 'ledger must be an array');
  check(Array.isArray(raw.matches), 'matches must be an array');
  check(Array.isArray(raw.unmatched), 'unmatched must be an array');
  check(raw.bank.length > 0 && raw.ledger.length > 0, 'bank and ledger must each contain at least one row');
  check(raw.bank.length <= 50_000 && raw.ledger.length <= 50_000, 'snapshot contains too many statement rows');

  const bank = raw.bank.map((row, index) => validateStatementRow(row, 'BANK', decimalPlaces, `bank[${index}]`));
  const ledger = raw.ledger.map((row, index) => validateStatementRow(row, 'LEDGER', decimalPlaces, `ledger[${index}]`));
  const matches = raw.matches.map((match, index) => validateMatch(match, decimalPlaces, `matches[${index}]`));
  const unmatched = raw.unmatched.map((item, index) => validateUnmatchedItem(item, decimalPlaces, `unmatched[${index}]`));

  validateInputSource(inputs.bank, 'inputs.bank', bank.length, decimalPlaces);
  validateInputSource(inputs.ledger, 'inputs.ledger', ledger.length, decimalPlaces);

  const counts = record(raw.counts, 'counts');
  for (const key of [
    'bank_rows', 'ledger_rows', 'matched_pairs', 'bank_unmatched', 'ledger_unmatched', 'unmatched_total',
  ]) integer(counts[key], `counts.${key}`, 0);
  const bankUnmatchedCount = bank.filter(row => row.status === 'UNMATCHED').length;
  const ledgerUnmatchedCount = ledger.filter(row => row.status === 'UNMATCHED').length;
  check(counts.bank_rows === bank.length, 'counts.bank_rows does not match bank rows');
  check(counts.ledger_rows === ledger.length, 'counts.ledger_rows does not match ledger rows');
  check(counts.matched_pairs === matches.length, 'counts.matched_pairs does not match matches');
  check(counts.bank_unmatched === bankUnmatchedCount, 'counts.bank_unmatched does not match bank rows');
  check(counts.ledger_unmatched === ledgerUnmatchedCount, 'counts.ledger_unmatched does not match ledger rows');
  check(counts.unmatched_total === unmatched.length, 'counts.unmatched_total does not match unmatched items');
  check(unmatched.length === bankUnmatchedCount + ledgerUnmatchedCount, 'unmatched list does not match row statuses');

  const bankById = new Map();
  for (const row of bank) {
    check(!bankById.has(row.id), `duplicate bank id ${row.id}`);
    bankById.set(row.id, row);
  }
  const ledgerById = new Map();
  for (const row of ledger) {
    check(!ledgerById.has(row.id), `duplicate ledger id ${row.id}`);
    ledgerById.set(row.id, row);
  }
  const matchById = new Map();
  for (const match of matches) {
    check(!matchById.has(match.match_id), `duplicate match id ${match.match_id}`);
    matchById.set(match.match_id, match);
    const bankRow = bankById.get(match.bank_id);
    const ledgerRow = ledgerById.get(match.ledger_id);
    check(bankRow !== undefined, `${match.match_id} refers to an unknown bank id`);
    check(ledgerRow !== undefined, `${match.match_id} refers to an unknown ledger id`);
    check(bankRow.status === 'MATCHED' && bankRow.match_id === match.match_id
      && bankRow.counterpart_id === match.ledger_id, `${match.match_id} does not agree with its bank row`);
    check(ledgerRow.status === 'MATCHED' && ledgerRow.match_id === match.match_id
      && ledgerRow.counterpart_id === match.bank_id, `${match.match_id} does not agree with its ledger row`);
    check(bankRow.amount === match.amount && ledgerRow.amount === match.amount,
      `${match.match_id} amount does not agree with its rows`);
    check(bankRow.date === match.bank_date && ledgerRow.date === match.ledger_date,
      `${match.match_id} date does not agree with its rows`);
    check(ledgerRow.date_day - bankRow.date_day === match.day_difference,
      `${match.match_id} day_difference is inconsistent`);
    check(bankRow.day_difference === match.day_difference && ledgerRow.day_difference === match.day_difference,
      `${match.match_id} row day_difference is inconsistent`);
  }
  for (const row of bank) {
    if (row.status !== 'MATCHED') continue;
    const match = matchById.get(row.match_id);
    check(match !== undefined && match.bank_id === row.id && match.ledger_id === row.counterpart_id,
      `${row.id} refers to an unknown or inconsistent match`);
  }
  for (const row of ledger) {
    if (row.status !== 'MATCHED') continue;
    const match = matchById.get(row.match_id);
    check(match !== undefined && match.ledger_id === row.id && match.bank_id === row.counterpart_id,
      `${row.id} refers to an unknown or inconsistent match`);
  }

  const expectedUnmatched = new Map();
  for (const row of bank) {
    if (row.status === 'UNMATCHED') {
      expectedUnmatched.set(row.id, {
        item_id: row.id, side: 'BANK', source_line: row.source_line, date: row.date,
        date_day: row.date_day, amount: row.amount, reference: row.reference,
        description: row.description, rule: UNMATCHED_RULE,
      });
    }
  }
  for (const row of ledger) {
    if (row.status === 'UNMATCHED') {
      expectedUnmatched.set(row.id, {
        item_id: row.id, side: 'LEDGER', source_line: row.source_line, date: row.date,
        date_day: row.date_day, amount: row.amount, reference: row.reference,
        description: row.description, rule: UNMATCHED_RULE,
      });
    }
  }
  check(unmatched.length === expectedUnmatched.size, 'unmatched list has the wrong number of items');
  const seenUnmatched = new Set();
  for (const item of unmatched) {
    check(!seenUnmatched.has(item.item_id), `duplicate unmatched id ${item.item_id}`);
    seenUnmatched.add(item.item_id);
    const expected = expectedUnmatched.get(item.item_id);
    check(expected !== undefined, `${item.item_id} is not an unmatched row`);
    for (const key of ['side', 'source_line', 'date', 'date_day', 'amount', 'reference', 'description', 'rule']) {
      check(item[key] === expected[key], `${item.item_id}.${key} does not agree with its row`);
    }
  }

  const amounts = record(raw.amounts, 'amounts');
  check(amounts.scale === decimalPlaces, 'amounts.scale does not match inputs.decimal_places');
  for (const key of [
    'matched_net', 'matched_gross_absolute', 'bank_unmatched_net', 'ledger_unmatched_net',
  ]) canonicalAmount(amounts[key], decimalPlaces, `amounts.${key}`);

  const proof = record(raw.closing_proof, 'closing_proof');
  check(['ZERO_DIFFERENCE_UNDER_ASSUMPTIONS', 'DIFFERENCE_DETECTED', 'UNAVAILABLE'].includes(proof.status),
    'closing_proof.status is invalid');
  text(proof.basis, 'closing_proof.basis', 2_000);
  for (const key of [
    'bank_closing_balance', 'bank_adjusted_balance', 'ledger_closing_balance', 'ledger_adjusted_balance', 'difference',
  ]) canonicalAmount(proof[key], decimalPlaces, `closing_proof.${key}`, true);
  for (const key of ['bank_unmatched_net', 'ledger_unmatched_net']) {
    canonicalAmount(proof[key], decimalPlaces, `closing_proof.${key}`);
  }
  check(proof.same_currency_and_scale_assumed === true && proof.equal_opening_balances_assumed === true,
    'closing_proof assumptions must be declared true');
  if (proof.status === 'UNAVAILABLE') {
    check(proof.bank_adjusted_balance === null && proof.ledger_adjusted_balance === null && proof.difference === null,
      'unavailable closing proof must not carry adjusted balances or a difference');
  } else {
    check(proof.bank_adjusted_balance !== null && proof.ledger_adjusted_balance !== null && proof.difference !== null,
      'available closing proof must carry adjusted balances and a difference');
  }

  const quality = record(raw.quality, 'quality');
  check(Array.isArray(quality.issues), 'quality.issues must be an array');
  integer(quality.issue_count, 'quality.issue_count', 0);
  integer(quality.balance_checks_performed, 'quality.balance_checks_performed', 0);
  integer(quality.balance_checks_failed, 'quality.balance_checks_failed', 0);
  check(quality.issue_count === quality.issues.length, 'quality.issue_count does not match its issues');
  for (const [index, issue] of quality.issues.entries()) {
    const label = `quality.issues[${index}]`;
    record(issue, label);
    check(issue.sheet === 'Bank' || issue.sheet === 'GL', `${label}.sheet must be Bank or GL`);
    integer(issue.source_line, `${label}.source_line`, 1);
    nonEmptyText(issue.code, `${label}.code`, 100);
    nonEmptyText(issue.message, `${label}.message`, 5_000);
  }
  check(text(raw.disclaimer, 'disclaimer', 10_000) === DISCLAIMER, 'disclaimer must match the plugin disclaimer');
  check(text(raw.review_notice, 'review_notice', 10_000) === REVIEW_NOTICE,
    'review_notice must match the plugin review notice');
  return raw;
}

/** Build the complete local snapshot from two loaded source reports. */
export function buildSnapshot({ bankReport, ledgerReport, options, runId, createdAt }) {
  const body = reconcileStatements(bankReport.rows, ledgerReport.rows, options);
  const source = report => ({
    file_name: report.fileName,
    sha256: report.sha256,
    bytes: report.bytes,
    data_rows: report.rows.length,
    delimiter: report.delimiter ?? null,
    ...(report.format === undefined ? {} : {
      input_format: report.format,
      sheet_name: report.sheetName ?? null,
      header_row: report.headerRow,
      header: report.header,
      mapping: report.mapping,
    }),
  });
  const snapshot = {
    format: SNAPSHOT_FORMAT,
    schema_version: SNAPSHOT_VERSION,
    engine: { name: PACKAGE_NAME, version: ENGINE_VERSION },
    run_id: runId,
    created_at: createdAt,
    inputs: {
      bank: source(bankReport),
      ledger: source(ledgerReport),
      date_window_days: options.dateWindowDays,
      decimal_places: options.decimalPlaces,
      currency_assumption: 'Same currency and decimal places on both sides are assumed; no currency conversion is performed.',
    },
    ...body,
  };
  return validateSnapshot(snapshot);
}
