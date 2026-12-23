# Embedr ChatGPT 集成可行性评估

> 配套报告：`EMBEDR_CHATGPT_INTEGRATION.md`。本表严格区分 **Embedr 实际做法**（复用 Codex CLI OAuth client、经 Embedr 网关）与 **OpenAI 官方对外能力**（SIWC、Codex SDK/app-server、API key）。结论基于 Embedr 0.4.6 静态源码与 OpenAI 公开文档（2026-12-23 检索）。

## 1. 必填分类表

| Capability | Finding | 证据 | 置信度 |
|---|---|---|---|
| Publicly documented integration | **No**（指 Embedr 的做法）。Embedr 硬编码 Codex CLI 的公开 `client_id=app_EMoamEEZ73f0CkXaXp7hrann`，附加 `codex_cli_simplified_flow=true`、`originator=embedr`；请求网关时再伪装 `originator: codex_cli_rs`、`version: 0.177.4`。OpenAI 文档只描述 Codex CLI/IDE/App 用该 client 登录，从未将其开放给第三方桌面应用；Embedr 也未走官方 SIWC（`dynamic_agent_client` / `ext_agent_host_id` / `/api/accounts/authorize`）。 | `openai-codex-auth.js:7-17,173-184`；`models.js:123-129,2120-2128`；OpenAI Codex Auth 与 SIWC 文档 | 高 |
| Supported subscription authentication | **No**（对第三方应用）。用户在 Embedr 内确实能用 ChatGPT 订阅登录并调用模型，但该认证路径不是 OpenAI 支持的第三方集成方式。OpenAI 官方支持第三方/开源应用的路径是 SIWC（`dynamic_agent_client` 动态注册、`ext_agent_host_id`、`chatgpt.tokens.use.direct` scope、`api.openai.com/v1` + Responses `store:false`/`stream:true`）。 | 同上；<https://developers.openai.com/siwc/token-sharing-open-source> | 高 |
| Third-party application eligibility | **Conditional / Unknown（官方路径）**。SIWC 文档：ChatGPT plan usage 面向 open-source 与 locally hosted 应用；若为 **paid 或 remotely hosted** 应用需填写 interest form；身份登录类 SIWC 为"selected commercial partners through a limited trial"。条款还要求 "No charge"（不得要求用户付费或升级付费版才能用其 ChatGPT 方案）、仅限已连接应用、请求须源于用户本地或本人控制的运行时。Embedr 的 ChatGPT 连接 UI 存在付费门禁文案（"ChatGPT Codex subscription models require an active paid plan"），若它走 SIWC 会与 No charge 冲突；但它走的是 Codex CLI client，本就无资格问题可言。DSH 若为商业桌面/远程产品，需先确认资格。 | <https://developers.openai.com/siwc/token-sharing-open-source>；Sign in with ChatGPT Terms；`dist/assets/index-CfUMjt_k.js` | 中（条款清晰，DSH 自身资格未确认） |
| Local credential management | **Yes**。`%APPDATA%\embedr\chatgpt-codex-auth.json` 明文 JSON（access/refresh/id token、accountId、profile、expiresAt），`mode 0o600`（Windows 基本无效），未用 safeStorage/DPAPI/Windows 凭据管理器；自动刷新（提前 5 分钟）；登出仅删本地文件、不撤销。 | `openai-codex-auth.js:16,44-85,275-297,326-383`；全源码 safeStorage 仅见 `git/credential-store.js` | 高 |
| Streaming support | **Yes**。Responses API SSE；桌面端 `normalizeOpenAICodexSseResponse` 做逐事件归一化并确保以 `response.completed` 收尾。 | `models.js:1106-1167,2142-2177` | 高 |
| Tool calling support | **Yes**。`parallel_tool_calls: true`、`include: ['reasoning.encrypted_content']`、SSE 归一化专门合并/补全 function call 项；工具列表由上层 Agent 框架透传。 | `models.js:422-432,1080-1104` | 高 |
| Reusable provider implementation | **No**。`openai-codex` 分支耦合 Embedr 网关 `/v1/llmProxy/codex`、Firebase Bearer、自定义双头（`X-Embedr-Codex-Authorization`、`X-Embedr-Codex-Account-Id`）、请求体改写、SSE 归一化；无独立可移植模块。 | `models.js:2106-2178`；`api-config.js:83-85` | 高 |
| Compatible with DSH architecture | **No（直接复用 Embedr 代码）**。DSH 模型调用走 `@deepseek-ai/dsh-llm` + provider 适配器（`dsh-llm-deepseek`、`dsh-llm-pi-ai`），凭据走 `dsh-credentials`；Embedr 是 LangChain + 自建网关，栈与信任模型都不同。但 DSH 侧已有更合规的等价或更优组件（见下）。 | `deepseek-harness/packages/llm/llm-pi-ai/README.md`；`packages/subagent/subagent-codex/README.md`；`packages/credentials/credentials/README.md` | 高 |

