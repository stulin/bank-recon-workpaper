# 银行对账底稿插件 · 手工测试指南

本指南用于在 DSH 里亲手验证 `bank-recon-workpaper` 的三个工具接口。测试数据均为虚构数据。独立本地演示台（不依赖 DSH）的完整流程、中文演示脚本与常见问题见 [DEMO_GUIDE_zh.md](../DEMO_GUIDE_zh.md)。

> **路径约定**：本指南用 `<base_dir>` 代表**你自己的插件根目录**，也就是包含 `README.md`、`package.json`、`examples`、`manual-test` 的目录。复制 Agent 提示词前，请把其中的 `<base_dir>` 全部替换成你本机的实际绝对路径（不带尖括号）。`base_dir` 只是文档中的占位变量，**不是工具参数**，不要把它额外传给工具。
>
> PowerShell 命令使用变量 `$BaseDir`。先在插件根目录打开 PowerShell，设置并确认它：
>
> ```powershell
> $BaseDir = (Get-Location).Path
> if (-not (Test-Path (Join-Path $BaseDir 'manual-test\README.md'))) {
>     throw '请先进入插件根目录（包含 README.md、examples、manual-test 的目录）'
> }
> Write-Output "base_dir=$BaseDir"
> ```
>
> 例如，如果你的插件放在 `D:\dsh\bank-recon-workpaper`，那么复制给 Agent 的提示词中出现的 `<base_dir>\examples\bank-statement.csv` 应替换为 `D:\dsh\bank-recon-workpaper\examples\bank-statement.csv`。不要把本指南中的任何示例路径直接当成你自己的路径。

## 一、支持哪些接口

当前插件向 DSH Agent 注册以下 **3 个本地 Host 工具**。插件另提供一个不依赖 DSH 的独立本地演示台（`node .\bin\bank-recon-workpaper.mjs`），但它不是第四个 DSH 工具；没有 MCP Server、云端接口或自动后台任务。

| 工具 | 作用 | 必填参数 | 可选参数 | 主要返回 |
|---|---|---|---|---|
| `reconcile_bank_statements` | 核对两份 CSV/XLSX，生成新 XLSX 和 JSON 快照 | `bank_file`、`ledger_file` | `output_file`、`date_window_days`、`decimal_places`、`account_label`、`period_start`、`period_end`、`currency`、`bank_opening_balance`、`ledger_opening_balance` | 计数、金额摘要、标准余额调节表与期初滚算、旧指示性桥、数据质量、未匹配样本 ID、两个文件路径 |
| `explain_unmatched_item` | 查询某条未匹配项的确定性事实和候选原因 | `snapshot_file`、`item_id` | `context` | 源行事实、最近同金额项目、候选规则列表、`requires_human_review` |
| `export_reconciliation_workpaper` | 从已有 JSON 快照重新生成 XLSX | `snapshot_file`、`output_file` | 无 | 新底稿路径、同一 `run_id`、计数和边界声明 |

详细参数与完整输出字段见 [输入、输出、边界与工具接口](../docs/zh/details.md)；安装与验证步骤见 [快速上手](../docs/zh/quickstart.md)。所有路径都必须是绝对本地路径；输出文件若已存在会被拒绝，绝不覆盖。

## 二、开始前的准备

插件已经安装到当前 DSH Profile，不需要重复安装。建议新建一个会话，然后：

1. 确认自己的 `$BaseDir` 已按上面的“路径约定”设置好，并确认测试输出目录里还没有本次要用的 XLSX/JSON。可以运行下面的重置脚本，它只会删除 `manual-test\out` 里的 `.xlsx` 和 `.json`：

```powershell
$Reset = Join-Path $BaseDir 'manual-test\reset.ps1'
powershell -NoProfile -ExecutionPolicy Bypass -File $Reset
```

