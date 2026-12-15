# @huaqiu/dsh-kicad-erc

本地 DeepSeek Harness 插件。注册 `kicad-erc-review` 技能。KiCad 在本机导出原生网表，电路规则工具基于这份网表运行，模型按 Skill 流程核对电路。手册查询使用配置的 MySQL 数据源。

| 工具 | 输入 | 输出 |
|---|---|---|
| `kicad_export_netlist` | `schematicPath`，当前 DSH 工作区中已保存的根原理图。可选 `kicadCliPath`，用于按本机 CLI 路径重试 | `ok`、原生 XML 路径 `files.netlist`、用于提交检查结果的 `files.reviewInput` 和 `sourceHashes`。 |
| `kicad_check_circuit_rules` | `netlistPath`，原生网表路径。可选 `rules`，默认 `SP-001` 和 `PR-001` | `ok`、规则计数、网表 SHA-256 和 `files.circuitRules`。 |
| `kicad_erc_lookup_datasheet` | 必填 `mpn`，可选 `manufacturer_id` 和 `contentTypes`，默认 `[4,5,6]` | `status`、章节块数及完整 JSON 路径。 |
| `kicad_publish_review` | `schematicPath`、`findings`、可选 `reviewInputPath` | `review.json`、检查项及核实后的定位信息。 |

按料号查手册时，可传 `{"mpn":"INA226AIDGSR","contentTypes":[5,6]}`。工具先从华秋器件目录识别厂商。匹配唯一时继续查询，并在结果中附上识别出的 `resolvedPart`。多个厂商使用同一料号时返回 `ambiguous_mpn` 和候选。核实厂商后用 `manufacturer_id` 加 `mpn` 重试。目录没有可识别的精确匹配时返回 `mpn_not_found`。

华秋 PROD 的 `components/datasheet-url` 要求厂商 ID 和料号成对传入。插件取得原始 `datasheetUrl` 后按原样查询 MySQL，保留开头的 `//` 和查询参数。器件没有手册链接时返回 `datasheet_url_not_found`。MySQL 没有匹配到该链接时返回 `url_not_indexed` 并附上 URL。

`netlist.xml` 和 `datasheet.json` 分别保存在会话工作区的 `.erc-review/netlist-<id>/` 和 `.erc-review/datasheet-<id>/`。网表工具核对导出前后的原理图、层级页和项目设置哈希。使用文本变量指定层级页时，支持 `${KIPRJMOD}`。

电路规则工具直接读取已有网表并调用随包的 kicad-happy 规则。`SP-001` 检查两脚器件是否接在同一条网上。`PR-001` 核对能从符号名称和引脚识别的 I²C 总线及上拉。DNP 器件按 XML 导出的标记排除。规则结果保存在 `.erc-review/circuit-rules-<id>/circuit-rules.json`，包括 `findings` 和规则计数。零条结果表示本次所选规则在可识别的电路中没有产生发现。

`ok: true` 表示该工具执行完成。模型根据原生网表的位号、引脚和网络追线，并在需要时查询手册复核。

[`kicad-erc-review`](skills/kicad-erc-review/SKILL.md) 先按[通用检查项](skills/kicad-erc-review/references/common-checks.md)复核，再根据实际电路读取专项。Skill 显式传入本次选中的 `rules`，通用检查选择 `SP-001`，识别 I²C 时追加 `PR-001`。

The final `kicad_publish_review` result becomes a card below the completed chat turn. With the matching KiCad project selected in the engineering workbench, click a verified reference or pin to open its sheet and highlight it. The workbench checks the saved sheet revision before applying the highlight.

## 配置

- 插件配置 `kicadCliPath` 可指定默认 KiCad CLI。未设置时读取 `KICAD_CLI_PATH`，否则按 PATH 查找。导出返回 `CLI_START_FAILED` 时，skill 复用或调用 `get_eda_host_info`，将宿主返回的本机 CLI 路径作为工具的 `kicadCliPath` 重试。这个入参只影响当前调用。
- `pythonPath` 可指向用于工程快照和电路规则检查的本机 Python 3.10 或以上版本。未设置时读取 `DSH_KICAD_PYTHON`，否则使用 `python`。
- `uvPath` 可指定 `uv`。手册查询通过 `uv run --script` 安装脚本依赖，需要 Python 3.11 或以上版本。
- `timeoutMs` 适用于每个子进程，以及器件目录查询和手册 URL 解析阶段，单位是毫秒，默认 60000。
- 手册连接可用 `DATASHEET_DB_HOST`、`DATASHEET_DB_PORT`、`DATASHEET_DB_NAME`、`DATASHEET_DB_USER`、`DATASHEET_DB_PASSWORD`。未配置环境变量时，脚本可读取同一 Windows 用户的系统凭据 `erc-check-datasheet`。

## 开发和测试

在仓库根目录运行：

```powershell
pnpm --filter @huaqiu/dsh-kicad-erc typecheck
pnpm --filter @huaqiu/dsh-kicad-erc test
pnpm --filter @huaqiu/dsh-kicad-erc build
```

这个包用于本地测试，可用 `pnpm --filter @huaqiu/dsh-kicad-erc pack --pack-destination <输出目录>` 生成归档。安装到独立 DSH profile 时，可用 `dsh plugin --profile <测试profile> add <归档绝对路径>`。通过开发覆盖加载时使用包内的 `cordis.patch.yml`。加载后打开包含设计的工作区，请 agent 使用 `kicad-erc-review` 检查已保存的原理图。

与旧云端 ERC 一起加载时，本地工具使用各自的名称。要避免测试误调用旧 `run_erc`，可在测试覆盖中禁用旧插件。本地开发包保留 `private: true`，由测试环境显式安装。

工程哈希脚本使用随包的 kicad-happy S 表达式解析器读取层级页路径，来源版本为 `6b9767e19979cdef91631573753b1547efdbeab9`。其 MIT 许可证随模块分发。
