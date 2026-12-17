---
name: kicad-part-selection
description: 按电气、封装和供货要求选型，核实手册与 KiCad 模型，按需导入工程库。
---

# 器件选型

保留指定型号。缺少候选时用 `search_hqsch_parts` 检索。

按厂家 ID 和完整订货号核验。用 `get_hqsch_supply_chain` 查供货。用 `get_kicad_datasheet` 查工况和引脚，区分推荐值与极限值。用 `get_kicad_component_models` 核对编号，未核实或不匹配时注明，另查封装尺寸。

列出推荐、备选、依据和疑点。仅选型不写工程。

建库时保留原文件，返回库路径和标识。

- 符号与封装用 `import_kicad_component`。
- 仅符号用 `import_kicad_symbol`。
- 模块封装用 `localize_kicad_module_footprints`，仅向新副本应用映射。