2. 下面的每一段提示词**单独发送**，不要把全部用例一次性发给 Agent。
3. 每个用例执行后，对照本文的“预期结果”。`run_id`、`created_at` 每次都会不同，不用比较；计数、ID、规则名、错误信息和文件是否存在才是检查重点。
4. 本次手工测试的输出统一写到 `$BaseDir\manual-test\out\`，底稿旁边的同名 `.workpaper.json` 是自动生成的快照，也是后两个接口的输入。

## 三、测试数据

| 文件 | 用途 |
|---|---|
| [examples/bank-statement.csv](../examples/bank-statement.csv) 与 [examples/general-ledger.csv](../examples/general-ledger.csv) | 基础成功案例：3 对匹配、5 条未匹配 |
| [examples/bank-statement.xlsx](../examples/bank-statement.xlsx) 与 [examples/general-ledger.xlsx](../examples/general-ledger.xlsx) | Excel 样例：第 3 行表头、合并标题、借贷两列；结果与 CSV 样例一致（DSH 工具使用自动映射，手工映射请用本地演示台） |
| [manual-test/cases/case-02-window-sign/bank.csv](cases/case-02-window-sign/bank.csv) 与 [ledger.csv](cases/case-02-window-sign/ledger.csv) | 日期窗口端点、日期超出窗口、金额符号相反 |
| [manual-test/cases/case-03-balance-gap/bank.csv](cases/case-03-balance-gap/bank.csv) 与 [ledger.csv](cases/case-03-balance-gap/ledger.csv) | 余额连续异常，但交易金额仍能匹配 |
| [manual-test/cases/case-04-invalid-amount/bank.csv](cases/case-04-invalid-amount/bank.csv) 与 [ledger.csv](cases/case-04-invalid-amount/ledger.csv) | 超过小数位的非零金额，应整体拒绝 |

## 四、接口 1：`reconcile_bank_statements`

### R1｜基础成功案例

在会话中发送：

```text
请调用 reconcile_bank_statements，不要用其他方式替代。参数如下：
bank_file=<base_dir>\examples\bank-statement.csv
ledger_file=<base_dir>\examples\general-ledger.csv
output_file=<base_dir>\manual-test\out\case-r1-basic.xlsx
date_window_days=3
decimal_places=2
account_label=公开示例：某公司银行存款
period_start=2026-03-01
period_end=2026-03-31
currency=CNY
bank_opening_balance=10000.00
ledger_opening_balance=10000.00
执行后请原样列出 counts、amounts、quality.issue_count、balance_reconciliation.status 与 difference、balance_reconciliation.roll_forward 的状态、closing_proof.status 和两个输出路径。
```

预期结果：

- 生成 `case-r1-basic.xlsx` 与 `case-r1-basic.workpaper.json`。
- 银行 5 行、总账 6 行、匹配 3 对、未匹配 5 条（银行 2、总账 3）。
- 匹配：`B000001→G000001`（0 天）、`B000002→G000002`（0 天）、`B000004→G000003`（2 天）。
- 未匹配：`B000003、B000005、G000004、G000005、G000006`。
- 数据质量：0 个发现；执行的连续余额检查 9 次，失败 0 次。
- 标准余额调节表：两侧调整后余额均为 `11324.50`，差额 `0.00`，状态 `BALANCED`；期初滚算两侧均衔接（`TIES`）：银行 `10000.00 + 954.50 = 10954.50`，账面 `10000.00 + 1419.50 = 11419.50`。
- 旧版指示性余额桥仍返回：两侧调整后余额 `11049.50`，差额 `0.00`，状态 `ZERO_DIFFERENCE_UNDER_ASSUMPTIONS`（假设两边期初相等，仅作 legacy 诊断）。
- XLSX 含 7 张工作表；`Balance Reconciliation` 显示标准调节表与期初滚算，Summary 同时显示标准调节表摘要与 legacy 指示性桥。Summary 中“Standard reconciliation status”显示 **Balanced on the stated basis; review still required**，“Closing-balance indicator status”显示 **Zero difference under stated assumptions**。

### R2｜日期窗口端点 + 符号相反

发送：

```text
请调用 reconcile_bank_statements，不要用其他方式替代。参数如下：
bank_file=<base_dir>\manual-test\cases\case-02-window-sign\bank.csv
ledger_file=<base_dir>\manual-test\cases\case-02-window-sign\ledger.csv
output_file=<base_dir>\manual-test\out\case-r2-window-sign.xlsx
date_window_days=3
decimal_places=2
执行后请列出 counts、匹配对及日期差、未匹配 ID 和 closing_proof.status。
```

预期结果：

- 银行 4 行、总账 4 行、匹配 2 对、未匹配 4 条（银行 2、总账 2）。
- `B000001→G000001`（0 天）；`B000002` 是 2026-04-04 的 `-40.00`，`G000003` 是 2026-04-07 的 `-40.00`，日期差正好 **3 天**，应当匹配，用来验证窗口**含端点**。
- `B000004` 的 `+50.00` 在 2026-04-11，`G000004` 的 `+50.00` 在 2026-04-15，相差 4 天，超出 3 天窗口，因此两条都未匹配。
- `B000003` 是 `+25.00`，而总账 `G000002` 是 `-25.00`。符号不同，**不得匹配**；两条都应留在未匹配中。
- 未匹配：`B000003、B000004、G000002、G000004`。
- 数据质量：0 个发现；余额检查 6 次、失败 0 次。
- 调整后银行余额和总账余额均为 `1060.00`，差额 `0.00`；状态 `ZERO_DIFFERENCE_UNDER_ASSUMPTIONS`。

### R3｜余额断点与差额提示

发送：

```text
请调用 reconcile_bank_statements，不要用其他方式替代。参数如下：
bank_file=<base_dir>\manual-test\cases\case-03-balance-gap\bank.csv
ledger_file=<base_dir>\manual-test\cases\case-03-balance-gap\ledger.csv
output_file=<base_dir>\manual-test\out\case-r3-balance-gap.xlsx
date_window_days=3
decimal_places=2
执行后请列出 quality、closing_proof 和 counts，并打开 Data Quality 表核对。
```

预期结果：

- 银行 2 行、总账 2 行、匹配 2 对、未匹配 0 条。
- 数据质量：1 个发现，`Bank` 表源行号 `3` / CSV 第 3 行，规则 `BALANCE_CONTINUITY`。
- 问题描述：上一行余额 `110.00` 加本行金额 `-3.00` 应为 `107.00`，但银行文件写了 `106.00`。
- 余额检查 2 次、失败 1 次。
- 调整后银行余额 `106.00`、总账 `107.00`，差额 `-1.00`；状态 `DIFFERENCE_DETECTED`。
- 这说明“交易能匹配”和“余额连续/期末指标正常”是两回事。

### R4｜无效金额应整体拒绝

发送：

```text
请调用 reconcile_bank_statements，不要用其他方式替代。参数如下：
bank_file=<base_dir>\manual-test\cases\case-04-invalid-amount\bank.csv
ledger_file=<base_dir>\manual-test\cases\case-04-invalid-amount\ledger.csv
output_file=<base_dir>\manual-test\out\case-r4-invalid.xlsx
date_window_days=3
decimal_places=2
请原样报告工具错误信息。
```

预期结果：

- 工具失败，错误信息应为：

```text
Error: line 2, amount: amount has more than 2 decimal places and will not be rounded
```

- `case-r4-invalid.xlsx` 和它的 `.workpaper.json` **都不应被创建**。插件不会把 `10.005` 四舍五入成 `10.01`。

### R5｜已有输出路径应拒绝覆盖

再次发送与 R1 **完全相同**的提示词（输出路径仍是 `case-r1-basic.xlsx`）。预期结果：

```text
Error: workpaper output file already exists: case-r1-basic.xlsx. Existing files are never overwritten; choose a new file name.
```

原来 R1 的 XLSX 和快照不应被修改。

## 五、接口 2：`explain_unmatched_item`

以下测试依赖 R1 或 R2 已成功生成的快照。

### E1｜时间性差异候选

发送：

```text
请调用 explain_unmatched_item，不要用其他方式替代。参数如下：
snapshot_file=<base_dir>\manual-test\out\case-r2-window-sign.workpaper.json
item_id=B000004
请列出 item、matching_context 和 candidate_causes 的 rule_id、basis、rank。
```

预期结果：

- 项目：银行侧 `B000004`，源行号 5，日期 `2026-04-11`，金额 `50.00`，摘要“客户回款”。
- `matching_context.date_window_days=3`。
- 最近的对侧同金额未匹配项是 `G000004`，日期 `2026-04-15`，`day_distance=4`，`is_outside_configured_window=true`，`candidate_count=1`。
- 候选列表只有 1 条：`TIMING_WINDOW_CANDIDATE`，类别 `timing`，`status=CANDIDATE_ONLY`。
- `requires_human_review=true`。这只是在说“可能是时间性差异”，不是认定原因。

### E2｜金额符号相反不算同金额 + context 不参与计算

先不带 `context` 发送：

```text
请调用 explain_unmatched_item，不要用其他方式替代。参数如下：
snapshot_file=<base_dir>\manual-test\out\case-r2-window-sign.workpaper.json
item_id=B000003
```

再带 `context` 发送一次：

```text
请调用 explain_unmatched_item，不要用其他方式替代。参数如下：
snapshot_file=<base_dir>\manual-test\out\case-r2-window-sign.workpaper.json
item_id=B000003
context=财务同事说这可能是一笔退款。
```

预期结果（两次的候选列表必须相同）：

- 项目：银行侧 `B000003`，日期 `2026-04-05`，金额 `25.00`。
- 虽然总账有 `-25.00`，但符号不同，所以 `candidate_causes` 只有：
  - `NO_UNMATCHED_SAME_AMOUNT_ON_OTHER_SIDE`，`status=CANDIDATE_ONLY`；
  - `basis.opposite_same_amount_count=0`。
- 带 `context` 时，`user_context.text` 原样回显，但：
  - `user_context.verified=false`；
  - `user_context.used_for_matching_or_rule_selection=false`；
  - 候选原因、排名和依据不变。

### E3｜银行费用关键词候选

发送：

```text
请调用 explain_unmatched_item，不要用其他方式替代。参数如下：
snapshot_file=<base_dir>\manual-test\out\case-r1-basic.workpaper.json
item_id=B000003
context=财务同事说这可能是银行扣费，尚未入总账。
```

预期结果：

- 项目：银行侧 `B000003`，`-15.00`，摘要“账户管理费”，源行号 4。
- 候选按顺序至少有：
  1. `BANK_FEE_OR_INTEREST_KEYWORD`，`basis.matched_text` 为“账户管理费”；
  2. `NO_UNMATCHED_SAME_AMOUNT_ON_OTHER_SIDE`。
- `context` 只在 `user_context` 中以“未核验、不参与匹配或规则选择”的形式出现。
- 关键词规则只是在提示“可能”，不是“这是银行手续费”的结论。

### E4｜不存在的未匹配项

发送：

```text
请调用 explain_unmatched_item，不要用其他方式替代。参数如下：
snapshot_file=<base_dir>\manual-test\out\case-r2-window-sign.workpaper.json
item_id=B999999
请原样报告工具错误信息。
```

预期结果：

```text
Error: No unmatched item has id B999999; examples of unmatched ids in this run: B000003, B000004, G000002, G000004
```

## 六、接口 3：`export_reconciliation_workpaper`

以下测试依赖 R1/R2 已成功生成的 XLSX 和快照。

### X1｜从快照重导出，结果应与原底稿字节一致

发送：

```text
请调用 export_reconciliation_workpaper，不要用其他方式替代。参数如下：
snapshot_file=<base_dir>\manual-test\out\case-r2-window-sign.workpaper.json
output_file=<base_dir>\manual-test\out\case-x1-reexport-window.xlsx
执行后请列出 run_id、counts 和新输出路径。
```

预期结果：

- 成功生成 `case-x1-reexport-window.xlsx`。
- `run_id`、`counts` 与 R2 完全相同（4 行银行、4 行总账、2 对匹配、4 条未匹配）。
- 不需要重新读取原始 CSV；只读快照。
- 在 PowerShell 中核对两个文件的哈希：

```powershell
$OutDir = Join-Path $BaseDir 'manual-test\out'
$Original = Join-Path $OutDir 'case-r2-window-sign.xlsx'
$Reexport = Join-Path $OutDir 'case-x1-reexport-window.xlsx'
Get-FileHash -Algorithm SHA256 -LiteralPath $Original, $Reexport
```

两行 `Hash` 应完全相同。

### X2｜重导出目标已存在时拒绝覆盖

再次发送与 X1 **完全相同**的提示词（输出仍是 `case-x1-reexport-window.xlsx`）。预期结果：

```text
Error: workpaper output file already exists: case-x1-reexport-window.xlsx. Existing files are never overwritten; choose a new file name.
```

### X3｜换一个快照再导出

发送：

```text
请调用 export_reconciliation_workpaper，不要用其他方式替代。参数如下：
snapshot_file=<base_dir>\manual-test\out\case-r1-basic.workpaper.json
output_file=<base_dir>\manual-test\out\case-x3-reexport-basic.xlsx
执行后请列出 run_id、counts 和新输出路径。
```

预期结果：

- 成功生成 `case-x3-reexport-basic.xlsx`。
- 计数为 5 行银行、6 行总账、3 对匹配、5 条未匹配。
- 它的 SHA-256 应与 `case-r1-basic.xlsx` 完全相同：

```powershell
$OutDir = Join-Path $BaseDir 'manual-test\out'
$Original = Join-Path $OutDir 'case-r1-basic.xlsx'
$Reexport = Join-Path $OutDir 'case-x3-reexport-basic.xlsx'
Get-FileHash -Algorithm SHA256 -LiteralPath $Original, $Reexport
```

## 七、快速检查清单

| 用例 | 应看到的结果 | 通过 |
|---|---|---|
| R1 | 3 对匹配、5 条未匹配、质量 0、差额 0 | ☐ |
| R2 | 日期差 3 天匹配、4 天不匹配、正负 25 不匹配 | ☐ |
| R3 | 1 个 `BALANCE_CONTINUITY`、差额 `-1.00` | ☐ |
| R4 | 报小数位错误，且不产生任何输出文件 | ☐ |
| R5 | 报已有文件错误，原 R1 文件未被改写 | ☐ |
| E1 | `TIMING_WINDOW_CANDIDATE`，对侧 `G000004`、距离 4 天 | ☐ |
| E2 | 仅“无同金额未匹配项”候选；加 context 后候选不变 | ☐ |
| E3 | 关键词候选 + 无同金额候选；context 为未核验 | ☐ |
| E4 | 报 `ITEM_NOT_FOUND` 并列出可用的未匹配 ID | ☐ |
| X1 | 生成新 XLSX，`run_id` 不变，哈希与 R2 相同 | ☐ |
| X2 | 报已有文件错误，不覆盖 | ☐ |
| X3 | 生成基础案例底稿，哈希与 R1 相同 | ☐ |

## 八、手工测试的边界

- 这些用例验证的是“金额符号、日期窗口、一对一匹配、余额检查、候选解释、重导出和覆盖保护”的行为；它们不能证明插件适合所有真实账务场景。
- 样例数据是虚构的。真实数据请使用你所在组织批准的环境、访问控制和模型配置。
- 即使 R1/R2 的差额为 `0.00`，那也只是在“期初余额相等、币种与小数位一致”等假设下的算术指标，不是审计或审批结论。
- 插件不会自动调账、审批或回写银行/ERP；测试结束后，可按需保留或删除 `manual-test\out` 下的输出。
