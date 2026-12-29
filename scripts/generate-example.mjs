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
});
console.log(JSON.stringify({
  run_id: result.run_id,
  workpaper: result.workpaper_file,
  snapshot: result.snapshot_file,
  counts: result.counts,
  closing_status: result.closing_proof.status,
}, null, 2));
