// Original tool service layer for bank-recon-workpaper. See LICENSE.

import { fail } from './errors.js';
import { MAX_DECIMAL_PLACES, MAX_DATE_WINDOW_DAYS, MAX_PREVIEW_IDS } from './constants.js';
import { parseAmountToMinor } from './decimal.js';
import { dayToIso, parseDateToDay } from './dates.js';
import { buildItemExplanation } from './reconcile.js';
import {
  abortCheck,
  assertNewTarget,
  defaultWorkpaperPath,
  loadSnapshotFile,
  localInputPath,
  localPath,
  makeRunId,
  removeQuietly,
  samePath,
  snapshotPathFor,
  writeNewFile,
} from './storage.js';
import { buildSnapshot } from './workpaper.js';
import { buildXlsx } from './xlsx.js';
import { assertWriteAllowed } from './file-policy.js';
import { loadStatementFile } from './import.js';

function argsRecord(rawArgs) {
  if (typeof rawArgs !== 'object' || rawArgs === null || Array.isArray(rawArgs)) {
    fail('INVALID_ARGS', 'Tool arguments must be an object');
  }
  return rawArgs;
}

function assertKnownArgs(args, allowed) {
  for (const key of Object.keys(args)) {
    if (!allowed.has(key)) fail('INVALID_ARGS', `Unsupported argument: ${key}`);
  }
}

function optionalString(args, key) {
  if (args[key] === undefined) return undefined;
  if (typeof args[key] !== 'string') fail('INVALID_ARGS', `${key} must be a string`);
  return args[key];
}

function requiredString(args, key) {
  if (typeof args[key] !== 'string' || args[key].trim() === '') {
    fail('INVALID_ARGS', `${key} must be a non-empty string`);
  }
  return args[key];
}

function integerOption(args, key, fallback, minimum, maximum) {
  if (args[key] === undefined) return fallback;
  const value = args[key];
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    fail('INVALID_ARGS', `${key} must be an integer from ${minimum} to ${maximum}`);
  }
  return value;
}

function parseReconcileArgs(rawArgs) {
  const args = argsRecord(rawArgs);
  assertKnownArgs(args, new Set([
    'bank_file', 'ledger_file', 'output_file', 'date_window_days', 'decimal_places',
    'account_label', 'period_start', 'period_end', 'currency',
    'bank_opening_balance', 'ledger_opening_balance',
  ]));
  const bankFile = localInputPath(requiredString(args, 'bank_file'), 'bank_file');
  const ledgerFile = localInputPath(requiredString(args, 'ledger_file'), 'ledger_file');
  if (samePath(bankFile, ledgerFile)) {
    fail('SAME_INPUT_FILE', 'bank_file and ledger_file must be two different CSV files');
  }
  const rawOutput = optionalString(args, 'output_file');
  const outputFile = rawOutput === undefined ? undefined : localPath(rawOutput, 'output_file', '.xlsx');
  const dateWindowDays = integerOption(args, 'date_window_days', 3, 0, MAX_DATE_WINDOW_DAYS);
  const decimalPlaces = integerOption(args, 'decimal_places', 2, 0, MAX_DECIMAL_PLACES);
  const accountLabel = parseAccountLabel(args.account_label);
  const { periodStart, periodEnd } = parsePeriod(args);
  const currency = parseCurrency(args.currency);
  const bankOpeningMinor = parseOpeningBalance(args.bank_opening_balance, 'bank_opening_balance', decimalPlaces);
  const ledgerOpeningMinor = parseOpeningBalance(
    args.ledger_opening_balance, 'ledger_opening_balance', decimalPlaces,
  );
  return {
    bankFile,
    ledgerFile,
    outputFile,
    dateWindowDays,
    decimalPlaces,
    accountLabel,
    periodStart,
    periodEnd,
    currency,
    bankOpeningMinor,
    ledgerOpeningMinor,
  };
}

function parseAccountLabel(raw) {
  if (raw === undefined) return null;
  if (typeof raw !== 'string') fail('INVALID_ARGS', 'account_label must be a string');
  const value = raw.trim();
  if (value.length === 0) fail('INVALID_ARGS', 'account_label must not be empty when provided');
  if (value.length > 200) fail('INVALID_ARGS', 'account_label must be 200 characters or fewer');
  if (/[\u0000-\u001f\u007f]/u.test(value)) fail('INVALID_ARGS', 'account_label must not contain control characters');
  return value;
}

