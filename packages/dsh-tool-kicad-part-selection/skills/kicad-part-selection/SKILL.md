---
name: kicad-part-selection
description: 华秋器件选型、资料查询和 KiCad 器件导入。
---

# 器件选型

新选器件优先从华秋器件库下载匹配的 KiCad 符号。同型号复用本项目已核实的符号，缺少厂家 ID 或完整型号时用 `search_hqsch_parts` 搜索。

确定型号后直接用 `import_kicad_component` 导入。只画原理图时用 `mode: "symbol"`，将 `projectDir` 指向已创建的绘图输入目录。核对返回的符号路径和引脚，搜索结果中的 `hasSymbol` 仅表示库中有符号。

某个型号下载失败时继续处理其他型号。缺失的符号可依据手册补建，核实脚号、名称和电气类型，注明来源及未核实项。

按需查手册（`get_kicad_datasheet`）或预查模型（`get_kicad_component_models`）。
