# 输入、输出、边界与工具接口

> [← 返回中文 README](../../README.md) · [快速上手](quickstart.md) · [English](../en/details.md)

## 输入

银行流水与总账各一份。两份文件都至少需要一列日期和一列金额：金额可以是**单列带符号金额**，也可以是**收入/支出**或**借方/贷方**两列。支持中英文表头，忽略大小写、空格、下划线和连字符，并兼容“金额（元）”这类带单位后缀的写法。

| 含义 | 必填 | 可识别表头示例 |
|---|---|---|
| 日期 | 是 | `date`, `transaction_date`, `valuedate`, `日期`, `交易日期`, `记账日期`, `入账日期`, `发生日期`, `业务日期` |
| 带符号金额 | 单列模式下必填 | `amount`, `amt`, `transaction_amount`, `金额`, `发生额`, `交易金额`, `记账金额`, `入账金额` |
| 收入 / 支出（或借方 / 贷方） | 两列模式下两列都必填 | `receipt`, `deposit`, `income`, `收入`, `存入`；`payment`, `withdrawal`, `支出`, `付款`；`debit`, `credit`, `借方`, `贷方` |
| 参考 / 流水 / 凭证 | 否 | `reference`, `ref`, `transaction_id`, `voucher`, `voucher_no`, `凭证号`, `凭证编号`, `流水号`, `交易参考号`, `业务参考号`, `单据号`, `参考号` |
| 摘要 / 备注 | 否 | `description`, `memo`, `narration`, `particulars`, `details`, `remark`, `摘要`, `备注`, `交易摘要`, `用途`, `附言`, `交易说明`, `说明` |
| 余额 | 否 | `balance`, `running_balance`, `closing_balance`, `current_balance`, `余额`, `账户余额`, `当前余额`, `交易后余额`, `结余` |

注意：

- **两列金额的方向**：银行侧通常“贷方/收入/存入 = 增加，借方/支出/取款 = 减少”，总账现金侧通常“借方 = 增加，贷方 = 减少”；这只是自动识别建议，演示台允许覆盖方向或切换为单列带符号金额。两列模式下，增加列与减少列都必须是**非负金额**；两列同时有非零金额、任一列为负、两列都为空都会明确报错，不猜测方向。
- **XLSX**：读取无宏 `.xlsx`，自动选择可见工作表中表头得分最高者；可在演示台手动切换工作表。支持合并标题/合并表头、第 3 行等非首行表头、隐藏工作表（不优先自动选择）、共享/内联字符串、数值、Excel 日期样式和 1900/1904 日期系统。**不执行公式**；公式单元格只采用工作簿中已有的缓存值，没有缓存值则视为空。旧 `.xls`、宏、PDF、CAMT.053、MT940 不支持。
- **CSV**：UTF-8、带 BOM 的 UTF-8/UTF-16、无 BOM 时尝试 UTF-8 再回退 GB18030；支持逗号、分号、制表符分隔，RFC 4180 引号转义，字段内含逗号或换行。
- 金额可写 `1000.00`、`-250.50`、`1,234.50`、`(15.00)`、`¥-1,000.50` 等。固定小数位、`BigInt` 整数运算；超过 `decimal_places` 的非零小数位以 `DECIMAL_PRECISION` 拒绝，不做四舍五入；多出的全零小数位可以接受。
- 日期支持 `YYYY-MM-DD`、`YYYY/MM/DD`、`YYYY.MM.DD`、`YYYYMMDD`、`YYYY年M月D日`。允许后面附带时间，匹配只使用日期部分；不猜测 `DD/MM/YYYY` 这类歧义格式。
- 输入按文件中的**原始行顺序**处理，余额连续性检查也按该顺序进行。请按银行/总账的记账顺序提供记录，不要打乱或按金额重排。
- `Source line` 对 CSV 是物理起始行号，对 XLSX 是工作表行号，用于回溯原始文件。
- 表头行以上的标题/导出信息行不参与数据；表头之后映射的日期/金额/参考号/摘要/余额全空的空白行会被跳过。若映射值全空但其他未映射单元格非空，会以 `UNMAPPED_NONEMPTY_ROWS` 提示并展示其内容；疑似合计行（日期不可解析且含“合计/总计/小计/total”等文本）也会作为提示呈现而不当作交易。缺失映射日期为 `MISSING_DATE`、缺失映射金额为 `MISSING_AMOUNT`，非法日期/金额明确报错，不静默修正。
- 默认最多 **20 MiB/文件、每边 50,000 条数据行、1,000,000 字符/单元格**。XLSX 读取器另有 ZIP 入口/总解压大小、单工作表约 50,200 行与约 110 万单元格的保护限制；超长文本在 XLSX 中显示时截断为约 32K 字符，JSON 快照保留规范化后的完整值（原始导入单元格上限 1,000,000 字符）。
- 两边必须使用同一币种、同一小数位，不做汇率换算；期间标签不筛选输入行，标准调节表与期初滚算均使用全部导入行。

