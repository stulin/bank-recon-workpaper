import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

import { DISCLAIMER } from '../src/constants.js';
import { parseCsvRecords, parseStatementCsv } from '../src/csv.js';
import { dayToIso, parseDateToDay } from '../src/dates.js';
import { formatMinor, parseAmountToMinor } from '../src/decimal.js';
import { InputError } from '../src/errors.js';
import { buildItemExplanation, reconcileStatements } from '../src/reconcile.js';
import {
  explainUnmatchedFromArgs,
  exportWorkpaperFromArgs,
  runReconciliation,
} from '../src/service.js';
import { loadStatement } from '../src/csv.js';
import { buildSnapshot, validateSnapshot } from '../src/workpaper.js';
import { buildXlsx } from '../src/xlsx.js';
import { apply as applyBankReconPlugin, inject as bankReconInject } from '../index.js';
import { normalizeMapping } from '../src/columns.js';
import { inspectTableFile, loadStatementFile } from '../src/import.js';
import { startLocalUiServer } from '../src/local-ui-server.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BANK_FILE = path.join(ROOT, 'examples', 'bank-statement.csv');
const LEDGER_FILE = path.join(ROOT, 'examples', 'general-ledger.csv');
const BANK_XLSX = path.join(ROOT, 'examples', 'bank-statement.xlsx');
const LEDGER_XLSX = path.join(ROOT, 'examples', 'general-ledger.xlsx');
const FIXED_RUN_ID = 'BR-20261229T090000Z-ABCDEF12';
const FIXED_CREATED_AT = '2026-12-29T09:00:00.000Z';

function expectInputError(code) {
  return error => {
    assert.ok(error instanceof InputError, `expected InputError, received ${error}`);
    assert.equal(error.code, code);
    return true;
  };
}

async function pathExists(target) {
  try {
    await fs.lstat(target);
    return true;
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw error;
  }
}

/** Minimal ZIP reader for verifying this package's writer in tests. */
function readZip(buffer) {
  let endOffset = -1;
  for (let offset = buffer.length - 22; offset >= Math.max(0, buffer.length - 65_557); offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) {
      endOffset = offset;
      break;
    }
  }
  assert.notEqual(endOffset, -1, 'EOCD record must exist');
  const count = buffer.readUInt16LE(endOffset + 10);
  let cursor = buffer.readUInt32LE(endOffset + 16);
  const entries = new Map();
  for (let index = 0; index < count; index += 1) {
    assert.equal(buffer.readUInt32LE(cursor), 0x02014b50, 'central directory signature');
    const method = buffer.readUInt16LE(cursor + 10);
    const checksum = buffer.readUInt32LE(cursor + 16);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const originalSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');
    assert.equal(buffer.readUInt32LE(localOffset), 0x04034b50, 'local header signature');
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const payloadStart = localOffset + 30 + localNameLength + localExtraLength;
    const payload = buffer.subarray(payloadStart, payloadStart + compressedSize);
    const data = method === 0 ? payload : method === 8 ? inflateRawSync(payload) : null;
    assert.ok(data !== null, `unsupported ZIP compression method ${method}`);
    assert.equal(data.length, originalSize);
    assert.equal(crc32(data), checksum);
    entries.set(name, data);
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function crc32(buffer) {
  let value = 0xffffffff;
  for (const byte of buffer) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit += 1) value = (value & 1) !== 0 ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1);
  }
  return (value ^ 0xffffffff) >>> 0;
}

test('decimal parsing is fixed-point, strict, and deterministic', () => {
  assert.equal(parseAmountToMinor('1,234.50', 2, 'test'), 123450n);
  assert.equal(parseAmountToMinor('(0.01)', 2, 'test'), -1n);
  assert.equal(parseAmountToMinor('CNY 10.00', 2, 'test'), 1000n);
  assert.equal(parseAmountToMinor('￥-1,000.5', 2, 'test'), -100050n);
  assert.equal(parseAmountToMinor('123456789012345678.90', 2, 'test'), 12345678901234567890n);
  assert.equal(parseAmountToMinor('1.2300', 2, 'test'), 123n);
  assert.equal(formatMinor(123450n, 2), '1234.50');
  assert.equal(formatMinor(-1n, 2), '-0.01');
  assert.equal(formatMinor(0n, 0), '0');
  assert.throws(() => parseAmountToMinor('0.001', 2, 'test'), expectInputError('DECIMAL_PRECISION'));
  assert.throws(() => parseAmountToMinor('1,23.00', 2, 'test'), expectInputError('INVALID_AMOUNT'));
  assert.throws(() => parseAmountToMinor('abc', 2, 'test'), expectInputError('INVALID_AMOUNT'));
  assert.throws(() => parseAmountToMinor('12', 7, 'test'), expectInputError('INVALID_DECIMAL_PLACES'));
});

test('dates are validated as real UTC calendar days', () => {
  assert.equal(dayToIso(parseDateToDay('2026-03-01', 'test')), '2026-03-01');
  assert.equal(dayToIso(parseDateToDay('2026/3/1 10:20:00', 'test')), '2026-03-01');
  assert.equal(dayToIso(parseDateToDay('20260301', 'test')), '2026-03-01');
  assert.equal(dayToIso(parseDateToDay('2026年3月1日', 'test')), '2026-03-01');
  assert.throws(() => parseDateToDay('2026-02-30', 'test'), expectInputError('INVALID_DATE'));
  assert.throws(() => parseDateToDay('03/01/2026', 'test'), expectInputError('INVALID_DATE'));
});

test('CSV parser handles quotes, escaped quotes, CRLF, and physical line numbers', () => {
  const parsed = parseCsvRecords('name,note\r\n"Alpha, Inc.","line 1\r\nline 2 ""quoted"""\r\n\r\nBeta,ok\r\n');
  assert.equal(parsed.delimiter, ',');
  assert.equal(parsed.records.length, 3);
  assert.deepEqual(parsed.records[0].cells, ['name', 'note']);
  assert.equal(parsed.records[1].cells[0], 'Alpha, Inc.');
  assert.equal(parsed.records[1].cells[1], 'line 1\r\nline 2 "quoted"');
  assert.equal(parsed.records[2].line, 5);
  assert.throws(() => parseCsvRecords('a,b\n"unclosed'), expectInputError('INVALID_CSV'));
  assert.throws(() => parseCsvRecords('a,b\nab"cd,e'), expectInputError('INVALID_CSV'));
});

test('Chinese/English headers and signed amount parsing produce normalized rows', () => {
  const parsed = parseStatementCsv(
    '日期,交易金额（元）,余额,流水号,摘要\n2026-03-01,"1,000.00","11,000.00",B-1,"回款,含逗号"\n',
    2,
  );
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].date_day, parseDateToDay('2026-03-01', 'test'));
  assert.equal(parsed.rows[0].amount_minor, 100000n);
  assert.equal(parsed.rows[0].balance_minor, 1100000n);
  assert.equal(parsed.rows[0].reference, 'B-1');
  assert.equal(parsed.rows[0].description, '回款,含逗号');
  assert.throws(() => parseStatementCsv('date,memo\n2026-01-01,x\n', 2), expectInputError('MISSING_COLUMN'));
  assert.throws(
    () => parseStatementCsv('date,amount,memo,description\n2026-01-01,1.00,a,b\n', 2),
    expectInputError('AMBIGUOUS_COLUMN'),
  );
});

test('UTF-8 decoding falls back to GB18030 only when UTF-8 is invalid', async () => {
  const report = await loadStatement(
    path.join(ROOT, 'test', 'fixtures', 'gbk-bank.csv'),
    { decimalPlaces: 2 },
  );
  assert.equal(report.rows.length, 1);
  assert.equal(report.rows[0].reference, 'GBK-1');
  assert.equal(report.rows[0].description, '中文编码测试');
  assert.equal(report.rows[0].amount_minor, 10000n);
});

