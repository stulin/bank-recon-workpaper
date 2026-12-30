# 快速上手

> [← 返回中文 README](../../README.md) · [输入 / 输出 / 边界](details.md) · [English quick start](../en/quickstart.md)

两种方式二选一：**方式一**在 DeepSeek Harness 里安装插件，**方式二**不安装 DSH，直接用浏览器打开独立演示台。

**验证前只设置一次 `$BaseDir`**，后面的命令全部复用这个变量，不需要逐条替换路径。

## 准备：设置一次 `$BaseDir`

先把本仓库克隆或下载到本机，然后在仓库根目录打开 PowerShell。

```powershell
$BaseDir = (Get-Location).Path
if (-not (Test-Path (Join-Path $BaseDir 'examples/bank-statement.xlsx'))) {
    throw '请先进入 bank-recon-workpaper 仓库根目录（应包含 examples 和 bin 目录）'
}
Write-Output "BaseDir = $BaseDir"
```

- 后续命令请保持在同一个 PowerShell 会话中。
- 样例均为公开虚构数据，不代表真实客户。
- 下面的示例使用 Windows PowerShell；macOS / Linux 请用对应的 `$BaseDir` 和剪贴板命令。

<a id="dsh-install"></a>
## 方式一：DSH 插件索引安装与验证

前置：DSH `^0.4.0-rc.1`（在 `0.4.0-rc.1` 上验证）。**从公开插件索引安装。**

### 安装

1. 打开 DSH -> **插件**。
2. 在实验性插件列表找到 **自定义插件索引** 并启用；插件页会出现 **发现** 标签。
3. 进入 **发现 -> 添加索引源**，粘贴：
   ```text
   https://stulin.github.io/bank-recon-workpaper/index.json
   ```
4. 找到 **银行对账底稿 / Bank reconciliation workpaper**，确认来源为 `bank-recon-workpaper@0.2.0`，点击安装。
5. 安装完成后**新建一个会话**，让 Agent 重新加载 3 个工具。

### 验证 3 个工具

1. 在 DSH 中把本仓库目录添加为工作区，确保 `$BaseDir\output` 位于可写范围内（DSH 的“工作区内修改”权限）。
2. 在已设置 `$BaseDir` 的 PowerShell 中运行下面整段。它会生成带真实绝对路径的验证提示，并复制到剪贴板；不需要逐条命令替换路径：

```powershell
$Stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$OutputDir = Join-Path $BaseDir 'output'
$OutFile = Join-Path $OutputDir "quickstart-dsh-$Stamp.xlsx"
$Reexport = Join-Path $OutputDir "quickstart-reexport-$Stamp.xlsx"
$Snapshot = [IO.Path]::ChangeExtension($OutFile, '.workpaper.json')
$BankFile = Join-Path $BaseDir 'examples/bank-statement.xlsx'
$LedgerFile = Join-Path $BaseDir 'examples/general-ledger.xlsx'

$Prompt = @"
请依次调用以下三个工具，全部使用给出的绝对路径；不要替换成其他工具，也不要省略人工复核说明：

1) reconcile_bank_statements
   bank_file = "$BankFile"
   ledger_file = "$LedgerFile"
   output_file = "$OutFile"
   date_window_days = 3
   decimal_places = 2
   account_label = "公开示例：某公司银行存款"
   period_start = 2026-03-01
   period_end = 2026-03-31
   currency = CNY
   bank_opening_balance = 10000.00
   ledger_opening_balance = 10000.00

2) explain_unmatched_item
   snapshot_file = "$Snapshot"
   item_id = "B000003"

3) export_reconciliation_workpaper
   snapshot_file = "$Snapshot"
   output_file = "$Reexport"

完成后请用简洁中文汇报：
- 匹配对数、未匹配数量、标准余额调节表差额和期初滚算状态；
- 三个工具是否全部成功，以及生成的 XLSX、JSON 路径；
- B000003 的候选规则编号（CANDIDATE_ONLY），并保留需要人工复核的边界说明。
"@

Set-Clipboard -Value $Prompt
Write-Host '验证提示已复制到剪贴板。请在 DSH 对话中粘贴并发送。'
```

3. 切换到 DSH 新建的会话，粘贴并发送。

**预期结果**

- 匹配 **3 对**、未匹配 **5 项**（银行 2、总账 3）。
- 标准余额调节表差额 **0.00**；期初滚算银行与账面均为 `TIES`。
- `B000003` 返回候选规则，其中应包含 `BANK_FEE_OR_INTEREST_KEYWORD`、`NO_UNMATCHED_SAME_AMOUNT_ON_OTHER_SIDE`；状态为 `CANDIDATE_ONLY`，不是原因认定。
- `$BaseDir\output\` 下生成 `quickstart-dsh-*.xlsx`、对应 `.workpaper.json` 和 `quickstart-reexport-*.xlsx`。

如果 DSH 提示输出路径不可写，请确认仓库目录已经添加为工作区；如果找不到三个工具，请确认插件已安装并新建了会话。

<a id="local-demo"></a>
## 方式二：独立本地演示台

前置：**Node.js 24 或更高版本**；不需要 DSH。仓库根目录执行（沿用上面的 `$BaseDir`）：

```powershell
node (Join-Path $BaseDir 'bin/bank-recon-workpaper.mjs') --port 3217 --output (Join-Path $BaseDir 'output') --open
```

- 默认地址：`http://127.0.0.1:3217/`；端口被占用时把 `--port` 改为 `3218`。
- 服务只监听本机 loopback，不加载外部脚本、字体、CDN 或统计服务，不调用模型。
- 停止服务：在 PowerShell 按 `Ctrl+C`。

**验证步骤**

1. 点击 **“一键加载 Excel 示例”**。页面会加载银行流水和总账两份 Excel，自动填入示例期间 `2026-03-01` 至 `2026-03-31`、币种 `CNY`、两侧期初 `10000.00`。
2. 查看输入预览与映射：表头在第 3 行；银行侧“贷方=增加、借方=减少”，总账侧“借方=增加、贷方=减少”。可以手动改列或切换金额模式。
3. 点击 **“生成可复核底稿”**。
4. 核对输出：**3 对匹配、5 项未匹配、标准调节表差额 0.00、期初滚算两侧均为“衔接一致”**。标准调节表两侧调整后余额均为 `11324.50`。
5. 点击未匹配项 `B000003` 的 **“查看候选证据”**：应看到规则事实、匹配上下文、`CANDIDATE_ONLY` 候选原因和人工判断。
6. 点击 **“下载 XLSX 底稿”** 和 **“下载 JSON 快照”**；XLSX 应包含 7 张工作表，其中 `Balance Reconciliation` 是标准调节表和期初滚算。

页面还有 **“样例数据模板下载”**，可下载银行/总账各 CSV 与 Excel 四个模板；模板路径和详细说明见 [输入、输出、边界与工具接口](details.md#templates)。完整演示脚本与常见问题见 [中文演示指南](../../DEMO_GUIDE_zh.md)。

---

**验证通过不等于审计结论。** 零差额只是所列口径下的算术结果；数据质量发现和候选原因都需要人工复核，详见 [边界与限制](details.md#boundaries)。
