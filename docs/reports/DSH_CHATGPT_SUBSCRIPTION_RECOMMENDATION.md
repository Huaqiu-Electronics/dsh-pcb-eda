# DSH 支持 ChatGPT 订阅的最小可行实现建议

> 依据：`EMBEDR_CHATGPT_INTEGRATION.md`、`EMBEDR_CHATGPT_FEASIBILITY.md`，以及本机 `C:\code\deepseek-harness` 与 `C:\code\dsh-pcb-eda` 的现有代码。本文只给架构建议，不做任何代码改动。

## 0. 结论先行

1. **不要照搬 Embedr**（复用 Codex CLI client ID + 把用户 token 交给自建网关 + 伪装 `codex_cli_rs`/`version`）。它不是 OpenAI 文档化集成，不能作为生产特性。
2. **最小合规的最小可用路径取决于目标**：
   - 只想今天就能用上 GPT 模型：走现有 **OpenAI API Key**（`dsh-llm-pi-ai` 的 `openai` 路由，`apiKeyEnv: OPENAI_API_KEY`），零开发。
   - 想让 DSH 内的**委派任务**用用户自己的 ChatGPT 订阅：启用现有 **`dsh-subagent-codex`**，依赖用户本机官方 `codex login`，零新认证代码；但它是一次性子代理，不是主对话模型路由。
   - 想让**主 Agent 模型下拉框**出现“ChatGPT 订阅”模型：走 OpenAI 官方 **Sign in with ChatGPT（SIWC）开源/本地客户端流程**。Harness 依赖的 `@earendil-works/pi-ai@1.3.0` **已经实现**官方流程（`dist/auth/oauth/openai-chatgpt.js`），Harness 侧只差“持久化安装级 host ID + 把 `openai` 从 `UNSERVED_OAUTH` 移除”。实施前必须先确认资格（开源/本地应用可直接；付费或远程托管需向 OpenAI 申请）。
3. **责任边界**：模型 provider 与登录流属于 `deepseek-harness` 平台（`packages/llm/llm-pi-ai`、`packages/credentials`、`packages/subagent/subagent-codex`），不属于 `dsh-pcb-eda` 插件仓；`dsh-pcb-eda` 只消费模型选择结果，不应自行实现 OAuth。

---

## 1. 四个方案逐一评估

### 方案 1：OpenAI / Codex 官方集成

**是什么**：使用 OpenAI 官方为“把 Codex 能力嵌入自己应用”提供的接口——`@openai/codex-sdk`（TypeScript）、`openai-codex`（Python，控制本地 Codex app-server）、Codex app-server JSON-RPC；由 Codex 运行时自己管理 `codex login` 的 ChatGPT 订阅凭据。

| 维度 | 评估 |
|---|---|
| 合规性 | 高。官方 SDK/文档明确面向 “Build Codex into your own internal tools and workflows / Integrate Codex within your own application”。 |
| 能力边界 | 它是**完整的 Codex agent 会话**（自带工具、沙箱、审批），不是任意 chat 请求的裸模型接口；适合“让 Codex 去干活”，不适合替换 DSH 自己的 agent loop / 工具集。 |
| DSH 现状 | Harness 已有 `@deepseek-ai/dsh-subagent-codex`（`packages/subagent/subagent-codex`），README 明确：“run in a genuine, unattended Codex session … Native Codex configuration and authentication remain authoritative … Bundle supplies a compatible native Codex payload”。等于方案 1 已被官方化封装，无需另写 SDK 集成。 |
| 工作量 | 启用 Bundle / 在 Profile 中打开 “Codex subagent”，用户执行 `codex login`。小时级，不含审核。 |
| 局限 | ① 仅限 `subagent_codex` 工具的一次性委托，不能作为主对话 `provider`；② “a fresh isolated Codex thread for one self-contained text task and returns only the selected answer”；③ 依赖本机 Codex 运行时与用户已登录。 |
| 结论 | **推荐作为“订阅可用的委派通道”现在就启用**；不满足“主模型用 ChatGPT 订阅”的诉求。 |

官方文档：<https://developers.openai.com/codex/sdk>、<https://developers.openai.com/codex/app-server>。

