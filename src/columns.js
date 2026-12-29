// Deterministic header-role detection and column-mapping validation. See LICENSE.

import { fail } from './errors.js';

export function normalizeHeader(raw) {
  return String(raw)
    .normalize('NFKC')
    .replace(/^\ufeff/u, '')
    .trim()
    .toLowerCase()
    .replace(/[（(]\s*(?:元|人民币|cny|rmb)\s*[)）]/gu, '')
    .replace(/[\s_-]+/gu, '');
}

export const ROLE_ALIASES = {
  date: [
    'date', 'transactiondate', 'txndate', 'valuedate', 'postingdate', 'bookingdate',
    '日期', '交易日期', '记账日期', '入账日期', '发生日期', '业务日期', '交易日',
  ],
  amount: [
    'amount', 'amt', 'transactionamount', 'signedamount',
    '金额', '发生额', '交易金额', '记账金额', '入账金额', '发生金额',
  ],
  reference: [
    'reference', 'ref', 'referenceno', 'referencenumber', 'transactionid', 'transactionref',
    'voucher', 'voucherno', 'voucherid', 'documentno',
    '凭证号', '凭证编号', '流水号', '交易流水号', '交易参考号', '业务参考号', '单据号', '参考号', '凭证字号',
  ],
  description: [
    'description', 'memo', 'narration', 'particulars', 'details', 'remark', 'remarks',
    '摘要', '摘要/描述', '备注', '交易摘要', '用途', '附言', '交易说明', '说明', '交易附言',
  ],
  balance: [
    'balance', 'runningbalance', 'closingbalance', 'currentbalance',
    '余额', '账户余额', '当前余额', '交易后余额', '结余', '余额（元）',
  ],
  receipt: [
    'receipt', 'receipts', 'receiptamount', 'deposit', 'deposits', 'depositamount',
    'inflow', 'moneyin', 'cashin', 'income',
    '收入', '收入金额', '收入发生额', '存入', '存入金额', '存入发生额', '收款', '收款金额', '收款发生额', '转入',
  ],
  payment: [
    'payment', 'payments', 'paymentamount', 'withdrawal', 'withdrawals', 'withdrawalamount',
    'outflow', 'moneyout', 'cashout', 'expense',
    '支出', '支出金额', '支出发生额', '支取', '支取金额', '取款', '取款金额', '取出', '付款', '付款金额', '付款发生额', '转出',
  ],
  debit: [
    'debit', 'debitamount', 'debitamounts',
    '借方', '借方金额', '借方发生额', '借方发生', '借方金额（元）',
  ],
  credit: [
    'credit', 'creditamount', 'credits',
    '贷方', '贷方金额', '贷方发生额', '贷方发生', '贷方金额（元）',
  ],
};

const ALIAS_TO_ROLE = new Map();
for (const [role, aliases] of Object.entries(ROLE_ALIASES)) {
  for (const alias of aliases) {
    const normalized = normalizeHeader(alias);
    if (ALIAS_TO_ROLE.has(normalized) && ALIAS_TO_ROLE.get(normalized) !== role) {
      throw new Error(`duplicate header alias "${alias}" for ${role} and ${ALIAS_TO_ROLE.get(normalized)}`);
    }
    ALIAS_TO_ROLE.set(normalized, role);
  }
}

export function classifyHeaders(headers) {
  const roles = new Map();
  headers.forEach((header, index) => {
    const role = ALIAS_TO_ROLE.get(normalizeHeader(header));
    if (role === undefined) return;
    if (!roles.has(role)) roles.set(role, []);
    roles.get(role).push(index);
  });
  return roles;
}

function only(roles, role) {
  const indexes = roles.get(role);
  return indexes?.length === 1 ? indexes[0] : null;
}

function optionalIndex(roles, role) {
  return only(roles, role);
}