test('sample reconciliation matches exact signed amounts and exposes timing evidence', async () => {
  const options = { dateWindowDays: 3, decimalPlaces: 2 };
  const bankReport = await loadStatement(BANK_FILE, { decimalPlaces: 2 });
  const ledgerReport = await loadStatement(LEDGER_FILE, { decimalPlaces: 2 });
  const snapshot = buildSnapshot({
    bankReport, ledgerReport, options, runId: FIXED_RUN_ID, createdAt: FIXED_CREATED_AT,
  });
  validateSnapshot(snapshot);
  assert.deepEqual(snapshot.counts, {
    bank_rows: 5,
    ledger_rows: 6,
    matched_pairs: 3,
    bank_unmatched: 2,
    ledger_unmatched: 3,
    unmatched_total: 5,
  });
  assert.deepEqual(snapshot.matches.map(match => [match.bank_id, match.ledger_id, match.day_difference]), [
    ['B000001', 'G000001', 0],
    ['B000002', 'G000002', 0],
    ['B000004', 'G000003', 2],
  ]);
  assert.deepEqual(snapshot.unmatched.map(item => item.item_id), [
    'B000003', 'B000005', 'G000004', 'G000005', 'G000006',
  ]);
  assert.equal(snapshot.quality.issue_count, 0);
  assert.equal(snapshot.quality.balance_checks_performed, 9);
  assert.equal(snapshot.closing_proof.status, 'ZERO_DIFFERENCE_UNDER_ASSUMPTIONS');
  assert.equal(snapshot.closing_proof.bank_adjusted_balance, '11049.50');
  assert.equal(snapshot.closing_proof.ledger_adjusted_balance, '11049.50');
  assert.equal(snapshot.closing_proof.difference, '0.00');
  assert.equal(snapshot.schema_version, 2);
  assert.equal(snapshot.balance_reconciliation.status, 'BALANCED');
  assert.equal(snapshot.balance_reconciliation.difference, '0.00');
  assert.equal(snapshot.balance_reconciliation.roll_forward.bank.status, 'UNAVAILABLE');
  assert.equal(snapshot.amounts.matched_net, '1049.50');
  assert.equal(snapshot.unmatched.find(item => item.item_id === 'B000005').amount, '-80.00');

  const timing = buildItemExplanation(snapshot, 'B000005');
  assert.equal(timing.matching_context.nearest_opposite_unmatched_same_amount.day_distance, 4);
  assert.equal(timing.candidate_causes[0].rule_id, 'TIMING_WINDOW_CANDIDATE');
  const fee = buildItemExplanation(snapshot, 'B000003');
  assert.ok(fee.candidate_causes.some(candidate => candidate.rule_id === 'BANK_FEE_OR_INTEREST_KEYWORD'));
  const transit = buildItemExplanation(snapshot, 'G000006');
  assert.ok(transit.candidate_causes.some(candidate => candidate.rule_id === 'TIMING_KEYWORD'));
  assert.ok(transit.candidate_causes.some(candidate => candidate.rule_id === 'NO_UNMATCHED_SAME_AMOUNT_ON_OTHER_SIDE'));
  assert.equal(transit.requires_human_review, true);
  assert.equal(transit.disclaimer, DISCLAIMER);
});

test('matching never crosses signs and respects window boundaries', () => {
  const make = (prefix, rows) => rows.map(([date, amount], index) => ({
    source_line: index + 2,
    date_day: date,
    amount_minor: amount,
    balance_minor: null,
    reference: '',
    description: '',
    id: `${prefix}${String(index + 1).padStart(6, '0')}`,
  }));
  const bankRows = make('B', [[0, 100n], [10, 100n], [20, -50n], [30, 77n]]);
  const ledgerRows = make('G', [[5, 100n], [6, 100n], [24, -50n], [30, 77n], [30, -77n]]);
  const result = reconcileStatements(bankRows, ledgerRows, { dateWindowDays: 5, decimalPlaces: 2 });
  assert.deepEqual(result.matches.map(match => [match.bank_id, match.ledger_id]), [
    ['B000001', 'G000001'],
    ['B000002', 'G000002'],
    ['B000003', 'G000003'],
    ['B000004', 'G000004'],
  ]);
  assert.equal(result.unmatched.length, 1);
  assert.equal(result.unmatched[0].item_id, 'G000005');
  assert.equal(result.quality.balance_checks_performed, 0);
  assert.equal(result.closing_proof.status, 'UNAVAILABLE');
  assert.equal(result.balance_reconciliation.status, 'UNAVAILABLE');
  assert.equal(result.balance_reconciliation.difference, null);
  assert.equal(result.balance_reconciliation.roll_forward.bank.status, 'UNAVAILABLE');
});

test('running-balance gaps are reported without changing deterministic matches', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bank-recon-quality-'));
  const bank = path.join(directory, 'bank.csv');
  const ledger = path.join(directory, 'ledger.csv');
  await fs.writeFile(bank, 'date,amount,balance\n2026-01-01,10.00,100.00\n2026-01-02,-3.00,99.00\n', 'utf8');
  await fs.writeFile(ledger, 'date,amount,balance\n2026-01-01,10.00,100.00\n2026-01-02,-3.00,97.00\n', 'utf8');
  const bankReport = await loadStatement(bank, { decimalPlaces: 2 });
  const ledgerReport = await loadStatement(ledger, { decimalPlaces: 2 });
  const snapshot = buildSnapshot({
    bankReport,
    ledgerReport,
    options: { dateWindowDays: 0, decimalPlaces: 2 },
    runId: FIXED_RUN_ID,
    createdAt: FIXED_CREATED_AT,
  });
  assert.equal(snapshot.quality.issue_count, 1);
  assert.equal(snapshot.quality.issues[0].sheet, 'Bank');
  assert.equal(snapshot.quality.issues[0].code, 'BALANCE_CONTINUITY');
  assert.match(snapshot.quality.issues[0].message, /97\.00.*99\.00/u);
  assert.equal(snapshot.counts.matched_pairs, 2);
});

