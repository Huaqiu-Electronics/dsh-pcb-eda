# 桌面端交付预览：在右侧面板的画布里直接打开原理图

对象：`packages/dsh-tool-kicad-schematic-gen` 在桌面端交付的原理图预览。
样本：`/Users/admin/code/tmp/dsh-session-session-99a18ab6-3635-49b5-b20a-6902b446ff1b`（单电阻测试图 `designs/one_resistor_test`）。

> 本文取代上一版「把 PNG 开成图片标签页」的方案（commit `4804ab9`）。PNG 只保留两个用途：给模型自己 `read_image` 核对，以及网页端卡片的内嵌缩略图。桌面端用户看到的应当是**画布里的原理图**，且不需要任何点击。

## 1. 画布从哪来

DSH 右侧面板本来就认识 `.kicad_sch`：

1. `ctx.sidebarRight.openResource('dsh-resource://file/session/<id>/<path>')` 认领地址、放置标签页、展开列；
2. 文档预览类型（`@deepseek-ai/dsh-client-ui-sidebar-documentpreview`）在 `fallback` 档位接下所有 `dsh-resource://file/**`，且 `canOpen` 只接受 `scope === 'session'` —— **绝对路径无法被任何类型认领**；
3. 标签页内部按后缀派发。`.kicad_sch` / `.kicad_pcb` 由 `@huaqiu/dsh-hardware-ui` 以 `extension` 档位注册（`document/index.ts` 的 `SCHEMATIC_EXTENSIONS = ['kicad_sch']`），优先级高于纯文本，`EcadBody` 在标签页里创建 canvas 并调 `mountEcadDocument` 渲染（`document/mount.ts:337`）；
4. 同一地址再次打开只是「显示已存在的标签页」，不会堆叠；标签页布局按会话持久化，重开应用时随会话恢复。

所以插件根本不需要自己画预览，也不需要自建标签页类型：**把那条地址交出去就够了**，剩下的和用户手点文件路径完全同一条路。

产品侧两个插件在同一个 bundle 里（`@huaqiu/hardware-engineering` 的 `cordis.patch.yml` 同时挂 `dsh-tool-kicad-schematic-gen` 与 `dsh-hardware-ui`），画布体一定在场。

## 2. 什么时候触发，以及为什么只触发一次

卡片挂在 `conversation.chat.turnTail`，只在轮次正常结束时出现。交付结果到来那一刻卡片首次挂载 —— 这就是「自动打开」的时机，不需要额外的事件通道。

难点在于同一个卡片在**回放**时也会挂载：重新打开会话、明天再打开、切换会话，都会把历史里的卡片重新画一遍。判据只用一条事实：

- **轮次结束时间 vs 本页启动时间**。`ChatSnapshot.legacy.turnTimings` 给出 `turn/end` 的墙钟时间（宿主写入事件的时间）；客户端 bundle 在加载时取一次 `Date.now()`。`endTime >= pageEpoch` 说明这一轮是在本页存活期间结束的 —— 是刚到的结果；否则就是回放，安静地什么都不做。
- **同一页内的备忘**。`autoOpened` 记下 `sessionId + documentPath + createdAt`，会话切走再切回、卡片重渲染都不会再把面板拉回来；同一个工程重新交付会得到新的 `createdAt`，于是正常再打开一次。
- 打开失败（例如当前没有会话在屏）不写备忘，下一次渲染还能重试。

页面内换会话看到一轮在本页存活期间结束的交付，仍会打开一次 —— 那是「结果刚到」，不是回放。

## 3. 改动清单

### 3.1 概览带上根图路径（`src/schematic/overview.ts`）

`Overview` 增加 `documentPath`：`relative(workspace, schematicPath)`，正斜杠。

- 必须是工作区相对：见 §1 第 2 条，`absolute` 作用域没人认领；
- 只带根图，子页由画布的层级面板自己跳（`EcadBody` 会解析 `Sheet file` 并探测可读性）；
- `pages[]` 退回 `{name, imageUrl}` —— PNG 路径不再需要进客户端。

### 3.2 客户端（`src/client/canvas-tab.ts`，替换 `preview-tab.ts`）

- `sessionFileAddress(sessionId, path)`：按 `@deepseek-ai/dsh-util-workspace-path` 的语法逐段编码（`:` 保持字面量）。客户端 bundle 只能 `require` 平台模块，所以是 6 行复述，由 `test/canvas-tab.test.ts` 钉住与宿主 `parseFileAddress` 的对偶关系；
- `openDocumentInSidebar(host, sessionId, path)`：尽力而为，没有 `sidebarRight` / 没有会话 / 没有类型认领时返回 `false`；
- `isFreshDelivery(endTime, pageEpoch)`、`deliveryKey(...)`：§2 的两个判据，纯函数，单测覆盖「刚结束 / 恰好同毫秒 / 历史 / 无时间戳」与「同工程新快照是新键」。

`src/client/index.ts`：

- 卡片在桌面端不再画 `<img>`，改为一行说明 + 「在画布中打开原理图」（用户关掉标签页后可以再叫回来）；
- 自动打开走 `useEffect`，条件为 `desktopShell && fresh && !memoized`；`desktopShell` 仍来自 `@huaqiu/dsh-plugin-utils/client` 的 `hostShell` 事实；
- 多页下拉与缩放按钮只在网页端内嵌预览里出现，桌面端不留无作用的控件；
- 旧载荷（没有 `documentPath`）退回内嵌图片，而不是让卡片空掉。

### 3.3 文案

- `readImageInstruction`：图是给模型自己看的；桌面端交付时原理图会自己进画布，不要为「展示」而 `read_image` 或贴 PNG 链接。
- `SKILL.md` / `README.md` / `README.zh.md`：交付段落改为「自动进画布（同一结果只打开一次，重开会话不再触发）」，删掉 `previewPath` 链接的说法。

## 4. 验证

- `tsc --noEmit` 干净；`npm test` 154 项，153 通过、1 跳过（既有跳过项）；新增 `test/canvas-tab.test.ts`（6 项），概览与卡片解析断言改为 `documentPath`。
- `npm run build`：`lib/client.js` 66.71 kB，产物内含地址语法、`turnTimings` 判据与「在画布中打开原理图」，且没有 `require("@huaqiu/…")`。

**未在真实 Electron 里跑**：本环境没有桌面会话。链路两端都有测试锚点（`hostShell` → 分支；地址语法与 `parseFileAddress` 对偶；时间判据三态），中间那跳（`openResource` → `text` 标签页 → hardware-ui 的 `.kicad_sch` canvas 体）是 DSH 与本仓库既有行为，未重复验证。

## 5. 遗留

- 候选预览（非 `delivery`）仍然只有工具结果里的路径，没有卡片，也就不会自动进画布；要让中间检查也进画布，需要给候选预览一个轻量入口。
- 卡片分支没有渲染级测试：与既有卡片一致，React 只在测试里以 shim 出现。
- 若某个部署只装了 `dsh-tool-kicad-schematic-gen` 而没有 `dsh-hardware-ui`，`.kicad_sch` 会以纯文本标签页打开。产品 bundle 不存在这种组合；独立安装的场景尚未加探测。