function parsePeriod(args) {
  if (args.period_start === undefined && args.period_end === undefined) {
    return { periodStart: null, periodEnd: null };
  }
  if (args.period_start === undefined || args.period_end === undefined) {
    fail('INVALID_ARGS', 'period_start and period_end must be provided together');
  }
  if (typeof args.period_start !== 'string' || typeof args.period_end !== 'string') {
    fail('INVALID_ARGS', 'period_start and period_end must be strings');
  }
  const startDay = parseDateToDay(args.period_start, 'period_start');
  const endDay = parseDateToDay(args.period_end, 'period_end');
  if (startDay > endDay) fail('INVALID_ARGS', 'period_start must not be after period_end');
  return { periodStart: dayToIso(startDay), periodEnd: dayToIso(endDay) };
}

function parseCurrency(raw) {
  if (raw === undefined) return null;
  if (typeof raw !== 'string') fail('INVALID_ARGS', 'currency must be a string');
  const value = raw.trim().toUpperCase();
  if (!/^[A-Z]{3}$/u.test(value)) fail('INVALID_CURRENCY', 'currency must be a three-letter code such as CNY or USD');
  return value;
}

function parseOpeningBalance(raw, key, decimalPlaces) {
  if (raw === undefined) return null;
  if (raw === null) fail('INVALID_ARGS', `${key} must be a decimal amount, not null`);
  return parseAmountToMinor(raw, decimalPlaces, key);
}

function publicQuality(quality) {
  return {
    issue_count: quality.issue_count,
    balance_checks_performed: quality.balance_checks_performed,
    balance_checks_failed: quality.balance_checks_failed,
    preview: quality.issues.slice(0, 5).map(issue => ({
      sheet: issue.sheet,
      source_line: issue.source_line,
      code: issue.code,
      message: issue.message,
    })),
  };
}

function pluginBoundary() {
  return {
    runs_locally: true,
    network_calls: false,
    model_calls: false,
    automatic_postings: false,
    bank_or_erp_write_back: false,
    requires_human_review: true,
  };
}

function summarizeReconciliation(snapshot, workpaperFile, snapshotFile) {
  return {
    run_id: snapshot.run_id,
    created_at: snapshot.created_at,
    workpaper_file: workpaperFile,
    snapshot_file: snapshotFile,
    inputs: {
      bank_file: snapshot.inputs.bank.file_name,
      ledger_file: snapshot.inputs.ledger.file_name,
      bank_sha256: snapshot.inputs.bank.sha256,
      ledger_sha256: snapshot.inputs.ledger.sha256,
      date_window_days: snapshot.inputs.date_window_days,
      decimal_places: snapshot.inputs.decimal_places,
      account_label: snapshot.inputs.account_label,
      period_start: snapshot.inputs.period_start,
      period_end: snapshot.inputs.period_end,
      currency: snapshot.inputs.currency,
      bank_opening_balance: snapshot.inputs.bank_opening_balance,
      ledger_opening_balance: snapshot.inputs.ledger_opening_balance,
    },
    counts: { ...snapshot.counts },
    amounts: { ...snapshot.amounts },
    closing_proof: { ...snapshot.closing_proof },
    balance_reconciliation: snapshot.balance_reconciliation,
    quality: publicQuality(snapshot.quality),
    unmatched_sample_ids: snapshot.unmatched.slice(0, MAX_PREVIEW_IDS).map(item => item.item_id),
    unmatched_sample_truncated: snapshot.unmatched.length > MAX_PREVIEW_IDS,
    boundary: pluginBoundary(),
    disclaimer: snapshot.disclaimer,
  };
}

/**
 * Reconcile two local CSV/XLSX inputs and write a new XLSX plus its companion JSON snapshot.
 * Existing files are never overwritten. No network, model, approval, posting, or write-back occurs.
 */
