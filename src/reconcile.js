// Original deterministic matching and explanation rules for bank-recon-workpaper. See LICENSE.

import { fail } from './errors.js';
import { MATCH_RULE, UNMATCHED_RULE, DISCLAIMER, REVIEW_NOTICE } from './constants.js';
import { absMinor, formatMinor } from './decimal.js';
import { dayToIso, parseDateToDay } from './dates.js';
import { buildBalanceReconciliation } from './balance.js';

function paddedId(prefix, ordinal) {
  return `${prefix}${String(ordinal + 1).padStart(6, '0')}`;
}

function compareByDateThenLine(a, b) {
  return a.date_day - b.date_day || a.source_line - b.source_line;
}

function sumMinor(values) {
  return values.reduce((total, value) => total + value, 0n);
}

/**
 * Pair equal signed amounts within an inclusive day window, one-to-one.
 * For each amount, both sides are sorted by date and line, then matched from the
 * earliest feasible pair. On this one-dimensional threshold graph this produces a
 * maximum-cardinality matching and deterministic earliest-date pairs.
 */
function pairAmountGroups(bankRows, ledgerRows, windowDays) {
  const bankGroups = new Map();
  const ledgerGroups = new Map();
  for (const row of bankRows) {
    const key = row.amount_minor.toString();
    if (!bankGroups.has(key)) bankGroups.set(key, []);
    bankGroups.get(key).push(row);
  }
  for (const row of ledgerRows) {
    const key = row.amount_minor.toString();
    if (!ledgerGroups.has(key)) ledgerGroups.set(key, []);
    ledgerGroups.get(key).push(row);
  }

  const pairs = [];
  for (const [amount, leftAll] of bankGroups) {
    const rightAll = ledgerGroups.get(amount);
    if (rightAll === undefined) continue;
    const left = [...leftAll].sort(compareByDateThenLine);
    const right = [...rightAll].sort(compareByDateThenLine);
    let i = 0;
    let j = 0;
    while (i < left.length && j < right.length) {
      const bank = left[i];
      const ledger = right[j];
      if (bank.date_day < ledger.date_day - windowDays) {
        i += 1;
        continue;
      }
      if (ledger.date_day < bank.date_day - windowDays) {
        j += 1;
        continue;
      }
      pairs.push([bank, ledger]);
      i += 1;
      j += 1;
    }
  }
  pairs.sort((a, b) =>
    compareByDateThenLine(a[0], b[0])
    || compareByDateThenLine(a[1], b[1])
    || a[0].id.localeCompare(b[0].id));
  return pairs;
}

function runningBalanceChecks(rows, sheet, decimalPlaces) {
  const issues = [];
  let checksPerformed = 0;
  for (let index = 1; index < rows.length; index += 1) {
    const previous = rows[index - 1];
    const current = rows[index];
    const previousBalance = previous.balance_minor;
    const currentBalance = current.balance_minor;
    if (previousBalance === null || currentBalance === null) continue;
    checksPerformed += 1;
    const expected = previousBalance + current.amount_minor;
    if (expected !== currentBalance) {
      issues.push({
        sheet,
        source_line: current.source_line,
        code: 'BALANCE_CONTINUITY',
        message:
          `Previous balance plus this row's signed amount equals ${formatMinor(expected, decimalPlaces)}, `
          + `but the row shows ${formatMinor(currentBalance, decimalPlaces)}.`,
      });
    }
  }
  return { issues, checksPerformed, checksFailed: issues.length };
}

function duplicateExactRowIssues(rows, sheet) {
  const seen = new Map();
  const issues = [];
  for (const row of rows) {
    const key = JSON.stringify([
      row.date_day,
      row.amount_minor.toString(),
      row.balance_minor === null ? null : row.balance_minor.toString(),
      row.reference,
      row.description,
    ]);
    const first = seen.get(key);
    if (first === undefined) {
      seen.set(key, row);
      continue;
    }
    issues.push({
      sheet,
      source_line: row.source_line,
      code: 'DUPLICATE_EXACT_ROW',
      message:
        `This row is identical to source row ${first.source_line} across date, signed amount, balance, reference, `
        + 'and description. It may be a genuine repeated transaction or an accidental duplicate; review manually. '
        + 'No row was removed.',
    });
  }
  return issues;
}