<a id="templates"></a>
## 样例数据模板

仓库 `examples/` 下提供公开虚构的 CSV 与 XLSX 样例；它们也是本地演示台 **“样例数据模板下载”** 的来源，下载文件名与源文件一致：

| 模板用途 | 仓库路径 | 下载文件名 |
|---|---|---|
| 银行流水 CSV | [`examples/bank-statement.csv`](../../examples/bank-statement.csv) | `bank-statement.csv` |
| 银行流水 Excel | [`examples/bank-statement.xlsx`](../../examples/bank-statement.xlsx) | `bank-statement.xlsx` |
| 总账 / 现金科目明细 CSV | [`examples/general-ledger.csv`](../../examples/general-ledger.csv) | `general-ledger.csv` |
| 总账 / 现金科目明细 Excel | [`examples/general-ledger.xlsx`](../../examples/general-ledger.xlsx) | `general-ledger.xlsx` |

这些文件包含表头和若干示例交易，可下载后按相同表头替换为脱敏数据。更多说明见 [样例说明](../../examples/README.md)。

## 输出

### XLSX 底稿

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

### JSON 快照

快照文件名为 `<output-stem>.workpaper.json`，与底稿放在一起，包含规范化行、匹配、未匹配、金额摘要、规则 ID、来源哈希、上下文输入、标准余额调节表与期初滚算。当前快照 schema 版本为 **2**，严格校验标准调节表与期初滚算的内部一致性，用于后续解释和重新导出，不依赖内存中的隐藏状态。旧的 schema v1 快照仍可被 `explain_unmatched_item`、`export_reconciliation_workpaper` 读取。

### 数据质量提示

所有提示都是复核线索，不自动修正、不下结论：

- `BALANCE_CONTINUITY`：相邻行余额不衔接；
- `OPENING_BALANCE_MISMATCH`：期初 + 发生额与期末不衔接；
- `DUPLICATE_EXACT_ROW`：同侧日期、带符号金额、余额、参考号、摘要完全相同；标注“可能重复，也可能真实发生”；
- `DATE_OUTSIDE_PERIOD`：日期落在指定期间之外，但该行仍参与匹配和余额计算；
- `SIGN_OR_DIRECTION_HINT`：该侧没有正数或没有负数，提醒确认金额列和方向映射；
- `UNMAPPED_NONEMPTY_ROWS`：未映射列中有内容，或存在未作为交易使用的疑似合计/备注行；内容会被展示供复核，不静默丢弃。

导入硬错误包括 `MISSING_DATE`、`MISSING_AMOUNT`、`DECIMAL_PRECISION`、`AMBIGUOUS_AMOUNT_DIRECTION`、`INVALID_TWO_COLUMN_AMOUNT` 等。

### 未匹配项证据

未匹配项结果分层展示为：

1. **规则事实**：项目字段、来源行、匹配金额与日期、最近同金额对方未匹配项；
2. **候选原因**：`CANDIDATE_ONLY`，包含规则编号、中文说明、原始英文说明和 `basis`；不是原因认定；
3. **人工判断**：由财务人员结合原始凭证、银行与账面记录、期间归属判断，系统不代替决定。

<a id="tools"></a>
## 工具接口

所有路径都必须是**绝对本地路径**，且文件扩展名必须匹配：CSV/XLSX 输入用 `.csv` 或 `.xlsx`，XLSX 输出用 `.xlsx`，快照用 `.json`。插件拒绝 UNC/双斜杠网络路径。相对路径不会被自动解析。通过 DSH 调用时，目录创建、XLSX 底稿和 JSON 快照写入还会先经过当前会话的文件系统策略检查。

### `reconcile_bank_statements`

