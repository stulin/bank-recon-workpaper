// Original implementation for bank-recon-workpaper. See LICENSE.

export const PACKAGE_NAME = 'bank-recon-workpaper';
export const ENGINE_VERSION = '0.2.0';
export const SNAPSHOT_FORMAT = 'bank-recon-workpaper-snapshot';
export const SNAPSHOT_VERSION = 2;
export const SNAPSHOT_LEGACY_VERSIONS = [1];

export const MAX_INPUT_BYTES = 20 * 1024 * 1024;
export const MAX_CSV_BYTES = MAX_INPUT_BYTES;
export const MAX_SNAPSHOT_BYTES = 128 * 1024 * 1024;
export const MAX_DATA_ROWS = 50_000;
export const MAX_CELL_CHARS = 1_000_000;
export const MAX_DATE_WINDOW_DAYS = 366;
export const MAX_DECIMAL_PLACES = 6;
export const MAX_PREVIEW_IDS = 12;

export const MATCH_RULE = 'EXACT_SIGNED_AMOUNT_AND_DATE_WINDOW_1TO1';
export const UNMATCHED_RULE = 'NO_1TO1_EXACT_AMOUNT_MATCH_WITHIN_DATE_WINDOW';

export const DISCLAIMER =
  'This file is a comparison workpaper prepared for human review. It is not accounting, audit, tax, or legal advice, '
  + 'not an assurance or approval conclusion, and not proof that either source file is complete or accurate. '
  + 'The plugin does not post journal entries, approve transactions, or write back to any bank or ERP system.';

export const REVIEW_NOTICE =
  'Review every unmatched item and data-quality finding. Matching uses only exact signed amounts and a date window. '
  + 'The closing-balance indicator assumes the same currency and decimal places on both sides and equal opening balances.';