## 2. 细分能力核对

| 能力 | Embedr 实现 | 官方支持情况 | 说明 |
|---|---|---|---|
| ChatGPT 订阅 OAuth（用户自带 Plus/Pro） | 复用 Codex CLI client（非官方第三方用法） | SIWC 官方 OAuth（开源/本地流程；付费/远程需申请） | DSH 的 pi-ai 1.3.0 已内置两套：`auth/oauth/openai-codex.js`（legacy Codex）与 `auth/oauth/openai-chatgpt.js`（官方 SIWC） |
| 订阅额度计费 | 经 Embedr 网关转发用户 token，`billingSource: chatgpt_subscription` | SIWC 直接发往 `api.openai.com/v1`，计入 ChatGPT 套餐 | Embedr 额外叠加 Embedr 账号与网关 |
| 工具调用 / 并行工具 | 支持 | SIWC 预览限制：支持 function/custom tools；不支持 image generation、file search、Code Interpreter、hosted MCP 等 hosted tools；不支持 `tool_search` | 需按预览限制裁剪工具集 |
| 推理摘要 / reasoning | `reasoning.summary: 'auto'`、`include: ['reasoning.encrypted_content']` | Responses API 支持 reasoning；SIWC 禁用 `temperature`、`top_p` 等字段 | DSH pi-ai `openai-codex-responses` 已处理 `store:false` 等 |
| 流式 | SSE | 必须 `stream:true`、`store:false` | — |
| 会话持久化 | 无服务端会话，每轮全量历史 | 禁用 `previous_response_id`；WebSocket 仅限同一连接 | — |
| 取消/中断 | Agent 层取消（`ai-run-cancel` 网关调用） | 客户端中止流 | — |

## 3. 官方 vs 非官方路径对照

| 维度 | Embedr 实际做法 | OpenAI 官方 SIWC | 官方 Codex 运行时（SDK/app-server） | OpenAI API Key |
|---|---|---|---|---|
| 授权端点 | `https://auth.openai.com/oauth/authorize` | `https://auth.openai.com/api/accounts/authorize` | 由 `codex login` 管理 | 无 OAuth |
| client ID | 固定 `app_EMoamEEZ73f0CkXaXp7hrann`（Codex CLI） | 首次 `dynamic_agent_client`，回调签发并持久化 | Codex CLI 自己持有 | n/a |
| 安装标识 | 无 | 必需 `ext_agent_host_id`（`urn:uuid:<uuid>` 或 JWK thumbprint） | Codex 自己管理 | n/a |
| scope | `openid profile email offline_access` | `openid profile email offline_access resource.invoke chatgpt.tokens.use.direct` | Codex 内部 | n/a |
| Token 去向 | Embedr 网关（自定义头） | 直接 `api.openai.com/v1`（Responses） | Codex app-server 直连 `api.openai.com` | `api.openai.com` |
| 端点 | `api.embedr.dev/v1/llmProxy/codex` | `api.openai.com/v1/responses` | stdio JSON-RPC → HTTP/SSE | `api.openai.com/v1` |
| 计费 | ChatGPT 订阅（经网关） | ChatGPT 订阅（Plus/Pro） | ChatGPT 订阅 | API 按 token 计费 |
| 第三方资格 | 无（非公开接口） | 开源/本地应用可用；付费/远程需申请 | 在应用内嵌入/控制 Codex 是官方 SDK 用途 | 所有人可用 |
| 条款风险 | 未文档化 client 复用、伪造客户端元数据，可能被判定违规/封禁 | 合规，但有 No charge、用户控制、仅限已连接应用等约束 | 合规（官方 SDK） | 合规 |

## 4. 结论

- **Embedr 的实现技术上可复刻，但不具备可复用性与合规可发布性**，不应作为 DSH 生产功能蓝本。
- **合法且与 DSH 架构最贴合的能力已经存在**：
  - Harness `@deepseek-ai/dsh-llm-pi-ai` 依赖的 pi-ai 1.3.0 已内置官方 SIWC `openai-chatgpt.js`，但 Harness 目前把 `openai` 的 OAuth 列入 `UNSERVED_OAUTH`（因为缺少安装级 host ID）；补齐 host ID 即可打通常规 provider 路径。
  - Harness 已内置 `@deepseek-ai/dsh-subagent-codex`，可把一次性任务委托给用 `codex login` 登录的官方本地 Codex 运行时。
  - 现有 `openai` API key 路由（`apiKeyEnv: OPENAI_API_KEY`）可作为当前立即可用的回退。
- 具体选型与工作量见 `DSH_CHATGPT_SUBSCRIPTION_RECOMMENDATION.md`。