function directionHintIssues(rows, sheet) {
  if (rows.length === 0) return [];
  let positive = 0;
  let negative = 0;
  let zero = 0;
  for (const row of rows) {
    if (row.amount_minor > 0n) positive += 1;
    else if (row.amount_minor < 0n) negative += 1;
    else zero += 1;
  }
  if (negative === 0 && positive > 0) {
    return [{
      sheet,
      source_line: rows[0].source_line,
      code: 'SIGN_OR_DIRECTION_HINT',
      message:
        `No negative amounts were found on this side (${positive} positive row(s), ${zero} zero row(s)). This can be `
        + 'legitimate, for example a receipts-only extract, but confirm the amount column and the increase/decrease '
        + 'or debit/credit direction mapping. No amount was changed.',
    }];
  }
  if (positive === 0 && negative > 0) {
    return [{
      sheet,
      source_line: rows[0].source_line,
      code: 'SIGN_OR_DIRECTION_HINT',
      message:
        `No positive amounts were found on this side (${negative} negative row(s), ${zero} zero row(s)). This can be `
        + 'legitimate, for example a payments-only extract, but confirm the amount column and the increase/decrease '
        + 'or debit/credit direction mapping. No amount was changed.',
    }];
  }
  return [];
}

function periodIssues(rows, sheet, startDay, endDay, periodStart, periodEnd) {
  if (startDay === null || endDay === null) return [];
  const issues = [];
  for (const row of rows) {
    if (row.date_day >= startDay && row.date_day <= endDay) continue;
    issues.push({
      sheet,
      source_line: row.source_line,
      code: 'DATE_OUTSIDE_PERIOD',
      message:
        `Date ${dayToIso(row.date_day)} is outside the supplied period ${periodStart} to ${periodEnd} (inclusive). `
        + 'The row is still included in matching and balances; the period does not filter data. Review whether it '
        + 'belongs in this period.',
    });
  }
  return issues;
}

function openingMismatchIssue(rollForward, sheet, sourceLine, label) {
  if (rollForward.status !== 'MISMATCH') return [];
  return [{
    sheet,
    source_line: sourceLine,
    code: 'OPENING_BALANCE_MISMATCH',
    message:
      `${label} opening balance plus movement does not tie to the reported closing balance: opening `
      + `${rollForward.opening_balance} + movement ${rollForward.movement} = `
      + `${rollForward.computed_closing_balance}, but the reported closing balance is `
      + `${rollForward.reported_closing_balance} (difference computed minus reported: `
      + `${rollForward.difference}). Review the opening balance, period scope, and closing balance. No data was changed.`,
  }];
}

function mainAmount(record) {
  return record.amount_minor;
}

/**
 * Compare two normalized statements and return a fully JSON-serializable snapshot body.
 * No network, model, or external state is used.
 */