| 参数 | 必填 | 默认 | 说明 |
|---|---|---|---|
| `bank_file` | 是 | — | 银行流水 `.csv` 或 `.xlsx` 的绝对路径 |
| `ledger_file` | 是 | — | 总账 `.csv` 或 `.xlsx` 的绝对路径，且不能与 `bank_file` 相同 |
| `output_file` | 否 | 银行输入同目录的带时间戳新文件 | 新 `.xlsx`；已存在则拒绝 |
| `date_window_days` | 否 | `3` | 0–366 的整数，含端点 |
| `decimal_places` | 否 | `2` | 0–6 的整数，两边一致 |
| `account_label` | 否 | 未提供 | 账户/主体标签，≤200 字符；仅用于底稿展示，不影响匹配 |
| `period_start` / `period_end` | 否 | 未提供 | 报告期间起止（必须同时提供，起点不晚于终点）；仅用于期间标注和超出期间提示，不筛选行或匹配 |
| `currency` | 否 | 未提供 | 三位字母币种标签（如 `CNY`），仅作标签，不换算、不校验两侧是否一致 |
| `bank_opening_balance` / `ledger_opening_balance` | 否 | 未提供 | 精确十进制期初余额；不接受浮点舍入，用于期初滚算，缺失不按 0 处理 |

输出为适合 Agent 使用的有界摘要：运行 ID、新建的 XLSX 和快照路径、行数/匹配数/未匹配数、净额和金额摘要、标准余额调节表（四类未达、调整后银行/账面余额、差额与状态）、期初滚算状态、旧版指示性余额桥（标注为兼容诊断）、数据质量发现预览、上下文输入、最多 12 个未匹配样本 ID、`boundary` 声明和免责声明。**摘要不包含流水描述或凭证文本**；完整的源行事实保存在本地文件里，只有显式调用解释工具才会返回某项的描述与候选证据。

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

输入：`snapshot_file`、`output_file`。从已有快照重新生成一份新的 XLSX，不重读原始源文件，不改变比较结果，不覆盖已有文件。重新导出是确定性的：同一快照生成的字节相同。旧 schema v1 快照也可以导出。

<a id="boundaries"></a>
## 边界与限制

- **只做本地比对与底稿**：读取用户指定的 CSV/XLSX，生成本地 XLSX 和 JSON；不接入银行、ERP、审批、凭证或资金系统。独立演示台与 DSH 插件共用同一套本地核对逻辑。
- **确定性优先**：金额解析、匹配、余额检查、未达项识别、底稿写入全部由代码完成；没有模糊匹配、金额容差、拆分匹配、多对一匹配、反向净额或自动重分类。
- **模型不参与计算**：插件本身不调用任何模型。Agent 只能在需要时读取底稿事实并生成解释；`explain_unmatched_item` 返回的也只是规则化候选原因，不是原因认定。
- **人工保留最终判断**：所有输出都带有 `requires_human_review` 或免责声明。标准调节表与旧指示性桥的零差异都只是特定口径下的算术结果，不等于已审计、已批准或数据完整；数据质量发现也只是提示，不自动修正、不认定原因。
- **不覆盖、不自动外发**：默认生成新的时间戳文件；显式输出路径若已存在则拒绝执行。插件代码不发起网络请求，也不包含遥测。
- **遵守 DSH 会话文件系统策略**：通过 DSH 工具调用时，每次写入前会根据当前会话解析 sandbox policy。`read-only` 拒绝所有目录创建、XLSX 与 JSON 输出；`workspace-write` 只允许会话工作区、显式附加可写目录或平台临时目录；`danger-full-access` 不限制。拒绝发生在创建任何目录或文件之前，原本的无覆盖保护仍然保留。
- **已知格式限制**：输入仅支持 `.csv` 和无宏 `.xlsx`；不支持旧 `.xls`、宏、PDF、CAMT.053、MT940。不支持多币种换算/汇兑、拆单/合单、金额容差、模糊匹配、多对一、反向冲销净额、自动重分类、自动调账或分录生成。
- **期间与余额限制**：期间标签不筛选数据，也不会自动做截止性调整；所有导入行参与匹配和余额计算。若余额只出现在部分行，连续性检查只覆盖相邻且都有余额的行；期初滚算使用全部导入行净发生额，要求所选期初与输入数据范围一致。
- **质量提示的边界**：未映射列/疑似合计行提示是内容检查，不是完整性与准确性保证；合计行识别仅针对日期不可解析且含“合计/总计/小计/total”等文本的行，不构成自动更正或审计程序。
- **零差异不等于完整**：闭环的零差异可能来自不完整数据、重复行、截止性差异或错误参数。底稿不能证明不存在未记录事项。
- **只按记账顺序检查余额**：只有按记账顺序输入余额时，连续余额检查才有意义；不是为合并多账户、自动跨期调整或合并报表设计的。
- **本地演示台边界**：单机 loopback 工具，不是多用户服务、审批系统或云端产品；每次启动生成随机 token，没有账号登录。DSH 插件仍是 Host-only bundle，通过 Agent 工具调用使用。
- **快照边界**：快照是本地纯文本 JSON；不是证据保全系统，无签章、时间戳机构或防篡改链。

