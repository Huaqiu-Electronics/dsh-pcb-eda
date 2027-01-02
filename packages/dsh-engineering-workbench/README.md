# 华秋工程工作台

打开工程会话后，窗口最右侧的工具栏可直接打开原理图、PCB、板级 3D、结构件、评审和制造。点击「设计」可收起或展开四个设计工具。

在华秋 Windows 桌面主菜单「编辑」右侧点击「设计」「评审」或「制造」，直接打开当前会话对应的右侧页面。再次点击会回到该页，保留打开的画布和选中对象。右侧起始页也提供同名入口。「设计」菜单包含「电路设计」和「结构设计」。电路设计页提供原理图、PCB 和板级 3D。有多个 KiCad 工程时，默认打开工作区内唯一直接存放在 project 目录下的正式工程（例如 designs/gdspider/project）。可通过「当前工程」切换到候选版本：该处是可输入过滤的行编辑框，边输入边在下方列出匹配工程，回车或点击即打开；右侧按钮随内容在「打开 / 刷新」之间切换。工程列表忽略以点开头的隐藏目录。工程框内的文件夹按钮和补全列表底部都有同一入口：点击后由宿主打开本机文件资源管理器，可直接选中磁盘上的 KiCad 工程文件（包括工作区之外），选中后按与列表选择相同的流程绑定并记住；取消会明确提示，不会改变当前工程。没有原生文件对话框的环境会回退到宿主自带的目录选择器。若存在多个正式工程，则手动选择。结构设计页自动定位工作区各层目录中的 mechanical 或 mechnical；没有可预览模型时优先打开含 STL 或 STEP 的目录，其次为只含其他 3D 格式的目录。多个候选目录可在「已定位目录」中切换，使用下拉框选择模型。可输入工作区目录后点击「打开目录」，或点「浏览文件夹」选择本机其他目录。首次打开工程时优先显示原理图；只有板文件时显示 PCB。「结构件」预览的格式与文档标签页完全一致：STEP/STP（OCCT 阅读器）、STL、OBJ、3MF、glTF/GLB、PLY 和 AMF，可拖动旋转、滚轮缩放。单个模型上限为 32 MiB。选中模型后旁边的「在 SolidCraft 中打开 ↗」会用「设置 → 硬件工程」中配置的 SolidCraft 打开该文件，与原理图/PCB 的「在 KiCad 中打开 ↗」同一条通道；是否可用取决于 SolidCraft 自身的输入格式（.step/.stp/.stl/.sc），而不是预览器能画哪些格式，本机文件夹里选中的模型没有工作区路径时该按钮不可用。在原理图、PCB 和评审页中，直接在查看器中选择对象。菜单与子项文字跟随桌面语言：中文为「设计 / 评审 / 制造」，英文为「Design / Review / Manufacture」。

评审视图并排显示所选原理图和 PCB，窄栏上下排列。复核标记关联当前组件、文件对及文件版次，在该工程面板打开期间有效。制造页需要在「设置 → 硬件工程」配置 KiCad。三个标签使用当前选择的工程文件。

- **BOM** 按已选型和待匹配分组，在一行内查看位号、需求物料、匹配物料、用量、库存和报价。需求型号优先显示原理图 Value，缺失时显示 MPN。长字段可悬停查看全文。点击位号或需求物料旁的编辑按钮可修改 BOM 记录。用量按每套用量乘生产套数计算，每套对应一块板。原理图中标记为 DNP 的器件在位号旁显示 DNP 标签，参与搜索、批量匹配、用量计算和报价。导出和下单的 CSV 均通过 DNP 列标明装配状态。「新增器件」可补充采购物料，位号留空时自动编号。
  「查询华秋价格」可批量匹配和估价。也可从匹配物料单元格打开搜索框，按型号或华秋料号查找并设为候选。待确认的物料在「选型结果」中确认后计入采购，相同物料合并计量。
  点击「保存 BOM」，会在原理图旁写入同名的 `.kicad_sch.hq-bom.json` 文件。再次打开可恢复套数、手动新增器件、适用于当前原理图的编辑、候选、采购选择和上次报价。「导出 CSV」导出所有 BOM 行，同一型号的合购金额仅列在首行。
- **Gerber** 在本机从当前 PCB 导出制造文件，选择图层查看图形，也可打开已有的 Gerber 或钻孔文件。
- **坐标文件** 以表格预览 KiCad 导出的双面毫米坐标 CSV，沿用文件中的列名。也可打开本机 CSV、TSV、POS 或 TXT，纯文本坐标文件仍可预览原文。

三页共用生产套数和报价。裸板、SMT 分别使用华秋中国区的裸板估价与贴装计价服务，默认 5 套、标准工艺、SMT 客供料。外部查询发送器件检索词、型号、板参数与装配数量。Gerber、坐标和原理图在本机处理。下单后打开华秋订单页，由华秋校验 PCB 或 PCBA 订单。