export function reconcileStatements(bankRowsInput, ledgerRowsInput, options) {
  const { dateWindowDays, decimalPlaces } = options;
  const bankRows = bankRowsInput.map((row, index) => ({
    ...row,
    id: paddedId('B', index),
    amountText: formatMinor(row.amount_minor, decimalPlaces),
    balanceText: row.balance_minor === null ? null : formatMinor(row.balance_minor, decimalPlaces),
  }));
  const ledgerRows = ledgerRowsInput.map((row, index) => ({
    ...row,
    id: paddedId('G', index),
    amountText: formatMinor(row.amount_minor, decimalPlaces),
    balanceText: row.balance_minor === null ? null : formatMinor(row.balance_minor, decimalPlaces),
  }));

  const pairs = pairAmountGroups(bankRows, ledgerRows, dateWindowDays);
  const bankMatch = new Map();
  const ledgerMatch = new Map();
  pairs.forEach(([bank, ledger], index) => {
    const matchId = paddedId('M', index);
    bankMatch.set(bank.id, { matchId, ledger });
    ledgerMatch.set(ledger.id, { matchId, bank });
  });

  const bank = bankRows.map(row => {
    const hit = bankMatch.get(row.id);
    return {
      id: row.id,
      source_line: row.source_line,
      date: dayToIso(row.date_day),
      date_day: row.date_day,
      amount: row.amountText,
      balance: row.balanceText,
      reference: row.reference,
      description: row.description,
      status: hit === undefined ? 'UNMATCHED' : 'MATCHED',
      match_id: hit?.matchId ?? null,
      counterpart_id: hit?.ledger.id ?? null,
      day_difference: hit === undefined ? null : hit.ledger.date_day - row.date_day,
    };
  });
  const ledger = ledgerRows.map(row => {
    const hit = ledgerMatch.get(row.id);
    return {
      id: row.id,
      source_line: row.source_line,
      date: dayToIso(row.date_day),
      date_day: row.date_day,
      amount: row.amountText,
      balance: row.balanceText,
      reference: row.reference,
      description: row.description,
      status: hit === undefined ? 'UNMATCHED' : 'MATCHED',
      match_id: hit?.matchId ?? null,
      counterpart_id: hit?.bank.id ?? null,
      day_difference: hit === undefined ? null : row.date_day - hit.bank.date_day,
    };
  });

  const matches = pairs.map(([bankRow, ledgerRow], index) => ({
    match_id: paddedId('M', index),
    amount: formatMinor(bankRow.amount_minor, decimalPlaces),
    bank_id: bankRow.id,
    bank_source_line: bankRow.source_line,
    bank_date: dayToIso(bankRow.date_day),
    bank_reference: bankRow.reference,
    bank_description: bankRow.description,
    ledger_id: ledgerRow.id,
    ledger_source_line: ledgerRow.source_line,
    ledger_date: dayToIso(ledgerRow.date_day),
    ledger_reference: ledgerRow.reference,
    ledger_description: ledgerRow.description,
    day_difference: ledgerRow.date_day - bankRow.date_day,
    rule: MATCH_RULE,
  }));

  const unmatched = [];
  for (const row of bank) {
    if (row.status !== 'UNMATCHED') continue;
    unmatched.push({
      item_id: row.id,
      side: 'BANK',
      source_line: row.source_line,
      date: row.date,
      date_day: row.date_day,
      amount: row.amount,
      reference: row.reference,
      description: row.description,
      rule: UNMATCHED_RULE,
    });
  }
  for (const row of ledger) {
    if (row.status !== 'UNMATCHED') continue;
    unmatched.push({
      item_id: row.id,
      side: 'LEDGER',
      source_line: row.source_line,
      date: row.date,
      date_day: row.date_day,
      amount: row.amount,
      reference: row.reference,
      description: row.description,
      rule: UNMATCHED_RULE,
    });
  }
  unmatched.sort((a, b) =>
    a.side.localeCompare(b.side) || a.source_line - b.source_line || a.item_id.localeCompare(b.item_id));

  const bankMatchedMinor = sumMinor(pairs.map(([row]) => row.amount_minor));
  const bankMatchedGrossMinor = sumMinor(pairs.map(([row]) => absMinor(row.amount_minor)));
  const bankUnmatchedRows = bankRows.filter(row => !bankMatch.has(row.id));
  const ledgerUnmatchedRows = ledgerRows.filter(row => !ledgerMatch.has(row.id));
  const bankUnmatchedMinor = sumMinor(bankUnmatchedRows.map(mainAmount));
  const ledgerUnmatchedMinor = sumMinor(ledgerUnmatchedRows.map(mainAmount));

  const bankChecks = runningBalanceChecks(bankRows, 'Bank', decimalPlaces);
  const ledgerChecks = runningBalanceChecks(ledgerRows, 'GL', decimalPlaces);

  const bankClosing = bankRows.length > 0 ? bankRows[bankRows.length - 1].balance_minor : null;
  const ledgerClosing = ledgerRows.length > 0 ? ledgerRows[ledgerRows.length - 1].balance_minor : null;
  let closingProof;
  if (bankClosing === null || ledgerClosing === null) {
    closingProof = {
      status: 'UNAVAILABLE',
      basis: 'A closing balance is missing on at least one side (the final data row has no balance).',
      bank_closing_balance: bankClosing === null ? null : formatMinor(bankClosing, decimalPlaces),
      bank_unmatched_net: formatMinor(bankUnmatchedMinor, decimalPlaces),
      bank_adjusted_balance: null,
      ledger_closing_balance: ledgerClosing === null ? null : formatMinor(ledgerClosing, decimalPlaces),
      ledger_unmatched_net: formatMinor(ledgerUnmatchedMinor, decimalPlaces),
      ledger_adjusted_balance: null,
      difference: null,
      same_currency_and_scale_assumed: true,
      equal_opening_balances_assumed: true,
    };
  } else {
    const adjustedBank = bankClosing - bankUnmatchedMinor;
    const adjustedLedger = ledgerClosing - ledgerUnmatchedMinor;
    const difference = adjustedBank - adjustedLedger;
    closingProof = {
      status: difference === 0n ? 'ZERO_DIFFERENCE_UNDER_ASSUMPTIONS' : 'DIFFERENCE_DETECTED',
      basis:
        'Closing balance less net unmatched items on each side. This arithmetic indicator assumes equal opening '
        + 'balances and the same currency and decimal places, and is not an assurance conclusion.',
      bank_closing_balance: formatMinor(bankClosing, decimalPlaces),
      bank_unmatched_net: formatMinor(bankUnmatchedMinor, decimalPlaces),
      bank_adjusted_balance: formatMinor(adjustedBank, decimalPlaces),
      ledger_closing_balance: formatMinor(ledgerClosing, decimalPlaces),
      ledger_unmatched_net: formatMinor(ledgerUnmatchedMinor, decimalPlaces),
      ledger_adjusted_balance: formatMinor(adjustedLedger, decimalPlaces),
      difference: formatMinor(difference, decimalPlaces),
      same_currency_and_scale_assumed: true,
      equal_opening_balances_assumed: true,
    };
  }

  const balanceReconciliation = buildBalanceReconciliation({
    bankRows,
    ledgerRows,
    bankUnmatchedRows,
    ledgerUnmatchedRows,
    bankClosingMinor: bankClosing,
    ledgerClosingMinor: ledgerClosing,
    bankOpeningMinor: options.bankOpeningMinor ?? null,
    ledgerOpeningMinor: options.ledgerOpeningMinor ?? null,
    decimalPlaces,
  });

  const periodStart = options.periodStart ?? null;
  const periodEnd = options.periodEnd ?? null;
  const periodStartDay = periodStart === null ? null : parseDateToDay(periodStart, 'periodStart');
  const periodEndDay = periodEnd === null ? null : parseDateToDay(periodEnd, 'periodEnd');
  const issues = [
    ...bankChecks.issues,
    ...ledgerChecks.issues,
    ...openingMismatchIssue(balanceReconciliation.roll_forward.bank, 'Bank', bankRows[0].source_line, 'Bank'),
    ...openingMismatchIssue(balanceReconciliation.roll_forward.book, 'GL', ledgerRows[0].source_line, 'General ledger'),
    ...duplicateExactRowIssues(bankRows, 'Bank'),
    ...duplicateExactRowIssues(ledgerRows, 'GL'),
    ...periodIssues(bankRows, 'Bank', periodStartDay, periodEndDay, periodStart, periodEnd),
    ...periodIssues(ledgerRows, 'GL', periodStartDay, periodEndDay, periodStart, periodEnd),
    ...directionHintIssues(bankRows, 'Bank'),
    ...directionHintIssues(ledgerRows, 'GL'),
  ];
  issues.sort((a, b) =>
    (a.sheet === 'Bank' ? 0 : 1) - (b.sheet === 'Bank' ? 0 : 1)
    || a.source_line - b.source_line
    || a.code.localeCompare(b.code));
  const quality = {
    issue_count: issues.length,
    balance_checks_performed: bankChecks.checksPerformed + ledgerChecks.checksPerformed,
    balance_checks_failed: bankChecks.checksFailed + ledgerChecks.checksFailed,
    issues,
  };

  return {
    counts: {
      bank_rows: bank.length,
      ledger_rows: ledger.length,
      matched_pairs: matches.length,
      bank_unmatched: bank.filter(row => row.status === 'UNMATCHED').length,
      ledger_unmatched: ledger.filter(row => row.status === 'UNMATCHED').length,
      unmatched_total: unmatched.length,
    },
    amounts: {
      scale: decimalPlaces,
      matched_net: formatMinor(bankMatchedMinor, decimalPlaces),
      matched_gross_absolute: formatMinor(bankMatchedGrossMinor, decimalPlaces),
      bank_unmatched_net: formatMinor(bankUnmatchedMinor, decimalPlaces),
      ledger_unmatched_net: formatMinor(ledgerUnmatchedMinor, decimalPlaces),
    },
    quality,
    closing_proof: closingProof,
    balance_reconciliation: balanceReconciliation,
    bank,
    ledger,
    matches,
    unmatched,
    disclaimer: DISCLAIMER,
    review_notice: REVIEW_NOTICE,
  };
}

