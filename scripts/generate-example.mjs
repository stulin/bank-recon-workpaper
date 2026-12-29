// Regenerate the sample workpaper from the two example CSV files.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runReconciliation } from '../src/service.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const result = await runReconciliation({
  bank_file: path.join(root, 'examples', 'bank-statement.csv'),
  ledger_file: path.join(root, 'examples', 'general-ledger.csv'),
  output_file: path.join(root, 'examples', 'reconciliation-workpaper.xlsx'),
  date_window_days: 3,
  decimal_places: 2,
  account_label: '公开示例：某公司银行存款',
  period_start: '2026-03-01',
  period_end: '2026-03-31',
  currency: 'CNY',
  bank_opening_balance: '10000.00',
  ledger_opening_balance: '10000.00',
});
console.log(JSON.stringify({
  run_id: result.run_id,
  workpaper: result.workpaper_file,
  snapshot: result.snapshot_file,
  counts: result.counts,
  closing_status: result.closing_proof.status,
  standard_status: result.balance_reconciliation.status,
  standard_difference: result.balance_reconciliation.difference,
  roll_forward: {
    bank: result.balance_reconciliation.roll_forward.bank.status,
    book: result.balance_reconciliation.roll_forward.book.status,
  },
}, null, 2));
