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

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BANK_FILE = path.join(ROOT, 'examples', 'bank-statement.csv');
const LEDGER_FILE = path.join(ROOT, 'examples', 'general-ledger.csv');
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
  assert.throws(() => parseAmountToMinor('0.001', 2, 'test'), expectInputError('INVALID_AMOUNT'));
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

test('XLSX is a readable OPC ZIP with six sheets and no formulas for CSV text', async () => {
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
  ]) assert.ok(entries.has(required), `missing ZIP part ${required}`);
  const bankXml = entries.get('xl/worksheets/sheet2.xml').toString('utf8');
  const ledgerXml = entries.get('xl/worksheets/sheet3.xml').toString('utf8');
  assert.ok(bankXml.includes('B000001'));
  assert.ok(ledgerXml.includes('=HYPERLINK(&quot;http://example.invalid&quot;,&quot;click&quot;)'));
  assert.ok(ledgerXml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!ledgerXml.includes('<f>'), 'CSV-derived strings must never be formulas');
  assert.ok(!ledgerXml.includes('<f '), 'CSV-derived strings must never be formulas');
  assert.ok(entries.get('xl/worksheets/sheet1.xml').toString('utf8').includes('Zero difference under stated assumptions'));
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
  const unknown = structuredClone(snapshot);
  unknown.schema_version = 2;
  assert.throws(() => validateSnapshot(unknown), expectInputError('INVALID_SNAPSHOT'));
});