function cleanContextText(value) {
  return String(value ?? '').replace(/\s+/gu, ' ').trim();
}

function nearCounterpart(item, candidates, windowDays) {
  const sorted = [...candidates].sort((a, b) =>
    Math.abs(a.date_day - item.date_day) - Math.abs(b.date_day - item.date_day)
    || a.date.localeCompare(b.date)
    || a.item_id.localeCompare(b.item_id));
  if (sorted.length === 0) return null;
  const nearest = sorted[0];
  return {
    item_id: nearest.item_id,
    date: nearest.date,
    amount: nearest.amount,
    day_distance: Math.abs(nearest.date_day - item.date_day),
    is_outside_configured_window: Math.abs(nearest.date_day - item.date_day) > windowDays,
    candidate_count: sorted.length,
  };
}

/**
 * Produce deterministic item facts and candidate-only explanations. The optional caller
 * context is echoed as unverified text and never changes matching or the evidence basis.
 */
export function buildItemExplanation(result, itemId, context) {
  if (typeof itemId !== 'string' || itemId.trim() === '') {
    fail('INVALID_ARGS', 'item_id must be a non-empty string such as B000001 or G000001');
  }
  const item = result.unmatched.find(entry => entry.item_id === itemId);
  if (item === undefined) {
    const valid = result.unmatched.slice(0, 8).map(entry => entry.item_id).join(', ');
    fail('ITEM_NOT_FOUND',
      valid === ''
        ? `No unmatched item has id ${itemId}; this run has no unmatched items`
        : `No unmatched item has id ${itemId}; examples of unmatched ids in this run: ${valid}`);
  }
  const windowDays = result.inputs.date_window_days;
  const oppositeSide = item.side === 'BANK' ? 'LEDGER' : 'BANK';
  const oppositeRows = item.side === 'BANK' ? result.ledger : result.bank;
  const oppositeUnmatchedAll = result.unmatched.filter(entry => entry.side === oppositeSide);
  const oppositeUnmatchedSameAmount = oppositeUnmatchedAll.filter(entry => entry.amount === item.amount);
  const oppositeAllSameAmount = oppositeRows.filter(row => row.amount === item.amount);
  const oppositeMatchedSameAmount = oppositeAllSameAmount.filter(row => row.status === 'MATCHED');
  const nearest = nearCounterpart(item, oppositeUnmatchedSameAmount, windowDays);

  const candidates = [];
  if (nearest !== null && nearest.is_outside_configured_window) {
    candidates.push({
      rule_id: 'TIMING_WINDOW_CANDIDATE',
      category: 'timing',
      possible_explanation:
        `Possible timing difference: the closest unmatched ${oppositeSide.toLowerCase()} item with the same signed `
        + `amount is ${nearest.day_distance} calendar day(s) away, beyond the configured ${windowDays}-day window.`,
      basis: {
        counterpart_item_id: nearest.item_id,
        counterpart_date: nearest.date,
        amount: item.amount,
        day_distance: nearest.day_distance,
        date_window_days: windowDays,
        same_amount_unmatched_counterparts: nearest.candidate_count,
      },
    });
  }

  const words = `${item.description || ''} ${item.reference || ''}`;
  const keywordRule = item.side === 'BANK'
    ? /(手续费|服务费|账户管理费|管理费|年费|工本费|利息|结息|fee|service charge|bank charge|interest|account maintenance)/iu
    : /(在途|未达|未兑现|未清算|deposit in transit|outstanding check|outstanding cheque|unpresented|in transit)/iu;
  const keywordHit = keywordRule.exec(words);
  if (keywordHit !== null) {
    candidates.push({
      rule_id: item.side === 'BANK' ? 'BANK_FEE_OR_INTEREST_KEYWORD' : 'TIMING_KEYWORD',
      category: 'keyword_evidence_only',
      possible_explanation: item.side === 'BANK'
        ? 'The description or reference contains a bank-fee or interest keyword. This could be a bank-initiated '
          + 'item not yet recorded on the ledger side; the wording is not proof.'
        : 'The description or reference contains a timing-related keyword. This could be a timing item; the wording '
          + 'is not proof.',
      basis: {
        matched_text: keywordHit[0],
        source: 'description_or_reference',
      },
    });
  }

  if (oppositeMatchedSameAmount.length > 0) {
    const matchedNearest = oppositeMatchedSameAmount
      .map(row => ({ ...row, item_id: row.id }))
      .sort((a, b) =>
        Math.abs(a.date_day - item.date_day) - Math.abs(b.date_day - item.date_day)
        || a.item_id.localeCompare(b.item_id))[0];
    candidates.push({
      rule_id: 'SAME_AMOUNT_ALREADY_MATCHED',
      category: 'duplicate_or_additional_item',
      possible_explanation:
        `The same signed amount appears ${oppositeMatchedSameAmount.length} time(s) on the opposite side, but those `
        + 'items are already matched. Check for duplicates or an additional item that is not in the other input; '
        + 'this pattern is not a conclusion.',
      basis: {
        matched_opposite_item_count: oppositeMatchedSameAmount.length,
        nearest_matched_date: matchedNearest.date,
        nearest_matched_day_distance: Math.abs(matchedNearest.date_day - item.date_day),
        nearest_matched_item_id: matchedNearest.item_id,
      },
    });
  }

  if (oppositeUnmatchedSameAmount.length === 0) {
    candidates.push({
      rule_id: 'NO_UNMATCHED_SAME_AMOUNT_ON_OTHER_SIDE',
      category: 'unresolved',
      possible_explanation:
        'No unmatched opposite-side item has the same signed amount. The item could be omitted from the other input, '
        + 'recorded at a different amount or sign, duplicated, or affected by another issue. None of these is determined.',
      basis: {
        amount: item.amount,
        opposite_side: oppositeSide,
        unmatched_same_amount_count: 0,
        opposite_same_amount_count: oppositeAllSameAmount.length,
      },
    });
  } else if (nearest !== null && !nearest.is_outside_configured_window) {
    // This should not occur in an internally consistent maximum matching, but report the
    // evidence rather than inventing a cause if a manually edited snapshot is supplied.
    candidates.push({
      rule_id: 'SAME_AMOUNT_COUNTERPART_WITHIN_WINDOW',
      category: 'snapshot_inconsistency',
      possible_explanation:
        'An unmatched opposite-side item with the same signed amount is within the configured window. This is '
        + 'inconsistent with the stored matching result; regenerate the workpaper from the original CSVs before relying on it.',
      basis: {
        counterpart_item_id: nearest.item_id,
        counterpart_date: nearest.date,
        day_distance: nearest.day_distance,
        date_window_days: windowDays,
      },
    });
  }

  if (candidates.length === 0) {
    candidates.push({
      rule_id: 'NO_RULE_MATCHED',
      category: 'unresolved',
      possible_explanation: 'No deterministic candidate rule matched this item. Review the source record and both inputs.',
      basis: { amount: item.amount, date: item.date, side: item.side },
    });
  }
  candidates.forEach((candidate, index) => {
    candidate.rank = index + 1;
    candidate.status = 'CANDIDATE_ONLY';
  });

  return {
    run_id: result.run_id,
    item: {
      item_id: item.item_id,
      side: item.side,
      source_line: item.source_line,
      date: item.date,
      amount: item.amount,
      reference: item.reference,
      description: item.description,
      classification: 'UNMATCHED',
      rule: item.rule,
    },
    matching_context: {
      exact_signed_amount_required: true,
      date_window_days: windowDays,
      date_window_inclusive: true,
      one_to_one_only: true,
      decimal_places: result.inputs.decimal_places,
      nearest_opposite_unmatched_same_amount: nearest,
    },
    candidate_causes: candidates,
    user_context: context === undefined
      ? null
      : {
          text: cleanContextText(context).slice(0, 500),
          verified: false,
          used_for_matching_or_rule_selection: false,
        },
    requires_human_review: true,
    disclaimer: result.disclaimer,
  };
}