### 方案 2：官方第三方 OAuth（SIWC，Sign in with ChatGPT）

**是什么**：OpenAI 2026 年公开的 **Sign in with ChatGPT — ChatGPT plan usage in your open-source app** 流程：

- 首次登录：`client_id=dynamic_agent_client` + `agent_name_hint` + 持久化的安装标识 `ext_agent_host_id`（`urn:uuid:<uuidv4>` 或 JWK thumbprint URI），走 `https://auth.openai.com/api/accounts/authorize`，回环回调返回签发/保存的 `client_id`。
- Scope：`openid profile email offline_access resource.invoke chatgpt.tokens.use.direct`。
- Token 直接打 `https://api.openai.com/v1`（Responses API），必须 `store:false`、`stream:true`，禁 `previous_response_id`、`temperature`、`max_output_tokens` 等字段；支持 function/custom tools，不支持 hosted tools（file search、Code Interpreter、image generation、hosted MCP、`tool_search` 等）。
- 官方指引还包括 `codex-app-server` 配置方式（用 SIWC access token 驱动 Codex app-server）。

| 维度 | 评估 |
|---|---|
| 合规性 | 高，但**有准入与条款约束**：文档写明面向 open-source 与 locally hosted 应用；**paid or remotely hosted app 需完成 interest form**。条款：不得收费（不得要求用户为通过 SIWC 使用 ChatGPT 方案而付费或升级付费版）、仅限用户已连接的应用程序、请求须来自用户本地或本人控制的运行时、不得合并/转售/共享 token、Plus/Pro 资格与限额适用。 |
| DSH 现状 | **pi-ai 已内置完整实现**：`packages/llm/llm-pi-ai/node_modules/@earendil-works/pi-ai/dist/auth/oauth/openai-chatgpt.js`（`DYNAMIC_CLIENT_ID='dynamic_agent_client'`、`AGENT_NAME_HINT='Pi'`、`ext_agent_host_id:urn:uuid:<deviceId>`、`SCOPE` 含 `chatgpt.tokens.use.direct`、`AUTHORIZE_URL=/api/accounts/authorize`、`TOKEN_URL=/api/accounts/oauth/token`、`RESOURCE=https://api.openai.com/v1`，端口 1455 回调 `/auth/callback`）。pi-ai 的 `openai` provider 把它注册为 OAuth 方法 "Sign in with ChatGPT"（`providers/openai.js`）。 |
| Harness 缺口 | 仅一处主动关闭：`packages/llm/llm-pi-ai/src/login.ts:28` `const UNSERVED_OAUTH = new Set(['openai'])`，注释说明因为 pi-ai 的 SIWC 登录要求 `LoginOptions.getDeviceId`（安装级稳定 UUID），而 Harness 没有存储“第三方账号登录用的安装 ID”。`providers/openai-codex`（legacy Codex OAuth）则在 Harness 中已可登录（`UNSERVED_OAUTH` 不包含它）。 |
| 最小实现（仅设计，未实施） | ① 在 Harness 安装级持久化一个随机 UUIDv4（建议放 `dsh-credentials-local` 的 host/installation 记录或等价安装配置，不放 profile 配置，保证重装/重启稳定）；② `registerPiAiFlows.run()` 调 `models.login()` 时补充 `getDeviceId: () => installationUuid`（以及可选 `agentName: 'DeepSeek Harness'` / 产品名）；③ 把 `'openai'` 从 `UNSERVED_OAUTH` 移除，让设置页 `openai` 路由出现 “Sign in with ChatGPT”；④ 验证 pi-ai `openai-responses` 对 SIWC 预览限制字段（`temperature`、`max_output_tokens`、`store`、`previous_response_id`、hosted tools）在 Harness 请求构造层被剥离/禁用；⑤ 更新 `llm-pi-ai` README 的 “OpenAI offers no ChatGPT sign-in” 限制说明与测试。 |
| 工作量 | 开发 1–3 人日（Harness 侧，含测试/兼容性字段收敛）；**前置资格确认可能数天到数周**。 |
| 风险 | 资格风险（商业/远程产品需 OpenAI 同意）；产品不能对 ChatGPT 订阅接入收费；预览期字段/模型受限；必须保留 HTTPS 回调端口 1455（与 Codex CLI/其他应用冲突时需清楚报错）。 |
| 结论 | **主对话模型接入订阅的唯一推荐生产路径**。先确认资格，再动代码；`dsh-pcb-eda` 无需改动。 |

