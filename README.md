# 银行对账底稿

> [!IMPORTANT]
> **English documentation:** [README.en.md →](README.en.md)

本地优先的银行流水 ↔ 总账对账底稿工具：读取本地 CSV / Excel，自动识别表头与列映射，按精确带符号金额和日期窗口做确定性一对一匹配，生成含标准余额调节表的 7 表 Excel 底稿和 JSON 快照。既可作为 DeepSeek Harness 插件使用，也可用浏览器独立运行。

[![CI](https://github.com/stulin/bank-recon-workpaper/actions/workflows/ci.yml/badge.svg)](https://github.com/stulin/bank-recon-workpaper/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/bank-recon-workpaper.svg)](https://www.npmjs.com/package/bank-recon-workpaper)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

当前发布版本 **0.2.0** · MIT License · 无需第三方运行时依赖

[![示例底稿 Summary 工作表预览](https://stulin.github.io/bank-recon-workpaper/preview.png)](https://stulin.github.io/bank-recon-workpaper/)

## 简介

**做什么**：把银行流水和总账逐笔核对，输出可回查、可下载、可继续复核的 Excel 底稿。

- **CSV / Excel 导入**：自动找表头、识别日期/金额列，支持带符号单列、收入/支出、借方/贷方两列。
- **确定性匹配**：带符号金额完全一致；日期差在含端点的窗口内；严格一对一，不做模糊匹配、拆单或金额容差。
- **标准余额调节表**：按四类未达项分别调整银行余额和账面余额，并给出可选期初滚算与缺失状态。
- **复核辅助**：重复行、期间外日期、期初不衔接、未映射内容等质量提示；未匹配项分层展示规则事实、`CANDIDATE_ONLY` 候选原因和人工判断。
- **本地与安全**：不调用模型、不自动调账、不审批、不写回银行或 ERP；运行时不发起网络请求，不覆盖已有输出文件。
- **适用对象**：需要准备对账底稿并保留人工复核过程的财务、内审、事务所或对账开发人员。

> 这是比对底稿生成工具，不是审计、鉴证、会计、税务或法律意见。零差额只表示所列口径下算术一致，不能证明数据完整或不存在未记录事项。请先阅读 [责任使用与复核边界](RESPONSIBLE_USE.md)。

## 输入 / 输出 / 边界

| 项目 | 概览 |
|---|---|
| **输入** | 银行流水与总账各一份；支持 `.csv` 和无宏 `.xlsx`，至少包含日期列和金额列。 |
| **匹配** | 金额符号与数值完全一致、日期差不超过窗口（含端点）、一对一；不跨符号。 |
| **输出** | 7 张工作表的 XLSX 底稿（Summary、Balance Reconciliation、Bank、GL、Matches、Unmatched、Data Quality）+ JSON 快照。 |
| **底稿内容** | 匹配对、未匹配项、标准余额调节表、期初滚算、数据质量提示、源行号、规则 ID 和输入文件 SHA-256。 |
| **边界** | 本地确定性计算；人工复核；不自动调账、不审批、不写回；不处理 PDF、CAMT.053、MT940、旧 `.xls`、多币种换算或模糊匹配。 |

[查看完整的输入约定、输出结构、工具接口和边界说明 →](docs/zh/details.md)

## 快速上手

**不需要把每条命令里的路径逐个改掉**：在 PowerShell 里给 `$BaseDir` 赋值一次，快速上手文档里的验证脚本会自动复用。两种方式二选一：

| 方式 | 适合 | 入口 |
|---|---|---|
| **DSH 插件索引安装** | 在 DeepSeek Harness 里让 Agent 调用 3 个工具 | [DSH 插件索引安装与验证 →](docs/zh/quickstart.md#dsh-install) |
| **独立本地演示台** | 不安装 DSH，直接在浏览器查看完整流程 | [独立本地演示台与验证 →](docs/zh/quickstart.md#local-demo) |

最短路径预览：

- **DSH**：在 DSH 的“插件”页面启用“自定义插件索引”，进入“发现”添加 `https://stulin.github.io/bank-recon-workpaper/index.json`，安装插件后新建会话。
- **本地演示台**：`node .\bin\bank-recon-workpaper.mjs --open`，浏览器打开后点击“一键加载 Excel 示例”。

完整安装、验证结果和故障提示见 [快速上手](docs/zh/quickstart.md)；演示脚本见 [中文演示指南](DEMO_GUIDE_zh.md)。

## 更多

- [项目主页](https://stulin.github.io/bank-recon-workpaper/) · [npm 包](https://www.npmjs.com/package/bank-recon-workpaper)
- [快速上手（中文）](docs/zh/quickstart.md) · [Quick start (English)](docs/en/quickstart.md)
- [输入、输出、边界与工具接口（中文）](docs/zh/details.md) · [Details (English)](docs/en/details.md)
- [英文 README](README.en.md)
- [中文演示指南](DEMO_GUIDE_zh.md)
- [样例数据与模板说明](examples/README.md)
- [手工测试指南](manual-test/README.md)
- [更新日志](CHANGELOG.md)
- [责任使用与复核边界](RESPONSIBLE_USE.md)
- [第三方说明](THIRD_PARTY_NOTICES.md)
- [反馈问题](https://github.com/stulin/bank-recon-workpaper/issues)

## License

[MIT License](LICENSE)。代码与文档从零编写，无第三方运行时依赖。
