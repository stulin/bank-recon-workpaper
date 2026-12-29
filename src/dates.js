// Original date normalization for bank-recon-workpaper. See LICENSE.

import { fail } from './errors.js';

const MS_PER_DAY = 86_400_000;
const MIN_YEAR = 1900;
const MAX_YEAR = 2200;
const SEPARATED = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/u;
const COMPACT = /^(\d{4})(\d{2})(\d{2})(?:[ T].*)?$/u;
const CHINESE = /^(\d{4})年(\d{1,2})月(\d{1,2})日(?:[ T].*)?$/u;

/** Parse a date into a whole number of UTC calendar days since 1970-01-01. */
export function parseDateToDay(raw, location) {
  if (typeof raw !== 'string') {
    fail('INVALID_DATE', `${location}: date is missing or not text`);
  }
  const text = raw.normalize('NFKC').trim();
  const match = SEPARATED.exec(text) ?? COMPACT.exec(text) ?? CHINESE.exec(text);
  if (match === null) {
    fail('INVALID_DATE',
      `${location}: date "${text.slice(0, 40)}" must use YYYY-MM-DD, YYYY/MM/DD, YYYY.MM.DD, YYYYMMDD, or YYYY年M月D日`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isInteger(year) || year < MIN_YEAR || year > MAX_YEAR) {
    fail('INVALID_DATE', `${location}: year must be from ${MIN_YEAR} to ${MAX_YEAR}`);
  }
  const milliseconds = Date.UTC(year, month - 1, day);
  const check = new Date(milliseconds);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    fail('INVALID_DATE', `${location}: date is not a valid calendar day`);
  }
  return Math.trunc(milliseconds / MS_PER_DAY);
}

export function dayToIso(day) {
  return new Date(day * MS_PER_DAY).toISOString().slice(0, 10);
}

export function daysBetween(a, b) {
  return Math.abs(a - b);
}
