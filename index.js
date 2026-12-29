// Original DSH host bundle entry for bank-recon-workpaper. See LICENSE.
// The plugin depends only on Node built-ins and the three local source modules below.

import {
  explainUnmatchedFromArgs,
  exportWorkpaperFromArgs,
  runReconciliation,
} from './src/service.js';

export const name = 'bank-recon-workpaper';
export const inject = ['tools', 'fs', 'sandboxPolicy'];

function sessionWriteContext(ctx, exec) {
  const request = {};
  if (exec?.agent?.session !== undefined) request.session = exec.agent.session;
  if (exec?.parent?.token !== undefined) request.parent = exec.parent.token;
  return {
    policy: ctx.sandboxPolicy.resolve(request),
    fileSystem: ctx.fs,
  };
}

const WRITE_TOOLS = new Set(['reconcile_bank_statements', 'export_reconciliation_workpaper']);

function bindWriteContext(tool, ctx) {
  if (!WRITE_TOOLS.has(tool.name)) return tool;
  return {
    ...tool,
    execute(args, exec) {
      return tool.execute(args, exec, sessionWriteContext(ctx, exec));
    },
  };
}

const nullableString = { oneOf: [{ type: 'string' }, { type: 'null' }] };

const countsSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'bank_rows', 'ledger_rows', 'matched_pairs', 'bank_unmatched', 'ledger_unmatched', 'unmatched_total',
  ],
  properties: {
    bank_rows: { type: 'integer' },
    ledger_rows: { type: 'integer' },
    matched_pairs: { type: 'integer' },
    bank_unmatched: { type: 'integer' },
    ledger_unmatched: { type: 'integer' },
    unmatched_total: { type: 'integer' },
  },
};

const boundarySchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'runs_locally', 'network_calls', 'model_calls', 'automatic_postings', 'bank_or_erp_write_back', 'requires_human_review',
  ],
  properties: {
    runs_locally: { type: 'boolean' },
    network_calls: { type: 'boolean' },
    model_calls: { type: 'boolean' },
    automatic_postings: { type: 'boolean' },
    bank_or_erp_write_back: { type: 'boolean' },
    requires_human_review: { type: 'boolean' },
  },
};

const qualityPreviewItemSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['sheet', 'source_line', 'code', 'message'],
  properties: {
    sheet: { type: 'string', enum: ['Bank', 'GL'] },
    source_line: { type: 'integer' },
    code: { type: 'string' },
    message: { type: 'string' },
  },
};

const rollForwardSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'opening_balance', 'movement', 'computed_closing_balance', 'reported_closing_balance', 'difference', 'status',
  ],
  properties: {
    opening_balance: nullableString,
    movement: { type: 'string' },
    computed_closing_balance: nullableString,
    reported_closing_balance: nullableString,
    difference: nullableString,
    status: { type: 'string', enum: ['TIES', 'MISMATCH', 'UNAVAILABLE'] },
  },
};

const balanceReconciliationSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'basis', 'status', 'bank_statement_closing_balance',
    'add_book_receipts_not_bank', 'less_book_payments_not_bank', 'adjusted_bank_balance',
    'book_closing_balance', 'add_bank_receipts_not_book', 'less_bank_payments_not_book',
    'adjusted_book_balance', 'difference', 'movements', 'roll_forward',
  ],
  properties: {
    basis: { type: 'string' },
    status: { type: 'string', enum: ['BALANCED', 'DIFFERENCE_DETECTED', 'UNAVAILABLE'] },
    bank_statement_closing_balance: nullableString,
    add_book_receipts_not_bank: { type: 'string' },
    less_book_payments_not_bank: { type: 'string' },
    adjusted_bank_balance: nullableString,
    book_closing_balance: nullableString,
    add_bank_receipts_not_book: { type: 'string' },
    less_bank_payments_not_book: { type: 'string' },
    adjusted_book_balance: nullableString,
    difference: nullableString,
    movements: {
      type: 'object',
      additionalProperties: false,
      required: ['bank_movement', 'book_movement'],
      properties: {
        bank_movement: { type: 'string' },
        book_movement: { type: 'string' },
      },
    },
    roll_forward: {
      type: 'object',
      additionalProperties: false,
      required: ['bank', 'book'],
      properties: {
        bank: rollForwardSchema,
        book: rollForwardSchema,
      },
    },
  },
};

const reconcileOutputSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'run_id', 'created_at', 'workpaper_file', 'snapshot_file', 'inputs', 'counts', 'amounts',
    'closing_proof', 'balance_reconciliation', 'quality', 'unmatched_sample_ids',
    'unmatched_sample_truncated', 'boundary', 'disclaimer',
  ],
  properties: {
    run_id: { type: 'string' },
    created_at: { type: 'string' },
    workpaper_file: { type: 'string' },
    snapshot_file: { type: 'string' },
    inputs: {
      type: 'object',
      additionalProperties: false,
      required: [
        'bank_file', 'ledger_file', 'bank_sha256', 'ledger_sha256', 'date_window_days', 'decimal_places',
        'account_label', 'period_start', 'period_end', 'currency',
        'bank_opening_balance', 'ledger_opening_balance',
      ],
      properties: {
        bank_file: { type: 'string' },
        ledger_file: { type: 'string' },
        bank_sha256: { type: 'string' },
        ledger_sha256: { type: 'string' },
        date_window_days: { type: 'integer' },
        decimal_places: { type: 'integer' },
        account_label: nullableString,
        period_start: nullableString,
        period_end: nullableString,
        currency: nullableString,
        bank_opening_balance: nullableString,
        ledger_opening_balance: nullableString,
      },
    },
    counts: countsSchema,
    amounts: {
      type: 'object',
      additionalProperties: false,
      required: ['scale', 'matched_net', 'matched_gross_absolute', 'bank_unmatched_net', 'ledger_unmatched_net'],
      properties: {
        scale: { type: 'integer' },
        matched_net: { type: 'string' },
        matched_gross_absolute: { type: 'string' },
        bank_unmatched_net: { type: 'string' },
        ledger_unmatched_net: { type: 'string' },
      },
    },
    closing_proof: {
      type: 'object',
      additionalProperties: false,
      required: [
        'status', 'basis', 'bank_closing_balance', 'bank_unmatched_net', 'bank_adjusted_balance',
        'ledger_closing_balance', 'ledger_unmatched_net', 'ledger_adjusted_balance', 'difference',
        'same_currency_and_scale_assumed', 'equal_opening_balances_assumed',
      ],
      properties: {
        status: { type: 'string' },
        basis: { type: 'string' },
        bank_closing_balance: nullableString,
        bank_unmatched_net: { type: 'string' },
        bank_adjusted_balance: nullableString,
        ledger_closing_balance: nullableString,
        ledger_unmatched_net: { type: 'string' },
        ledger_adjusted_balance: nullableString,
        difference: nullableString,
        same_currency_and_scale_assumed: { type: 'boolean' },
        equal_opening_balances_assumed: { type: 'boolean' },
      },
    },
    balance_reconciliation: balanceReconciliationSchema,
    quality: {
      type: 'object',
      additionalProperties: false,
      required: ['issue_count', 'balance_checks_performed', 'balance_checks_failed', 'preview'],
      properties: {
        issue_count: { type: 'integer' },
        balance_checks_performed: { type: 'integer' },
        balance_checks_failed: { type: 'integer' },
        preview: { type: 'array', items: qualityPreviewItemSchema },
      },
    },
    unmatched_sample_ids: { type: 'array', items: { type: 'string' } },
    unmatched_sample_truncated: { type: 'boolean' },
    boundary: boundarySchema,
    disclaimer: { type: 'string' },
  },
};

const nearCounterpartSchema = {
  oneOf: [
    { type: 'null' },
    {
      type: 'object',
      additionalProperties: false,
      required: ['item_id', 'date', 'amount', 'day_distance', 'is_outside_configured_window', 'candidate_count'],
      properties: {
        item_id: { type: 'string' },
        date: { type: 'string' },
        amount: { type: 'string' },
        day_distance: { type: 'integer' },
        is_outside_configured_window: { type: 'boolean' },
        candidate_count: { type: 'integer' },
      },
    },
  ],
};

const explainOutputSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'run_id', 'item', 'matching_context', 'candidate_causes', 'user_context', 'requires_human_review', 'disclaimer',
  ],
  properties: {
    run_id: { type: 'string' },
    item: {
      type: 'object',
      additionalProperties: false,
      required: ['item_id', 'side', 'source_line', 'date', 'amount', 'reference', 'description', 'classification', 'rule'],
      properties: {
        item_id: { type: 'string' },
        side: { type: 'string', enum: ['BANK', 'LEDGER'] },
        source_line: { type: 'integer' },
        date: { type: 'string' },
        amount: { type: 'string' },
        reference: { type: 'string' },
        description: { type: 'string' },
        classification: { type: 'string' },
        rule: { type: 'string' },
      },
    },
    matching_context: {
      type: 'object',
      additionalProperties: false,
      required: [
        'exact_signed_amount_required', 'date_window_days', 'date_window_inclusive', 'one_to_one_only',
        'decimal_places', 'nearest_opposite_unmatched_same_amount',
      ],
      properties: {
        exact_signed_amount_required: { type: 'boolean' },
        date_window_days: { type: 'integer' },
        date_window_inclusive: { type: 'boolean' },
        one_to_one_only: { type: 'boolean' },
        decimal_places: { type: 'integer' },
        nearest_opposite_unmatched_same_amount: nearCounterpartSchema,
      },
    },
    candidate_causes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['rule_id', 'category', 'possible_explanation', 'basis', 'rank', 'status'],
        properties: {
          rule_id: { type: 'string' },
          category: { type: 'string' },
          possible_explanation: { type: 'string' },
          basis: { type: 'object', additionalProperties: true },
          rank: { type: 'integer' },
          status: { type: 'string' },
        },
      },
    },
    user_context: {
      oneOf: [
        { type: 'null' },
        {
          type: 'object',
          additionalProperties: false,
          required: ['text', 'verified', 'used_for_matching_or_rule_selection'],
          properties: {
            text: { type: 'string' },
            verified: { type: 'boolean' },
            used_for_matching_or_rule_selection: { type: 'boolean' },
          },
        },
      ],
    },
    requires_human_review: { type: 'boolean' },
    disclaimer: { type: 'string' },
  },
};

const exportOutputSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['run_id', 'created_at', 'workpaper_file', 'source_snapshot', 'counts', 'boundary', 'disclaimer'],
  properties: {
    run_id: { type: 'string' },
    created_at: { type: 'string' },
    workpaper_file: { type: 'string' },
    source_snapshot: { type: 'string' },
    counts: countsSchema,
    boundary: boundarySchema,
    disclaimer: { type: 'string' },
  },
};

function renderReconciliation(_args, value) {
  const { counts, quality, closing_proof: proof, balance_reconciliation: balance } = value;
  const lines = [
    `XLSX workpaper: ${value.workpaper_file}`,
    `Companion JSON snapshot: ${value.snapshot_file}`,
    `Run: ${value.run_id}`,
    `Rows: bank ${counts.bank_rows}, general ledger ${counts.ledger_rows}; matched pairs ${counts.matched_pairs}; `
      + `unmatched ${counts.unmatched_total} (bank ${counts.bank_unmatched}, ledger ${counts.ledger_unmatched}).`,
    `Standard bank reconciliation: ${balance.status}; difference: `
      + `${balance.difference === null ? 'not available' : balance.difference}; adjusted bank `
      + `${balance.adjusted_bank_balance ?? 'not available'}; adjusted book ${balance.adjusted_book_balance ?? 'not available'}.`,
    `Opening-balance roll-forward: bank ${balance.roll_forward.bank.status}; book ${balance.roll_forward.book.status}.`,
    `Legacy closing-balance indicator (assumes equal opening balances): ${proof.status}; difference: `
      + `${proof.difference === null ? 'not available' : proof.difference}.`,
    `Data-quality findings: ${quality.issue_count}; running-balance checks performed ${quality.balance_checks_performed}, `
      + `failed ${quality.balance_checks_failed}.`,
  ];
  if (value.unmatched_sample_ids.length > 0) {
    lines.push(
      `Unmatched sample IDs: ${value.unmatched_sample_ids.join(', ')}`
      + `${value.unmatched_sample_truncated ? ' (sample truncated; full list is in the workbook and snapshot)' : ''}.`,
    );
  }
  lines.push(
    'No network or model calls, automatic postings, approvals, or bank/ERP write-back. '
    + 'This is a review workpaper, not an audit or assurance conclusion; human review is required.',
  );
  return [{ type: 'text', text: lines.join('\n') }];
}

