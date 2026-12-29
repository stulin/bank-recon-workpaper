const TOKEN = document.querySelector('meta[name="bank-recon-token"]').content;
const $ = id => document.getElementById(id);

const state = {
  files: { bank: null, ledger: null },
  busy: false,
  lastRun: null,
  samplePrefill: false,
};

const SIDE_LABEL = { bank: '银行流水', ledger: '总账' };
const SAMPLE_DEFAULTS = {
  'account-label': '公开示例：某公司银行存款',
  currency: 'CNY',
  'period-start': '2026-03-01',
  'period-end': '2026-03-31',
  'bank-opening': '10000.00',
  'ledger-opening': '10000.00',
};
const CONTEXT_FIELDS = {
  'account-label': 'account_label',
  currency: 'currency',
  'period-start': 'period_start',
  'period-end': 'period_end',
  'bank-opening': 'bank_opening_balance',
  'ledger-opening': 'ledger_opening_balance',
};
const MODE_LABEL = { signed: '单列带符号金额', two_column: '两列（增加 / 减少）' };
const MAPPING_LABELS = {
  date: '日期',
  amount: '带符号金额',
  increase: '增加列（正数）',
  decrease: '减少列（负数）',
  balance: '余额（可选）',
  reference: '参考号 / 流水号（可选）',
  description: '摘要 / 描述（可选）',
};
const OPTIONAL_FIELDS = ['balance', 'reference', 'description'];
const REQUIRED_FIELDS = {
  signed: ['date', 'amount'],
  two_column: ['date', 'increase', 'decrease'],
};
const QUALITY_LABELS = {
  BALANCE_CONTINUITY: '连续余额断点',
  OPENING_BALANCE_MISMATCH: '期初滚算不衔接',
  DUPLICATE_EXACT_ROW: '完全重复行（可能重复，也可能真实发生）',
  DATE_OUTSIDE_PERIOD: '日期超出所填期间',
  SIGN_OR_DIRECTION_HINT: '金额方向提示',
  UNMAPPED_NONEMPTY_ROWS: '未映射内容提示',
};
const CANDIDATE_LABELS = {
  TIMING_WINDOW_CANDIDATE: '时间窗口候选',
  BANK_FEE_OR_INTEREST_KEYWORD: '银行费用/利息关键词候选',
  TIMING_KEYWORD: '未达项关键词候选',
  SAME_AMOUNT_ALREADY_MATCHED: '同金额已匹配候选',
  NO_UNMATCHED_SAME_AMOUNT_ON_OTHER_SIDE: '对方侧无同金额未匹配项',
  SAME_AMOUNT_COUNTERPART_WITHIN_WINDOW: '窗口内存在同金额未匹配项（快照不一致）',
  NO_RULE_MATCHED: '未命中确定性候选规则',
};

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/gu, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]));
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function api(path, options = {}) {
  const headers = new Headers(options.headers ?? {});
  headers.set('X-Bank-Recon-Token', TOKEN);
  return fetch(path, { ...options, headers }).then(async response => {
    const text = await response.text();
    let payload = null;
    try {
      payload = text === '' ? null : JSON.parse(text);
    } catch {
      payload = null;
    }
    if (!response.ok) {
      const message = payload?.error?.message ?? `请求失败（HTTP ${response.status}）`;
      throw new Error(message);
    }
    return payload;
  });
}

