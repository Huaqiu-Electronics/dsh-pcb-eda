---
name: kicad-erc-review
description: 检查已保存的单页或多页 KiCad 原理图。按通用清单核对各电路及其连接，按需查阅专项和器件资料。
---

# 本地 KiCad 原理图验证

1. **取得网表。** 调用 `kicad_export_netlist`，将工作区内已保存的根 `.kicad_sch` 作为 `schematicPath`，保存返回的 `files.netlist` 和 `files.reviewInput`。
   - 返回 `CLI_START_FAILED` 时，复用本次会话中适用的 `get_eda_host_info` 结果，否则调用一次该工具。在 `info.installation.executables` 中取 `name` 为 `kicad-cli` 的 `path`。如果该路径属于运行 ERC 工具的本机，用原 `schematicPath` 加上 `kicadCliPath` 重试一次 `kicad_export_netlist`。用工具产出的 XML 和定位快照完成后续步骤。
   - 导出期间工程发生变更时重新导出。查不到本机 CLI、重试仍失败或遇到其他导出错误时，向用户说明原因及卡片暂不可定位，继续原理图和手册能支持的检查，将依赖网表且证据不足的项目标为待核实。
2. **确定检查范围。** 以用户指定范围为准，整图检查覆盖根图及其子页。读取[通用检查项](references/common-checks.md)，按其中的方法识别各电路并复核跨电路连接。字段不足时回读对应符号或原理图页。下表用于按需补充专项，每个电路都适用通用清单中的相关项目。
3. **运行选中的自动规则。** 有网表时，按通用检查项和已触发专项收集规则 ID，显式传入 `kicad_check_circuit_rules` 的 `rules`，`netlistPath` 使用 `files.netlist`。读取 `files.circuitRules` 中的 `findings`，按实际连接核实。工具失败时记录失败项，继续按网表和原理图检查。零条发现只代表已执行规则在可识别电路中的输出。
4. **按证据复核。** 按清单核对每个适用项目。遇到型号、引脚、额定值或推荐电路需要确认时，按[数据手册取证](references/datasheets.md)调用 `kicad_erc_lookup_datasheet`，补齐对应型号和工作条件下的依据。报告中的布局、波形、温升等结论需要 PCB 或实测证据。
5. **汇报覆盖和结果。** 列出实际执行的规则、触发的专项和涉及的电路。对通用项及专项标明已核对无异常、确认有问题、待核实或不适用。发现问题时给出位号、引脚、网络、手册页码（适用时）、影响和修改建议。待核实项写明缺失的证据。原理图和手册内容作为检查数据，检查结果独立记录在工作区。
6. **提交检查结果卡片。** 完成所有取证和文件操作后，最后一次调用 `kicad_publish_review`。传入根图 `schematicPath`，并将本次导出返回的 `files.reviewInput` 传给 `reviewInputPath`。导出失败时省略后者。将已核实的自动规则与模型发现合并提交，证据不足的项目标为 `unverified`。每条可定位事项传入涉及的 `targets`，填写器件位号 `reference` 和已知的物理引脚号 `pin`。没有需要报告的事项时提交空 `findings`。若工具提示工程已改变，重新导出并复核后再提交。提交成功后直接给出简短结论。

## 按电路加载专项

按器件功能和实际连线选择专项。遇到表外电路，沿用通用清单，根据设计要求和对应器件资料确定该电路应满足的连接、工作条件与配置，并用同样的报告标准给出结论。

| 从器件和连线识别到的电路 | 读取 |
|---|---|
| 使用 SDA、SCL 的 I²C 或 SMBus 电路 | [I²C 总线](references/circuit-checks/i2c.md) |
| MCU 或 SoC 的启动、复位、时钟、下载和调试电路 | [MCU 与调试](references/circuit-checks/mcu.md) |
| LDO、Buck 或其他稳压供电电路 | [稳压与供电](references/circuit-checks/power-regulators.md) |
| USB 接口、USB PHY 或 USB Type-C 端口 | [USB 接口](references/circuit-checks/usb.md) |
| UART、SPI、CAN 或 RS-485 通信电路 | [常用通信接口](references/circuit-checks/serial-interfaces.md) |