function boundedText(value, limit = 400) {
  const text = String(value ?? '').replace(/\s+/gu, ' ').trim();
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

function renderExplanation(_args, value) {
  const { item } = value;
  const lines = [
    `${item.item_id} (${item.side === 'BANK' ? 'bank' : 'general ledger'}, source line ${item.source_line}): `
      + `${item.date}, ${item.amount}.`,
    `Reference: ${boundedText(item.reference) || '(none)'}`,
    `Description: ${boundedText(item.description) || '(none)'}`,
    'Candidate causes (not findings):',
  ];
  for (const candidate of value.candidate_causes) {
    lines.push(`${candidate.rank}. [${candidate.rule_id}] ${candidate.possible_explanation}`);
  }
  if (value.user_context !== null) {
    lines.push(`Caller context (unverified, not used for matching): ${boundedText(value.user_context.text)}`);
  }
  lines.push('Candidate-only evidence. The cause is not determined; human review is required.');
  return [{ type: 'text', text: lines.join('\n') }];
}

function renderExport(_args, value) {
  return [{
    type: 'text',
    text: `XLSX workpaper re-exported: ${value.workpaper_file}\nRun: ${value.run_id}\n`
      + `Source snapshot: ${value.source_snapshot}\nNo overwrite occurred; human review is still required.`,
  }];
}

const TOOL_DEFINITIONS = [
  {
    name: 'reconcile_bank_statements',
    host: 'independent',
    description:
      'Compare a local bank statement with a local general-ledger extract (CSV or XLSX) by exact signed amount and an '
      + 'inclusive date window. XLSX inputs use deterministic header/column detection. Matches only 1:1 pairs. Writes a new XLSX workpaper and a companion JSON snapshot, then returns '
      + 'It also builds a standard bank reconciliation statement and opening-balance roll-forward from optional '
      + 'account, period, currency, and opening-balance labels; the period does not filter rows or matching. '
      + 'Returns bounded counts, summary amounts, standard reconciliation status, quality findings, and sample '
      + 'unmatched IDs without statement descriptions. '
      + 'Existing files are never overwritten. No network or model calls, automatic postings, approvals, or bank/ERP '
      + 'write-back; the output is for human review and is not an audit, assurance, or approval conclusion.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['bank_file', 'ledger_file'],
      properties: {
        bank_file: {
          type: 'string',
          description:
            'Absolute local path to the bank statement (.csv or .xlsx, no macros). Requires a date column and either '
            + 'a signed amount column or separate receipt/payment or debit/credit columns; optional reference, '
            + 'description, and balance columns. XLSX files are read locally with header/column auto-detection. '
            + 'English and Chinese header aliases are listed in the plugin README. Amounts must be decimal values, not formulas.',
        },
        ledger_file: {
          type: 'string',
          description:
            'Absolute local path to the general-ledger extract (.csv or .xlsx, no macros). Uses the same currency and '
            + 'decimal places as the bank file. For separate debit/credit columns, the ledger side treats debit as '
            + 'positive/increase and credit as negative/decrease. Must be a different file from bank_file.',
        },
        output_file: {
          type: 'string',
          description:
            'Optional absolute path for the new .xlsx workpaper. It must not already exist. Defaults to a timestamped '
            + 'file beside bank_file. The snapshot is written beside it as <output-stem>.workpaper.json.',
        },
        date_window_days: {
          type: 'integer',
          minimum: 0,
          maximum: 366,
          default: 3,
          description: 'Maximum absolute calendar-day difference for a match; the endpoints are inclusive. Default 3.',
        },
        decimal_places: {
          type: 'integer',
          minimum: 0,
          maximum: 6,
          default: 2,
          description:
            'Decimal places used by both files. Default 2. More non-zero fractional digits than this are rejected; '
            + 'no rounding is performed.',
        },
        account_label: {
          type: 'string',
          maxLength: 200,
          description:
            'Optional account/entity label shown on the standard reconciliation statement and stored in the snapshot. '
            + 'It is descriptive metadata and does not affect matching.',
        },
        period_start: {
          type: 'string',
          description:
            'Optional reporting period start date (YYYY-MM-DD). Supply together with period_end. The period labels the '
            + 'statement and supports review checks; it does not filter rows or matching.',
        },
        period_end: {
          type: 'string',
          description:
            'Optional reporting period end date (YYYY-MM-DD), inclusive. Must not be before period_start.',
        },
        currency: {
          type: 'string',
          pattern: '^[A-Za-z]{3}$',
          description:
            'Optional three-letter currency label such as CNY or USD, stored uppercase. No conversion or currency '
            + 'validation is performed; both sides are still assumed to use the same currency.',
        },
        bank_opening_balance: {
          type: 'string',
          description:
            'Optional bank opening balance as exact decimal text (for example "10000.00"). Never assumed to be zero '
            + 'when omitted. Used only for the opening-balance roll-forward; no rounding is performed.',
        },
        ledger_opening_balance: {
          type: 'string',
          description:
            'Optional book (general ledger) opening balance as exact decimal text. Never assumed to be zero when '
            + 'omitted. Used only for the opening-balance roll-forward; no rounding is performed.',
        },
      },
    },
    output: { schema: reconcileOutputSchema, render: renderReconciliation },
    isConcurrencySafe: () => false,
    execute(args, exec, writeContext) {
      return runReconciliation(args, exec?.signal, writeContext);
    },
  },
  {
    name: 'explain_unmatched_item',
    host: 'independent',
    description:
      'Return deterministic facts and candidate-only causes for one unmatched item in a snapshot written by '
      + 'reconcile_bank_statements. Evidence comes from same signed amounts, date distances, match status, and keyword '
      + 'rules. Optional caller context is echoed as unverified and never changes matching or candidate selection. '
      + 'The item cause is not determined and no approval is made; human review is required.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['snapshot_file', 'item_id'],
      properties: {
        snapshot_file: {
          type: 'string',
          description: 'Absolute local path to the .workpaper.json snapshot written by this plugin.',
        },
        item_id: {
          type: 'string',
          description: 'Unmatched item ID shown in the workbook or returned by reconcile_bank_statements, for example B000003 or G000002.',
        },
        context: {
          type: 'string',
          description: 'Optional note up to 500 characters. Echoed as unverified; not used to compute matching or choose rules.',
        },
      },
    },
    output: { schema: explainOutputSchema, render: renderExplanation },
    isConcurrencySafe: () => true,
    execute(args, exec) {
      return explainUnmatchedFromArgs(args, exec?.signal);
    },
  },
  {
    name: 'export_reconciliation_workpaper',
    host: 'independent',
    description:
      'Rebuild a fresh XLSX workpaper from a local JSON snapshot written by this plugin, without changing the '
      + 'comparison or rereading the original source files. Writes only to a new output path and never overwrites. '
      + 'The result remains a human-review workpaper, not an audit, assurance, or approval conclusion.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['snapshot_file', 'output_file'],
      properties: {
        snapshot_file: {
          type: 'string',
          description: 'Absolute local path to the .workpaper.json snapshot written by this plugin.',
        },
        output_file: {
          type: 'string',
          description: 'Absolute path for the new .xlsx workpaper. It must not already exist.',
        },
      },
    },
    output: { schema: exportOutputSchema, render: renderExport },
    isConcurrencySafe: () => true,
    execute(args, exec, writeContext) {
      return exportWorkpaperFromArgs(args, exec?.signal, writeContext);
    },
  },
];

export function apply(ctx) {
  ctx.effect(() => {
    const disposers = TOOL_DEFINITIONS.map(tool => ctx.tools.register(bindWriteContext(tool, ctx)));
    return () => {
      for (const dispose of disposers.reverse()) {
        try {
          dispose();
        } catch {
          // Teardown continues so a single stale registration cannot block the others.
        }
      }
    };
  }, 'bank-recon-workpaper: register tools');
}
