---
name: kicad-schematic-generation
description: 根据电路方案、BOM 和网表绘制或调整 KiCad 原理图。
---

# KiCad 原理图生成

新设计先用 `eda-module-search` 搜索、下载适用电路，核实参数，整合 BOM 和目标网表。重绘沿用已有资料。

即使只画原理图，也要逐位号匹配全部上板器件的封装。用 `kicad-part-selection` 按华秋料号导入缺少的符号、封装及可用 STEP，缺 STEP 时提示并继续。

将可整体或局部复用的原图和资源放入 `inputDir/references/`，注明适用支路和改动。随附 BOM、网表、位号与料号及封装映射、符号库、封装库、`models/3d`、`sym-lib-table` 和 `fp-lib-table`，输入格式不限。

新图优先用 `generate_kicad_schematic` 交给绘图子智能体布局布线。`inputDir` 与未使用的 `outputDir` 互不包含。派发成功后结束当前轮次，等完成通知再评审。自行绘制前请阅读并遵循[绘图提示词](references/drawing-prompt.md)。

按功能分框加标题，局部优先实体导线，跨区或远距离用网络标签。

原理图和符号库的 S-expression 关键字与子式、相邻子式间用空格或换行分隔。

成图后复看整页和局部预览，优化孤立支路，核对网表、BOM、NC，按需做 ERC。

交付前运行 `python scripts/check_footprints.py <原理图> <逐位号BOM.csv>`（相对技能目录，BOM 可临时整理为 Reference、Footprint 两列）。报告封装覆盖率，未通过时向用户列出位号、型号或规格及原因，不猜填或宣称通过。