文件选择框旁的「关闭预览」可以单独收起一张图并释放画布。另一张图或物料清单会自动占用腾出的空间。「打开预览」可重新加载同一文件。每个页面独立记住当前的预览开关，关闭预览会保留文件选择和位号。

对话工具 `hardware_open_workbench` 可指定 view、project、path、reference。打开动作只响应当前会话的新工具结果，普通问答不自动跳转。项目、视图与文件选择按会话隔离。已打开的图纸在视图切换时保留画布；更换文件或关闭会话会释放画布。

顶部入口适配华秋 Windows 桌面版 0.2.2 系列的标题栏结构，使用宿主内置菜单的开放 Shadow DOM。右侧页面使用 DSH 标签页接口，需启用 hardware-engineering，可搭配 dsh-huaqiu-workbench-themes 外观包。使用华秋安装目录内的插件管理器安装，安装包路径请换为下载位置。

```powershell
$cli = Join-Path $env:LOCALAPPDATA 'Programs\Huaqiu Electronic Design Agent Platform\resources\runtime\cli\bin\dsh.cmd'
& $cli plugin --profile desktop add --offline --ignore-scripts (Resolve-Path '.\huaqiu-dsh-engineering-workbench-*.tgz').Path
```

重新启动华秋 DSH 后打开工程会话。例如，向助手说「在右侧打开 control.kicad_pcb 的评审视图，查看 J1」。模型需支持工具调用。插件在构建时复用仓库中的硬件渲染适配器，安装包已包含浏览器端依赖。

## 源码与发布

本仓库的 `packages/dsh-engineering-workbench` 是该插件唯一的源码与发布位置，独立仓库已并入。构建：

```powershell
pnpm install          # 仓库根目录，一次即可
pnpm --filter @huaqiu/dsh-engineering-workbench build
pnpm --filter @huaqiu/dsh-engineering-workbench pack --pack-destination ..
```

`build` 产出 `lib/host.mjs`（宿主侧，含 Gerber 解析与工具）和 `lib/client.js`（浏览器侧）。右侧面板复用 `packages/dsh-hardware-ui` 的文档渲染器与传输层源码：原理图、PCB、3D 模型预览（网格格式与 STEP）和文档标签页用的是同一套实现，因此这里不再单列一份解析与渲染代码。两侧的依赖都在构建时内联，安装包不追加下载。

## Mechanical order tools

The agent can prepare a Huaqiu quote for checkout with `hardware_place_3d_print_order`
(STL, STEP or STP) or `hardware_place_cnc_order` (STEP or STP). Both require a
signed-in account, a model `path` in the session workspace and `confirm: true`
after an explicit order request. The default quantity is one. Use `additionalItems`
for more models with the same material and finish, each with its own path and quantity.
Omitted settings use the workbench defaults. The agent reports the selected material,
quantities and a link to the quote page. The user reviews and completes the order there.

## Complete viewer integration

`@huaqiu/ecad-renderer` owns `EcadViewer`: the canvas, layer/property
drawer and all internal interaction wiring. `EcadWorkspace` only adapts the
product's project model and read failures. Standalone files use the same
component through the document body's optional `renderDocument` hook.

For local development, build the renderer and link the local package into this
package and `dsh-hardware-ui`. Local dependency links stay inside `node_modules`;
source, type checks and tests use the normal `@huaqiu/ecad-renderer` import.
`HQ_ECAD_RENDERER_BUILD` optionally selects an absolute renderer build entry for
client builds and tests. No sibling checkout is selected by default.
Dependency version pins are unchanged. Published integration requires the
coordinated renderer release containing this API.

## Workspace file boundary (DSH RC.2)

`workspace-files.tsx` adapts the workbench's model views to the shared
`@huaqiu/dsh-plugin-utils/workspace-files` transport boundary. The SDK requires a `WorkspaceLocation`
object with an absolute path and the active execution host ID, if any. The
adapter uses the mounted Session's projected working directory (or original
Session directory) and the official Workspace path helper. A workspace change
remounts the model/order view so a prior selection or upload confirmation cannot
be applied to a different directory. Gateway authorization and byte limits
remain in the Host. Do not cast a raw Remote to `WorkspaceModels` or send `.`
or another relative string directly to this interface.

On every Harness upgrade, keep the build-only API package and path helper at the
candidate SDK version and run `workspace-files-boundary.test.tsx` and the shared adapter tests. Their fixtures
validate requests against that version's generated strict Gateway input schema,
including Windows and POSIX paths, model download and session/workspace changes.
The packaged Desktop and the Web/Edge smoke must also open Mech for a real
workspace with nested STEP/STL files, preview a model, switch workspaces and
verify that quote preparation still requires explicit upload confirmation.