官方文档：<https://developers.openai.com/siwc/token-sharing-open-source>、<https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations>。

### 方案 3：委托给官方支持的本地 Codex 运行时

**是什么**：不自己拿 ChatGPT token，而是让官方 Codex CLI/app-server 持有 `~/.codex` 登录态（`codex login`，即用户订阅），DSH 只负责发起任务并接收结果。等价于方案 1 的落地形态，也是 DSH 现状最省事的合规能力。

| 维度 | 评估 |
|---|---|
| 合规性 | 高。Codex SDK/App Server 是 OpenAI 官方能力，认证归 Codex 自己管理。 |
| DSH 现状 | `packages/subagent/subagent-codex` + Bundle `@deepseek-ai/dsh-subagent-codex` 已存在并在 Official 入口可见；`permissionMode`（默认 `never` 非交互）、可选 `model`、`env`；用户若已 `codex login`（ChatGPT 订阅），委托即消耗其订阅。 |
| 能力边界 | 一次性、隔离线程、单个自包含文本任务，返回选定答案或安全失败诊断；不是主对话模型，不共享 DSH 会话历史/工具调用轨迹。 |
| 工作量 | 配置/启用小时级；若需更深度集成（流式事件、会话会话续跑、自定义工具），需在 Harness 扩展 subagent 或直接引 `@openai/codex-sdk`，3–5 人日。 |
| 风险 | 依赖本机 Codex 版本与用户登录状态；原生 Codex 的配置/沙箱/审批语义与 DSH 不同；企业内网需允许 Codex 访问 OpenAI。 |
| 结论 | **建议立即启用作为“订阅能力先落地”的方案**，与方案 2 不冲突：前者是子代理，后者是主模型 provider。 |

### 方案 4：现有 OpenAI API Key 集成作为回退

| 维度 | 评估 |
|---|---|
| DSH 现状 | `@deepseek-ai/dsh-llm-pi-ai` 的 `openai` 路由：`apiKeyEnv: OPENAI_API_KEY` 经 `dsh-credentials` 解析，pi-ai 内置 OpenAI 模型目录；也可走 OpenAI 兼容网关/自建。 |
| 合规性 | 高（官方 API，按 token 计费）。 |
| 工作量 | 配置级，分钟到小时。 |
| 缺点 | 与 ChatGPT 订阅分开计费；无订阅额度；企业/个人需自行充值。 |
| 结论 | **立即可用的回退与对照基线**；在方案 2 获批前，API key 是主对话接入 GPT 模型的唯一生产选项。 |

### 补充：DSH 中已存在但不应产品化的“legacy Codex OAuth”

`dsh-llm-pi-ai` 已经把 pi-ai 的 `openai-codex`（provider 名 "OpenAI Codex (legacy)"，OAuth 名 "OpenAI (ChatGPT Plus/Pro)"，baseUrl `https://chatgpt.com/backend-api`，端口 1455）作为可登录 provider 暴露——它与 Embedr 认证部分同源（同一个 Codex CLI client ID、同类 `codex_cli_simplified_flow` 之外的 legacy OAuth 参数、`chatgpt.com/backend-api` + `chatgpt-account-id`/`originator` 头）。**可在内部实验 profile 里验证连通性，但与 Embedr 一样属于未文档化的第三方复用，不应作为对外发布特性**；官方替代就是方案 2 的 `openai` SIWC。

---

## 2. 方案对比矩阵

