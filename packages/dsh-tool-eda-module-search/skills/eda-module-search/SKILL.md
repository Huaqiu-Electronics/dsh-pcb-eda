---
name: eda-module-search
description: 按功能需求或器件型号搜索、下载并复用华秋参考电路，适用于完整模块和局部支路。
---

# 参考电路

先看已有结果。对 LDO、DC-DC、USB 保护、传感器和驱动等电路，未选定器件时可先用 `eda_module_rag_search` 按功能和关键参数搜索，如“5 V 转 3.3 V LDO，300 mA”。已知型号或关键词用 `eda_module_precise_search`，按分类查找用 `eda_module_category_search`。

优先复用已下载的模块。找到合适的候选后，将搜索结果的 `id` 作为 `moduleId` 调用 `download_eda_module_schematic`，将原图和资源保存到工作区。读取返回的 `schematicPath`，核对供电、接口、引脚和关键参数，选择整体或局部复用。例如传感器接口不同，仍可核对并沿用适配的去耦支路。

简单支路可直接设计。没有合适模块或下载失败时，按手册补充设计，避免反复检索。