function makeMapping(mode, { date, amount = null, increase = null, decrease = null, balance = null, reference = null, description = null }) {
  return {
    amount_mode: mode,
    columns: {
      date,
      amount,
      increase,
      decrease,
      balance,
      reference,
      description,
    },
  };
}

/**
 * Return deterministic mapping suggestions for one header row. For debit/credit
 * pairs, the bank side treats credit as positive/increase and debit as
 * negative/decrease; the ledger side treats debit as positive/increase and
 * credit as negative/decrease. The caller must still show/confirm the choice.
 */
export function suggestMappings(headers, side = 'bank') {
  const roles = classifyHeaders(headers);
  const date = only(roles, 'date');
  if (date === null) return [];
  const common = {
    date,
    balance: optionalIndex(roles, 'balance'),
    reference: optionalIndex(roles, 'reference'),
    description: optionalIndex(roles, 'description'),
  };
  const suggestions = [];
  const seen = new Set();
  const add = mapping => {
    const key = JSON.stringify(mapping.columns);
    if (seen.has(key)) return;
    seen.add(key);
    suggestions.push(mapping);
  };

  const amount = only(roles, 'amount');
  if (amount !== null) add(makeMapping('signed', { ...common, amount }));

  const receipt = only(roles, 'receipt');
  const payment = only(roles, 'payment');
  if (receipt !== null && payment !== null) {
    add(makeMapping('two_column', { ...common, increase: receipt, decrease: payment }));
  }

  const debit = only(roles, 'debit');
  const credit = only(roles, 'credit');
  if (debit !== null && credit !== null) {
    const increase = side === 'ledger' ? debit : credit;
    const decrease = side === 'ledger' ? credit : debit;
    add(makeMapping('two_column', { ...common, increase, decrease }));
  }
  return suggestions;
}

const MAPPING_KEYS = ['date', 'amount', 'increase', 'decrease', 'balance', 'reference', 'description'];

/** Validate and canonicalize an explicit/user-confirmed mapping. */
export function normalizeMapping(raw, headerLength) {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    fail('INVALID_MAPPING', 'Column mapping must be an object');
  }
  if (!Number.isInteger(headerLength) || headerLength < 1) {
    fail('INVALID_MAPPING', 'Header row is empty; cannot validate the column mapping');
  }
  const mode = raw.amount_mode;
  if (mode !== 'signed' && mode !== 'two_column') {
    fail('INVALID_MAPPING', 'amount_mode must be "signed" or "two_column"');
  }
  const columns = raw.columns;
  if (typeof columns !== 'object' || columns === null || Array.isArray(columns)) {
    fail('INVALID_MAPPING', 'Column mapping must contain a columns object');
  }
  const normalized = {};
  const used = new Map();
  for (const key of MAPPING_KEYS) {
    const value = columns[key] ?? null;
    if (value !== null) {
      if (!Number.isInteger(value) || value < 0 || value >= headerLength) {
        fail('MAPPING_COLUMN_OUT_OF_RANGE', `Mapped column "${key}" is outside the selected header row`);
      }
      if (used.has(value)) {
        fail('DUPLICATE_MAPPING_COLUMN', `Columns "${used.get(value)}" and "${key}" point to the same source column`);
      }
      used.set(value, key);
    }
    normalized[key] = value;
  }
  if (normalized.date === null) fail('MISSING_COLUMN', 'Mapping must include a date column');
  if (mode === 'signed') {
    if (normalized.amount === null) fail('MISSING_COLUMN', 'Signed mapping must include an amount column');
    if (normalized.increase !== null || normalized.decrease !== null) {
      fail('INVALID_MAPPING', 'Signed mapping must not include increase/decrease columns');
    }
  } else {
    if (normalized.amount !== null) fail('INVALID_MAPPING', 'Two-column mapping must not include a signed amount column');
    if (normalized.increase === null || normalized.decrease === null) {
      fail('MISSING_COLUMN', 'Two-column mapping must include both increase and decrease columns');
    }
  }
  return { amount_mode: mode, columns: normalized };
}