| 维度 | 方案 1 官方 Codex SDK/app-server | 方案 2 SIWC 官方 OAuth | 方案 3 本地 Codex 运行时（DSH 现有 subagent-codex） | 方案 4 OpenAI API key |
|---|---|---|---|---|
| 用谁的 ChatGPT 订阅 | 用户本机 `codex login` | 用户浏览器授权给 DSH 安装 | 用户本机 `codex login` | 不用订阅 |
| 主对话模型可选 | 否 | **是** | 否（仅子代理工具） | 是 |
| 合规等级 | 官方 SDK | 官方（需资格/守条款） | 官方运行时 | 官方 API |
| DSH 现有代码基础 | subagent-codex 已封装 | pi-ai 已有 `openai-chatgpt.js`；Harness 差 host ID 接线 | **已可用（Bundle 开关）** | **已可用（配置）** |
| 开发量 | 0（启用） | 1–3 人日（Harness）+ 资格等待 | 0–小 | 0 |
| 计费 | ChatGPT 套餐额度 | ChatGPT 套餐额度 | ChatGPT 套餐额度 | API 按量计费 |
| 主要风险 | 功能形态受限（整段 Codex 会话） | 准入资格、No charge 条款、预览限制 | 本机 Codex 登录/版本依赖 | 成本 |
| 推荐度 | 中（作为委派通道） | **高（主模型订阅）** | **高（立即落地）** | **高（回退）** |

---

## 3. 最小可行落地顺序（建议）

1. **今天**：确认账号/计费策略；主对话继续用 API key（方案 4），避免任何 Embedr 式私有方案进入代码库。
2. **本周**：在 Desktop/Web profile 启用 `@deepseek-ai/dsh-subagent-codex`（方案 3），让已用 `codex login` 登录 ChatGPT 的同事通过 `subagent_codex` 工具把自包含任务委托给官方 Codex，验证订阅额度消耗符合预期（不新增认证代码）。
3. **并行启动**：向 OpenAI 确认 DSH（Huaqiu 商业桌面产品/衍生 fork）是否适用 SIWC 开源/本地客户端流程，还是必须走 interest form（方案 2 前置条件）；同时确认产品不会对 ChatGPT 订阅接入设置付费门槛。
4. **获批后**：在 `deepseek-harness` 实施 SIWC 接线（3 处改动：安装级 UUID、`getDeviceId` 传入、移除 `UNSERVED_OAUTH` 的 `'openai'`），并处理预览限制字段收敛；`dsh-pcb-eda` 不做 provider 代码。
5. **永远不做**：复制 Embedr 的 `app_EMoamEEZ73f0CkXaXp7hrann`/`codex_cli_simplified_flow`/`originator=codex_cli_rs`/`version=0.177.4` 或把用户 ChatGPT token 上送自建网关。

---

## 4. 若走方案 2 需要核对的技术清单（尚未实施）

- [ ] `packages/llm/llm-pi-ai/src/login.ts`：`UNSERVED_OAUTH` 移除 `'openai'`；`models.login()` 增加 `getDeviceId` 注入。
- [ ] 安装级 host ID：UUIDv4 + `urn:uuid:` 前缀，持久化位置不能随 profile 删除/重建而变；重装算新 host（符合官方“host 生命周期”定义）。
- [ ] pi-ai `openai` provider 走 `openai-responses`；核对 SIWC 禁用字段：`temperature`、`top_p`、`max_output_tokens`、`previous_response_id`、`store:true`（必须 `store:false`）、hosted tools/`tool_search`。
- [ ] 凭据存储：`dsh-credentials-local` 记录 `llm-pi-ai/openai`，含签发的 `client_id`、refresh token；跨进程刷新锁沿用既有机制。
- [ ] 退出：删除本地记录（与 Embedr 同样不通知 issuer，属 pi-ai 现有语义，需在 UI 说明）。
- [ ] 文档与限制说明更新：`packages/llm/llm-pi-ai/README.md` “OpenAI offers no ChatGPT sign-in” 条目在实现后改写。
- [ ] 产品合规文案：若提供 ChatGPT 订阅接入，不得要求付费或升级付费版才能使用。

---

## 5. 一句话给决策者

> 能用订阅的“官方三件套”DSH 已经拿到两件半（Codex 子代理、pi-ai 的 SIWC 实现、OpenAI API key 回退），差的只是**资格确认 + 一个安装 UUID 的接线**；Embedr 那套只是把 Codex CLI 的 OAuth client 借来用，不值得也不应该抄。