export async function runReconciliation(rawArgs, signal, writeContext, importOptions = {}) {
  const request = parseReconcileArgs(rawArgs);
  const createdAt = new Date().toISOString();
  const runId = makeRunId(createdAt);
  const workpaperFile = request.outputFile ?? defaultWorkpaperPath(request.bankFile, createdAt, runId);
  const snapshotFile = snapshotPathFor(workpaperFile);
  if (samePath(workpaperFile, request.bankFile)
    || samePath(workpaperFile, request.ledgerFile)
    || samePath(snapshotFile, request.bankFile)
    || samePath(snapshotFile, request.ledgerFile)) {
    fail('PATH_CONFLICT', 'Output paths must not coincide with either input CSV file');
  }
  await assertWriteAllowed(writeContext?.policy, workpaperFile, 'workpaper output file');
  await assertWriteAllowed(writeContext?.policy, snapshotFile, 'workpaper snapshot file');
  await assertNewTarget(workpaperFile, 'workpaper output file');
  await assertNewTarget(snapshotFile, 'workpaper snapshot file');
  abortCheck(signal);

  const options = {
    dateWindowDays: request.dateWindowDays,
    decimalPlaces: request.decimalPlaces,
    accountLabel: request.accountLabel,
    periodStart: request.periodStart,
    periodEnd: request.periodEnd,
    currency: request.currency,
    bankOpeningMinor: request.bankOpeningMinor,
    ledgerOpeningMinor: request.ledgerOpeningMinor,
  };
  const bankReport = await loadStatementFile(request.bankFile, {
    ...options,
    signal,
    side: 'bank',
    ...(importOptions?.bank ?? {}),
  });
  abortCheck(signal);
  const ledgerReport = await loadStatementFile(request.ledgerFile, {
    ...options,
    signal,
    side: 'ledger',
    ...(importOptions?.ledger ?? {}),
  });
  abortCheck(signal);

  const snapshot = buildSnapshot({ bankReport, ledgerReport, options, runId, createdAt });
  abortCheck(signal);
  const workbook = buildXlsx(snapshot);
  const snapshotBytes = Buffer.from(JSON.stringify(snapshot), 'utf8');
  abortCheck(signal);

  await writeNewFile(snapshotFile, snapshotBytes, 'workpaper snapshot file', signal, writeContext);
  try {
    await writeNewFile(workpaperFile, workbook, 'workpaper output file', signal, writeContext);
  } catch (error) {
    await removeQuietly(snapshotFile, writeContext);
    throw error;
  }
  return summarizeReconciliation(snapshot, workpaperFile, snapshotFile);
}

function parseExplainArgs(rawArgs) {
  const args = argsRecord(rawArgs);
  assertKnownArgs(args, new Set(['snapshot_file', 'item_id', 'context']));
  const snapshotFile = localPath(requiredString(args, 'snapshot_file'), 'snapshot_file', '.json');
  const itemId = requiredString(args, 'item_id').trim().toUpperCase();
  if (itemId.length > 40) fail('INVALID_ARGS', 'item_id must be 40 characters or fewer');
  const context = optionalString(args, 'context');
  if (context !== undefined && context.length > 500) fail('INVALID_ARGS', 'context must be 500 characters or fewer');
  return { snapshotFile, itemId, context };
}

export async function explainUnmatchedFromArgs(rawArgs, signal) {
  const { snapshotFile, itemId, context } = parseExplainArgs(rawArgs);
  const snapshot = await loadSnapshotFile(snapshotFile, signal);
  abortCheck(signal);
  return buildItemExplanation(snapshot, itemId, context);
}

function parseExportArgs(rawArgs) {
  const args = argsRecord(rawArgs);
  assertKnownArgs(args, new Set(['snapshot_file', 'output_file']));
  const snapshotFile = localPath(requiredString(args, 'snapshot_file'), 'snapshot_file', '.json');
  const outputFile = localPath(requiredString(args, 'output_file'), 'output_file', '.xlsx');
  if (samePath(snapshotFile, outputFile)) fail('PATH_CONFLICT', 'output_file must differ from snapshot_file');
  return { snapshotFile, outputFile };
}

export async function exportWorkpaperFromArgs(rawArgs, signal, writeContext) {
  const { snapshotFile, outputFile } = parseExportArgs(rawArgs);
  await assertWriteAllowed(writeContext?.policy, outputFile, 'workpaper output file');
  await assertNewTarget(outputFile, 'workpaper output file');
  const snapshot = await loadSnapshotFile(snapshotFile, signal);
  abortCheck(signal);
  const workbook = buildXlsx(snapshot);
  abortCheck(signal);
  await writeNewFile(outputFile, workbook, 'workpaper output file', signal, writeContext);
  return {
    run_id: snapshot.run_id,
    created_at: snapshot.created_at,
    workpaper_file: outputFile,
    source_snapshot: snapshotFile,
    counts: { ...snapshot.counts },
    boundary: pluginBoundary(),
    disclaimer: snapshot.disclaimer,
  };
}
