---
name: kicad-schematic-generation
description: 根据电路方案、BOM 和网表绘制或调整 KiCad 原理图。
---

# KiCad 原理图生成

新设计按需求和已核实的资料确定电路，整理 BOM 和目标网表。重绘沿用已有资料。

即使只画原理图，也要按 `kicad-part-selection` 逐位号匹配全部上板器件的符号和封装。缺 STEP 时提示并继续。

由当前主智能体直接使用 Python 完成布局布线和 KiCad 文件生成，不委派给子智能体。自行绘制前请阅读并遵循[绘图提示词](references/drawing-prompt.md)。

按功能分框加标题，局部优先实体导线，跨区或远距离用网络标签。

原理图和符号库的 S-expression 关键字与子式、相邻子式间用空格或换行分隔。

成图后复看整页和局部预览，优化孤立支路，核对网表、BOM、NC，按需做 ERC。

交付前运行 `python scripts/check_footprints.py <原理图> <逐位号BOM.csv>`（相对技能目录，BOM 可临时整理为 Reference、Footprint 两列）。报告封装覆盖率，未通过时向用户列出位号、型号或规格及原因，不猜填或宣称通过。
