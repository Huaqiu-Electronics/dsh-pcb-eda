# 华秋工程工作台

在华秋 Windows 桌面主菜单「编辑」右侧点击「设计」「评审」或「制造」，直接打开当前会话对应的右侧页面。再次点击会回到该页，保留打开的画布和选中对象。右侧起始页也提供同名入口。设计视图浏览已保存的 KiCad 文件，输入位号可以查看封装、板上坐标和焊盘网络。「询问助手」把当前对象和文件追加到左侧草稿，由你决定何时发送。

评审视图并排显示所选原理图和 PCB，窄栏上下排列。复核标记关联当前组件、文件对及文件版次，在该工程面板打开期间有效。制造视图调用华秋宿主的 BOM 投影，需先在「设置 → 硬件工程」配置 KiCad。选择一个 BOM 行后可切换该组中的具体位号，核对板面和坐标。「报价与下单」打开原有订单确认页。

文件选择框旁的「关闭预览」可以单独收起一张图并释放画布。另一张图、物料清单或属性区会自动占用腾出的空间。「打开预览」可重新加载同一文件。每个页面独立记住当前的预览开关，关闭预览会保留文件选择、位号和复核标记。

对话工具 `hardware_open_workbench` 可指定 view、project、path、reference。打开动作只响应当前会话的新工具结果，普通问答不自动跳转。项目、视图与文件选择按会话隔离。已打开的图纸在视图切换时保留画布；更换文件或关闭会话会释放画布。本版不提供跨图几何高亮、DFM 求解或供应链匹配。

顶部入口适配华秋 Windows 桌面版 0.2.2 系列的标题栏结构，使用宿主内置菜单的开放 Shadow DOM。右侧页面使用 DSH 标签页接口，需启用 hardware-engineering，可搭配 dsh-green-workbench 外观包。使用华秋安装目录内的插件管理器安装，安装包路径请换为下载位置。

```powershell
$cli = Join-Path $env:LOCALAPPDATA 'Programs\Huaqiu Electronic Design Agent Platform\resources\runtime\cli\bin\dsh.cmd'
& $cli plugin --profile desktop add --offline --ignore-scripts (Resolve-Path '.\huaqiu-dsh-engineering-workbench-0.2.1.tgz').Path
```

重新启动华秋 DSH 后打开工程会话。例如，向助手说「在右侧打开 control.kicad_pcb 的评审视图，查看 J1」。模型需支持工具调用。插件在构建时复用仓库中的硬件渲染适配器，安装包已包含浏览器端依赖。
