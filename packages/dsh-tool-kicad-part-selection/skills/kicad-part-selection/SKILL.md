---
name: kicad-part-selection
description: 华秋器件选型、资料查询和 KiCad 器件导入。
---

# 器件选型

即使只画原理图，也优先从华秋器件库一起下载匹配的 KiCad 符号和 PCB 封装。同型号复用本项目已核实的资源，缺少厂家 ID 或完整型号时用 `search_hqsch_parts` 搜索。

确定型号后直接用 `import_kicad_component`（`mode: "component"`）完整导入，`projectDir` 指向已创建的绘图输入目录。核对符号和封装路径，保留型号与 `libId`、`footprintId` 的对应关系供绘图使用。

完整导入失败时可用 `mode: "symbol"` 单独导入缺失的符号，记录缺失或不匹配的封装，继续处理其他型号。仍缺符号时可按手册补建，核实脚号、名称和电气类型并注明来源。

按需查手册（`get_kicad_datasheet`）或预查模型（`get_kicad_component_models`）。
