---
name: kicad-part-selection
description: 华秋器件选型、资料查询和 KiCad 器件导入。
---

# 器件选型

优先复用项目中已核实的器件。需要选型时用 `search_hqsch_parts`，从搜索或详情结果取得真实的 `huaqiu_pn`。缺料号时标明待核实，不用厂家 ID 或型号猜测。

即使只画原理图，也优先用 `import_kicad_component` 传入 `huaqiu_pn` 和已创建的输入目录 `projectDir`，一次导入符号、封装及可用的 STEP。同一料号复用导入结果，记录 `libId`、`footprintId`、料号和缺失项。缺 STEP 时继续绘图并提示缺少 3D 模型，无需重试。

按需用 `get_kicad_component_models` 预查模型，或用厂家 ID 和完整型号调用 `get_kicad_datasheet` 查手册。
