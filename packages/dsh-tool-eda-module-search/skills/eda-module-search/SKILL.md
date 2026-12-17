---
name: eda-module-search
description: 搜索和比较华秋电路模块，按需下载 KiCad 参考原理图。
---

# 电路模块搜索

复用已有结果。按线索选一种搜索，结果不足再换条件。

- 功能描述用 `eda_module_rag_search`。
- 已知分类用 `eda_module_category_search`。
- 型号或关键词用 `eda_module_precise_search`。

按接口、供电和指定型号筛选，列出候选 ID、名称、匹配依据和待核实项。无匹配时说明缺口。仅搜索时不下载。

需要文件时，用选中 ID 调用 `download_eda_module_schematic`。报告文件路径或失败原因。保留源文件，未核实的连接不作设计依据。
