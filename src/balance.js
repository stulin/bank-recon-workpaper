// Standard bank-to-book balance reconciliation and opening-balance roll-forward.
// Pure arithmetic on already-normalized fixed-point rows. See LICENSE.

import { absMinor, formatMinor } from './decimal.js';

export const BALANCE_RECONCILIATION_BASIS =
  'Standard bank-to-book reconciliation using each side\'s final reported balance and the unmatched items from '
  + 'the exact signed-amount 1:1 comparison. "Add" lines are positive unmatched items on the opposite side; '
  + '"Less" lines are the absolute value of negative unmatched items. All imported rows are used; any supplied '
  + 'period labels the statement but does not filter rows or matching. Arithmetic only; not an assurance conclusion.';

function sumMinor(rows) {
  return rows.reduce((total, row) => total + row.amount_minor, 0n);
}

function sumPositiveMinor(rows) {
  let total = 0n;
  for (const row of rows) {
    if (row.amount_minor > 0n) total += row.amount_minor;
  }
  return total;
}

function sumNegativeAbsoluteMinor(rows) {
  let total = 0n;
  for (const row of rows) {
    if (row.amount_minor < 0n) total += absMinor(row.amount_minor);
  }
  return total;
}

function textOrNull(minor, decimalPlaces) {
  return minor === null ? null : formatMinor(minor, decimalPlaces);
}

function rollForward(rows, openingMinor, closingMinor, decimalPlaces) {
  const movement = sumMinor(rows);
  let computed = null;
  let difference = null;
  let status = 'UNAVAILABLE';
  if (openingMinor !== null) {
    computed = openingMinor + movement;
    if (closingMinor !== null) {
      difference = computed - closingMinor;
      status = difference === 0n ? 'TIES' : 'MISMATCH';
    }
  }
  return {
    opening_balance: textOrNull(openingMinor, decimalPlaces),
    movement: formatMinor(movement, decimalPlaces),
    computed_closing_balance: textOrNull(computed, decimalPlaces),
    reported_closing_balance: textOrNull(closingMinor, decimalPlaces),
    difference: textOrNull(difference, decimalPlaces),
    status,
  };
}

/**
 * Build the standard reconciliation statement from normalized rows and the matching result.
 * Missing balances remain null with an UNAVAILABLE roll-forward; no opening balance is assumed.
 */
export function buildBalanceReconciliation({
  bankRows,
  ledgerRows,
  bankUnmatchedRows,
  ledgerUnmatchedRows,
  bankClosingMinor,
  ledgerClosingMinor,
  bankOpeningMinor = null,
  ledgerOpeningMinor = null,
  decimalPlaces,
}) {
  const bookReceiptsNotBank = sumPositiveMinor(ledgerUnmatchedRows);
  const bookPaymentsNotBank = sumNegativeAbsoluteMinor(ledgerUnmatchedRows);
  const bankReceiptsNotBook = sumPositiveMinor(bankUnmatchedRows);
  const bankPaymentsNotBook = sumNegativeAbsoluteMinor(bankUnmatchedRows);

  const adjustedBank = bankClosingMinor === null
    ? null
    : bankClosingMinor + bookReceiptsNotBank - bookPaymentsNotBank;
  const adjustedBook = ledgerClosingMinor === null
    ? null
    : ledgerClosingMinor + bankReceiptsNotBook - bankPaymentsNotBook;

  let difference = null;
  let status = 'UNAVAILABLE';
  if (adjustedBank !== null && adjustedBook !== null) {
    difference = adjustedBank - adjustedBook;
    status = difference === 0n ? 'BALANCED' : 'DIFFERENCE_DETECTED';
  }

  return {
    basis: BALANCE_RECONCILIATION_BASIS,
    status,
    bank_statement_closing_balance: textOrNull(bankClosingMinor, decimalPlaces),
    add_book_receipts_not_bank: formatMinor(bookReceiptsNotBank, decimalPlaces),
    less_book_payments_not_bank: formatMinor(bookPaymentsNotBank, decimalPlaces),
    adjusted_bank_balance: textOrNull(adjustedBank, decimalPlaces),
    book_closing_balance: textOrNull(ledgerClosingMinor, decimalPlaces),
    add_bank_receipts_not_book: formatMinor(bankReceiptsNotBook, decimalPlaces),
    less_bank_payments_not_book: formatMinor(bankPaymentsNotBook, decimalPlaces),
    adjusted_book_balance: textOrNull(adjustedBook, decimalPlaces),
    difference: textOrNull(difference, decimalPlaces),
    movements: {
      bank_movement: formatMinor(sumMinor(bankRows), decimalPlaces),
      book_movement: formatMinor(sumMinor(ledgerRows), decimalPlaces),
    },
    roll_forward: {
      bank: rollForward(bankRows, bankOpeningMinor, bankClosingMinor, decimalPlaces),
      book: rollForward(ledgerRows, ledgerOpeningMinor, ledgerClosingMinor, decimalPlaces),
    },
  };
}
