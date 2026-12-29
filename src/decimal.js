// Original fixed-point amount handling for bank-recon-workpaper. See LICENSE.

import { fail } from './errors.js';
import { MAX_DECIMAL_PLACES } from './constants.js';

const CURRENCY_PREFIX = /^(?:CNY|RMB|USD|EUR|GBP|HKD|JPY|AUD|CAD|CHF|SGD|[$¥￥€£])/iu;
const CURRENCY_SUFFIX = /(?:CNY|RMB|USD|EUR|GBP|HKD|JPY|AUD|CAD|CHF|SGD)$/iu;
const GROUPED_INTEGER = /^(?:\d+|\d{1,3}(?:,\d{3})+)$/u;

export function assertDecimalPlaces(value) {
  if (!Number.isInteger(value) || value < 0 || value > MAX_DECIMAL_PLACES) {
    fail('INVALID_DECIMAL_PLACES', `decimal_places must be an integer from 0 to ${MAX_DECIMAL_PLACES}`);
  }
}

/**
 * Parse a decimal amount into a bigint number of minor units without using floating point.
 * Accepted forms include optional sign or parentheses for negatives, optional leading currency
 * code/symbol, and comma thousands separators. No rounding is performed.
 */
export function parseAmountToMinor(raw, decimalPlaces, location) {
  assertDecimalPlaces(decimalPlaces);
  if (typeof raw !== 'string' && typeof raw !== 'number') {
    fail('INVALID_AMOUNT', `${location}: amount is missing or not a number`);
  }
  let text = String(raw).normalize('NFKC').trim();
  if (text.length === 0) {
    fail('INVALID_AMOUNT', `${location}: amount is empty`);
  }
  text = text.replace(/[\s\u00a0\u202f]/gu, '');

  let negative = false;
  if (text.startsWith('(') && text.endsWith(')')) {
    negative = true;
    text = text.slice(1, -1);
  }
  let currencySeen = false;
  if (CURRENCY_SUFFIX.test(text)) {
    currencySeen = true;
    text = text.replace(CURRENCY_SUFFIX, '');
  }
  let signSeen = false;
  while (text.length > 0) {
    if (text.startsWith('+') || text.startsWith('-')) {
      if (signSeen) fail('INVALID_AMOUNT', `${location}: amount contains more than one sign`);
      if (negative) fail('INVALID_AMOUNT', `${location}: amount cannot use both parentheses and a sign`);
      signSeen = true;
      negative = text[0] === '-';
      text = text.slice(1);
      continue;
    }
    if (!currencySeen && CURRENCY_PREFIX.test(text)) {
      currencySeen = true;
      text = text.replace(CURRENCY_PREFIX, '');
      continue;
    }
    break;
  }
  if (text.length === 0) {
    fail('INVALID_AMOUNT', `${location}: amount has no digits`);
  }

  const pieces = /^([^.]*?)(?:\.(\d*))?$/u.exec(text);
  if (pieces === null) {
    fail('INVALID_AMOUNT', `${location}: amount is not a plain decimal number`);
  }
  const integerPart = pieces[1];
  let fractionPart = pieces[2] ?? '';
  if (integerPart.length === 0 || !GROUPED_INTEGER.test(integerPart)) {
    fail('INVALID_AMOUNT', `${location}: amount has an invalid integer part`);
  }
  if (fractionPart.length > decimalPlaces) {
    const extra = fractionPart.slice(decimalPlaces);
    if (!/^0+$/u.test(extra)) {
      fail('DECIMAL_PRECISION',
        `${location}: amount has more than ${decimalPlaces} decimal places and will not be rounded`);
    }
    fractionPart = fractionPart.slice(0, decimalPlaces);
  }
  fractionPart = fractionPart.padEnd(decimalPlaces, '0');

  const digits = integerPart.replaceAll(',', '') + fractionPart;
  let minor = BigInt(digits);
  if (minor === 0n) negative = false;
  if (negative) minor = -minor;
  return minor;
}

export function formatMinor(minor, decimalPlaces) {
  assertDecimalPlaces(decimalPlaces);
  if (typeof minor !== 'bigint') {
    fail('INTERNAL_AMOUNT', 'internal amount must be an integer number of minor units');
  }
  const negative = minor < 0n;
  let digits = (negative ? -minor : minor).toString();
  if (decimalPlaces > 0) {
    digits = digits.padStart(decimalPlaces + 1, '0');
    const integerPart = digits.slice(0, -decimalPlaces);
    const fractionPart = digits.slice(-decimalPlaces);
    return `${negative ? '-' : ''}${integerPart}.${fractionPart}`;
  }
  return `${negative ? '-' : ''}${digits}`;
}

export function absMinor(value) {
  return value < 0n ? -value : value;
}

export const AMOUNT_PATTERN = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/u;