test('standard bank reconciliation and opening roll-forward use fixed-point arithmetic', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bank-recon-standard-'));
  const workpaper = path.join(directory, 'standard.xlsx');
  try {
    const result = await runReconciliation({
      bank_file: BANK_FILE,
      ledger_file: LEDGER_FILE,
      output_file: workpaper,
      account_label: '  示例公司基本户  ',
      period_start: '2026/03/01',
      period_end: '2026-03-31',
      currency: 'cny',
      bank_opening_balance: '10000',
      ledger_opening_balance: '10000.00',
    });
    const balance = result.balance_reconciliation;
    assert.equal(balance.status, 'BALANCED');
    assert.equal(balance.bank_statement_closing_balance, '10954.50');
    assert.equal(balance.add_book_receipts_not_bank, '500.00');
    assert.equal(balance.less_book_payments_not_bank, '130.00');
    assert.equal(balance.adjusted_bank_balance, '11324.50');
    assert.equal(balance.book_closing_balance, '11419.50');
    assert.equal(balance.add_bank_receipts_not_book, '0.00');
    assert.equal(balance.less_bank_payments_not_book, '95.00');
    assert.equal(balance.adjusted_book_balance, '11324.50');
    assert.equal(balance.difference, '0.00');
    assert.equal(balance.movements.bank_movement, '954.50');
    assert.equal(balance.movements.book_movement, '1419.50');
    assert.deepEqual(balance.roll_forward.bank, {
      opening_balance: '10000.00',
      movement: '954.50',
      computed_closing_balance: '10954.50',
      reported_closing_balance: '10954.50',
      difference: '0.00',
      status: 'TIES',
    });
    assert.deepEqual(balance.roll_forward.book, {
      opening_balance: '10000.00',
      movement: '1419.50',
      computed_closing_balance: '11419.50',
      reported_closing_balance: '11419.50',
      difference: '0.00',
      status: 'TIES',
    });
    assert.equal(result.inputs.account_label, '示例公司基本户');
    assert.equal(result.inputs.period_start, '2026-03-01');
    assert.equal(result.inputs.period_end, '2026-03-31');
    assert.equal(result.inputs.currency, 'CNY');
    assert.equal(result.inputs.bank_opening_balance, '10000.00');
    assert.equal(result.closing_proof.bank_adjusted_balance, '11049.50');

    const snapshot = JSON.parse(await fs.readFile(result.snapshot_file, 'utf8'));
    assert.equal(snapshot.schema_version, 2);
    validateSnapshot(snapshot);
    const entries = readZip(await fs.readFile(workpaper));
    const workbook = entries.get('xl/workbook.xml').toString('utf8');
    assert.ok(workbook.includes('name="Balance Reconciliation"'));
    const sheet1 = entries.get('xl/worksheets/sheet1.xml').toString('utf8');
    assert.ok(sheet1.includes('Standard bank reconciliation statement'));
    assert.ok(sheet1.includes('11324.50'));
    const sheet2 = entries.get('xl/worksheets/sheet2.xml').toString('utf8');
    assert.ok(sheet2.includes('Standard bank reconciliation statement'));
    assert.ok(sheet2.includes('11324.50'));
    assert.ok(sheet2.includes('Book (general ledger)'));
    assert.ok(sheet2.includes('示例公司基本户'));
    assert.ok(sheet2.includes('Ties'));
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('missing opening balances stay unavailable and mismatched openings are flagged without changing the statement', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bank-recon-opening-'));
  try {
    const first = await runReconciliation({
      bank_file: BANK_FILE,
      ledger_file: LEDGER_FILE,
      output_file: path.join(directory, 'missing-opening.xlsx'),
    });
    assert.equal(first.inputs.bank_opening_balance, null);
    assert.equal(first.inputs.ledger_opening_balance, null);
    assert.equal(first.balance_reconciliation.status, 'BALANCED');
    assert.equal(first.balance_reconciliation.difference, '0.00');
    assert.equal(first.quality.issue_count, 0);
    for (const side of ['bank', 'book']) {
      const entry = first.balance_reconciliation.roll_forward[side];
      assert.equal(entry.opening_balance, null);
      assert.equal(entry.computed_closing_balance, null);
      assert.equal(entry.difference, null);
      assert.equal(entry.status, 'UNAVAILABLE');
    }

    const second = await runReconciliation({
      bank_file: BANK_FILE,
      ledger_file: LEDGER_FILE,
      output_file: path.join(directory, 'mismatch.xlsx'),
      bank_opening_balance: '10001.00',
    });
    assert.equal(second.balance_reconciliation.status, 'BALANCED');
    assert.equal(second.balance_reconciliation.difference, '0.00');
    assert.equal(second.balance_reconciliation.roll_forward.bank.status, 'MISMATCH');
    assert.equal(second.balance_reconciliation.roll_forward.bank.computed_closing_balance, '10955.50');
    assert.equal(second.balance_reconciliation.roll_forward.bank.difference, '1.00');
    assert.equal(second.balance_reconciliation.roll_forward.book.status, 'UNAVAILABLE');
    assert.equal(second.quality.issue_count, 1);
    assert.equal(second.quality.preview[0].code, 'OPENING_BALANCE_MISMATCH');
    assert.equal(second.quality.preview[0].sheet, 'Bank');
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('a missing closing balance makes the standard statement unavailable without inventing zero', async () => {
  const bankReport = await loadStatement(BANK_FILE, { decimalPlaces: 2 });
  const ledgerReport = await loadStatement(LEDGER_FILE, { decimalPlaces: 2 });
  bankReport.rows[bankReport.rows.length - 1].balance_minor = null;
  const snapshot = buildSnapshot({
    bankReport,
    ledgerReport,
    options: { dateWindowDays: 3, decimalPlaces: 2 },
    runId: FIXED_RUN_ID,
    createdAt: FIXED_CREATED_AT,
  });
  const balance = snapshot.balance_reconciliation;
  assert.equal(balance.status, 'UNAVAILABLE');
  assert.equal(balance.bank_statement_closing_balance, null);
  assert.equal(balance.adjusted_bank_balance, null);
  assert.equal(balance.book_closing_balance, '11419.50');
  assert.equal(balance.adjusted_book_balance, '11324.50');
  assert.equal(balance.difference, null);
  assert.equal(balance.roll_forward.bank.status, 'UNAVAILABLE');
  assert.equal(balance.roll_forward.book.status, 'UNAVAILABLE');
});

test('standard reconciliation arguments are validated before any output is written', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bank-recon-context-invalid-'));
  const output = path.join(directory, 'should-not-exist.xlsx');
  const snapshotFile = path.join(directory, 'should-not-exist.workpaper.json');
  const base = { bank_file: BANK_FILE, ledger_file: LEDGER_FILE, output_file: output };
  try {
    await assert.rejects(runReconciliation({ ...base, period_start: '2026-03-01' }), expectInputError('INVALID_ARGS'));
    await assert.rejects(
      runReconciliation({ ...base, period_start: '2026-03-31', period_end: '2026-03-01' }),
      expectInputError('INVALID_ARGS'),
    );
    await assert.rejects(
      runReconciliation({ ...base, period_start: '2026-02-30', period_end: '2026-03-31' }),
      expectInputError('INVALID_DATE'),
    );
    await assert.rejects(runReconciliation({ ...base, currency: 'cnyy' }), expectInputError('INVALID_CURRENCY'));
    await assert.rejects(
      runReconciliation({ ...base, bank_opening_balance: '10000.001' }),
      expectInputError('DECIMAL_PRECISION'),
    );
    await assert.rejects(
      runReconciliation({ ...base, account_label: '   ' }),
      expectInputError('INVALID_ARGS'),
    );
    assert.equal(await pathExists(output), false);
    assert.equal(await pathExists(snapshotFile), false);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('legacy v1 snapshots remain explainable and exportable without standard reconciliation data', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bank-recon-legacy-'));
  try {
    const bankReport = await loadStatement(BANK_FILE, { decimalPlaces: 2 });
    const ledgerReport = await loadStatement(LEDGER_FILE, { decimalPlaces: 2 });
    const snapshot = buildSnapshot({
      bankReport,
      ledgerReport,
      options: { dateWindowDays: 3, decimalPlaces: 2 },
      runId: FIXED_RUN_ID,
      createdAt: FIXED_CREATED_AT,
    });
    const legacy = structuredClone(snapshot);
    legacy.schema_version = 1;
    delete legacy.balance_reconciliation;
    for (const key of [
      'account_label', 'period_start', 'period_end', 'currency',
      'bank_opening_balance', 'ledger_opening_balance',
    ]) delete legacy.inputs[key];
    validateSnapshot(legacy);

    const explanation = buildItemExplanation(legacy, 'B000003');
    assert.equal(explanation.requires_human_review, true);
    assert.ok(explanation.candidate_causes.some(candidate => candidate.rule_id === 'BANK_FEE_OR_INTEREST_KEYWORD'));

    const snapshotFile = path.join(directory, 'legacy.workpaper.json');
    const outputFile = path.join(directory, 'legacy-export.xlsx');
    await fs.writeFile(snapshotFile, JSON.stringify(legacy), 'utf8');
    const exported = await exportWorkpaperFromArgs({
      snapshot_file: snapshotFile,
      output_file: outputFile,
    });
    assert.equal(exported.run_id, FIXED_RUN_ID);
    assert.equal(await pathExists(outputFile), true);
    const entries = readZip(await fs.readFile(outputFile));
    const summaryXml = entries.get('xl/worksheets/sheet1.xml').toString('utf8');
    assert.ok(summaryXml.includes('snapshot schema 1'));
    const balanceXml = entries.get('xl/worksheets/sheet2.xml').toString('utf8');
    assert.ok(balanceXml.includes('legacy schema version 1'));

    const invalidLegacy = structuredClone(snapshot);
    invalidLegacy.schema_version = 1;
    assert.throws(() => validateSnapshot(invalidLegacy), expectInputError('INVALID_SNAPSHOT'));
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('data-quality hints cover duplicates, period scope, and one-sided direction without changing matching', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bank-recon-quality-hints-'));
  try {
    const bank = path.join(directory, 'bank.csv');
    const ledger = path.join(directory, 'ledger.csv');
    await fs.writeFile(bank,
      'date,amount,reference,description\n'
      + '2026-03-01,100.00,B1,duplicate\n'
      + '2026-03-01,100.00,B1,duplicate\n'
      + '2026-02-28,5.00,B2,prior\n', 'utf8');
    await fs.writeFile(ledger,
      'date,amount,reference,description\n'
      + '2026-03-01,100.00,G1,duplicate\n'
      + '2026-02-28,5.00,G2,prior\n', 'utf8');
    const bankReport = await loadStatementFile(bank, { side: 'bank', decimalPlaces: 2 });
    const ledgerReport = await loadStatementFile(ledger, { side: 'ledger', decimalPlaces: 2 });
    const snapshot = buildSnapshot({
      bankReport,
      ledgerReport,
      options: {
        dateWindowDays: 3,
        decimalPlaces: 2,
        periodStart: '2026-03-01',
        periodEnd: '2026-03-31',
      },
      runId: FIXED_RUN_ID,
      createdAt: FIXED_CREATED_AT,
    });
    const codes = snapshot.quality.issues.map(issue => [issue.sheet, issue.source_line, issue.code]);
    assert.deepEqual(codes.filter(entry => entry[2] === 'DUPLICATE_EXACT_ROW'), [
      ['Bank', 3, 'DUPLICATE_EXACT_ROW'],
    ]);
    assert.deepEqual(codes.filter(entry => entry[2] === 'DATE_OUTSIDE_PERIOD'), [
      ['Bank', 4, 'DATE_OUTSIDE_PERIOD'],
      ['GL', 3, 'DATE_OUTSIDE_PERIOD'],
    ]);
    assert.deepEqual(codes.filter(entry => entry[2] === 'SIGN_OR_DIRECTION_HINT'), [
      ['Bank', 2, 'SIGN_OR_DIRECTION_HINT'],
      ['GL', 2, 'SIGN_OR_DIRECTION_HINT'],
    ]);
    const duplicate = snapshot.quality.issues.find(issue => issue.code === 'DUPLICATE_EXACT_ROW');
    assert.match(duplicate.message, /genuine repeated transaction or an accidental duplicate/u);
    assert.match(duplicate.message, /No row was removed/u);
    const outside = snapshot.quality.issues.find(issue => issue.code === 'DATE_OUTSIDE_PERIOD');
    assert.match(outside.message, /still included in matching and balances/u);
    assert.equal(snapshot.quality.issue_count, 5);
    assert.equal(snapshot.quality.balance_checks_performed, 0);
    assert.equal(snapshot.counts.matched_pairs, 2);
    assert.equal(snapshot.counts.bank_rows, 3);
    assert.equal(snapshot.counts.ledger_rows, 2);
    assert.ok(snapshot.matches.some(match => match.bank_source_line === 4 && match.ledger_source_line === 3));
    validateSnapshot(snapshot);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('unmapped columns and total-like rows are surfaced without being used as transactions', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bank-recon-unmapped-'));
  try {
    const bank = path.join(directory, 'bank.csv');
    const ledger = path.join(directory, 'ledger.csv');
    await fs.writeFile(bank,
      '交易日期,金额,流水号,摘要,备注,其他\n'
      + '2026-03-01,100.00,B1,收款,手工备注,额外内容\n'
      + '2026-03-02,200.00,B2,收款,,\n'
      + '合计,,,合计行,,\n', 'utf8');
    await fs.writeFile(ledger,
      'date,amount,reference,description\n'
      + '2026-03-01,100.00,G1,收款\n'
      + '2026-03-02,-20.00,G2,付款\n', 'utf8');
    const mapping = {
      amount_mode: 'signed',
      columns: { date: 0, amount: 1, increase: null, decrease: null, balance: null, reference: 2, description: 3 },
    };
    const bankReport = await loadStatementFile(bank, { side: 'bank', decimalPlaces: 2, mapping });
    const ledgerReport = await loadStatementFile(ledger, { side: 'ledger', decimalPlaces: 2 });
    assert.deepEqual(bankReport.rows.map(row => row.source_line), [2, 3]);
    assert.equal(bankReport.importFindings.length, 3);
    assert.ok(bankReport.importFindings.every(finding => finding.code === 'UNMAPPED_NONEMPTY_ROWS'));
    const columnFindings = bankReport.importFindings.filter(finding => /is not mapped/u.test(finding.message));
    assert.equal(columnFindings.length, 2);
    assert.ok(columnFindings.some(finding => finding.message.includes('备注') && finding.message.includes('1 non-empty')));
    const totalFinding = bankReport.importFindings.find(finding => /Row 4 was not used/u.test(finding.message));
    assert.ok(totalFinding);
    assert.match(totalFinding.message, /total-like/u);
    assert.equal(totalFinding.source_line, 4);
    const snapshot = buildSnapshot({
      bankReport,
      ledgerReport,
      options: { dateWindowDays: 3, decimalPlaces: 2 },
      runId: FIXED_RUN_ID,
      createdAt: FIXED_CREATED_AT,
    });
    assert.equal(snapshot.counts.bank_rows, 2);
    assert.equal(snapshot.counts.matched_pairs, 1);
    assert.equal(snapshot.quality.issues.filter(issue => issue.code === 'UNMAPPED_NONEMPTY_ROWS').length, 3);
    assert.equal(snapshot.quality.balance_checks_performed, 0);
    assert.ok(snapshot.quality.issues.some(issue => issue.sheet === 'Bank' && issue.source_line === 4));
    validateSnapshot(snapshot);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('import errors identify missing dates, missing amounts, excess precision, and ambiguous direction', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bank-recon-quality-errors-'));
  const cases = [
    ['日期,金额\n2026-01-01,100.00\n,50.00\n', 'MISSING_DATE'],
    ['日期,金额\n2026-01-01,\n', 'MISSING_AMOUNT'],
    ['日期,收入,支出\n2026-01-01,,\n', 'MISSING_AMOUNT'],
    ['日期,金额\n2026-01-01,1.001\n', 'DECIMAL_PRECISION'],
    ['日期,收入,支出\n2026-01-01,-10,\n', 'INVALID_TWO_COLUMN_AMOUNT'],
    ['日期,收入,支出\n2026-01-01,10,5\n', 'AMBIGUOUS_AMOUNT_DIRECTION'],
  ];
  try {
    for (let index = 0; index < cases.length; index += 1) {
      const file = path.join(directory, `case-${index}.csv`);
      await fs.writeFile(file, cases[index][0], 'utf8');
      for (const side of ['bank', 'ledger']) {
        await assert.rejects(
          loadStatementFile(file, { side, decimalPlaces: 2 }),
          expectInputError(cases[index][1]),
        );
      }
    }
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('XLSX is a readable OPC ZIP with seven sheets and no formulas for CSV text', async () => {
  const options = { dateWindowDays: 3, decimalPlaces: 2 };
  const bankReport = await loadStatement(BANK_FILE, { decimalPlaces: 2 });
  const ledgerReport = await loadStatement(LEDGER_FILE, { decimalPlaces: 2 });
  ledgerReport.rows[0].description = '=HYPERLINK("http://example.invalid","click") <script>alert(1)</script>';
  const snapshot = buildSnapshot({
    bankReport, ledgerReport, options, runId: FIXED_RUN_ID, createdAt: FIXED_CREATED_AT,
  });
  const buffer = buildXlsx(snapshot);
  assert.equal(buffer.subarray(0, 2).toString('ascii'), 'PK');
  const entries = readZip(buffer);
  for (const required of [
    '[Content_Types].xml', '_rels/.rels', 'docProps/core.xml', 'docProps/app.xml',
    'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml',
    'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml', 'xl/worksheets/sheet3.xml',
    'xl/worksheets/sheet4.xml', 'xl/worksheets/sheet5.xml', 'xl/worksheets/sheet6.xml',
    'xl/worksheets/sheet7.xml',
  ]) assert.ok(entries.has(required), `missing ZIP part ${required}`);
  const bankXml = entries.get('xl/worksheets/sheet3.xml').toString('utf8');
  const ledgerXml = entries.get('xl/worksheets/sheet4.xml').toString('utf8');
  assert.ok(bankXml.includes('B000001'));
  assert.ok(ledgerXml.includes('=HYPERLINK(&quot;http://example.invalid&quot;,&quot;click&quot;)'));
  assert.ok(ledgerXml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!ledgerXml.includes('<f>'), 'CSV-derived strings must never be formulas');
  assert.ok(!ledgerXml.includes('<f '), 'CSV-derived strings must never be formulas');
  assert.ok(entries.get('xl/worksheets/sheet1.xml').toString('utf8').includes('Zero difference under stated assumptions'));
  const balanceXml = entries.get('xl/worksheets/sheet2.xml').toString('utf8');
  assert.ok(balanceXml.includes('Standard bank reconciliation statement'));
  assert.ok(balanceXml.includes('11,324.50') || balanceXml.includes('11324.50'));
  assert.ok(balanceXml.includes('Not provided'));
});

test('XLSX inspection reads multiple sheets, merged headers, dates, and side-aware two-column mappings', async () => {
  const bankInspected = await inspectTableFile(BANK_XLSX, { side: 'bank' });
  assert.equal(bankInspected.format, 'xlsx');
  assert.equal(bankInspected.delimiter, null);
  assert.equal(bankInspected.sheets.length, 2);
  const bankSheet = bankInspected.sheets.find(sheet => sheet.name === '银行流水');
  assert.ok(bankSheet, 'the bank worksheet should be detected');
  assert.equal(bankSheet.header_row, 3);
  assert.deepEqual(bankSheet.headers, ['交易日期', '摘要', '借方发生额', '贷方发生额', '余额', '流水号']);
  assert.deepEqual(bankSheet.suggestions[0], {
    amount_mode: 'two_column',
    columns: {
      date: 0,
      amount: null,
      increase: 3,
      decrease: 2,
      balance: 4,
      reference: 5,
      description: 1,
    },
  });
  const noteSheet = bankInspected.sheets.find(sheet => sheet.name === '说明');
  assert.ok(noteSheet);
  assert.equal(noteSheet.header_row, null);
  assert.deepEqual(noteSheet.suggestions, []);

  const ledgerInspected = await inspectTableFile(LEDGER_XLSX, { side: 'ledger' });
  const ledgerSheet = ledgerInspected.sheets.find(sheet => sheet.name === '总账');
  assert.ok(ledgerSheet);
  assert.equal(ledgerSheet.header_row, 3);
  assert.deepEqual(ledgerSheet.suggestions[0].columns, {
    date: 0,
    amount: null,
    increase: 2,
    decrease: 3,
    balance: 4,
    reference: 5,
    description: 1,
  });

  const bankLoaded = await loadStatementFile(BANK_XLSX, { side: 'bank', decimalPlaces: 2 });
  assert.equal(bankLoaded.sheetName, '银行流水');
  assert.equal(bankLoaded.headerRow, 3);
  assert.equal(bankLoaded.format, 'xlsx');
  assert.equal(bankLoaded.rows.length, 5);
  assert.deepEqual(bankLoaded.rows.map(row => row.source_line), [4, 5, 6, 7, 8]);
  assert.deepEqual(bankLoaded.rows.map(row => row.amount_minor), [100000n, -25050n, -1500n, 30000n, -8000n]);
  assert.deepEqual(bankLoaded.rows.map(row => row.balance_minor), [1100000n, 1074950n, 1073450n, 1103450n, 1095450n]);
  assert.equal(bankLoaded.rows[0].reference, 'TXN-B001');
  assert.equal(bankLoaded.rows[0].description, '客户甲回款');

  const ledgerLoaded = await loadStatementFile(LEDGER_XLSX, { side: 'ledger', decimalPlaces: 2 });
  assert.equal(ledgerLoaded.sheetName, '总账');
  assert.deepEqual(ledgerLoaded.rows.map(row => row.amount_minor), [100000n, -25050n, 30000n, -5000n, -8000n, 50000n]);
  assert.deepEqual(ledgerLoaded.rows.map(row => row.source_line), [4, 5, 6, 7, 8, 9]);
});

test('CSV header detection skips preamble rows and supports receipt/payment columns with explicit mapping', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bank-recon-import-csv-'));
  const bankCsv = path.join(directory, 'bank.csv');
  try {
    await fs.writeFile(bankCsv,
      '某银行交易明细\n导出时间：2026-03-31\n交易日期,收入,支出,余额,流水号,摘要\n'
      + '2026-03-01,1000,,11000,TXN-B001,客户回款\n'
      + '2026-03-02,,250.5,10749.5,TXN-B002,支付供应商\n', 'utf8');
    const inspected = await inspectTableFile(bankCsv, { side: 'bank' });
    assert.equal(inspected.format, 'csv');
    assert.equal(inspected.sheets[0].header_row, 3);
    assert.deepEqual(inspected.sheets[0].suggestions[0], {
      amount_mode: 'two_column',
      columns: {
        date: 0,
        amount: null,
        increase: 1,
        decrease: 2,
        balance: 3,
        reference: 4,
        description: 5,
      },
    });
    const loaded = await loadStatementFile(bankCsv, { side: 'bank', decimalPlaces: 2 });
    assert.deepEqual(loaded.rows.map(row => row.source_line), [4, 5]);
    assert.deepEqual(loaded.rows.map(row => row.amount_minor), [100000n, -25050n]);
    const explicit = await loadStatementFile(bankCsv, {
      side: 'bank',
      decimalPlaces: 2,
      mapping: {
        amount_mode: 'two_column',
        columns: { date: 0, amount: null, increase: 1, decrease: 2, balance: null, reference: null, description: null },
      },
    });
    assert.equal(explicit.rows[0].reference, '');
    assert.equal(explicit.rows[0].description, '');
    assert.equal(explicit.rows[0].balance_minor, null);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('import rejects ambiguous, negative, malformed and incomplete mappings without guessing', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bank-recon-import-errors-'));
  const cases = [
    ['日期,收入,支出\n2026-01-01,10,5\n', 'AMBIGUOUS_AMOUNT_DIRECTION'],
    ['日期,收入,支出\n2026-01-01,,\n', 'MISSING_AMOUNT'],
    ['日期,收入,支出\n2026-01-01,-10,\n', 'INVALID_TWO_COLUMN_AMOUNT'],
  ];
  try {
    for (let index = 0; index < cases.length; index += 1) {
      const file = path.join(directory, `case-${index}.csv`);
      await fs.writeFile(file, cases[index][0], 'utf8');
      await assert.rejects(
        loadStatementFile(file, { side: 'bank', decimalPlaces: 2 }),
        expectInputError(cases[index][1]),
      );
    }
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
  assert.deepEqual(normalizeMapping({
    amount_mode: 'two_column',
    columns: { date: 0, amount: null, increase: 2, decrease: 3, balance: 4, reference: 5, description: 1 },
  }, 6).columns, { date: 0, amount: null, increase: 2, decrease: 3, balance: 4, reference: 5, description: 1 });
  assert.throws(
    () => normalizeMapping({ amount_mode: 'signed', columns: { date: 0, amount: 1, increase: 2, decrease: null } }, 3),
    expectInputError('INVALID_MAPPING'),
  );
  assert.throws(
    () => normalizeMapping({ amount_mode: 'signed', columns: { date: 0, amount: 9 } }, 3),
    expectInputError('MAPPING_COLUMN_OUT_OF_RANGE'),
  );
  assert.throws(
    () => normalizeMapping({ amount_mode: 'signed', columns: { date: 0, amount: 0 } }, 3),
    expectInputError('DUPLICATE_MAPPING_COLUMN'),
  );
});

test('XLSX inputs reconcile end to end and record source mapping in the snapshot', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bank-recon-xlsx-e2e-'));
  const workpaper = path.join(directory, 'xlsx-workpaper.xlsx');
  try {
    const result = await runReconciliation({
      bank_file: BANK_XLSX,
      ledger_file: LEDGER_XLSX,
      output_file: workpaper,
    });
    assert.equal(result.counts.bank_rows, 5);
    assert.equal(result.counts.ledger_rows, 6);
    assert.equal(result.counts.matched_pairs, 3);
    assert.equal(result.counts.unmatched_total, 5);
    assert.equal(await pathExists(workpaper), true);
    assert.equal(await pathExists(result.snapshot_file), true);
    const snapshot = JSON.parse(await fs.readFile(result.snapshot_file, 'utf8'));
    assert.equal(snapshot.inputs.bank.input_format, 'xlsx');
    assert.equal(snapshot.inputs.bank.sheet_name, '银行流水');
    assert.equal(snapshot.inputs.bank.header_row, 3);
    assert.equal(snapshot.inputs.bank.delimiter, null);
    assert.equal(snapshot.inputs.bank.mapping.amount_mode, 'two_column');
    assert.equal(snapshot.inputs.ledger.mapping.columns.increase, 2);
    assert.equal(snapshot.inputs.ledger.mapping.columns.decrease, 3);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('end-to-end tools write new files, explain items, re-export deterministically, and refuse overwrite', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bank-recon-e2e-'));
  const workpaper = path.join(directory, 'workpaper.xlsx');
  const result = await runReconciliation({
    bank_file: BANK_FILE,
    ledger_file: LEDGER_FILE,
    output_file: workpaper,
  });
  assert.equal(result.workpaper_file, workpaper);
  assert.equal(path.basename(result.snapshot_file), 'workpaper.workpaper.json');
  assert.equal(result.counts.matched_pairs, 3);
  assert.equal(result.counts.unmatched_total, 5);
  assert.equal(result.unmatched_sample_ids.length, 5);
  assert.ok((await fs.stat(workpaper)).size > 1000);
  const serializedSummary = JSON.stringify(result);
  assert.ok(!serializedSummary.includes('账户管理费'));
  assert.ok(!serializedSummary.includes('客户甲回款'));
  assert.equal(result.boundary.network_calls, false);
  assert.equal(result.boundary.model_calls, false);
  assert.equal(result.boundary.requires_human_review, true);

  const explanation = await explainUnmatchedFromArgs({
    snapshot_file: result.snapshot_file,
    item_id: 'B000005',
    context: '财务同事说这可能是一笔在外地报销。',
  });
  assert.equal(explanation.candidate_causes[0].rule_id, 'TIMING_WINDOW_CANDIDATE');
  assert.equal(explanation.user_context.verified, false);
  assert.equal(explanation.user_context.used_for_matching_or_rule_selection, false);

  const second = path.join(directory, 'workpaper-reexport.xlsx');
  const exported = await exportWorkpaperFromArgs({
    snapshot_file: result.snapshot_file,
    output_file: second,
  });
  assert.equal(exported.run_id, result.run_id);
  assert.equal(exported.counts.matched_pairs, 3);
  assert.deepEqual(await fs.readFile(second), await fs.readFile(workpaper));

  await assert.rejects(
    runReconciliation({ bank_file: BANK_FILE, ledger_file: LEDGER_FILE, output_file: workpaper }),
    expectInputError('OUTPUT_EXISTS'),
  );
  await assert.rejects(
    exportWorkpaperFromArgs({ snapshot_file: result.snapshot_file, output_file: second }),
    expectInputError('OUTPUT_EXISTS'),
  );
  await assert.rejects(
    runReconciliation({ bank_file: BANK_FILE, ledger_file: BANK_FILE, output_file: path.join(directory, 'x.xlsx') }),
    expectInputError('SAME_INPUT_FILE'),
  );
  await assert.rejects(
    explainUnmatchedFromArgs({ snapshot_file: result.snapshot_file, item_id: 'B999999' }),
    expectInputError('ITEM_NOT_FOUND'),
  );
});

test('DSH read-only policy blocks reconciliation and export before creating files or directories', async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'bank-recon-read-only-'));
  const policy = { mode: 'read-only', workspaceRoot: workspace };
  const missingDirectory = path.join(workspace, 'must-not-exist', 'nested');
  const workpaper = path.join(missingDirectory, 'workpaper.xlsx');
  const exportTarget = path.join(workspace, 'export-must-not-exist', 'nested', 'reexport.xlsx');
  let backendCalls = 0;
  const forbiddenFileSystem = {
    async resolve() {
      backendCalls += 1;
      throw new Error('The write backend must not be reached under read-only policy.');
    },
    async writeBytes() {
      backendCalls += 1;
      throw new Error('The write backend must not be reached under read-only policy.');
    },
    async deleteFile() {
      backendCalls += 1;
      throw new Error('The delete backend must not be reached under read-only policy.');
    },
  };
  const writeContext = { policy, fileSystem: forbiddenFileSystem };
  try {
    await assert.rejects(
      runReconciliation({
        bank_file: BANK_FILE,
        ledger_file: LEDGER_FILE,
        output_file: workpaper,
      }, undefined, writeContext),
      expectInputError('FS_SANDBOX_DENIED'),
    );
    await assert.rejects(
      exportWorkpaperFromArgs({
        snapshot_file: path.join(ROOT, 'examples', 'reconciliation-workpaper.workpaper.json'),
        output_file: exportTarget,
      }, undefined, writeContext),
      expectInputError('FS_SANDBOX_DENIED'),
    );
    assert.equal(backendCalls, 0);
    assert.equal(await pathExists(path.dirname(workpaper)), false);
    assert.equal(await pathExists(workpaper), false);
    assert.equal(await pathExists(path.dirname(exportTarget)), false);
    assert.equal(await pathExists(exportTarget), false);
  } finally {
    await fs.rm(workspace, { recursive: true, force: true });
  }
});

test('workspace-write policy denies out-of-scope explicit and default outputs without side effects', async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'bank-recon-policy-workspace-'));
  const outsideBase = await fs.mkdtemp(path.join(ROOT, '.policy-outside-'));
  const outsideInput = await fs.mkdtemp(path.join(ROOT, '.policy-default-'));
  const policy = { mode: 'workspace-write', workspaceRoot: workspace };
  const outOfScopeWorkpaper = path.join(outsideBase, 'missing-parent', 'nested', 'workpaper.xlsx');
  try {
    await fs.copyFile(BANK_FILE, path.join(outsideInput, 'bank.csv'));
    await fs.copyFile(LEDGER_FILE, path.join(outsideInput, 'ledger.csv'));

    await assert.rejects(
      runReconciliation({
        bank_file: BANK_FILE,
        ledger_file: LEDGER_FILE,
        output_file: outOfScopeWorkpaper,
      }, undefined, { policy }),
      expectInputError('FS_SANDBOX_DENIED'),
    );
    assert.equal(await pathExists(path.dirname(outOfScopeWorkpaper)), false);
    assert.equal(await pathExists(outOfScopeWorkpaper), false);

    await assert.rejects(
      runReconciliation({
        bank_file: path.join(outsideInput, 'bank.csv'),
        ledger_file: path.join(outsideInput, 'ledger.csv'),
      }, undefined, { policy }),
      expectInputError('FS_SANDBOX_DENIED'),
    );
    assert.deepEqual((await fs.readdir(outsideInput)).sort(), ['bank.csv', 'ledger.csv']);
  } finally {
    await fs.rm(workspace, { recursive: true, force: true });
    await fs.rm(outsideBase, { recursive: true, force: true });
    await fs.rm(outsideInput, { recursive: true, force: true });
  }
});

test('workspace-write policy allows in-scope output, rechecks overwrite, and still denies read-only export', async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'bank-recon-policy-allowed-'));
  const workpaper = path.join(workspace, 'nested', 'subdir', 'workpaper.xlsx');
  const exportTarget = path.join(workspace, 'reexport', 'nested', 'workpaper.xlsx');
  const readOnlyExport = path.join(workspace, 'read-only-export', 'nested', 'workpaper.xlsx');
  const policy = { mode: 'workspace-write', workspaceRoot: workspace };
  try {
    const result = await runReconciliation({
      bank_file: BANK_FILE,
      ledger_file: LEDGER_FILE,
      output_file: workpaper,
    }, undefined, { policy });
    assert.equal(await pathExists(workpaper), true);
    assert.equal(await pathExists(result.snapshot_file), true);
    const originalWorkpaper = await fs.readFile(workpaper);

    await assert.rejects(
      runReconciliation({
        bank_file: BANK_FILE,
        ledger_file: LEDGER_FILE,
        output_file: workpaper,
      }, undefined, { policy }),
      expectInputError('OUTPUT_EXISTS'),
    );
    assert.deepEqual(await fs.readFile(workpaper), originalWorkpaper);

    await exportWorkpaperFromArgs({
      snapshot_file: result.snapshot_file,
      output_file: exportTarget,
    }, undefined, { policy });
    assert.equal(await pathExists(exportTarget), true);
    await assert.rejects(
      exportWorkpaperFromArgs({
        snapshot_file: result.snapshot_file,
        output_file: exportTarget,
      }, undefined, { policy }),
      expectInputError('OUTPUT_EXISTS'),
    );

    await assert.rejects(
      exportWorkpaperFromArgs({
        snapshot_file: result.snapshot_file,
        output_file: readOnlyExport,
      }, undefined, { policy: { mode: 'read-only', workspaceRoot: workspace } }),
      expectInputError('FS_SANDBOX_DENIED'),
    );
    assert.equal(await pathExists(path.dirname(readOnlyExport)), false);
  } finally {
    await fs.rm(workspace, { recursive: true, force: true });
  }
});

test('workspace-write passes the policy and createIfAbsent guard to the DSH filesystem backend', async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'bank-recon-policy-backend-'));
  const workpaper = path.join(workspace, 'workpaper.xlsx');
  const policy = { mode: 'workspace-write', workspaceRoot: workspace, additionalWritableRoots: [] };
  const writes = [];
  const fileSystem = {
    async resolve(target) {
      return { displayPath: target, targetKey: target };
    },
    async writeBytes(target, data, expected, signal, receivedPolicy) {
      writes.push({ target, expected, receivedPolicy });
      await fs.writeFile(target.displayPath, data, { flag: 'wx' });
      return { operation: 'create', version: 1 };
    },
    async deleteFile() {},
  };
  try {
    const result = await runReconciliation({
      bank_file: BANK_FILE,
      ledger_file: LEDGER_FILE,
      output_file: workpaper,
    }, undefined, { policy, fileSystem });
    assert.equal(writes.length, 2);
    assert.ok(writes.every(write => write.expected.kind === 'createIfAbsent'));
    assert.ok(writes.every(write => write.receivedPolicy === policy));
    assert.deepEqual(writes.map(write => write.target.displayPath).sort(), [result.snapshot_file, workpaper].sort());
    assert.equal(await pathExists(workpaper), true);
    assert.equal(await pathExists(result.snapshot_file), true);
  } finally {
    await fs.rm(workspace, { recursive: true, force: true });
  }
});

test('DSH tool wiring resolves the session policy for each write', async () => {
  const registered = new Map();
  const calls = [];
  let backendCalls = 0;
  const policy = { mode: 'read-only', workspaceRoot: os.tmpdir() };
  const ctx = {
    fs: {
      async resolve() {
        backendCalls += 1;
        throw new Error('The filesystem backend must not be called under read-only policy.');
      },
      async writeBytes() {
        backendCalls += 1;
        throw new Error('The filesystem backend must not be called under read-only policy.');
      },
      async deleteFile() {
        backendCalls += 1;
        throw new Error('The filesystem backend must not be called under read-only policy.');
      },
    },
    sandboxPolicy: {
      resolve(request) {
        calls.push(request);
        return policy;
      },
    },
    tools: {
      register(tool) {
        registered.set(tool.name, tool);
        return () => {};
      },
    },
    effect(callback) {
      callback();
      return () => {};
    },
  };
  const output = path.join(os.tmpdir(), `bank-recon-wiring-${process.pid}-${Date.now()}`, 'workpaper.xlsx');
  try {
    applyBankReconPlugin(ctx);
    assert.deepEqual(bankReconInject, ['tools', 'fs', 'sandboxPolicy']);
    const tool = registered.get('reconcile_bank_statements');
    assert.ok(tool, 'reconcile tool should be registered');
    const session = { id: 'session-policy-test' };
    const parent = { token: Symbol('parent-execution') };
    await assert.rejects(
      tool.execute({
        bank_file: BANK_FILE,
        ledger_file: LEDGER_FILE,
        output_file: output,
      }, { signal: undefined, agent: { session }, parent }),
      expectInputError('FS_SANDBOX_DENIED'),
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0].session, session);
    assert.equal(calls[0].parent, parent.token);
    assert.equal(backendCalls, 0);
    assert.equal(await pathExists(path.dirname(output)), false);
  } finally {
    await fs.rm(path.dirname(output), { recursive: true, force: true });
  }
});

test('local demo server serves the UI and runs sample XLSX inputs through its loopback API', async () => {
  const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bank-recon-ui-test-'));
  const started = await startLocalUiServer({ port: 0, host: '127.0.0.1', outputDir });
  const token = started.server.localUi.token;
  const authHeaders = { 'X-Bank-Recon-Token': token, 'Content-Type': 'application/json' };
  try {
    const pageResponse = await fetch(started.url);
    assert.equal(pageResponse.status, 200);
    assert.match(pageResponse.headers.get('content-security-policy'), /default-src 'self'/u);
    const html = await pageResponse.text();
    assert.ok(html.includes('银行对账底稿'));
    assert.ok(html.includes('样例数据模板下载'));
    assert.ok(html.includes(token));
    assert.ok(!html.includes('__BANK_RECON_TOKEN__'));
    assert.ok(!/https?:\/\//u.test(html), 'the demo page must not reference external URLs');

    const unauthorized = await fetch(`${started.url}api/health`);
    assert.equal(unauthorized.status, 401);
    const health = await fetch(`${started.url}api/health`, { headers: { 'X-Bank-Recon-Token': token } });
    assert.equal(health.status, 200);
    assert.equal((await health.json()).local_only, true);

    assert.equal((await fetch(`${started.url}api/template?side=bank&format=csv`)).status, 401);
    for (const [side, format, fileName] of [
      ['bank', 'csv', 'bank-statement.csv'],
      ['bank', 'xlsx', 'bank-statement.xlsx'],
      ['ledger', 'csv', 'general-ledger.csv'],
      ['ledger', 'xlsx', 'general-ledger.xlsx'],
    ]) {
      const templateResponse = await fetch(`${started.url}api/template?side=${side}&format=${format}`, {
        headers: { 'X-Bank-Recon-Token': token },
      });
      assert.equal(templateResponse.status, 200);
      assert.match(templateResponse.headers.get('content-disposition'), new RegExp(fileName.replace('.', '\\.')));
      const templateBytes = Buffer.from(await templateResponse.arrayBuffer());
      assert.deepEqual(templateBytes, await fs.readFile(path.join(ROOT, 'examples', fileName)));
    }
    const invalidTemplate = await fetch(`${started.url}api/template?side=bank&format=exe`, {
      headers: { 'X-Bank-Recon-Token': token },
    });
    assert.equal(invalidTemplate.status, 400);

    const bankUpload = await fetch(`${started.url}api/sample`, {
      method: 'POST', headers: authHeaders, body: JSON.stringify({ side: 'bank' }),
    });
    assert.equal(bankUpload.status, 200);
    const bank = await bankUpload.json();
    const bankSheet = bank.inspection.sheets.find(sheet => sheet.name === '银行流水');
    assert.ok(bankSheet);

    const ledgerUpload = await fetch(`${started.url}api/sample`, {
      method: 'POST', headers: authHeaders, body: JSON.stringify({ side: 'ledger' }),
    });
    assert.equal(ledgerUpload.status, 200);
    const ledger = await ledgerUpload.json();
    const ledgerSheet = ledger.inspection.sheets.find(sheet => sheet.name === '总账');
    assert.ok(ledgerSheet);

    const runResponse = await fetch(`${started.url}api/run`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        bank_upload_id: bank.upload_id,
        ledger_upload_id: ledger.upload_id,
        bank: { sheet_name: bankSheet.name, header_row: bankSheet.header_row, mapping: bankSheet.suggestions[0] },
        ledger: { sheet_name: ledgerSheet.name, header_row: ledgerSheet.header_row, mapping: ledgerSheet.suggestions[0] },
        date_window_days: 3,
        decimal_places: 2,
        account_label: '公开示例：某公司银行存款',
        period_start: '2026-03-01',
        period_end: '2026-03-31',
        currency: 'CNY',
        bank_opening_balance: '10000.00',
        ledger_opening_balance: '10000.00',
      }),
    });
    assert.equal(runResponse.status, 200);
    const run = await runResponse.json();
    assert.equal(run.counts.matched_pairs, 3);
    assert.equal(run.counts.unmatched_total, 5);
    assert.ok(run.workpaper_file.startsWith(outputDir));
    assert.equal(run.inputs.bank_file, 'bank-statement.xlsx');
    assert.equal(run.inputs.ledger_file, 'general-ledger.xlsx');
    assert.equal(run.unmatched.length, 5);
    assert.equal(run.balance_reconciliation.status, 'BALANCED');
    assert.equal(run.balance_reconciliation.difference, '0.00');
    assert.equal(run.balance_reconciliation.adjusted_bank_balance, '11324.50');
    assert.equal(run.balance_reconciliation.roll_forward.bank.status, 'TIES');
    assert.equal(run.balance_reconciliation.roll_forward.book.status, 'TIES');
    assert.equal(run.inputs.account_label, '公开示例：某公司银行存款');
    assert.equal(run.inputs.period_start, '2026-03-01');
    assert.equal(run.inputs.period_end, '2026-03-31');
    assert.equal(run.inputs.currency, 'CNY');
    assert.equal(run.downloads.workpaper, `/api/download?run_id=${encodeURIComponent(run.run_id)}&kind=workpaper`);

    const download = await fetch(`${started.url}${run.downloads.workpaper.slice(1)}`, {
      headers: { 'X-Bank-Recon-Token': token },
    });
    assert.equal(download.status, 200);
    assert.match(download.headers.get('content-disposition'), /^attachment;/u);
    const bytes = Buffer.from(await download.arrayBuffer());
    assert.equal(bytes.subarray(0, 2).toString('ascii'), 'PK');

    const snapshotResponse = await fetch(`${started.url}${run.downloads.snapshot.slice(1)}`, {
      headers: { 'X-Bank-Recon-Token': token },
    });
    assert.equal(snapshotResponse.status, 200);
    const snapshot = await snapshotResponse.json();
    assert.equal(snapshot.inputs.bank.file_name, 'bank-statement.xlsx');
    assert.equal(snapshot.inputs.ledger.file_name, 'general-ledger.xlsx');
    assert.equal(snapshot.inputs.bank.sheet_name, '银行流水');
    assert.equal(snapshot.inputs.ledger.mapping.amount_mode, 'two_column');
    assert.equal(snapshot.schema_version, 2);
    assert.equal(snapshot.inputs.account_label, '公开示例：某公司银行存款');
    assert.equal(snapshot.inputs.period_start, '2026-03-01');
    assert.equal(snapshot.inputs.currency, 'CNY');
    assert.equal(snapshot.inputs.bank_opening_balance, '10000.00');
    assert.equal(snapshot.balance_reconciliation.book_closing_balance, '11419.50');

    const explainResponse = await fetch(`${started.url}api/explain`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ run_id: run.run_id, item_id: 'B000003' }),
    });
    assert.equal(explainResponse.status, 200);
    const explanation = await explainResponse.json();
    assert.ok(explanation.candidate_causes.some(candidate => candidate.rule_id === 'BANK_FEE_OR_INTEREST_KEYWORD'));
    assert.equal(explanation.requires_human_review, true);

    const uploadResponse = await fetch(`${started.url}api/upload?side=bank&name=${encodeURIComponent('custom.csv')}`, {
      method: 'POST',
      headers: { 'X-Bank-Recon-Token': token, 'Content-Type': 'application/octet-stream' },
      body: Buffer.from('日期,收入,支出\n2026-01-01,10,\n', 'utf8'),
    });
    assert.equal(uploadResponse.status, 200);
    const uploaded = await uploadResponse.json();
    assert.equal(uploaded.format, 'csv');
    assert.equal(uploaded.inspection.sheets[0].suggestions[0].amount_mode, 'two_column');
  } finally {
    await new Promise(resolve => started.server.close(resolve));
    await fs.rm(outputDir, { recursive: true, force: true });
  }
});