## 本地数据与隐私

- 插件运行在 DSH Host 进程内，只读取显式传入的两个 CSV/XLSX，只写入你指定的 XLSX 与旁边的 JSON 快照。插件代码没有网络客户端、模型客户端、遥测或回写逻辑。独立本地演示台在本机 Node 进程内使用同一套核心逻辑，只监听 loopback，并通过每进程随机 token 和严格 CSP 限制访问。
- 在 DSH 工具调用中，写前检查会解析当前会话的 sandbox policy，并把该策略交给宿主的受管文件系统执行。`read-only` 下不会创建任何输出目录、XLSX 或 JSON；`workspace-write` 下越界写入同样在产生副作用前被拒绝。直接以脚本方式调用内部 service API 不属于 DSH 会话，需要调用者自行限制路径。
- 本地演示台把上传文件写入系统临时目录（`bank-recon-ui-uploads-*`）；服务器正常关闭时清理该目录。强制结束进程可能留下临时目录，请按本机临时文件策略清理。输出写到 `--output` 指定目录或默认用户目录。浏览器会按侧别+表头在 `localStorage` 保存映射便利设置；不会上传。
- 它**不会加密、脱敏、签名或设置访问控制**。XLSX 和快照都包含财务数据；请把它们放在受控目录，并按机构要求备份、留存和删除。
- 如果你的 DSH 会话使用云端模型，Agent 调用工具时可能把工具参数、摘要、路径和它请求的解释结果发送给模型。`reconcile_bank_statements` 的返回值刻意不包含流水描述，但解释工具会返回单条描述与摘要。敏感数据场景请使用经批准的本地或企业模型配置，并仅对需要解释的项目调用解释工具。
- 独立本地演示台不调用模型；但演示时不要使用真实客户数据，并确认浏览器的扩展、同步或组织策略不会外传页面内容。
- 插件拒绝 UNC 路径，但操作系统仍可能把映射的网络驱动器当成盘符；网络文件系统层面的访问控制由你的环境负责。
- 源文件 SHA-256 仅用于追踪输入是否变化，不是数字签名，也不证明输入真实、完整或经过银行确认。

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

发布包包含运行所需文件、`examples/` 样例与说明、`DEMO_GUIDE_zh.md`、`manual-test/` 手工测试用例与指南、`scripts/` 样例生成/中文本地化工具，以及 `test/` 测试与校验脚本；不会包含 `manual-test/out` 中生成的工作底稿、`manual-test/localized/` 的本地化副本、临时文件、预览截图或任何账号凭据。

- GitHub Actions **CI** 在 Ubuntu、Windows、macOS 上运行测试，并用 `openpyxl` 独立验证示例 XLSX。
- GitHub Actions **Publish to npm** 只在推送 `v*` tag 或手动触发时运行；tag 版本必须与 `package.json` 一致。
- npm 发布使用 GitHub OIDC **Trusted Publishing** 和 provenance，仓库中不保存 npm Token。

## 支持与反馈

- GitHub Issues：<https://github.com/stulin/bank-recon-workpaper/issues>
- 安装与使用问题请附：DSH 版本、操作系统、输入文件表头（可脱敏）、实际工具名、完整错误信息和预期结果；不要上传真实客户流水或未脱敏财务数据。
- 版本变更见 [CHANGELOG.md](../../CHANGELOG.md)；完整演示脚本见 [DEMO_GUIDE_zh.md](../../DEMO_GUIDE_zh.md)；样例说明见 [examples/README.md](../../examples/README.md)。
