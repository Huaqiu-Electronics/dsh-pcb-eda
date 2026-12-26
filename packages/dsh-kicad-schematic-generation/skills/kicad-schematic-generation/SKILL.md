---
name: kicad-schematic-generation
description: 根据电路方案、BOM 和网表绘制或调整 KiCad 原理图。
---

# KiCad 原理图生成

复用已有选型和手册结论，仅补查缺失或冲突项。

从零设计时，先用 `eda-module-search` 搜索并下载适用的参考电路，核实关键参数，整合各模块的 BOM 和目标网表。重绘时沿用已有资料。缺少器件模型时，用 `kicad-part-selection` 按真实 `huaqiu_pn` 一次下载符号、封装及可用的 STEP，缺 STEP 时提示并继续。

派发前，将采用或可供局部参考的模块原图及资源放入 `inputDir/references/`，核对路径并注明各原图可沿用的支路和需调整的连接。

随附 BOM、目标网表、料号与封装对应关系、已有的符号库、封装库、`models/3d`、`sym-lib-table` 和 `fp-lib-table`。检查映射并标明缺失项。保留原始连接依据，格式不限。

新图优先用 `generate_kicad_schematic` 交给绘图子智能体布局布线。资料目录 `inputDir` 和新输出目录 `outputDir` 互不包含。派发成功后结束当前轮次，等完成通知再评审。自行绘制前请阅读并遵循[绘图提示词](references/drawing-prompt.md)。

按功能分区，用简洁的边框和标题组织图面。模块内优先用连续的实体导线连接相邻器件，跨区或远距离信号用网络标签。避免给每个引脚统一加短线和标签。

原理图和符号库的 S-expression 关键字与子表达式之间、相邻表达式之间用空格或换行分隔。

成图后查看整页和局部预览。若同一支路的器件看起来彼此孤立，先调整位置和走线再复核。对照绘图前的资料核对导出网表、BOM 和 NC，按需进行 ERC 检查并说明未核实项。
