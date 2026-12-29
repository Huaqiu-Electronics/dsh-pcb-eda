---
name: kicad-part-selection
description: 华秋器件选型、资料查询和 KiCad 器件导入。
---

# 器件选型

优先复用项目中已核实的器件。需要选型时用 `search_hqsch_parts`，从搜索或详情结果取得真实的 `huaqiu_pn`。缺料号时标明待核实，不用厂家 ID 或型号猜测。

即使只画原理图，也要为所有上板实体器件匹配封装，包括阻容、连接器、按键和晶振。按规格归并选型，优先从华秋器件库获取。用 `import_kicad_component` 传入 `huaqiu_pn` 和已创建的输入目录 `projectDir`，一次导入符号、封装及可用的 STEP。同一料号复用导入结果，记录 `libId`、`footprintId`、料号和缺失项。缺 STEP 时继续绘图并提示缺少 3D 模型，无需重试。

华秋库找不到匹配封装时，向用户列出位号、型号或规格和原因，不猜填。下载失败与库中缺失分开说明。

按需用 `get_kicad_component_models` 预查模型，或用厂家 ID 和完整型号调用 `get_kicad_datasheet` 查手册。

同一阶段有多个独立目标时，优先用原工具的 `items` 一次提交 1–16 项。搜索项填 `query`，手册项填 `manufacturer_id` 和 `mpn`，导入项填 `huaqiu_pn`。同一批共用筛选条件或工程目录及导入模式。先核实搜索结果再批量导入。按 `results` 中从 0 开始的 `index` 核对结果，只处理失败项，重试前先检查已写入的文件。