function postJson(path, payload) {
  return api(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

function showError(message) {
  const banner = $('error');
  banner.textContent = message;
  banner.classList.remove('hidden');
}

function clearError() {
  $('error').classList.add('hidden');
  $('error').textContent = '';
}

function setRunStatus(message, kind = '') {
  const el = $('run-status');
  el.textContent = message;
  el.className = `run-status${kind ? ` ${kind}` : ''}`;
}

function setSideStatus(side, message, kind = '') {
  const el = $(`${side}-status`);
  el.textContent = message;
  el.className = `status${kind ? ` ${kind}` : ''}`;
}

function currentSheet(file) {
  return file.inspection.sheets.find(sheet => sheet.name === file.selectedSheetName)
    ?? file.inspection.sheets[0];
}

function emptyMapping() {
  return {
    amount_mode: 'signed',
    columns: {
      date: null,
      amount: null,
      increase: null,
      decrease: null,
      balance: null,
      reference: null,
      description: null,
    },
  };
}

function normalizeMappingShape(raw) {
  const base = emptyMapping();
  if (!raw || typeof raw !== 'object') return base;
  const mode = raw.amount_mode === 'two_column' ? 'two_column' : 'signed';
  base.amount_mode = mode;
  for (const key of Object.keys(base.columns)) {
    const value = raw.columns?.[key];
    base.columns[key] = Number.isInteger(value) ? value : null;
  }
  if (mode === 'signed') {
    base.columns.increase = null;
    base.columns.decrease = null;
  } else {
    base.columns.amount = null;
  }
  return base;
}

function mappingStructurallyValid(mapping, width) {
  if (!mapping || !['signed', 'two_column'].includes(mapping.amount_mode)) return false;
  const required = REQUIRED_FIELDS[mapping.amount_mode];
  const used = new Set();
  for (const role of [...required, ...OPTIONAL_FIELDS]) {
    const value = mapping.columns?.[role] ?? null;
    if (value === null) {
      if (required.includes(role)) return false;
      continue;
    }
    if (!Number.isInteger(value) || value < 0 || value >= width || used.has(value)) return false;
    used.add(value);
  }
  return true;
}

function mappingStorageKey(side, headers) {
  return `bank-recon-workpaper:mapping:v1:${side}:${JSON.stringify(headers)}`;
}

function loadSavedMapping(side, headers, width) {
  try {
    const saved = JSON.parse(localStorage.getItem(mappingStorageKey(side, headers)) ?? 'null');
    if (saved && mappingStructurallyValid(saved, width)) return normalizeMappingShape(saved);
  } catch {
    // localStorage can be disabled; suggestions still work.
  }
  return null;
}

function saveMapping(side, file) {
  try {
    const sheet = currentSheet(file);
    localStorage.setItem(mappingStorageKey(side, sheet.headers), JSON.stringify(file.mapping));
  } catch {
    // Saving a convenience mapping is optional.
  }
}

function initialMapping(side, sheet) {
  const width = sheet.headers.length;
  const saved = loadSavedMapping(side, sheet.headers, width);
  if (saved) return saved;
  const suggestion = sheet.suggestions?.[0];
  if (suggestion && mappingStructurallyValid(suggestion, width)) return normalizeMappingShape(suggestion);
  return emptyMapping();
}

function registerFile(side, response) {
  const inspection = response.inspection;
  const sheets = inspection.sheets;
  const selected = sheets.find(sheet => !sheet.hidden && sheet.suggestions?.length > 0)
    ?? sheets.find(sheet => !sheet.hidden)
    ?? sheets[0];
  if (!selected) throw new Error('文件中没有可读取的工作表');
  const file = {
    uploadId: response.upload_id,
    fileName: response.file_name,
    format: response.format,
    bytes: response.bytes,
    inspection,
    selectedSheetName: selected.name,
    mapping: initialMapping(side, selected),
  };
  state.files[side] = file;
  setSideStatus(side, '已加载', 'ok');
  renderFileCard(side);
  updateRunState();
}

function formatBytes(bytes) {
  if (typeof bytes !== 'number') return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function columnOptions(side, role, headers, current) {
  const optional = OPTIONAL_FIELDS.includes(role);
  const parts = [`<option value="">${optional ? '不映射' : '请选择…'}</option>`];
  headers.forEach((header, index) => {
    const label = `${index + 1}. ${header || '（空表头）'}`;
    parts.push(`<option value="${index}"${current === index ? ' selected' : ''}>${escapeHtml(label)}</option>`);
  });
  return parts.join('');
}

function mappingSelect(side, role, headers, current) {
  return `<div class="field"><label for="${side}-map-${role}">${escapeHtml(MAPPING_LABELS[role])}</label>`
    + `<select id="${side}-map-${role}" data-map-side="${side}" data-map-role="${role}">`
    + `${columnOptions(side, role, headers, current)}</select></div>`;
}

function previewTable(side, sheet, mapping) {
  const headers = sheet.headers;
  const visibleColumns = Math.min(headers.length, 12);
  if (visibleColumns === 0) return '';
  const mapped = new Set(Object.values(mapping.columns).filter(value => Number.isInteger(value)));
  const headerCells = [];
  for (let index = 0; index < visibleColumns; index += 1) {
    headerCells.push(`<th class="${mapped.has(index) ? 'mapped-col' : ''}">${escapeHtml(`${index + 1}. ${headers[index] || '（空表头）'}`)}</th>`);
  }
  const bodyRows = (sheet.preview_rows ?? []).map(row => {
    const cells = [];
    for (let index = 0; index < visibleColumns; index += 1) {
      const value = row.cells?.[index] ?? '';
      cells.push(`<td class="${mapped.has(index) ? 'mapped-col' : ''}">${escapeHtml(value)}</td>`);
    }
    return `<tr><td>${escapeHtml(row.row_number)}</td>${cells.join('')}</tr>`;
  }).join('');
  const truncatedNote = headers.length > visibleColumns
    ? `<p class="field-note">预览仅显示前 ${visibleColumns} 列；下拉框包含全部 ${headers.length} 列。</p>`
    : '';
  return `<div class="preview-wrap"><p class="preview-title">工作表预览（高亮为当前映射列；行号是 Excel 行号 / CSV 物理行号）</p>`
    + `<div class="table-scroll"><table><thead><tr><th>行号</th>${headerCells.join('')}</tr></thead><tbody>${bodyRows}</tbody></table></div>`
    + `${truncatedNote}</div>`;
}

function renderFileCard(side) {
  const file = state.files[side];
  const details = $(`${side}-details`);
  if (!file) {
    details.classList.add('hidden');
    details.innerHTML = '';
    setSideStatus(side, '未选择');
    return;
  }
  const sheets = file.inspection.sheets;
  const sheet = currentSheet(file);
  const mapping = file.mapping;
  const headerOptions = sheets.map(entry => {
    const hidden = entry.hidden ? '（隐藏）' : '';
    const suggestion = entry.suggestions?.length ? ' · 已识别表头' : '';
    return `<option value="${escapeHtml(entry.name ?? '')}"${entry.name === sheet.name ? ' selected' : ''}>${escapeHtml(`${entry.display_name}${hidden}${suggestion}`)}</option>`;
  }).join('');
  const sheetControl = sheets.length > 1
    ? `<div class="field full"><label for="${side}-sheet">工作表</label><select id="${side}-sheet" data-sheet-side="${side}">${headerOptions}</select></div>`
    : '';
  const signedFields = mapping.amount_mode === 'signed'
    ? mappingSelect(side, 'amount', sheet.headers, mapping.columns.amount)
    : `${mappingSelect(side, 'increase', sheet.headers, mapping.columns.increase)}${mappingSelect(side, 'decrease', sheet.headers, mapping.columns.decrease)}`;
  const mappingFields = `${mappingSelect(side, 'date', sheet.headers, mapping.columns.date)}${signedFields}`
    + `${OPTIONAL_FIELDS.map(role => mappingSelect(side, role, sheet.headers, mapping.columns[role])).join('')}`;
  const modeNote = mapping.amount_mode === 'two_column'
    ? '两列模式下，增加列与减少列都应为非负金额；若两侧同时有非零金额，插件会报错而不会猜测方向。'
    : '带符号金额模式要求一列正负数；若源表是收入/支出或借方/贷方两列，请切换模式。';
  const multipleSheetsNote = sheets.length > 1
    ? `<p class="field-note">检测到 ${sheets.length} 个工作表；可手动切换，映射会随表和表头重新建议。</p>` : '';
  details.classList.remove('hidden');
  details.innerHTML = `
    <div class="file-name-row">
      <span class="file-name">${escapeHtml(file.fileName)}</span>
      <span class="meta-chip">${escapeHtml(file.format.toUpperCase())}</span>
      <span class="meta-chip">${escapeHtml(formatBytes(file.bytes))}</span>
    </div>
    <div class="field-grid">
      ${sheetControl}
      <div class="field"><label for="${side}-map-mode">金额模式</label>
        <select id="${side}-map-mode" data-map-side="${side}" data-map-role="amount_mode">
          <option value="signed"${mapping.amount_mode === 'signed' ? ' selected' : ''}>${MODE_LABEL.signed}</option>
          <option value="two_column"${mapping.amount_mode === 'two_column' ? ' selected' : ''}>${MODE_LABEL.two_column}</option>
        </select>
      </div>
      <div class="field"><label>表头行</label><input type="text" value="${sheet.header_row ?? '未识别'}" readonly></div>
      ${mappingFields}
      <p class="field-note full">${escapeHtml(modeNote)} 银行流水通常“贷方/收入=增加，借方/支出=减少”；总账现金通常“借方=增加，贷方=减少”。请以你的源文件口径为准。</p>
      ${multipleSheetsNote}
    </div>
    ${previewTable(side, sheet, mapping)}
  `;
}

async function loadSample(side) {
  clearError();
  setSideStatus(side, '加载中…');
  try {
    const response = await postJson('/api/sample', { side });
    registerFile(side, response);
  } catch (error) {
    setSideStatus(side, '加载失败', 'error');
    showError(`${SIDE_LABEL[side]}示例加载失败：${error.message}`);
  }
}

async function uploadFile(side, file) {
  clearError();
  setSideStatus(side, '读取中…');
  try {
    const response = await api(`/api/upload?side=${side}&name=${encodeURIComponent(file.name)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: file,
    });
    clearSampleDefaults();
    registerFile(side, response);
  } catch (error) {
    setSideStatus(side, '读取失败', 'error');
    showError(`${SIDE_LABEL[side]}文件加载失败：${error.message}`);
  }
}

function setSampleContextNote(visible) {
  $('sample-context-note').classList.toggle('hidden', !visible);
}

function fillSampleDefaults() {
  for (const [id, value] of Object.entries(SAMPLE_DEFAULTS)) $(id).value = value;
  state.samplePrefill = true;
  setSampleContextNote(true);
}

function clearSampleDefaults() {
  if (state.samplePrefill) {
    for (const [id, value] of Object.entries(SAMPLE_DEFAULTS)) {
      if ($(id).value === value) $(id).value = '';
    }
    state.samplePrefill = false;
  }
  setSampleContextNote(false);
}

function updateRunState() {
  const bank = state.files.bank;
  const ledger = state.files.ledger;
  const bankSheet = bank ? currentSheet(bank) : null;
  const ledgerSheet = ledger ? currentSheet(ledger) : null;
  const ready = Boolean(
    bank && ledger
    && mappingStructurallyValid(bank.mapping, bankSheet.headers.length)
    && mappingStructurallyValid(ledger.mapping, ledgerSheet.headers.length),
  );
  $('run').disabled = state.busy || !ready;
  for (const id of ['load-sample', 'bank-choose', 'bank-sample', 'ledger-choose', 'ledger-sample']) {
    $(id).disabled = state.busy;
  }
  if (state.busy) return;
  if (!bank && !ledger) setRunStatus('请先加载银行流水和总账。');
  else if (!bank) setRunStatus('还差银行流水。');
  else if (!ledger) setRunStatus('还差总账 / 现金科目明细。');
  else if (!ready) setRunStatus('请完成两侧的日期和金额映射后再运行。', 'error');
  else setRunStatus('两份输入已就绪，可以运行核对。', 'ok');
}

function handleMappingChange(side, target) {
  const file = state.files[side];
  if (!file) return;
  const sheet = currentSheet(file);
  const role = target.dataset.mapRole;
  if (role === 'amount_mode') {
    const mode = target.value === 'two_column' ? 'two_column' : 'signed';
    const suggestion = sheet.suggestions?.find(entry => entry.amount_mode === mode);
    file.mapping = suggestion
      ? normalizeMappingShape(suggestion)
      : normalizeMappingShape({ ...file.mapping, amount_mode: mode, columns: { ...file.mapping.columns, amount: null, increase: null, decrease: null } });
  } else if (role) {
    file.mapping = normalizeMappingShape({
      ...file.mapping,
      columns: {
        ...file.mapping.columns,
        [role]: target.value === '' ? null : Number(target.value),
      },
    });
  }
  renderFileCard(side);
  updateRunState();
}

function handleSheetChange(side, target) {
  const file = state.files[side];
  if (!file) return;
  const sheet = file.inspection.sheets.find(entry => (entry.name ?? '') === target.value)
    ?? file.inspection.sheets.find(entry => entry.name === null && target.value === '');
  if (!sheet) return;
  file.selectedSheetName = sheet.name;
  file.mapping = initialMapping(side, sheet);
  renderFileCard(side);
  updateRunState();
}

function renderSummary(data) {
  const balance = data.balance_reconciliation;
  const diffText = !balance || balance.difference === null ? '不可用' : balance.difference;
  const proofClass = balance?.status === 'BALANCED'
    ? 'good'
    : balance?.status === 'DIFFERENCE_DETECTED' ? 'warn' : '';
  const proofSub = balance?.status === 'BALANCED'
    ? '在所列口径下调节一致，仍须人工复核'
    : balance?.status === 'DIFFERENCE_DETECTED' ? '存在差额，请人工复核' : '缺少期末余额，调节表不可用';
  $('result-summary').innerHTML = `
    <div class="summary-tile good"><div class="label">一对一匹配对数</div><div class="value">${data.counts.matched_pairs}</div><div class="sub">银行 ${data.counts.bank_rows} 行 / 总账 ${data.counts.ledger_rows} 行</div></div>
    <div class="summary-tile"><div class="label">未匹配项总数</div><div class="value">${data.counts.unmatched_total}</div><div class="sub">银行 ${data.counts.bank_unmatched} / 总账 ${data.counts.ledger_unmatched}</div></div>
    <div class="summary-tile ${proofClass}"><div class="label">标准调节表差额</div><div class="value">${escapeHtml(diffText)}</div><div class="sub">${escapeHtml(proofSub)}</div></div>
    <div class="summary-tile"><div class="label">数据质量发现</div><div class="value">${data.quality?.issue_count ?? 0}</div><div class="sub">连续余额检查 ${data.quality?.balance_checks_performed ?? 0} 次，失败 ${data.quality?.balance_checks_failed ?? 0} 次</div></div>
  `;
  const bank = data.inputs?.bank_file ?? '';
  const ledger = data.inputs?.ledger_file ?? '';
  $('result-meta').innerHTML = `
    <div class="meta-item"><strong>银行流水</strong>${escapeHtml(bank)}</div>
    <div class="meta-item"><strong>总账 / 现金科目明细</strong>${escapeHtml(ledger)}</div>
    <div class="meta-item"><strong>运行编号</strong>${escapeHtml(data.run_id)}</div>
    <div class="meta-item"><strong>生成时间（UTC）</strong>${escapeHtml(data.created_at)}</div>
    <div class="meta-item full"><strong>输出目录</strong><span class="path">${escapeHtml(data.output_directory ?? '')}</span></div>
  `;
}

function amountOrUnavailable(value) {
  return value === null || value === undefined ? '不可用' : value;
}

function balanceLine(label, value, className = '') {
  const cls = className ? ` class="${className}"` : '';
  return `<tr${cls}><td class="statement-label">${escapeHtml(label)}</td>`
    + `<td class="amount-cell">${escapeHtml(amountOrUnavailable(value))}</td></tr>`;
}

function renderBalance(data) {
  const balance = data.balance_reconciliation;
  const target = $('result-balance');
  if (!balance) {
    target.innerHTML = '<div class="table-empty">此结果没有标准余额调节表数据。</div>';
    return;
  }
  const inputs = data.inputs ?? {};
  const statusInfo = {
    BALANCED: { text: '在所列口径下调节一致（仍须复核）', cls: 'good' },
    DIFFERENCE_DETECTED: { text: '存在差额，请人工复核', cls: 'warn' },
    UNAVAILABLE: { text: '期末余额缺失，调节表不可用', cls: 'unavailable' },
  }[balance.status] ?? { text: '状态未知', cls: 'unavailable' };
  const period = inputs.period_start && inputs.period_end
    ? `${inputs.period_start} 至 ${inputs.period_end}`
    : '未提供';
  const meta = [
    ['账户 / 主体', inputs.account_label ?? '未提供'],
    ['期间', period],
    ['币种标签', inputs.currency ?? '未提供'],
  ].map(([label, value]) => `<span>${escapeHtml(label)}：${escapeHtml(value)}</span>`).join('');
  const statementRows = [
    balanceLine('银行对账单期末余额', balance.bank_statement_closing_balance),
    balanceLine('加：企业已收、银行未收（账面未匹配收款）', balance.add_book_receipts_not_bank),
    balanceLine('减：企业已付、银行未付（账面未匹配付款）', balance.less_book_payments_not_bank),
    balanceLine('调整后银行余额', balance.adjusted_bank_balance, 'statement-total'),
    balanceLine('账面（总账）期末余额', balance.book_closing_balance),
    balanceLine('加：银行已收、企业未收（银行未匹配收款）', balance.add_bank_receipts_not_book),
    balanceLine('减：银行已付、企业未付（银行未匹配付款）', balance.less_bank_payments_not_book),
    balanceLine('调整后账面余额', balance.adjusted_book_balance, 'statement-total'),
    balanceLine('差额（调整后银行 - 调整后账面）', balance.difference, 'statement-diff'),
  ].join('');

  const rollStatus = {
    TIES: '衔接一致',
    MISMATCH: '不衔接，请复核',
    UNAVAILABLE: '不可用（未提供期初或期末）',
  };
  const rollRow = (label, entry) => {
    const opening = entry.opening_balance === null ? '未提供' : entry.opening_balance;
    return `<tr class="rf-${entry.status.toLowerCase()}">`
      + `<td class="rf-side">${escapeHtml(label)}</td>`
      + `<td class="num">${escapeHtml(opening)}</td>`
      + `<td class="num">${escapeHtml(entry.movement)}</td>`
      + `<td class="num">${escapeHtml(amountOrUnavailable(entry.computed_closing_balance))}</td>`
      + `<td class="num">${escapeHtml(amountOrUnavailable(entry.reported_closing_balance))}</td>`
      + `<td class="num">${escapeHtml(amountOrUnavailable(entry.difference))}</td>`
      + `<td class="rf-status">${escapeHtml(rollStatus[entry.status] ?? entry.status)}</td>`
      + '</tr>';
  };
  const rollRows = rollRow('银行对账单', balance.roll_forward.bank) + rollRow('账面（总账）', balance.roll_forward.book);
  target.innerHTML = `
    <div class="balance-meta">${meta}</div>
    <div class="balance-status-bar">
      <span class="balance-status ${statusInfo.cls}">${escapeHtml(statusInfo.text)}</span>
      <span class="section-hint">调整后银行 ${escapeHtml(amountOrUnavailable(balance.adjusted_bank_balance))} · 调整后账面 ${escapeHtml(amountOrUnavailable(balance.adjusted_book_balance))}</span>
    </div>
    <div class="table-scroll statement-scroll">
      <table class="statement-table">
        <thead><tr><th>项目</th><th class="amount-cell">金额（${escapeHtml(inputs.currency ?? '币种未提供')}）</th></tr></thead>
        <tbody>${statementRows}</tbody>
      </table>
    </div>
    <p class="balance-footnote">“加”为对方侧的正向未匹配项，“减”为对方侧负向未匹配项的绝对值；所有导入行参与，期间标签不筛选数据。调节表只做算术桥接，不是审计、鉴证或审批结论。</p>
    <h4 class="balance-subhead">期初余额滚算（全部导入行）</h4>
    <div class="table-scroll statement-scroll">
      <table class="rollforward-table">
        <thead><tr><th>侧别</th><th>期初余额</th><th>本期发生额</th><th>期初 + 发生额</th><th>报表期末余额</th><th>差异（计算值 - 报表值）</th><th>校验结果</th></tr></thead>
        <tbody>${rollRows}</tbody>
      </table>
    </div>
    <p class="balance-footnote">期初未填写不会按 0 处理；本期发生额为全部导入行合计。</p>
  `;
}

function renderUnmatched(data) {
  const items = data.unmatched ?? [];
  if (items.length === 0) {
    $('result-unmatched').innerHTML = '<div class="table-empty">没有未匹配项。请仍复核数据质量发现和余额假设。</div>';
    return;
  }
  const rows = items.map(item => `
    <tr>
      <td>${escapeHtml(item.item_id)}</td>
      <td><span class="side ${item.side === 'LEDGER' ? 'ledger' : ''}">${item.side === 'BANK' ? '银行' : '总账'}</span></td>
      <td>${escapeHtml(item.date)}</td>
      <td>${escapeHtml(item.amount)}</td>
      <td>${escapeHtml(item.reference || '—')}</td>
      <td class="wrap-cell">${escapeHtml(item.description || '—')}</td>
      <td><button class="button ghost small evidence-btn" type="button" data-item-id="${escapeHtml(item.item_id)}">查看候选证据</button></td>
    </tr>
  `).join('');
  const note = data.unmatched_truncated
    ? '<p class="section-hint">结果页仅显示前 300 条未匹配项；完整列表在 XLSX 底稿和 JSON 快照中。</p>'
    : '';
  $('result-unmatched').innerHTML = `${note}<div class="table-scroll"><table class="unmatched-table"><thead><tr><th>ID</th><th>侧别</th><th>日期</th><th>金额</th><th>参考号/凭证号</th><th>摘要</th><th>操作</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function renderQuality(data) {
  const issues = data.quality_issues ?? [];
  if (issues.length === 0) {
    $('result-quality').innerHTML = '<div class="quality-good">未发现数据质量发现问题。该结果只基于当前输入与已执行的检查，不能证明输入完整或真实。</div>';
    return;
  }
  const shown = issues.slice(0, 80);
  const items = shown.map(issue => {
    const label = QUALITY_LABELS[issue.code];
    const codeLabel = label ? `${label}（${issue.code}）` : issue.code;
    return `<li><strong>${escapeHtml(issue.sheet)} 第 ${escapeHtml(issue.source_line)} 行</strong> · ${escapeHtml(codeLabel)} — ${escapeHtml(issue.message)}</li>`;
  }).join('');
  const more = issues.length > shown.length ? `<p class="section-hint">仅显示前 ${shown.length} 条，完整发现见底稿 Data Quality 工作表。</p>` : '';
  $('result-quality').innerHTML = `<ul class="quality-list">${items}</ul>${more}`;
}

function renderDownloads(data) {
  $('result-downloads').innerHTML = `
    <button class="button primary" type="button" data-download="workpaper">下载 XLSX 底稿</button>
    <button class="button" type="button" data-download="snapshot">下载 JSON 快照</button>
    <p class="download-note">文件已写入：<span class="path">${escapeHtml(data.workpaper_file)}</span><br>快照：<span class="path">${escapeHtml(data.snapshot_file)}</span></p>
  `;
}

function renderResult(data) {
  state.lastRun = data;
  $('result').classList.remove('hidden');
  $('explain-panel').classList.add('hidden');
  renderSummary(data);
  renderBalance(data);
  renderUnmatched(data);
  renderQuality(data);
  renderDownloads(data);
}

async function runReconciliation() {
  const bank = state.files.bank;
  const ledger = state.files.ledger;
  if (!bank || !ledger) return;
  clearError();
  state.busy = true;
  updateRunState();
  setRunStatus('正在本地核对并写入底稿…');
  try {
    const bankSheet = currentSheet(bank);
    const ledgerSheet = currentSheet(ledger);
    const payload = {
      bank_upload_id: bank.uploadId,
      ledger_upload_id: ledger.uploadId,
      bank: { sheet_name: bank.selectedSheetName, header_row: bankSheet.header_row, mapping: bank.mapping },
      ledger: { sheet_name: ledger.selectedSheetName, header_row: ledgerSheet.header_row, mapping: ledger.mapping },
      date_window_days: Number($('date-window').value),
      decimal_places: Number($('decimal-places').value),
    };
    for (const [id, key] of Object.entries(CONTEXT_FIELDS)) {
      const value = $(id).value.trim();
      if (value === '') continue;
      payload[key] = key === 'currency' ? value.toUpperCase() : value;
    }
    const data = await postJson('/api/run', payload);
    saveMapping('bank', bank);
    saveMapping('ledger', ledger);
    renderResult(data);
    setRunStatus(`完成：匹配 ${data.counts.matched_pairs} 对，未匹配 ${data.counts.unmatched_total} 项。`, 'ok');
    $('result').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) {
    setRunStatus(`运行失败：${error.message}`, 'error');
    showError(`核对失败：${error.message}`);
  } finally {
    state.busy = false;
    updateRunState();
  }
}

async function downloadArtifact(kind) {
  const data = state.lastRun;
  if (!data) return;
  clearError();
  try {
    const response = await fetch(data.downloads[kind], { headers: { 'X-Bank-Recon-Token': TOKEN } });
    if (!response.ok) {
      let message = `下载失败（HTTP ${response.status}）`;
      try {
        const payload = await response.json();
        message = payload?.error?.message ?? message;
      } catch {
        // Keep the generic error.
      }
      throw new Error(message);
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = kind === 'workpaper'
      ? data.workpaper_file.split(/[\\/]/u).pop()
      : data.snapshot_file.split(/[\\/]/u).pop();
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  } catch (error) {
    showError(`下载失败：${error.message}`);
  }
}

async function downloadTemplate(side, format) {
  clearError();
  const fileName = `${side === 'bank' ? 'bank-statement' : 'general-ledger'}.${format}`;
  try {
    const response = await fetch(
      `/api/template?side=${encodeURIComponent(side)}&format=${encodeURIComponent(format)}`,
      { headers: { 'X-Bank-Recon-Token': TOKEN } },
    );
    if (!response.ok) {
      let message = `下载失败（HTTP ${response.status}）`;
      try {
        const payload = await response.json();
        message = payload?.error?.message ?? message;
      } catch {
        // Keep the generic error.
      }
      throw new Error(message);
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  } catch (error) {
    showError(`模板下载失败：${error.message}`);
  }
}

function candidateChinese(candidate) {
  const b = candidate.basis ?? {};
  switch (candidate.rule_id) {
    case 'TIMING_WINDOW_CANDIDATE':
      return `最近的同金额对方未匹配项为 ${b.counterpart_item_id ?? '—'}（${b.counterpart_date ?? '—'}），相差 ${b.day_distance ?? '—'} 个日历日，超过当前 ${b.date_window_days ?? '—'} 天窗口。`;
    case 'BANK_FEE_OR_INTEREST_KEYWORD':
      return `摘要或参考号命中关键词“${b.matched_text ?? '—'}”。可能是银行已扣、账面未记，但措辞不是证据。`;
    case 'TIMING_KEYWORD':
      return `摘要或参考号命中关键词“${b.matched_text ?? '—'}”。可能是未达项，但措辞不是证据。`;
    case 'SAME_AMOUNT_ALREADY_MATCHED':
      return `对方侧有 ${b.matched_opposite_item_count ?? '—'} 笔同金额项目但已匹配（最近：${b.nearest_matched_item_id ?? '—'}，${b.nearest_matched_date ?? '—'}）。请检查重复或额外记录，这不是结论。`;
    case 'NO_UNMATCHED_SAME_AMOUNT_ON_OTHER_SIDE':
      return `对方侧没有同金额（${b.amount ?? '—'}）的未匹配项。可能漏记、金额或符号不同、重复或其他问题；均未确定。`;
    case 'SAME_AMOUNT_COUNTERPART_WITHIN_WINDOW':
      return '对方侧存在窗口内同金额未匹配项，与已存匹配结果不一致；建议从源文件重新生成底稿。';
    case 'NO_RULE_MATCHED':
      return '没有命中确定性候选规则，请复核源记录和两侧输入。';
    default:
      return candidate.possible_explanation ?? '';
  }
}

function candidateHtml(candidate) {
  const basis = escapeHtml(JSON.stringify(candidate.basis ?? {}, null, 2));
  return `<div class="candidate">
    <div class="candidate-head">
      <span class="rule">${escapeHtml(candidate.rank)}. ${escapeHtml(candidate.rule_id)}</span>
      <span class="status-tag">${escapeHtml(candidate.status)}</span>
    </div>
    <p class="candidate-zh"><strong>${escapeHtml(CANDIDATE_LABELS[candidate.rule_id] ?? '候选原因')}：</strong>${escapeHtml(candidateChinese(candidate))}</p>
    <details><summary>查看规则、原始说明与证据依据</summary>
      <p class="candidate-en">${escapeHtml(candidate.possible_explanation)}</p>
      <pre>${basis}</pre>
    </details>
  </div>`;
}

async function showExplanation(itemId) {
  const data = state.lastRun;
  if (!data) return;
  const panel = $('explain-panel');
  panel.classList.remove('hidden');
  $('explain-title').textContent = `未匹配项 ${itemId} · 候选证据`;
  $('explain-body').innerHTML = '<div class="table-empty">正在读取本项目的确定性证据…</div>';
  try {
    const explanation = await postJson('/api/explain', { run_id: data.run_id, item_id: itemId });
    const item = explanation.item;
    const context = explanation.matching_context;
    const nearest = context.nearest_opposite_unmatched_same_amount;
    const candidates = explanation.candidate_causes.map(candidateHtml).join('');
    const nearestText = nearest === null
      ? '无'
      : `${nearest.item_id} · ${nearest.date} · 相差 ${nearest.day_distance} 天`
        + `${nearest.is_outside_configured_window ? '（超出窗口）' : '（窗口内）'} · 对方侧同金额未匹配项 ${nearest.candidate_count} 项`;
    $('explain-body').innerHTML = `
      <div class="evidence-grid">
        <div class="evidence-card">
          <h4>规则事实（来自已保存的项目与匹配结果）</h4>
          <dl class="fact-list">
            <dt>未匹配项</dt><dd>${escapeHtml(item.item_id)} · ${escapeHtml(item.side === 'BANK' ? '银行侧' : '总账侧')} · 源行 ${escapeHtml(item.source_line)}</dd>
            <dt>日期</dt><dd>${escapeHtml(item.date)}</dd>
            <dt>带符号金额</dt><dd>${escapeHtml(item.amount)}</dd>
            <dt>参考号 / 凭证号</dt><dd>${escapeHtml(item.reference || '—')}</dd>
            <dt>摘要</dt><dd>${escapeHtml(item.description || '—')}</dd>
            <dt>未匹配规则</dt><dd><code>${escapeHtml(item.rule)}</code></dd>
          </dl>
        </div>
        <div class="evidence-card">
          <h4>匹配上下文（确定性规则的事实）</h4>
          <dl class="fact-list">
            <dt>金额要求</dt><dd>带符号金额完全一致（不支持金额容差）</dd>
            <dt>日期窗口</dt><dd>±${escapeHtml(context.date_window_days)} 个日历日，含端点</dd>
            <dt>配对方式</dt><dd>严格一对一（不支持拆单、合单、多对一）</dd>
            <dt>小数位</dt><dd>${escapeHtml(context.decimal_places)}</dd>
            <dt>最近同金额对方未匹配项</dt><dd>${escapeHtml(nearestText)}</dd>
          </dl>
        </div>
      </div>
      <p class="explain-meta"><strong>以下内容均为 CANDIDATE_ONLY（候选原因），不是结论；requires_human_review = ${explanation.requires_human_review ? 'true' : 'false'}。</strong></p>
      ${candidates}
      <div class="human-judgement">
        <strong>人工判断</strong>
        <p>规则只提供事实与候选方向，未认定原因。请核对原始凭证、银行与账面记录、期间归属后，由财务人员作出判断。系统不会自动调账、审批或写回。</p>
      </div>
    `;
    panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (error) {
    $('explain-body').innerHTML = `<div class="table-empty">证据读取失败：${escapeHtml(error.message)}</div>`;
  }
}

async function loadAllSamples() {
  clearError();
  state.busy = true;
  updateRunState();
  setRunStatus('正在加载公开示例…');
  try {
    const [bank, ledger] = await Promise.all([
      postJson('/api/sample', { side: 'bank' }),
      postJson('/api/sample', { side: 'ledger' }),
    ]);
    registerFile('bank', bank);
    registerFile('ledger', ledger);
    fillSampleDefaults();
    setRunStatus('示例已加载：已填入示例期间与期初，检查两侧映射后即可运行。', 'ok');
  } catch (error) {
    showError(`加载示例失败：${error.message}`);
    setRunStatus('示例加载失败。', 'error');
  } finally {
    state.busy = false;
    updateRunState();
  }
}

function bindEvents() {
  $('load-sample').addEventListener('click', loadAllSamples);
  for (const side of ['bank', 'ledger']) {
    $(`${side}-choose`).addEventListener('click', () => $(`${side}-file`).click());
    $(`${side}-sample`).addEventListener('click', () => loadSample(side));
    $(`${side}-file`).addEventListener('change', event => {
      const file = event.target.files?.[0];
      if (file) uploadFile(side, file);
      event.target.value = '';
    });
    const details = $(`${side}-details`);
    details.addEventListener('change', event => {
      const target = event.target;
      if (target.dataset.sheetSide === side) handleSheetChange(side, target);
      else if (target.dataset.mapSide === side) handleMappingChange(side, target);
    });
    const card = details.closest('.file-card');
    card.addEventListener('dragover', event => {
      event.preventDefault();
      card.classList.add('dragging');
    });
    card.addEventListener('dragleave', event => {
      if (!card.contains(event.relatedTarget)) card.classList.remove('dragging');
    });
    card.addEventListener('drop', event => {
      event.preventDefault();
      card.classList.remove('dragging');
      const file = event.dataTransfer?.files?.[0];
      if (file) uploadFile(side, file);
    });
  }
  $('run').addEventListener('click', runReconciliation);
  $('result-unmatched').addEventListener('click', event => {
    const button = event.target.closest('.evidence-btn');
    if (button) showExplanation(button.dataset.itemId);
  });
  $('result-downloads').addEventListener('click', event => {
    const button = event.target.closest('[data-download]');
    if (button) downloadArtifact(button.dataset.download);
  });
  $('template-downloads').addEventListener('click', event => {
    const button = event.target.closest('[data-template-side]');
    if (button) downloadTemplate(button.dataset.templateSide, button.dataset.templateFormat);
  });
  $('explain-close').addEventListener('click', () => $('explain-panel').classList.add('hidden'));
}

async function loadHealth() {
  try {
    const data = await api('/api/health');
    $('version-pill').textContent = `v${data.version}`;
    $('footer-version').textContent = `版本 ${data.version} · 本地演示服务已连接`;
  } catch {
    $('version-pill').textContent = '离线';
  }
}

bindEvents();
updateRunState();
loadHealth();
