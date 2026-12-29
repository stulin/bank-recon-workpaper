# Bank reconciliation workpaper / 银行对账底稿

[![CI](https://github.com/stulin/bank-recon-workpaper/actions/workflows/ci.yml/badge.svg)](https://github.com/stulin/bank-recon-workpaper/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/bank-recon-workpaper.svg)](https://www.npmjs.com/package/bank-recon-workpaper)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](https://github.com/stulin/bank-recon-workpaper/blob/main/LICENSE)

Version **0.1.2** · DeepSeek Harness (DSH) Host-only bundle · MIT License

项目主页：<https://stulin.github.io/bank-recon-workpaper/> · GitHub 仓库：<https://github.com/stulin/bank-recon-workpaper> · npm：<https://www.npmjs.com/package/bank-recon-workpaper> · 问题反馈：<https://github.com/stulin/bank-recon-workpaper/issues>

一个从零实现的本地对账底稿插件：读取两份本地 CSV（银行流水、总账），按**完全一致的带符号金额 + 含端点的日期窗口 + 一对一**进行确定性匹配，写出一份可复核的 XLSX 底稿和一份本地 JSON 快照。它不联网、不调用模型、不自动调账、不审批、不回写银行或 ERP。

> 这是一个供财务或审计人员复核的**比对底稿生成工具**，不是审计、鉴证、会计、税务或法律意见，也不能替代银行确认、控制测试或专业判断。请先阅读 [RESPONSIBLE_USE.md](RESPONSIBLE_USE.md)。

**30 秒了解**

- **输入**：两份本地 CSV——银行流水与总账。
- **匹配**：带符号金额完全一致、日期差在含端点的窗口内、严格一对一。
- **输出**：含 Summary、Bank、GL、Matches、Unmatched、Data Quality 的 XLSX 底稿与 JSON 快照。
- **边界**：插件本身不联网、不调用模型、不自动调账、不审批、不回写银行或 ERP。

[![示例底稿 Summary 工作表预览](https://stulin.github.io/bank-recon-workpaper/preview.png)](https://stulin.github.io/bank-recon-workpaper/)

**通过 DSH Discover 安装**：在 Plugins 页面启用 **Custom plugin indexes / 自定义插件索引**，打开 **Discover / 发现 → Add index source / 添加索引源**，添加 `https://stulin.github.io/bank-recon-workpaper/index.json`，然后安装 **Bank reconciliation workpaper / 银行对账底稿**。详见[安装](#安装)。

## English in brief

`bank-recon-workpaper` is a local-first DSH plugin that compares a bank-statement CSV with a general-ledger CSV using exact signed amounts and an inclusive date window, one-to-one only. It writes a review-ready XLSX workbook (Summary, Bank, GL, Matches, Unmatched, Data Quality) plus a companion JSON snapshot, and registers three tools: `reconcile_bank_statements`, `explain_unmatched_item`, and `export_reconciliation_workpaper`.

The plugin makes no network or model calls, no automatic postings, no approvals, and no bank/ERP write-back. It never overwrites existing files. In DSH tool calls, output writes follow the active session filesystem policy. Amounts use fixed-point arithmetic; CSV-derived text is written as inline text cells, never as formulas. Results depend entirely on the supplied files, use the same currency and decimal places on both sides, and require qualified human review. The closing-balance indicator assumes equal opening balances and is not an assurance conclusion. See [RESPONSIBLE_USE.md](RESPONSIBLE_USE.md) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## 定位与责任边界

- **只做本地比对与底稿**：读取用户指定的 CSV，生成本地 XLSX 和 JSON；不接入银行、ERP、审批、凭证或资金系统。
- **确定性优先**：金额解析、匹配、余额检查、未达项识别、底稿写入全部由代码完成；没有模糊匹配、金额容差、拆分匹配、多对一匹配、反向净额或自动重分类。
- **模型不参与计算**：插件本身不调用任何模型。Agent 只能在需要时读取底稿事实并生成解释；`explain_unmatched_item` 返回的也只是规则化候选原因，不是原因认定。
- **人工保留最终判断**：所有输出都带有 `requires_human_review` 或免责声明。零差异只是特定假设下的算术指标，不等于已审计、已批准或数据完整。
- **不覆盖、不自动外发**：默认生成新的时间戳文件；显式输出路径若已存在则拒绝执行。插件代码不发起网络请求，也不包含遥测。
- **遵守 DSH 会话文件系统策略**：通过 DSH 工具调用时，每次写入前会根据当前会话解析 sandbox policy。`read-only` 拒绝所有目录创建、XLSX 与 JSON 输出；`workspace-write` 只允许会话工作区、显式附加可写目录或平台临时目录；`danger-full-access` 不限制。拒绝发生在创建任何目录或文件之前，原本的无覆盖保护仍然保留。
- **使用边界**：请仅处理你有权访问和处理的财务数据；遵守所在机构的隐私、留存、备份和证据保全要求。

## 功能

- 解析 CSV：UTF-8、带 BOM 的 UTF-8/UTF-16、无 BOM 时尝试 UTF-8 再回退 GB18030；支持逗号、分号、制表符分隔，RFC 4180 引号转义，字段内含逗号或换行。
- 金额：固定小数位、`BigInt` 整数运算，拒绝浮点和超过小数位的非零尾数，不做四舍五入。
- 匹配：金额的符号和数值都必须完全相等；日期差绝对值不超过窗口（含端点）；同一金额组内按日期、源行稳定排序并做最大基数的一对一配对。
- 余额检查：当连续两行都提供余额时，检查“上一行余额 + 本行带符号金额 = 本行余额”；没有期初余额，因此不验证期初。
- 指示性余额桥：若两边最后一行都有余额，计算：
  - 银行调整后余额 = 银行期末余额 − 银行未匹配项净额
  - 总账调整后余额 = 总账期末余额 − 总账未匹配项净额
  - 差额 = 银行调整后余额 − 总账调整后余额
 - 该指标假设两边期初余额相等、币种和小数位一致；状态为 `ZERO_DIFFERENCE_UNDER_ASSUMPTIONS`、`DIFFERENCE_DETECTED` 或 `UNAVAILABLE`。
- 底稿：Summary、Bank、GL、Matches、Unmatched、Data Quality 六张工作表；冻结表头、自动筛选、数字格式、未匹配行高亮、源行号、规则 ID、输入文件 SHA-256。
- 工具：核对、解释单个未匹配项、从快照重新导出底稿。见下文。

## 安装

这是一个无构建步骤、无第三方运行时依赖的 DSH Bundle，要求 DSH `^0.4.0-rc.1`（本版本在 `0.4.0-rc.1` 上验证）。

### 方式一：通过 DSH 插件索引安装（推荐）

1. 在 DSH 的 **Plugins** 页面启用实验性功能 **Custom plugin indexes**，打开 **Discover** 标签页。
2. 选择 **Add index source**，添加索引地址：

```text
https://stulin.github.io/bank-recon-workpaper/index.json
```

3. 在索引中找到 **Bank reconciliation workpaper / 银行对账底稿**，确认来源为 npm 包 `bank-recon-workpaper@0.1.2` 后安装。
4. 安装完成后新建一个会话，让 Agent 重新捕获三个工具的定义。

### 方式二：从本地目录安装（开发或离线）

1. 在 DSH 的插件管理页面选择本地目录安装，或由当前会话调用 `plugin_manager` 的 `install_bundle`，目标为你设置好的 `$BaseDir` 绝对路径。
2. 若工具列表在已有会话中没有立即刷新，新建一个会话，让 Agent 重新捕获工具定义。
3. 安装后插件管理器应显示“银行对账底稿 / Bank reconciliation workpaper”。

v0.1.2 采用 **MIT 免费开源发布**，已发布到 npm，并作为 DSH 插件索引的首选安装源。GitHub 仓库保留源码、提交记录和问题跟踪；`package.json` 保留 npm 公开发布配置。索引由本仓库 `docs/index.json` 提供；如果 npm 不可用，也可以从 GitHub 源码或本地目录安装。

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

仓库自带两份样例 CSV，位于 `$BaseDir\examples\`：

```text
$BaseDir\examples\bank-statement.csv
$BaseDir\examples\general-ledger.csv
```

在 Agent 会话中，把下面占位符替换成 `$BaseDir` 的实际值后发送：

```text
reconcile_bank_statements
  bank_file = <base_dir>\examples\bank-statement.csv
  ledger_file = <base_dir>\examples\general-ledger.csv
  output_file = <base_dir>\output\new-workpaper.xlsx
  date_window_days = 3
  decimal_places = 2
```

`output_file` 必须是一个**尚不存在的** `.xlsx` 绝对路径；可以改到你自己的输出目录。在 DSH 当前会话策略允许的位置，插件会在父目录不存在时创建它；在只读或越界位置，写入和目录创建都会被拒绝，且不会留下文件或空目录。输出旁边的 `.workpaper.json` 会由插件自动生成，并受同一策略约束。

也可以直接运行仓库的样例生成脚本：

```powershell
Set-Location $BaseDir
node .\scripts\generate-example.mjs
```

样例账户的期初余额均为 10,000.00，3 笔匹配、5 笔未匹配。银行未匹配净额 −95.00、总账未匹配净额 370.00，因此两边的指示性调整后余额均为 11,049.50，差额为 0.00（在上述假设下）。仓库内的 [样例底稿](examples/reconciliation-workpaper.xlsx) 和 [样例快照](examples/reconciliation-workpaper.workpaper.json) 可直接打开查看。若重新生成，请先删除旧样例文件；插件按设计拒绝覆盖。

## CSV 约定

两份文件都至少需要一列日期和一列**带符号金额**。支持中英文表头，忽略大小写、空格、下划线和连字符，并兼容“金额（元）”这类带单位后缀的写法。

| 含义 | 必填 | 可识别表头示例 |
|---|---|---|
| 日期 | 是 | `date`, `transaction_date`, `valuedate`, `日期`, `交易日期`, `记账日期`, `入账日期`, `发生日期`, `业务日期` |
| 带符号金额 | 是 | `amount`, `amt`, `transaction_amount`, `金额`, `发生额`, `交易金额`, `记账金额`, `入账金额` |
| 参考/流水/凭证 | 否 | `reference`, `ref`, `transaction_id`, `voucher`, `voucher_no`, `凭证号`, `凭证编号`, `流水号`, `交易参考号`, `业务参考号`, `单据号`, `参考号` |
| 摘要/备注 | 否 | `description`, `memo`, `narration`, `particulars`, `details`, `remark`, `摘要`, `备注`, `交易摘要`, `用途`, `附言`, `交易说明`, `说明` |
| 余额 | 否 | `balance`, `running_balance`, `closing_balance`, `current_balance`, `余额`, `账户余额`, `当前余额`, `交易后余额`, `结余` |

注意：

- **不要使用独立的“借方/贷方”两列**。本 MVP 只接受一个带符号金额列；请先在源系统或上游脚本中把银行入账/存款记为正、出账/取款记为负，总账现金增加记为正、减少记为负。两边必须使用同一币种、同一小数位，不做汇率换算。
- 金额可写 `1000.00`、`-250.50`、`1,234.50`、`(15.00)`、`¥-1,000.50` 等。超过 `decimal_places` 的非零小数位会被拒绝，不会舍入；多出的全零小数位可以接受。
- 日期支持 `YYYY-MM-DD`、`YYYY/MM/DD`、`YYYY.MM.DD`、`YYYYMMDD`、`YYYY年M月D日`。允许后面附带时间，匹配只使用日期部分；不猜测 `DD/MM/YYYY` 这类歧义格式。
- 输入按文件中的**原始行顺序**处理，余额连续性检查也按该顺序进行。请按银行/总账的记账顺序提供记录，不要打乱或按金额重排。
- `Source line` 是 CSV 的物理起始行号（表头通常为第 1 行，第一条数据为第 2 行），用于回溯原始文件。
- 空行会被跳过；完全为空的单元格行也会跳过。日期或金额缺失、列数异常、重复映射到同一语义列的多个表头、非法日期、非法金额都会明确报错，不静默修正。
- 默认最多 **20 MiB/文件、每边 50,000 条数据行、1,000,000 字符/单元格**。超长文本在 XLSX 中显示时截断为约 32K 字符，JSON 快照保留规范化后的完整值。
- 本 MVP 不支持 CAMT.053、MT940、PDF、XLSX 输入，也不支持多币种或自动拆析一笔金额。

## 工具接口

所有路径都必须是**绝对本地路径**，且文件扩展名必须匹配：CSV 输入用 `.csv`，XLSX 输出用 `.xlsx`，快照用 `.json`。插件拒绝 UNC/双斜杠网络路径。相对路径不会被自动解析。通过 DSH 调用时，目录创建、XLSX 底稿和 JSON 快照写入还会先经过当前会话的文件系统策略检查。

### `reconcile_bank_statements`

输入：

| 参数 | 必填 | 默认 | 说明 |
|---|---|---|---|
| `bank_file` | 是 | — | 银行流水 CSV 的绝对路径 |
| `ledger_file` | 是 | — | 总账 CSV 的绝对路径，且不能与 `bank_file` 相同 |
| `output_file` | 否 | 银行 CSV 同目录的带时间戳新文件 | 新 `.xlsx`；已存在则拒绝 |
| `date_window_days` | 否 | `3` | 0–366 的整数，含端点 |
| `decimal_places` | 否 | `2` | 0–6 的整数，两边一致 |

输出为适合 Agent 使用的有界摘要：运行 ID、新建的 XLSX 和快照路径、行数/匹配数/未匹配数、净额和金额摘要、指示性余额桥、数据质量发现、最多 12 个未匹配样本 ID、`boundary` 声明和免责声明。**摘要不包含流水描述或凭证文本**；完整的源行事实保存在本地文件里，只有显式调用解释工具才会返回某项的描述与候选证据。

快照文件名为 `<output-stem>.workpaper.json`，与工作底稿放在一起，包含规范化行、匹配、未匹配、金额摘要、规则 ID 和来源哈希，用于后续解释和重新导出，不依赖内存中的隐藏状态。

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

### `export_reconciliation_workpaper`

输入：`snapshot_file`、`output_file`。从已有快照重新生成一份新的 XLSX，不重读原始 CSV，不改变比较结果，不覆盖已有文件。重新导出是确定性的：同一快照生成的字节相同。

## XLSX 底稿

| 工作表 | 内容 |
|---|---|
| `Summary` | 运行信息、输入文件及 SHA-256、匹配计数和金额摘要、指示性余额桥、数据质量计数、范围/假设/限制与免责声明 |
| `Bank` | 每条银行记录：源行号、ID、日期、金额、余额、参考号、摘要、状态、匹配 ID、对侧 ID、日期差 |
| `GL` | 每条总账记录，字段与 Bank 对应 |
| `Matches` | 每对匹配：金额、双方 ID、源行号、日期、参考号、摘要、日期差、规则 ID |
| `Unmatched` | 每条未匹配项：ID、侧别、源行号、日期、金额、参考/凭证、摘要、规则 ID、复核提示 |
| `Data Quality` | 连续余额断点发现；若检查执行但没有发现，则显示 `NO_FINDINGS` |

金额列保存为数值单元格并应用数字格式；日期保存为可排序的 ISO 文本；所有 CSV 来源文本均保存为 inline string，即使以 `=`、`+`、`-`、`@` 开头也不会变成公式。工作簿不包含宏、外部链接或可执行内容。

## 本地数据与隐私

- 插件运行在 DSH Host 进程内，只读取显式传入的两个 CSV，只写入你指定的 XLSX 与旁边的 JSON 快照。插件代码没有网络客户端、模型客户端、遥测或回写逻辑。
- 在 DSH 工具调用中，写前检查会解析当前会话的 sandbox policy，并把该策略交给宿主的受管文件系统执行。`read-only` 下不会创建任何输出目录、XLSX 或 JSON；`workspace-write` 下越界写入同样在产生副作用前被拒绝。直接以脚本方式调用内部 service API 不属于 DSH 会话，需要调用者自行限制路径。
- 它**不会加密、脱敏、签名或设置访问控制**。XLSX 和快照都包含财务数据；请把它们放在受控目录，并按机构要求备份、留存和删除。
- 如果你的 DSH 会话使用云端模型，Agent 调用工具时可能把工具参数、摘要、路径和它请求的解释结果发送给模型。`reconcile_bank_statements` 的返回值刻意不包含流水描述，但解释工具会返回单条描述与摘要。敏感数据场景请使用经批准的本地或企业模型配置，并仅对需要解释的项目调用解释工具。
- 插件拒绝 UNC 路径，但操作系统仍可能把映射的网络驱动器当成盘符；网络文件系统层面的访问控制由你的环境负责。
- 源文件 SHA-256 仅用于追踪输入是否变化，不是数字签名，也不证明输入真实、完整或经过银行确认。

## 已知限制

- 仅支持 CSV 输入；无 CAMT.053/MT940、PDF、XLSX 导入。
- 无独立借贷列自动合并、多币种、汇兑、拆单/合单、容差、模糊匹配、反向冲销净额、重复检测或分录生成。
- 不验证期初余额，也不检查期间归属；若余额只出现在部分行，连续性检查只覆盖相邻且都有余额的行。
- 闭环的零差异可能来自不完整数据、重复行、截止性差异或错误参数。底稿不能证明不存在未记录事项。
- 只有按序输入余额时才有意义；不是为合并多账户或跨期调整设计的。
- 未实现前端、设置页或网络服务。当前是 Host-only 工具插件，通过 Agent 工具调用使用。
- 快照是本地纯文本 JSON；不是证据保全系统，无签章、时间戳机构或防篡改链。

## 开发与验证

本仓库没有第三方运行时依赖；运行时只需要 Node.js 内置模块（DSH 0.4 的宿主运行时已提供）。

```powershell
# 单元与端到端测试
node --test .\test\run-tests.mjs

# 从样例 CSV 重新生成底稿（需先删除旧样例输出）
node .\scripts\generate-example.mjs

# 可选的独立 XLSX 校验（开发环境需有 Python 与 openpyxl；运行插件不需要）
python .\test\verify_workbook.py .\examples\reconciliation-workpaper.xlsx
```

本版本已在 DSH `0.4.0-rc.1`、Node `24.22.3` 上跑通测试；开发时用 `openpyxl 3.1.5` 和 LibreOffice 独立打开并渲染样例底稿。16 项 Node 测试覆盖固定精度、日期、CSV 引号/编码路径、窗口边界、样本核对、余额断点、XLSX ZIP/OPC 结构、公式注入防护、快照一致性、覆盖拒绝，以及 DSH `read-only`/`workspace-write` 策略下的拒绝无副作用、工作区内写入和会话策略接线。样例、手工测试指南、测试与本地化脚本会随发布包提供；插件运行时不执行这些脚本，也不需要用户安装 Python。`openpyxl` 只用于可选的开发校验。

发布包在运行所需文件之外，还包含 `examples/` 的可运行样例、`manual-test/` 的手工测试用例与指南、`scripts/` 的样例生成/中文本地化工具，以及 `test/` 的测试与校验脚本；不会包含 `manual-test/out` 中生成的工作底稿、`manual-test/localized/` 的本地化副本、临时文件、预览截图或任何账号凭据。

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