test('snapshot validation rejects malformed and internally inconsistent files', async () => {
  const bankReport = await loadStatement(BANK_FILE, { decimalPlaces: 2 });
  const ledgerReport = await loadStatement(LEDGER_FILE, { decimalPlaces: 2 });
  const snapshot = buildSnapshot({
    bankReport,
    ledgerReport,
    options: { dateWindowDays: 3, decimalPlaces: 2 },
    runId: FIXED_RUN_ID,
    createdAt: FIXED_CREATED_AT,
  });
  const changed = structuredClone(snapshot);
  changed.bank[0].amount = '1000.0';
  assert.throws(() => validateSnapshot(changed), expectInputError('INVALID_SNAPSHOT'));
  const broken = structuredClone(snapshot);
  broken.matches[0].day_difference = 99;
  assert.throws(() => validateSnapshot(broken), expectInputError('INVALID_SNAPSHOT'));
  const wrongBalance = structuredClone(snapshot);
  wrongBalance.balance_reconciliation.adjusted_bank_balance = '11324.51';
  assert.throws(() => validateSnapshot(wrongBalance), expectInputError('INVALID_SNAPSHOT'));
  const wrongRollForward = structuredClone(snapshot);
  wrongRollForward.balance_reconciliation.roll_forward.bank.status = 'MISMATCH';
  assert.throws(() => validateSnapshot(wrongRollForward), expectInputError('INVALID_SNAPSHOT'));
  const wrongMovement = structuredClone(snapshot);
  wrongMovement.balance_reconciliation.movements.bank_movement = '954.51';
  assert.throws(() => validateSnapshot(wrongMovement), expectInputError('INVALID_SNAPSHOT'));
  const wrongPeriod = structuredClone(snapshot);
  wrongPeriod.inputs.period_start = '2026-03-32';
  assert.throws(() => validateSnapshot(wrongPeriod), expectInputError('INVALID_SNAPSHOT'));
  const unknown = structuredClone(snapshot);
  unknown.schema_version = 3;
  assert.throws(() => validateSnapshot(unknown), expectInputError('INVALID_SNAPSHOT'));
});
