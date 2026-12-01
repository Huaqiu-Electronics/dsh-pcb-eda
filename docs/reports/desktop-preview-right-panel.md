# 桌面端预览：从「对话里内嵌 PNG」到「右侧面板标签页」

对象：`packages/dsh-tool-kicad-schematic-gen` 在桌面端交付的原理图预览。
样本：`/Users/admin/code/tmp/dsh-session-session-99a18ab6-3635-49b5-b20a-6902b446ff1b`（单电阻测试图 `designs/one_resistor_test`）。

## 1. 那次会话实际走了哪条路

会话里 30 次工具调用中，与预览相关的有 5 次：

| 步骤 | 调用 | 用途 |
|---|---|---|
| 14 | `render_kicad_module_preview({outputDir: designs/one_resistor_test/.candidate/initial/preview})` | 候选图渲染（相对路径） |
| 16 | `render_kicad_module_preview({schematicPath: C:/…/one_resistor_test.kicad_sch, projectDir, outputDir})` | 同一张图，换成绝对路径重渲染 |
| 17 | `read_image` ×2 | 把根图和区域图读进上下文，于是图内嵌在对话里 |
| 19 | `render_kicad_module_preview({delivery: true})` | 正式交付，生成概览卡片 |

结论：**PNG 是由 `render_kicad_module_preview` 产出的，卡片里的 `<img>` 是插件的 `Card` 自己画的**（`src/client/index.ts` 的 `h('img', {src: current.imageUrl})`）。DSH 从来没有被要求参与显示，所以桌面端那套「点路径 → 右侧面板标签页」的能力一直没被用上。

## 2. DSH 里「点一下就在右侧打开」是怎么实现的

链路有四级，全部是公开契约，没有任何一处需要插件改 DSH：

1. **消息里的链接被识别成本地文件**
   `@deepseek-ai/dsh-client-ui-primitives` 的 Markdown 渲染里，`renderAnchor()`（`src/markdown/render.tsx:617`）先调 `parseFileLink()`（`src/markdown/file-link.ts:23`）判定目的地是不是文件：
   - `dsh-resource:`/`http(s):` 之类的绝对 URL 不算；
   - `?query` 一律不算；
   - `[名字](designs/x/page.png)`、`[名字](C:/x/page.png)`、`[名字](designs/x.mjs#L24)` 算，`#L24` 变成要定位的行号。
   判为文件后渲染成 `MarkdownFileLink`；点击时调用 owner 提供的 `openFile(path, {line})`（`render.tsx:644`）。**流式输出中的消息不渲染可点链接**（`render.tsx:619`），所以链接只在消息落地后可点。

2. **会话把它翻译成资源地址**
   `packages/client/ui-chat/src/client/apply.ts:272` 的 `openFile` 把相对路径按当前工作目录解析，再用 `fileAddressFor(sessionId, cwd, path)` 拼成 `dsh-resource://file/session/<sessionId>/<path>`，最后 `ctx.sidebarRight.openResource(url)`。`ChatView` 只负责把失败变成一句提示（`chat/ChatView.tsx:132`）。

3. **右侧栏按地址找标签页类型**
   `packages/client/ui-sidebar-right/src/client/service.ts:380` 的 `openResource` 会「认领 → 放置 → 展开列 → 记录导航」。认领走类型注册表：文档预览包以 `fallback` 优先级声明 `patterns: ['dsh-resource://file/[\\s\\S]+']`，并且 `canOpen` 只接受 `scope === 'session'`（`ui-sidebar-documentpreview/src/client/definition.ts:50-52`）。
   **这一条决定了绝对路径不能用**：`dsh-resource://file/absolute/…` 不属于任何类型，会被当成接线错误。
   同一地址再次打开时是「显示已存在的标签页」，不会重复堆叠。

4. **标签页内按后缀选渲染器**
   `text` 标签页是唯一的外壳，内部按扩展名派发（`ui-sidebar-documentpreview/src/client/index.ts:127`）。`.png` 命中内置图片体（`image/index.ts:17` 的 `IMAGE_EXTENSIONS`），于是白拿缩放、平移、适应窗口和键盘操作。

