# Bank reconciliation workpaper / 银行对账底稿

[![CI](https://github.com/stulin/bank-recon-workpaper/actions/workflows/ci.yml/badge.svg)](https://github.com/stulin/bank-recon-workpaper/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/bank-recon-workpaper.svg)](https://www.npmjs.com/package/bank-recon-workpaper)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](https://github.com/stulin/bank-recon-workpaper/blob/main/LICENSE)

Version **0.2.0** · DeepSeek Harness (DSH) Host-only bundle / standalone local demo · MIT License

项目主页：<https://stulin.github.io/bank-recon-workpaper/> · GitHub 仓库：<https://github.com/stulin/bank-recon-workpaper> · npm：<https://www.npmjs.com/package/bank-recon-workpaper> · 问题反馈：<https://github.com/stulin/bank-recon-workpaper/issues>

一个从零实现的本地对账底稿工具：读取两份本地 CSV 或 XLSX（银行流水、总账），自动识别表头并按确认的列映射读取金额，按**完全一致的带符号金额 + 含端点的日期窗口 + 一对一**进行确定性匹配，计算标准银行余额调节表与期初滚算，写出一份可复核的 XLSX 底稿和一份本地 JSON 快照。它还提供不依赖 DSH 的独立本地演示台。它不联网、不调用模型、不自动调账、不审批、不回写银行或 ERP。

> 这是一个供财务或审计人员复核的**比对底稿生成工具**，不是审计、鉴证、会计、税务或法律意见，也不能替代银行确认、控制测试或专业判断。请先阅读 [RESPONSIBLE_USE.md](RESPONSIBLE_USE.md)。

**30 秒了解**

- **输入**：两份本地文件——银行流水与总账，支持 `.csv` 和无宏 `.xlsx`；支持单列带符号金额、收入/支出、借方/贷方两列映射。
- **匹配**：带符号金额完全一致、日期差在含端点的窗口内、严格一对一。
- **输出**：含 Summary、Balance Reconciliation、Bank、GL、Matches、Unmatched、Data Quality 的 7 张工作表 XLSX 底稿与 JSON 快照。
- **复核辅助**：标准银行余额调节表、期初滚算、重复/期间/方向/未映射内容等数据质量提示、未匹配项的证据分层（规则事实 → CANDIDATE_ONLY 候选原因 → 人工判断）。
- **本地演示台**：`node ./bin/bank-recon-workpaper.mjs`，在浏览器里完成导入、映射、运行、查看和下载；只监听本机，不加载外部资源。
- **边界**：插件本身不联网、不调用模型、不自动调账、不审批、不回写银行或 ERP。

[![示例底稿 Summary 工作表预览](https://stulin.github.io/bank-recon-workpaper/preview.png)](https://stulin.github.io/bank-recon-workpaper/)

**通过 DSH Discover 安装**：在 Plugins 页面启用 **Custom plugin indexes / 自定义插件索引**，打开 **Discover / 发现 → Add index source / 添加索引源**，添加 `https://stulin.github.io/bank-recon-workpaper/index.json`，然后安装 **Bank reconciliation workpaper / 银行对账底稿**。详见[安装](#安装)。

## English in brief

`bank-recon-workpaper` is a local-first DSH plugin and standalone demo workbench that compares a bank statement with a general-ledger extract (CSV or XLSX) using exact signed amounts and an inclusive date window, one-to-one only. It supports deterministic header detection and column mapping for signed amounts, receipts/payments, and debit/credit pairs. It writes a review-ready seven-sheet XLSX workbook (Summary, Balance Reconciliation, Bank, GL, Matches, Unmatched, Data Quality) plus a companion JSON snapshot, and registers three tools: `reconcile_bank_statements`, `explain_unmatched_item`, and `export_reconciliation_workpaper`.

The plugin makes no network or model calls, no automatic postings, no approvals, and no bank/ERP write-back. It never overwrites existing files. In DSH tool calls, output writes follow the active session filesystem policy. Amounts use fixed-point arithmetic; input text is written as inline text cells, never as formulas. Results depend entirely on the supplied files, use the same currency and decimal places on both sides, and require qualified human review. The standard bank reconciliation uses each side's final reported balance and the four directions of unmatched items; optional opening balances feed a separate roll-forward check and are never assumed to be zero. A zero difference is an arithmetic result, not an assurance conclusion. See [RESPONSIBLE_USE.md](RESPONSIBLE_USE.md), [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), and the [Chinese demo guide](DEMO_GUIDE_zh.md).

## 定位与责任边界

- **只做本地比对与底稿**：读取用户指定的 CSV/XLSX，生成本地 XLSX 和 JSON；不接入银行、ERP、审批、凭证或资金系统。独立演示台与 DSH 插件共用同一套本地核对逻辑。
- **确定性优先**：金额解析、匹配、余额检查、未达项识别、底稿写入全部由代码完成；没有模糊匹配、金额容差、拆分匹配、多对一匹配、反向净额或自动重分类。
- **模型不参与计算**：插件本身不调用任何模型。Agent 只能在需要时读取底稿事实并生成解释；`explain_unmatched_item` 返回的也只是规则化候选原因，不是原因认定。
- **人工保留最终判断**：所有输出都带有 `requires_human_review` 或免责声明。标准调节表与旧指示性桥的零差异都只是特定口径下的算术结果，不等于已审计、已批准或数据完整；数据质量发现也只是提示，不自动修正、不认定原因。
- **不覆盖、不自动外发**：默认生成新的时间戳文件；显式输出路径若已存在则拒绝执行。插件代码不发起网络请求，也不包含遥测。
- **遵守 DSH 会话文件系统策略**：通过 DSH 工具调用时，每次写入前会根据当前会话解析 sandbox policy。`read-only` 拒绝所有目录创建、XLSX 与 JSON 输出；`workspace-write` 只允许会话工作区、显式附加可写目录或平台临时目录；`danger-full-access` 不限制。拒绝发生在创建任何目录或文件之前，原本的无覆盖保护仍然保留。
- **使用边界**：请仅处理你有权访问和处理的财务数据；遵守所在机构的隐私、留存、备份和证据保全要求。

## 功能

- **文件输入**：CSV（UTF-8、带 BOM 的 UTF-8/UTF-16、无 BOM 尝试 UTF-8 再回退 GB18030；逗号/分号/制表符；RFC 4180 引号与换行）与无宏 `.xlsx`（自研 OOXML/ZIP 读取器，多工作表、共享/内联字符串、数值、缓存公式值、Excel 日期样式、1900/1904 日期系统、合并单元格、稀疏行）。
- **表头与列映射**：扫描前 50 行找表头；识别中英文日期、金额、收入/支出、借方/贷方、余额、参考号/凭证号、摘要等角色；银行侧建议“贷方/收入=增加、借方/支出=减少”，总账侧建议“借方=增加、贷方=减少”，可在本地演示台覆盖。映射越界、重复、两列同时非零、负数、两列都为空、缺少必需列均明确报错，不猜测方向。
- **金额**：固定小数位、`BigInt` 整数运算，拒绝浮点和超过小数位的非零尾数（`DECIMAL_PRECISION`），不做四舍五入；两列金额合并为带符号金额。
- **匹配**：金额的符号和数值都必须完全相等；日期差绝对值不超过窗口（含端点）；同一金额组内按日期、源行稳定排序并做最大基数的一对一配对。不跨符号、不拆单/合单、不模糊匹配。
- **数据质量提示**：连续余额断点（`BALANCE_CONTINUITY`）、期初滚算不衔接（`OPENING_BALANCE_MISMATCH`）、同侧完全重复行（`DUPLICATE_EXACT_ROW`）、日期超出期间（`DATE_OUTSIDE_PERIOD`）、单侧金额全为正/全为负的方向提示（`SIGN_OR_DIRECTION_HINT`）、未映射列非空或疑似合计/备注行（`UNMAPPED_NONEMPTY_ROWS`）。缺失日期/金额分别为 `MISSING_DATE`/`MISSING_AMOUNT`，均在导入时明确报错或提示；所有提示都不自动修复、不下结论。
- **标准余额调节表**：按四类未达方向分别计算：银行期末 + 企业已收银行未收 − 企业已付银行未付；账面期末 + 银行已收企业未收 − 银行已付企业未付；给出调整后银行/账面余额、差额与状态；缺失期末余额显示 `UNAVAILABLE`。旧版“指示性余额桥”保留并明确标注假设，不替代标准调节表。
- **期初滚算**：可选银行/账面期初；按“期初 + 全部导入行净发生额 = 期末”分别校验，状态为 `TIES`、`MISMATCH` 或 `UNAVAILABLE`。期初缺失不按 0 处理；期间标签不筛选数据或改变匹配。
- **底稿**：7 张工作表；冻结表头、自动筛选、数字格式、未匹配行高亮、源行号、规则 ID、输入文件 SHA-256。旧 schema v1 快照仍可解释和导出（标准调节表位置显示 legacy 说明）。
- **本地演示台**：loopback-only HTTP 服务、每进程 token、严格 CSP；支持选择/拖拽 CSV/XLSX、加载样例、切换工作表、修改映射、浏览器本地保存映射、设置期间/期初/日期窗口/小数位、查看标准调节表与质量提示、打开候选证据、下载 XLSX/JSON。页面不加载外部脚本、字体、CDN 或统计服务。
- **工具**：核对、解释单个未匹配项、从快照重新导出底稿。见下文。

## 安装

这是一个无构建步骤、无第三方运行时依赖的 DSH Bundle，要求 DSH `^0.4.0-rc.1`（本版本在 `0.4.0-rc.1` 上验证）。

### 方式一：通过 DSH 插件索引安装（推荐）

1. 在 DSH 的 **Plugins** 页面启用实验性功能 **Custom plugin indexes**，打开 **Discover** 标签页。
2. 选择 **Add index source**，添加索引地址：

```text
https://stulin.github.io/bank-recon-workpaper/index.json
```

3. 在索引中找到 **Bank reconciliation workpaper / 银行对账底稿**，确认来源为 npm 包 `bank-recon-workpaper@0.2.0` 后安装。
4. 安装完成后新建一个会话，让 Agent 重新捕获三个工具的定义。

### 方式二：从本地目录安装（开发或离线）

1. 在 DSH 的插件管理页面选择本地目录安装，或由当前会话调用 `plugin_manager` 的 `install_bundle`，目标为你设置好的 `$BaseDir` 绝对路径。
2. 若工具列表在已有会话中没有立即刷新，新建一个会话，让 Agent 重新捕获工具定义。
3. 安装后插件管理器应显示“银行对账底稿 / Bank reconciliation workpaper”。

本项目采用 **MIT 免费开源许可**。`bank-recon-workpaper@0.2.0` 已发布到 npm，并作为 DSH 插件索引的首选安装源。GitHub 仓库保留源码、提交记录和问题跟踪；`package.json` 保留 npm 公开发布配置。如果 npm 不可用，也可以从 GitHub 源码或本地目录安装。

## 独立本地演示台（不需要 DSH）

在项目根目录运行（需要 Node.js 24+）：

```powershell
node .\bin\bank-recon-workpaper.mjs
```

默认打开 `http://127.0.0.1:3217/`；可用 `--port`、`--output`、`--open` 调整。服务只绑定 loopback，没有外部资源请求，不调用模型。上传的临时文件位于系统临时目录，服务器正常关闭时会清理。

推荐演示路径：点击“一键加载 Excel 示例” → 查看自动识别的表头、两列借贷方向与映射 → 运行 → 查看标准余额调节表、期初滚算、数据质量发现与未匹配项候选证据 → 下载 XLSX 和 JSON。完整演示脚本、样例说明和常见问题见 [DEMO_GUIDE_zh.md](DEMO_GUIDE_zh.md)。

### 样例数据模板下载与路径

本地演示台的 **“样例数据模板下载”** 区域提供四个下载按钮，下载内容与仓库中的公开样例文件一致，均为公开虚构数据，包含表头和示例交易，可在本机复制后替换为脱敏数据：

| 模板用途 | 仓库路径（相对插件根目录） | 下载文件名 |
|---|---|---|
| 银行流水 CSV | [`examples/bank-statement.csv`](examples/bank-statement.csv) | `bank-statement.csv` |
| 银行流水 Excel | [`examples/bank-statement.xlsx`](examples/bank-statement.xlsx) | `bank-statement.xlsx` |
| 总账 / 现金科目明细 CSV | [`examples/general-ledger.csv`](examples/general-ledger.csv) | `general-ledger.csv` |
| 总账 / 现金科目明细 Excel | [`examples/general-ledger.xlsx`](examples/general-ledger.xlsx) | `general-ledger.xlsx` |

以上路径也对应 `$BaseDir\examples\bank-statement.csv`、`$BaseDir\examples\bank-statement.xlsx`、`$BaseDir\examples\general-ledger.csv`、`$BaseDir\examples\general-ledger.xlsx`。插件目录中的模板路径固定为 `examples/`；通过 npm 安装时位于包的 `examples/` 目录，通过本地目录安装时位于你设置的 `$BaseDir\examples\`。

## 路径约定：先设置你自己的 base_dir

本 README 不假设插件位于某个固定盘符或目录。文档中的 `base_dir` 指**你放置本插件的根目录**，即包含 `README.md`、`package.json`、`examples\` 和 `manual-test\` 的目录。

- 在 Agent 提示词中，`<base_dir>` 是占位符。复制后请把它全部替换为你本机的绝对路径，不要保留尖括号。
- `base_dir` 只是文档变量，**不是工具参数**，不要作为额外参数传给插件；工具只接受真实的绝对路径。
- 在 PowerShell 命令中，使用变量 `$BaseDir`。请在插件根目录打开 PowerShell 并设置：

```powershell
$BaseDir = (Get-Location).Path
if (-not (Test-Path (Join-Path $BaseDir 'package.json'))) {
    throw '请先进入插件根目录（包含 README.md、package.json、examples、manual-test 的目录）'
}
foreach ($relative in @(
    'README.md',
    'examples\bank-statement.csv',
    'examples\general-ledger.csv',
    'manual-test\README.md'
)) {
    $candidate = Join-Path $BaseDir $relative
    if (-not (Test-Path -LiteralPath $candidate)) { throw "缺少文件：$candidate" }
}
Write-Output "base_dir=$BaseDir"
```

后面凡是使用 `$BaseDir` 的 PowerShell 命令，都要求当前会话已经执行过上面的设置；Agent 提示词里的 `<base_dir>` 则由你在发送前替换成同一个实际路径。

## 最小验证路径

仓库自带 CSV 与 XLSX 两套样例数据模板，位于 `$BaseDir\examples\`：

```text
$BaseDir\examples\bank-statement.csv
$BaseDir\examples\general-ledger.csv
$BaseDir\examples\bank-statement.xlsx
$BaseDir\examples\general-ledger.xlsx
```

在 Agent 会话中，把下面占位符替换成 `$BaseDir` 的实际值后发送：

```text
reconcile_bank_statements
  bank_file = <base_dir>\examples\bank-statement.csv
  ledger_file = <base_dir>\examples\general-ledger.csv
  output_file = <base_dir>\output\new-workpaper.xlsx
  date_window_days = 3
  decimal_places = 2
  account_label = 公开示例：某公司银行存款
  period_start = 2026-03-01
  period_end = 2026-03-31
  currency = CNY
  bank_opening_balance = 10000.00
  ledger_opening_balance = 10000.00
```

`output_file` 必须是一个**尚不存在的** `.xlsx` 绝对路径；可以改到你自己的输出目录。在 DSH 当前会话策略允许的位置，插件会在父目录不存在时创建它；在只读或越界位置，写入和目录创建都会被拒绝，且不会留下文件或空目录。输出旁边的 `.workpaper.json` 会由插件自动生成，并受同一策略约束。

通过 DSH 工具调用时，CSV/XLSX 使用自动识别表头与自动列映射；需要手工改工作表或列映射时，请使用独立本地演示台。XLSX 输入同样支持 `.xlsx`（无宏）。

也可以直接运行仓库的样例生成脚本：

```powershell
Set-Location $BaseDir
node .\scripts\generate-example.mjs
```

样例在提供期初 10,000.00、期间 2026-03-01 至 2026-03-31 后：匹配 3 对、未匹配 5 项；银行未匹配净额 −95.00、总账未匹配净额 370.00；旧版“指示性余额桥”两边调整后余额为 11,049.50；标准余额调节表两边调整后余额为 11,324.50，差额 0.00；期初滚算银行 `10,000.00 + 954.50 = 10,954.50`、账面 `10,000.00 + 1,419.50 = 11,419.50`，两侧均衔接一致。

仓库内的 [样例底稿](examples/reconciliation-workpaper.xlsx) 和 [样例快照](examples/reconciliation-workpaper.workpaper.json) 可直接打开查看。若重新生成，请先删除旧样例文件；插件按设计拒绝覆盖。更完整的演示脚本与样例说明见 [DEMO_GUIDE_zh.md](DEMO_GUIDE_zh.md) 和 [examples/README.md](examples/README.md)。

## 输入约定（CSV / XLSX）

两份文件都至少需要一列日期和一列金额：金额可以是**单列带符号金额**，也可以是**收入/支出**或**借方/贷方**两列。支持中英文表头，忽略大小写、空格、下划线和连字符，并兼容“金额（元）”这类带单位后缀的写法。

| 含义 | 必填 | 可识别表头示例 |
|---|---|---|
| 日期 | 是 | `date`, `transaction_date`, `valuedate`, `日期`, `交易日期`, `记账日期`, `入账日期`, `发生日期`, `业务日期` |
| 带符号金额 | 单列模式下必填 | `amount`, `amt`, `transaction_amount`, `金额`, `发生额`, `交易金额`, `记账金额`, `入账金额` |
| 收入 / 支出（或借方 / 贷方） | 两列模式下两列都必填 | `receipt`, `deposit`, `income`, `收入`, `存入`；`payment`, `withdrawal`, `支出`, `付款`；`debit`, `credit`, `借方`, `贷方` |
| 参考/流水/凭证 | 否 | `reference`, `ref`, `transaction_id`, `voucher`, `voucher_no`, `凭证号`, `凭证编号`, `流水号`, `交易参考号`, `业务参考号`, `单据号`, `参考号` |
| 摘要/备注 | 否 | `description`, `memo`, `narration`, `particulars`, `details`, `remark`, `摘要`, `备注`, `交易摘要`, `用途`, `附言`, `交易说明`, `说明` |
| 余额 | 否 | `balance`, `running_balance`, `closing_balance`, `current_balance`, `余额`, `账户余额`, `当前余额`, `交易后余额`, `结余` |

注意：

- **两列金额的方向**：银行侧通常“贷方/收入/存入 = 增加，借方/支出/取款 = 减少”，总账现金侧通常“借方 = 增加，贷方 = 减少”；这只是界面/自动识别的建议，演示台允许覆盖方向或切换为单列带符号金额。两列模式下，增加列与减少列都必须是**非负金额**；两列同时有非零金额、任一列为负、两列都为空都会明确报错，不猜测方向。
- **XLSX**：读取无宏 `.xlsx`，自动选择可见工作表中表头得分最高者；可在演示台手动切换工作表。支持合并标题/合并表头、第 3 行等非首行表头、隐藏工作表（不优先自动选择）、共享/内联字符串、数值、Excel 日期样式和 1900/1904 日期系统。**不执行公式**；公式单元格只采用工作簿中已有的缓存值，没有缓存值则视为空。旧 `.xls`、宏、PDF、CAMT.053、MT940 不支持。
- 金额可写 `1000.00`、`-250.50`、`1,234.50`、`(15.00)`、`¥-1,000.50` 等。超过 `decimal_places` 的非零小数位会以 `DECIMAL_PRECISION` 拒绝，不会舍入；多出的全零小数位可以接受。
- 日期支持 `YYYY-MM-DD`、`YYYY/MM/DD`、`YYYY.MM.DD`、`YYYYMMDD`、`YYYY年M月D日`。允许后面附带时间，匹配只使用日期部分；不猜测 `DD/MM/YYYY` 这类歧义格式。
- 输入按文件中的**原始行顺序**处理，余额连续性检查也按该顺序进行。请按银行/总账的记账顺序提供记录，不要打乱或按金额重排。
- `Source line` 对 CSV 是物理起始行号，对 XLSX 是工作表行号，用于回溯原始文件。旧 schema v1 快照中该字段仍按原含义保存。
- 表头行以上的标题/导出信息行不参与数据；表头之后映射的日期/金额/参考号/摘要/余额全空的空白行会被跳过。若映射值全空但其他未映射单元格非空，会以 `UNMAPPED_NONEMPTY_ROWS` 提示并展示其内容；疑似合计行（日期不可解析且含“合计/总计/小计/total”等文本）也会作为提示呈现而不当作交易。缺失映射日期为 `MISSING_DATE`、缺失映射金额为 `MISSING_AMOUNT`，非法日期/金额明确报错，不静默修正。
- 未映射列中非空的交易行内容每个列汇总为一条 `UNMAPPED_NONEMPTY_ROWS` 提示，不静默丢弃；映射、工作表名、表头行会随快照保存。
- 默认最多 **20 MiB/文件、每边 50,000 条数据行、1,000,000 字符/单元格**。XLSX 读取器另有 ZIP 入口/总解压大小、单工作表约 50,200 行与约 110 万单元格的保护限制；超长文本在 XLSX 中显示时截断为约 32K 字符，JSON 快照保留规范化后的完整值（原始导入单元格上限 1,000,000 字符）。
- 两边必须使用同一币种、同一小数位，不做汇率换算；期间标签不筛选输入行，标准调节表与期初滚算均使用全部导入行。

## 工具接口

所有路径都必须是**绝对本地路径**，且文件扩展名必须匹配：CSV/XLSX 输入用 `.csv` 或 `.xlsx`，XLSX 输出用 `.xlsx`，快照用 `.json`。插件拒绝 UNC/双斜杠网络路径。相对路径不会被自动解析。通过 DSH 调用时，目录创建、XLSX 底稿和 JSON 快照写入还会先经过当前会话的文件系统策略检查。

### `reconcile_bank_statements`

输入：

| 参数 | 必填 | 默认 | 说明 |
|---|---|---|---|
| `bank_file` | 是 | — | 银行流水 `.csv` 或 `.xlsx` 的绝对路径 |
| `ledger_file` | 是 | — | 总账 `.csv` 或 `.xlsx` 的绝对路径，且不能与 `bank_file` 相同 |
| `output_file` | 否 | 银行输入同目录的带时间戳新文件 | 新 `.xlsx`；已存在则拒绝 |
| `date_window_days` | 否 | `3` | 0–366 的整数，含端点 |
| `decimal_places` | 否 | `2` | 0–6 的整数，两边一致 |
| `account_label` | 否 | 未提供 | 账户/主体标签，≤200 字符；仅用于底稿展示，不影响匹配 |
| `period_start` / `period_end` | 否 | 未提供 | 报告期间起止（必须同时提供，`YYYY-MM-DD` 等可解析日期，起点不晚于终点）；仅用于期间标注和超出期间提示，不筛选行或匹配 |
| `currency` | 否 | 未提供 | 三位字母币种标签（如 `CNY`），仅作标签，不换算、不校验两侧是否一致 |
| `bank_opening_balance` / `ledger_opening_balance` | 否 | 未提供 | 精确十进制期初余额；不接受浮点舍入，用于期初滚算，缺失不按 0 处理 |

输出为适合 Agent 使用的有界摘要：运行 ID、新建的 XLSX 和快照路径、行数/匹配数/未匹配数、净额和金额摘要、标准余额调节表（四类未达、调整后银行/账面余额、差额与状态）、期初滚算状态、旧版指示性余额桥（标注为兼容诊断）、数据质量发现预览、上下文输入、最多 12 个未匹配样本 ID、`boundary` 声明和免责声明。**摘要不包含流水描述或凭证文本**；完整的源行事实保存在本地文件里，只有显式调用解释工具才会返回某项的描述与候选证据。

快照文件名为 `<output-stem>.workpaper.json`，与工作底稿放在一起，包含规范化行、匹配、未匹配、金额摘要、规则 ID、来源哈希、上下文输入、标准余额调节表与期初滚算。当前快照 schema 版本为 **2**，严格校验标准调节表与期初滚算的内部一致性。用于后续解释和重新导出，不依赖内存中的隐藏状态。旧的 schema v1 快照仍可被 `explain_unmatched_item`、`export_reconciliation_workpaper` 读取；重新导出时 `Balance Reconciliation` 会明确显示 legacy 说明。

### `explain_unmatched_item`

输入：`snapshot_file`（绝对路径）、`item_id`（例如 `B000005`、`G000006`），以及可选的 `context`（≤500 字符）。

输出该未匹配项的日期、金额、描述、来源行、匹配上下文和**候选原因列表**，每项包含 `rank`、`rule_id`、`category`、`possible_explanation`、`basis` 和 `status: CANDIDATE_ONLY`。当前规则：

- `TIMING_WINDOW_CANDIDATE`：对侧存在相同带符号金额的未匹配项，但最近的日期差超出窗口；返回对方 ID、日期和距离。
- `BANK_FEE_OR_INTEREST_KEYWORD`：银行侧摘要/参考号含手续费、管理费、利息等关键词；只是文本线索，不是认定。
- `TIMING_KEYWORD`：总账侧含“在途/未达/未兑现”等关键词；只是文本线索。
- `SAME_AMOUNT_ALREADY_MATCHED`：对侧出现过相同金额但已匹配；提示检查重复或新增项。
- `NO_UNMATCHED_SAME_AMOUNT_ON_OTHER_SIDE`：对侧没有相同金额的未匹配项；未判断原因。
- `SAME_AMOUNT_COUNTERPART_WITHIN_WINDOW`：仅在手工改动导致快照自相矛盾时提示重新生成。
- `NO_RULE_MATCHED`：没有规则命中，需人工查看。

`context` 只作为未经核验的调用方备注原样回显，明确标记 `verified: false`，**不参与匹配，也不参与候选规则选择**。

本地演示台把解释结果分层展示为：**规则事实**（项目字段、来源行、匹配上下文、最近同金额对方未匹配项）、**候选原因**（`CANDIDATE_ONLY`，中文说明 + 原始英文说明 + `basis`）、**人工判断**（财务人员结合原始凭证和期间归属判断；系统不代替决定）。

### `export_reconciliation_workpaper`

输入：`snapshot_file`、`output_file`。从已有快照重新生成一份新的 XLSX，不重读原始源文件，不改变比较结果，不覆盖已有文件。重新导出是确定性的：同一快照生成的字节相同。旧 schema v1 快照也可以导出。

## XLSX 底稿

| 工作表 | 内容 |
|---|---|
| `Summary` | 运行信息、上下文输入（账户/期间/币种/期初）、输入文件及 SHA-256、匹配计数和金额摘要、标准余额调节表摘要、旧版指示性余额桥（明确标注假设）、数据质量计数、范围/假设/限制与免责声明 |
| `Balance Reconciliation` | 标准银行—账面余额调节表：银行期末、加/减两类企业未达项、调整后银行余额、账面期末、加/减两类银行未达项、调整后账面余额、差额与状态；期初 + 全部导入行发生额 = 期末 的逐侧滚算表与状态 |
| `Bank` | 每条银行记录：源行号、ID、日期、金额、余额、参考号、摘要、状态、匹配 ID、对侧 ID、日期差 |
| `GL` | 每条总账记录，字段与 Bank 对应 |
| `Matches` | 每对匹配：金额、双方 ID、源行号、日期、参考号、摘要、日期差、规则 ID |
| `Unmatched` | 每条未匹配项：ID、侧别、源行号、日期、金额、参考/凭证、摘要、规则 ID、复核提示 |
| `Data Quality` | 所有本次实际执行的数据质量提示（连续余额、期初滚算、重复、期间、方向、未映射内容等）；若检查执行但没有发现，则显示 `NO_FINDINGS` |

金额列保存为数值单元格并应用数字格式；日期保存为可排序的 ISO 文本；所有输入来源文本均保存为 inline string，即使以 `=`、`+`、`-`、`@` 开头也不会变成公式。工作簿不包含宏、外部链接或可执行内容。旧 schema v1 快照导出时仍为 7 张表，但标准调节表页会显示 legacy 说明而非数值。

## 本地数据与隐私

- 插件运行在 DSH Host 进程内，只读取显式传入的两个 CSV/XLSX，只写入你指定的 XLSX 与旁边的 JSON 快照。插件代码没有网络客户端、模型客户端、遥测或回写逻辑。独立本地演示台在本机 Node 进程内使用同一套核心逻辑，只监听 loopback，并通过每进程随机 token 和严格 CSP 限制访问。
- 在 DSH 工具调用中，写前检查会解析当前会话的 sandbox policy，并把该策略交给宿主的受管文件系统执行。`read-only` 下不会创建任何输出目录、XLSX 或 JSON；`workspace-write` 下越界写入同样在产生副作用前被拒绝。直接以脚本方式调用内部 service API 不属于 DSH 会话，需要调用者自行限制路径。
- 本地演示台把上传文件写入系统临时目录（`bank-recon-ui-uploads-*`）；服务器正常关闭时清理该目录。强制结束进程可能留下临时目录，请按本机临时文件策略清理。输出写到 `--output` 指定目录或默认用户目录。浏览器会按侧别+表头在 `localStorage` 保存映射便利设置；不会上传。
- 它**不会加密、脱敏、签名或设置访问控制**。XLSX 和快照都包含财务数据；请把它们放在受控目录，并按机构要求备份、留存和删除。
- 如果你的 DSH 会话使用云端模型，Agent 调用工具时可能把工具参数、摘要、路径和它请求的解释结果发送给模型。`reconcile_bank_statements` 的返回值刻意不包含流水描述，但解释工具会返回单条描述与摘要。敏感数据场景请使用经批准的本地或企业模型配置，并仅对需要解释的项目调用解释工具。
- 独立本地演示台不调用模型；但演示时不要使用真实客户数据，并确认浏览器的扩展、同步或组织策略不会外传页面内容。
- 插件拒绝 UNC 路径，但操作系统仍可能把映射的网络驱动器当成盘符；网络文件系统层面的访问控制由你的环境负责。
- 源文件 SHA-256 仅用于追踪输入是否变化，不是数字签名，也不证明输入真实、完整或经过银行确认。

## 已知限制

- 输入仅支持 `.csv` 和无宏 `.xlsx`；不支持旧 `.xls`、宏、PDF、CAMT.053、MT940。
- 不支持多币种换算/汇兑、拆单/合单、金额容差、模糊匹配、多对一、反向冲销净额、自动重分类、自动调账或分录生成。
- 期间标签不筛选数据，也不会自动做截止性调整；所有导入行参与匹配和余额计算。若余额只出现在部分行，连续性检查只覆盖相邻且都有余额的行；期初滚算使用全部导入行净发生额，要求所选期初与输入数据范围一致。
- 未映射列/疑似合计行提示是内容检查，不是完整性与准确性保证；合计行识别仅针对日期不可解析且含“合计/总计/小计/total”等文本的行，不构成自动更正或审计程序。
- 闭环的零差异可能来自不完整数据、重复行、截止性差异或错误参数。底稿不能证明不存在未记录事项。
- 只有按记账顺序输入余额时，连续余额检查才有意义；不是为合并多账户、自动跨期调整或合并报表设计的。
- 独立本地演示台是单机 loopback 工具，不是多用户服务、审批系统或云端产品；每次启动生成随机 token，没有账号登录。DSH 插件仍是 Host-only bundle，通过 Agent 工具调用使用。
- 快照是本地纯文本 JSON；不是证据保全系统，无签章、时间戳机构或防篡改链。

## 开发与验证

本仓库没有第三方运行时依赖；运行时只需要 Node.js 内置模块（DSH 0.4 的宿主运行时已提供）。

```powershell
# 单元与端到端测试
node --test .\test\run-tests.mjs

# 可选：浏览器端脚本语法检查
node --check .\public\app.js

# 从样例 CSV 重新生成底稿（含标准调节表与期初；需先删除旧样例输出）
node .\scripts\generate-example.mjs

# 可选的独立 XLSX 校验（开发环境需有 Python 与 openpyxl；运行插件不需要）
python .\test\verify_workbook.py .\examples\reconciliation-workpaper.xlsx

# 启动本地演示台
node .\bin\bank-recon-workpaper.mjs --port 3217 --open
```

本版本已在 DSH `0.4.0-rc.1`、Node `24.22.3` 上跑通测试；开发时用 `openpyxl 3.1.5` 独立验证 7 张工作表的样例底稿。29 项 Node 测试覆盖固定精度、日期、CSV 引号/编码路径、窗口边界、样本核对、余额断点、XLSX 读取/多工作表/合并表头/日期样式、规范映射与两列借贷方向、标准余额调节表与四类未达、期初滚算/缺失/不衔接、旧 schema v1 兼容、数据质量提示与导入错误码、XLSX ZIP/OPC 结构与公式注入防护、快照一致性与篡改拒绝、覆盖拒绝、本地演示服务器 API/CSP/token/下载/候选证据，以及 DSH `read-only`/`workspace-write` 策略下的拒绝无副作用、工作区内写入和会话策略接线。样例、演示指南、手工测试指南、测试与脚本会随发布包提供；插件运行时不执行这些脚本，也不需要用户安装 Python。`openpyxl` 只用于可选的开发校验。

发布包在运行所需文件之外，还包含 `examples/` 的可运行样例与说明、`DEMO_GUIDE_zh.md`、`manual-test/` 的手工测试用例与指南、`scripts/` 的样例生成/中文本地化工具，以及 `test/` 的测试与校验脚本；不会包含 `manual-test/out` 中生成的工作底稿、`manual-test/localized/` 的本地化副本、临时文件、预览截图或任何账号凭据。

## 自动化与发布

- GitHub Actions **CI** 在 Ubuntu、Windows、macOS 上运行测试，并用 `openpyxl` 独立验证示例 XLSX。
- GitHub Actions **Publish to npm** 只在推送 `v*` tag 或手动触发时运行；tag 版本必须与 `package.json` 一致。
- npm 发布使用 GitHub OIDC **Trusted Publishing** 和 provenance，仓库中不保存 npm Token。

## 支持与反馈

- GitHub Issues：<https://github.com/stulin/bank-recon-workpaper/issues>
- 版本变更：[CHANGELOG.md](CHANGELOG.md)
- 安装与使用问题请附：DSH 版本、操作系统、输入文件表头（可脱敏）、实际工具名、完整错误信息和预期结果；不要上传真实客户流水或未脱敏财务数据。

## 原创、许可与声明

- 代码为本项目从零编写；没有复制或封装第三方插件代码，没有引入第三方运行时包。详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
- 本项目采用 [MIT License](LICENSE)。在法律允许的最大范围内按“现状”提供，不附带准确性、适用性、合规性或非侵权担保。
- 免责声明与人工复核要求已固定写入工作簿的 Summary 页和工具返回结果；它们不是装饰性文字，也不构成法律意见。是否满足你所在机构或司法辖区的要求，请咨询合格的专业人士。
- 若未来增加模型解释、云端服务、自动调账或回写功能，应重新评估数据出境、受托处理、电子证据、审计独立性和责任边界；当前版本没有这些能力。