**顺带一条边界**：正文里的行内代码路径（`` `designs/x/page.png` ``)默认不可点——`chatFileMentions` 只为本轮「产出的文件」建词表（`ui-deliverables/src/client/index.ts:107`），而产出文件只认 `write`/`edit`。所以要让用户点，必须是 Markdown 链接，或者走第一方的 `present` 工具（它把文件登记为交付物，回复里自动变成可点的「预览」）。

## 3. 改动

### 3.1 概览数据多带一个工作区相对路径

`src/schematic/overview.ts`：`pages[]` 增加 `previewPath`，由 `relative(workspace, realpath(pngPath))` 得到，正斜杠。

- 为什么不是绝对路径：见 §2 第 3 条，`absolute` 作用域没人认领。
- 为什么不额外多存一份：工作区相对路径与 `pngPath` 指向同一个文件，宿主路由的 `imageUrl` 仍是页面身份。
- `src/schematic/tools.ts` 的输出 schema 同步声明该字段。

### 3.2 桌面端卡片不画图，改为「在右侧打开预览」

`src/client/preview-tab.ts`（新）：

- `sessionFileAddress(sessionId, path)`：按 `@deepseek-ai/dsh-util-workspace-path` 的语法逐段编码（`:` 保持字面量，Windows 盘符不受影响）。客户端 bundle 只能 `require` 平台自己的模块，所以这里是 6 行复述，由 `test/preview-tab.test.ts` 的用例钉住与宿主 `parseFileAddress` 的对偶关系；
- `openPreviewInSidebar(host, sessionId, path)`：尽力而为。没有 `sidebarRight`、当前没有会话在屏、或没有类型认领时返回 `false`，调用方保留兜底，而不是让卡片整块失效。

`src/client/index.ts`：

- 从 `@huaqiu/dsh-plugin-utils/client` 读 `hostShell`（组合层在插件挂载前提供的事实），`shell === 'desktop'` 才走标签页；读不到事实就是「不是桌面」，保持内嵌预览——旧核心不会因此坏掉；
- 桌面端：不再 `h('img', …)`，改为一行说明 + 「在右侧打开预览」+（多页时）「打开全部 N 页」；缩放按钮只在内嵌预览时出现，避免留下没有作用的控件；
- 兜底：标签页打不开时退回 `window.open(imageUrl)`，与改动前一致；
- 打包：`tsdown.client.config.ts` 把 `@huaqiu/dsh-plugin-utils` 加进 `alwaysBundle`，否则产物里会留下 ModuleLoader 解析不了的 `require`。

### 3.3 文案

- `readImageInstruction` 增补：图是给模型自己看的；要「展示」就给 `pages[].previewPath` 链接，桌面端点击即开标签页，不要为了展示而 `read_image`。
- `SKILL.md` / `README.md` / `README.zh.md`：交付段落区分桌面端（右侧标签页）与网页端（内嵌预览）。

## 4. 验证

- `tsc --noEmit` 干净；`npm test` 152 项，151 通过、1 跳过（既有跳过项）；新增 `test/preview-tab.test.ts` 4 项、卡片解析 1 项、概览 `previewPath` 断言。
- `pnpm build`：`lib/client.js` 64.06 kB，产物内含地址语法、`hostShell` 读取与「在右侧打开预览」，且不再出现 `require("@huaqiu/…")`。
- `pnpm check:publish`：全部包通过。

**未在真实桌面里跑**：本环境没有 Electron 会话。链路两端都有测试锚点（`AppWebEntry` 提供 `hostShell`、卡片据它分支；地址语法与宿主 `parseFileAddress` 对偶），中间那跳（`openResource` 认领到 `text` 类型再派发到图片体）是 DSH 既有行为，由 `apps/web/tests/document-preview.e2e.ts` 覆盖，未在本仓库重复验证。

## 5. 遗留

- 候选预览（非 `delivery`）仍然只有工具结果里的路径，没有卡片；要让中间检查也进标签页，需要给候选预览一个轻量入口。
- 卡片分支没有渲染级测试：与既有卡片一致，React 只在测试里以 shim 出现。
