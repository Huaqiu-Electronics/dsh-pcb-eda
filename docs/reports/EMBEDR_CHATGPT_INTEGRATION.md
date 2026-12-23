# Embedr ChatGPT 订阅集成逆向分析报告

- 调查日期：2026-12-23
- 目标安装：`C:\Users\yihuo\AppData\Local\Programs\Embedr`（Embedr Desktop 0.4.6，Windows x64）
- 调查方式：只读静态分析。将 `resources\app.asar` 解包到临时目录 `%TEMP%\embedr-investigation\extracted` 阅读源码；未修改安装目录，未读取/导出任何实际凭据文件，未启动应用或发起任何网络请求。
- 结论标注：**已证实**（源码直接可见）、**高置信推断**（桌面端证据充分、服务端不可见）、**未知**（无证据）。

---

## 1. Executive Summary

Embedr 的 "Connect ChatGPT" 行为可以一句话概括：

> **桌面主进程直接用 Codex CLI 的公开 OAuth client ID 在浏览器里完成 ChatGPT 登录，拿到用户的 ChatGPT access/refresh token 后，把 token 作为自定义请求头交给 Embedr 自己的网关 `https://api.embedr.dev/v1/llmProxy/codex`，由网关代为调用 ChatGPT 后端；本地不存在 Codex CLI、Codex SDK 或任何本地 agent 运行时。**

关键事实（均为**已证实**，除非另注）：

| 问题 | 结论 |
|---|---|
| 认证协议 | OAuth 2.0 Authorization Code + PKCE（S256），浏览器 + 本地回环回调 `http://localhost:1455/auth/callback` |
| 谁发起授权 | Embedr 桌面主进程 `src/main/ai/openai-codex-auth.js`，用 `shell.openExternal` 打开 `https://auth.openai.com/oauth/authorize` |
| 使用谁的 OAuth client | 硬编码 `app_EMoamEEZ73f0CkXaXp7hrann`，这是公开的 **Codex CLI OAuth client ID**，不是 Embedr 自有 client，也不是 OpenAI 给第三方应用的 SIWC client |
| 授权参数 | 额外附带 `codex_cli_simplified_flow=true`、`id_token_add_organizations=true`、`originator=embedr` |
| 换 token 在哪做 | 桌面主进程直接 `POST https://auth.openai.com/oauth/token`（不经过 Embedr 后端） |
| Token 存哪 | 明文 JSON：`%APPDATA%\embedr\chatgpt-codex-auth.json`（`app.getPath('userData')`），未用 `safeStorage`/DPAPI/Windows 凭据管理器 |
| 是否直连 OpenAI 推理 | **否**。桌面端只直连 `auth.openai.com` 做登录；推理请求全部发往 Embedr 网关（Architecture B） |
| 是否用本地 Codex/CLI | **否**。asar 与 resources 中没有 Codex 可执行文件或包；没有 child_process 调用 Codex |
| 请求协议 | OpenAI **Responses API**（LangChain `ChatOpenAIResponses`），流式 SSE；桌面端做 Codex 风格的请求体改写和 SSE 归一化 |
| 网关请求地址 | `https://api.embedr.dev/v1/llmProxy/codex`（baseURL，已证实）；最终路径为 `/codex/responses`（高置信推断，OpenAI SDK 约定） |
| 计费归属 | 网关转发请求头 `originator: codex_cli_rs`、`version: 0.177.4`、`OpenAI-Beta: responses=experimental` 与用户的 ChatGPT token（服务端转发段为高置信推断）；模型目录标注 `billingSource: chatgpt_subscription`，不携带 Embedr 价格，因此消耗的是 ChatGPT 套餐额度而非 API 计费 |
| 是否官方支持 | **否**。这是复用 Codex CLI 公开 client ID 的非公开接入方式，不是 OpenAI 文档化的 "Sign in with ChatGPT"（SIWC）第三方 OAuth |
| 能否直接复用 | **否**。强耦合 Embedr 网关、自定义头、Embedr 账号（Firebase）与专用适配分支 |

---

## 2. Electron 应用架构

### 2.1 基本信息（已证实）

| 项 | 值 | 证据 |
|---|---|---|
| 应用名 / 版本 | `embedr` / `0.4.6` | `app.asar → package.json` |
| 作者 | `Promptlabs <support@embedr.app>` | `package.json` |
| 入口 | `main.js`（CommonJS 主进程） | `package.json#main` |
| Electron | `39.8.10`（Chromium `142.0.7444.265`） | `Embedr.exe` 内嵌版本字符串扫描 |
| 前端框架 | Vue 3 + Pinia + vue-router + Vite 构建产物（`dist/assets/*.js`） | `package.json` 依赖；`dist` 产物 |
| UI 相关依赖 | `@tabler/icons-vue`、`reka-ui`/`radix-vue`、`markdown-it`、`monaco-editor`、`xterm` | `package.json` |
| 更新器 | `electron-updater`，GitHub `embedrapp/downloads`，channel `latest-x64` | `resources/app-update.yml` |
| 本地服务 | `services/cad-worker/*.py`（Python CAD/蓝图 worker），与 ChatGPT 链路无关 | `services/` |
| 附带运行时 | `embedr-runtime/win32-x64`（内嵌 Python/组件注册）、`pcb-runtime/win32-x64/pcb.exe`、`terminal-host/embedr-terminal-host.exe` | `resources/` 目录清单 |

### 2.2 进程与边界

- **Main process**（`main.js` → `src/main/*`，CommonJS）：
  - `main.js:61` 引入 `initializeIpcHandlers`，`main.js:95` 调用；`main.js:131` 在 `app.whenReady()` 后创建窗口。
  - `src/main/ipc-handlers.js:16,55` 调用 `initializeOpenAICodexAuthHandlers()`，注册 ChatGPT 登录相关 IPC。
  - 所有 ChatGPT OAuth、token 存储/刷新、模型请求构造、请求头注入、SSE 归一化都在主进程完成。
- **Preload**（`preload.js`）：`contextBridge` 暴露 `electronAPI`；与 ChatGPT 相关的桥接在 `preload.js:248-250`（`getOpenAICodexAuthStatus` / `loginOpenAICodex` / `logoutOpenAICodex`）及 `preload.js:459-461`（`window.electronAPI` 别名），对应 IPC 通道 `openai-codex:get-auth-status|login|logout`（`openai-codex-auth.js:385-389`）。
- **Renderer**：
  - 登录 UI（WelcomePage / Settings）："Connect ChatGPT — Run on your Plus or Pro limits. Your password never passes through Embedr."；调用 `window.electronAPI.loginOpenAICodex()`。在 `runtime === "web"` 分支会传 `onProgress` 并显示设备码界面（`userCode`/`verificationUrl`），但**本 Windows 桌面包的主进程实现只有回环回调流程**，没有设备码流程（设备码 UI 字段来自 Web 构建的共享前端）。
  - 模型选择与错误展示（`dist/assets/index-CfUMjt_k.js`）：识别 `CODEX_MODEL_NOT_ENTITLED`，显示 "Model not available on your ChatGPT plan" 警告，CTA "Choose another model"。
- **Web 偏好**（`src/main/app-lifecycle.js:200-208`）：`preload` 指定文件、`nodeIntegration:false`、`contextIsolation:true`、`sandbox:true`（非 Linux）、`partition: 'persist:embedr-main'`。渲染进程通过主进程 IPC 访问凭据，凭据不暴露给页面 JS。
- **ChatGPT 集成落地位置**：100% 在 Electron **主进程**，而不是渲染进程、子进程或本地服务；没有本地 Codex/agent CLI 进程参与。

### 2.3 认证相关依赖

- `openai`（OpenAI JS SDK，被 `@langchain/openai` 使用）
- `@langchain/openai`（`ChatOpenAIResponses` 等）
- `firebase`（Embedr 账号登录，产生 Firebase ID token，作为 Embedr 网关的 `Authorization: Bearer` 凭据）
- `node-fetch`（主进程 fetch 回退）
- `electron-store`、`posthog-node`（配置与遥测）
- 没有 `@openai/codex`、`@openai/codex-sdk`、`openai-codex` 等 Codex 运行时/SDK 包

---

## 3. 认证流程图（Authentication Sequence Diagram）

> 单独文件：`docs/reports/EMBEDR_CHATGPT_AUTH_SEQUENCE.md`。以下为同一流程的 Mermaid 版。

```mermaid
sequenceDiagram
    autonumber
    participant U as 用户
    participant R as Embedr Renderer<br/>(Vue, sandboxed)
    participant M as Embedr Main<br/>(openai-codex-auth.js)
    participant B as 系统浏览器
    participant O as OpenAI Auth<br/>auth.openai.com
    participant G as Embedr 网关<br/>api.embedr.dev/v1/llmProxy/codex
    participant C as ChatGPT Codex 后端<br/>(高置信推断)

    U->>R: 点击 "Connect ChatGPT"
    R->>M: IPC openai-codex:login
    M->>M: 生成 state + PKCE verifier/challenge (S256)
    M->>M: 启动 127.0.0.1:1455 回环 HTTP 回调服务
    M->>B: shell.openExternal(authorize URL)<br/>client_id=app_EMoamEEZ73f0CkXaXp7hrann<br/>codex_cli_simplified_flow=true<br/>originator=embedr
    B->>O: GET /oauth/authorize
    O-->>U: ChatGPT 登录 + 授权同意页
    U->>O: 登录并批准
    O-->>B: 302 → http://localhost:1455/auth/callback?code=...&state=...
    B->>M: GET /auth/callback (code, state)
    M->>M: 校验 state，回 HTML "Embedr is connected" 并 window.close()
    M->>O: POST /oauth/token<br/>grant_type=authorization_code, client_id,<br/>code, code_verifier, redirect_uri
    O-->>M: access_token + refresh_token + id_token
    M->>M: 解析 id_token/access_token 的<br/>chatgpt_account_id、email、name
    M->>M: 明文写入 %APPDATA%\embedr\chatgpt-codex-auth.json
    M-->>R: public status (accountId/email/expiresAt)
    Note over R,G: 以下是使用阶段
    R->>M: 发起对话（选择 chatgpt/* 模型）
    M->>M: getOpenAICodexRequestAuth()：临近过期(≤5min)则<br/>POST /oauth/token grant_type=refresh_token 并覆盖本地文件
    M->>M: 获取 Firebase ID token（Embedr 账号）
    M->>G: POST /v1/llmProxy/codex/responses<br/>Authorization: Bearer <Firebase ID token><br/>X-Embedr-Codex-Authorization: Bearer <ChatGPT access token><br/>X-Embedr-Codex-Account-Id: <accountId><br/>originator: codex_cli_rs, version: 0.177.4<br/>OpenAI-Beta: responses=experimental<br/>body: Responses API (store:false, stream:true, ...)
    G->>C: 携带用户 token 转发（服务端代码不可见，推断）
    C-->>G: SSE 流
    G-->>M: SSE 流
    M->>M: 请求体改写 + SSE 归一化
    M-->>R: 流式 token / tool calls
```

### 3.1 各步骤证据

| 步骤 | 证据位置（`app.asar → …`） |
|---|---|
| IPC 注册 | `src/main/ai/openai-codex-auth.js:385-389`（`openai-codex:get-auth-status|login|logout`）；`src/main/ipc-handlers.js:55` |
| 常量与端点 | `src/main/ai/openai-codex-auth.js:7-17`：`CLIENT_ID='app_EMoamEEZ73f0CkXaXp7hrann'`、`AUTHORIZE_URL='https://auth.openai.com/oauth/authorize'`、`TOKEN_URL='https://auth.openai.com/oauth/token'`、`REDIRECT_URI='http://localhost:1455/auth/callback'`、`SCOPE='openid profile email offline_access'` |
| PKCE/授权 URL | `openai-codex-auth.js:169-190`（`code_verifier` 64 字节随机、`S256`、`id_token_add_organizations=true`、`codex_cli_simplified_flow=true`、`originator=embedr`） |
| 回环回调服务 | `openai-codex-auth.js:216-273`（端口 1455，校验 `state`，10 分钟超时） |
| 浏览器打开 | `openai-codex-auth.js:307`（`shell.openExternal(flow.authUrl)`） |
| 换 token | `openai-codex-auth.js:142-167`（`fetchToken` POST 表单）、`299-318`（`grant_type=authorization_code`） |
| 账户 ID / 资料提取 | `openai-codex-auth.js:87-123`（解 JWT；claim `https://api.openai.com/auth`，回退 token 响应字段）、`275-297` |
| 刷新 | `openai-codex-auth.js:326-339`、`369-371`；提前量 `TOKEN_REFRESH_SKEW_MS=5min`（`:14`） |
| 断开 | `openai-codex-auth.js:380-383`（仅删除本地文件，不调用任何 OpenAI 撤销端点） |
| 前端触发 | `dist/assets/index-CfUMjt_k.js`（`loginOpenAICodex`；标题 "Connect ChatGPT"） |

---

## 4. Credential 生命周期

| 项目 | 结论 | 证据 | 置信度 |
|---|---|---|---|
| 存放位置 | `app.getPath('userData')/chatgpt-codex-auth.json`，Windows 上即 `%APPDATA%\embedr\chatgpt-codex-auth.json`（`package.json#name=embedr`） | `openai-codex-auth.js:16,44-46` | 已证实 |
| 存储格式 | JSON：`provider, accessToken, refreshToken, idToken, tokenType, expiresAt, accountId, profile{email,name}, updatedAt` | `openai-codex-auth.js:275-297`、`writeStoredCredential:65-74` | 已证实 |
| 是否加密 | **否**。`fs.writeFileSync(..., { mode: 0o600 })` + `chmodSync(0o600)`；Windows 上 POSIX mode 基本不生效，文件未用 `safeStorage`、DPAPI、Windows 凭据管理器或 keychain | `openai-codex-auth.js:65-74`；全 `src/` 中 `safeStorage` 只出现在 `src/main/git/credential-store.js:5,28,79,100`（仅 Git 凭据） | 已证实 |
| 是否存在本地 | 是 | 同上 | 已证实 |
| 是否共享给 Embedr 后端 | 是，运行时通过 HTTPS 请求头 `X-Embedr-Codex-Authorization: Bearer <accessToken>` 与 `X-Embedr-Codex-Account-Id` 发给 `api.embedr.dev` | `src/main/ai/models.js:123-124,2120-2127` | 已证实（网关如何存储/记录：未知） |
| 自动刷新 | 是。`getOpenAICodexAuthStatus({refresh:true})` 和 `getOpenAICodexRequestAuth()` 在 `expiresAt - now <= 5min` 时用 `refresh_token` 刷新并覆盖文件 | `openai-codex-auth.js:341-378` | 已证实 |
| 应用重启后 | 无需重新登录：每次请求/状态查询按需从磁盘读取，接近过期自动刷新 | `openai-codex-auth.js:48-63,363-378` | 已证实 |
| 用户从 Embedr 退出登录 | 代码中没有把 Embedr（Firebase）登出与 Codex 凭据清理关联；`chatgpt-codex-auth.json` 独立残留 | 全 `src/main` 中只有 `openai-codex-auth.js` 引用该文件；`auth.js` 不引用它 | 高置信（已证实无调用链） |
| 断开 ChatGPT | `logoutOpenAICodex()` 仅 `fs.unlinkSync` 本地文件，**不调用** OpenAI revoke 端点，refresh token 仍在 OpenAI 侧有效直到过期/被用户撤销 | `openai-codex-auth.js:76-85,380-383` | 已证实 |
| 用户在 OpenAI 撤销授权 | 无专门处理：下次刷新 `fetchToken` 失败，状态查询返回 `authenticated:false, refreshError`；请求路径抛出刷新错误。已存 access token 在过期前仍可能可用（取决于 OpenAI 撤销策略） | `openai-codex-auth.js:347-357` | 已证实（OpenAI 侧行为未知） |
| 防误读保护 | `src/main/credential-files.js:15` 把 `chatgpt-codex-auth.json` 列入禁止内置 agent/终端读取的文件名，只是名称匹配守卫，不是沙箱，注释自承可被绕过 | `credential-files.js:4-15,51-57` | 已证实 |
| 本机现状 | 本次只读检查发现该 userData 目录下没有 `chatgpt-codex-auth.json`（未打开任何凭据文件内容） | 目录清单 | — |

---

## 5. ChatGPT 请求传输架构

### 5.1 架构判定：**Architecture B（Embedr 后端代理）**

```text
Embedr Desktop (main process)
  ├─ OAuth / refresh  ──────────────▶ https://auth.openai.com  （仅认证，不跑推理）
  └─ 推理请求 ─▶ https://api.embedr.dev/v1/llmProxy/codex/responses
                     │  Authorization: Bearer <Embedr Firebase ID token>
                     │  X-Embedr-Codex-Authorization: Bearer <ChatGPT access token>
                     │  X-Embedr-Codex-Account-Id: <ChatGPT account id>
                     │  originator: codex_cli_rs, version: 0.177.4
                     ▼
               Embedr Backend Gateway（闭源，未在本地）
                     │  推断：使用上述 token 调用 ChatGPT Codex 后端
                     ▼
               ChatGPT/Codex 后端 ──▶ SSE 流
```

- 不是 Architecture A：桌面端**不直接**向 `chatgpt.com` 或 `api.openai.com` 发推理请求。
- 不是 Architecture C：没有本地 Codex CLI / agent runtime。
- 没有 Architecture D 组合（除了认证阶段桌面直连 `auth.openai.com` 换 token）。

### 5.2 桌面端请求构造（已证实）

| 项目 | 实现 | 证据 |
|---|---|---|
| 触发条件 | `provider === 'openai-codex'`，或模型名/请求模型以 `chatgpt/` 开头 | `models.js:182-187`；`openai-codex-auth.js:391-401` |
| Provider 适配 | LangChain `ChatOpenAIResponses`（Responses API），`apiKey: 'DUMMY_KEY_NOT_USED'`、`useResponsesApi: true`、`streamUsage: false`、`zdrEnabled: true` | `models.js:2106-2177` |
| Base URL | `${getLlmProxyBaseUrl()}/codex`；`getLlmProxyBaseUrl()` = `${getApiBaseUrl()}/llmProxy`；生产 `getApiBaseUrl()` = `https://api.embedr.dev/v1` | `models.js:1766,2154`；`api-config.js:30-32,83-85`；`src/shared/api-config.json:2` |
| 完整端点 | `https://api.embedr.dev/v1/llmProxy/codex/responses` | baseURL 已证实；`/responses` 后缀按 OpenAI SDK/LangChain 约定（高置信） |
| 请求头 | `Authorization: Bearer <Firebase ID token>`（Embedr 账号）、`X-Embedr-Codex-Authorization: Bearer <accessToken>`、`X-Embedr-Codex-Account-Id: <accountId>`、`OpenAI-Beta: responses=experimental`、`originator: codex_cli_rs`、`version: 0.177.4`、`User-Agent: Embedr/<ver> (<platform>; <arch>)`、`session_id`、`X-App-Version`、`x-client-request-id`、多种 `x-embedr-*` 遥测头 | `models.js:123-129,2120-2140` |
| 模型 ID 映射 | `chatgpt/gpt-6.2-sol` → `gpt-6.2-sol`（去掉 `chatgpt/` 前缀）；缺省回退 `gpt-6.2-sol` | `openai-codex-auth.js:395-401`；`models.js:2107-2113` |
| 请求体改写 | `mutateOpenAICodexRequestBody`：把 `role: system/developer` 的 input 项文本抽取并提升到顶层 `instructions`；丢弃空的 assistant message 项；其它内容透传 | `models.js:207-320`（调用点 `399`） |
| 模型参数 | `include: ['reasoning.encrypted_content']`、`parallel_tool_calls: true`、`reasoning: { effort?, summary: 'auto' }`（`*-astra` 默认 `medium`，`none` 仅传 effort）；"fast" 模式传 `service_tier: 'fast'`；`promptCacheKey` 由 `contextId:generation` SHA-256 或 `embedr-<model>` 生成 | `models.js:422-432,2144,2151-2152`；`src/shared/modelRequestOptions.cjs:12-18` |
| 流式 | SSE。`normalizeOpenAICodexSseResponse` 对 `text/event-stream` 做逐事件归一化（跟踪 output 项、补全未跟踪的 function call、`response.completed` 收尾） | `models.js:454-1167` |
| 工具调用 | 支持（Responses API `tools` 透传；`parallel_tool_calls: true`；SSE 归一化专门处理 function call 项） | `models.js:422-432,1080-1104` |
| 上下文/会话管理 | 无服务端会话状态：每轮带完整历史；`session_id = <contextId>:<generation>`；额外 `x-embedr-context-id` 缓存前缀固定，网关返回 409 `CACHE_PREFIX_CHANGED` 时带 `x-embedr-context-cache-reset: 1` 重试一次 | `models.js:1381-1411,2134` |
| 401/403 处理 | 若响应文本匹配 `UNAUTHORIZED` / `Invalid or expired token` / `auth/id-token-expired`，强制刷新 **Embedr Firebase** ID token 并重试一次（不是刷新 ChatGPT token） | `models.js:1292-1309,1424-1473` |
| 429 处理 | 网关标记为确定性额度/限流（`retryable:false` 或 terminal code）的 429 被改写为 403 并加 `x-embedr-usage-limit-remap: 1`，避免 LangChain 重试；普通瞬时 429 仍走有界重试 | `models.js:1323-1379` |
| 调用日志 | `[ChatGPT Codex] Requesting model '<m>' through ChatGPT subscription.` | `models.js:2165-2173` |

### 5.3 服务端段（不可见，高置信推断）

`resources/app.asar` 中只有桌面端代码；`functions/` 仅 1 个 `model-catalog.seed.json`，没有网关实现。以下为基于桌面端证据的推断：

1. 桌面端把用户 ChatGPT access token 放在 `X-Embedr-Codex-Authorization`，把 account id 放在 `X-Embedr-Codex-Account-Id`，并同时发出 `originator: codex_cli_rs`、`version: 0.177.4`、`OpenAI-Beta: responses=experimental`。这些正是 ChatGPT Codex 后端（`chatgpt.com/backend-api`）所期望的元数据（`models.js:127` 注释也直言："The ChatGPT Codex backend gates newer catalog models on compatible client metadata."）。
2. 因此网关大概率把用户 token 转发到 ChatGPT Codex 后端（`/backend-api/codex/responses` 或等价路径），并在服务端做套餐校验、限流、计费和可选遥测。
3. **无法证实**的点：网关是否记录/落盘 token、是否附加自己的 API key、是否经过二次转换、是否有 Embedr 自有配额/计费。

### 5.4 模型发现与标识（已证实）

- 目录来源：内置 `functions/model-catalog.seed.json`（49 个模型，作为 seed/兜底）+ 远端函数 `getModelCatalog`（`src/shared/api-config.json:5-11` 列入 utilityApiFunctions；`agent.js:52` 引用 seed）。
- `chatgpt/*` 共 8 个，字段一致：

| 字段 | 值 |
|---|---|
| `id` | `chatgpt/gpt-6.2-sol`、`chatgpt/gpt-6.1-sol`、`chatgpt/gpt-6.1-terra`、`chatgpt/gpt-6-sol`、`chatgpt/gpt-6-luna`、`chatgpt/gpt-6.2-astra`、`chatgpt/gpt-6.3-astra`、`chatgpt/gpt-6-astra` |
| `provider` | `openai-codex` |
| `group` | `subscription` |
| `billingSource` | `chatgpt_subscription` |
| `upstreamRoute` | `chatgpt` |
| `protocol` | `responses` |
| `localClient` | `ChatOpenAIResponses` |
| `minPlanTier` | `free`（seed 内全部为 free） |
| `pricing` | **无**（对比：Embedr 网关的 API 付费模型如 `gpt-6.2-sol` 带 `accountGroup: embedr` 与完整 `pricing`） |
| `speed` | `defaultMode: standard`，可带 `fast` 模式映射到 `service_tier` |

- 计划可用性的最终判定：目录可能由远端下发给已登录账号；模型级细化由 OpenAI 侧返回 `CODEX_MODEL_NOT_ENTITLED`。

---

## 6. Subscription 与用量核算

| 问题 | 结论 | 证据 | 置信度 |
|---|---|---|---|
| Embedr 如何区分订阅请求与 API-key 请求 | 模型目录元数据 `group: subscription` / `billingSource: chatgpt_subscription` / `upstreamRoute: chatgpt` / `provider: openai-codex`；请求分派按 `isOpenAICodexSelection` 走独立分支与独立网关路由 `/codex` | `functions/model-catalog.seed.json`；`models.js:182-187,2106-2178` | 已证实 |
| Plus/Pro 资格如何确定 | 桌面端登录流程**不读取也不上报** ChatGPT plan 类型（不回查 userinfo/plan 接口，UI 无 planType）；由 OpenAI 后端在推理时判定套餐与模型资格，网关把拒绝映射为错误码 | `openai-codex-auth.js:341-378`（status 只有 email/accountId/expiresAt）；`agent.test.js:450-512` | 已证实（桌面侧）；上游判定逻辑未知 |
| 计划信息来自 OpenAI 还是 Embedr | 用户 ChatGPT 套餐资格来自 OpenAI（通过 token 对应的账号权限和上游错误）；Embedr 自身另有一套 Embedr 账号付费层（见下） | 同上 | 高置信 |
| 模型可得性 | seed 中 `minPlanTier: free`，无模型级价格；使用中被上游拒绝时返回 `CODEX_MODEL_NOT_ENTITLED`，UI 标题 "Model not available on your ChatGPT plan"，描述 "Your connected ChatGPT plan doesn't include this model. Choose a different model."；不重试 | `dist/assets/index-CfUMjt_k.js`（@1426955 附近）；`src/main/ai/agent.test.js:450-512` | 已证实 |
| 是否消耗 ChatGPT/Codex 套餐额度 | **是**（高置信）。目录无 Embedr 价格、标注 `chatgpt_subscription`；桌面把用户 ChatGPT token 交给网关并伪造 Codex 后端头；UI 明示 "Run on your Plus or Pro limits"。最终消费发生在 OpenAI 侧，按 ChatGPT 套餐限制 | 上述多处 | 高置信（服务端不可见） |
| Embedr 是否另加限制 | 桌面端**无**订阅模型级配额/计数逻辑；仅有通用的 429→403 额度拒绝重映射。网关是否另加限制：未知 | `models.js:1323-1379` | 已证实（桌面侧） |
| 用量错误如何呈现 | 1）OpenAI 套餐不含模型 → `CODEX_MODEL_NOT_ENTITLED` 警告横幅；2）额度/速率拒绝 → 403 + `x-embedr-usage-limit-remap`，不自动重试；3）ChatGPT token 刷新失败 → status `authenticated:false, refreshError`；4）Embedr Firebase token 过期 → 刷新并重试一次 | `dist/assets/index-CfUMjt_k.js`；`models.js:1292-1309,1323-1379,1424-1473`；`openai-codex-auth.js:347-357` | 已证实 |
| 是否有独立计费/额度系统 | Embedr 对网关的 OpenAI 付费模型有每百万 token 价格表和 Embedr 套餐（`accountGroup: embedr`、`pricing`、`minPlanTier`）；ChatGPT 订阅模型没有价格字段。渲染包包含付费墙文案："ChatGPT Codex subscription models require an active paid plan"、"Paid plan required"；但当前 0.4.6 打包产物中的判定helper `Nae(e){return !0}` 恒为 true，客户端实际未拦截，疑似构建/占位实现；服务端是否强制未知 | `functions/model-catalog.seed.json`；`dist/assets/index-CfUMjt_k.js` | 客户端呈现：已证实；服务端执行：未知 |

> 合规提示：OpenAI "Sign in with ChatGPT" 条款要求"不收费：用户必须能够通过 SIWC 使用其 ChatGPT 方案，而无需向您付费或将您的应用程序升级到付费版本"。Embedr 使用的是 Codex CLI client 而非 SIWC；若未来 DSH 走 SIWC，则**不能**把 ChatGPT 订阅接入设为付费功能。

---

## 7. Provider 抽象对比

### 7.1 总体形态

Embedr 不是"统一 provider 接口 + 各 provider 官方 SDK 直连"，而是：

```text
getChatModel(provider, modelName, authToken, options)        models.js:1764
   ├─ isOpenAICodexSelection   → 专用分支：ChatGPT token 头 + /llmProxy/codex + 专用请求体/SSE 处理
   ├─ isOpenCodeSelection      → 专用分支：OpenCode API key 头 + /llmProxy/opencode/{zen|go}/v1
   ├─ anthropic*               → ChatAnthropic → /llmProxy/anthropic
   ├─ google*                  → ChatGoogleGenerativeAI → /llmProxy/google
   └─ 其余（openai、groq、bedrock 等）→ ChatOpenAI 系列 → /llmProxy/openai/v1 | /groq | /bedrock/v1
```

所有模型流量都汇聚到 Embedr 网关（`api-config.js:83-85`），网关是真正的凭据与路由边界；桌面端只对 ChatGPT、OpenCode 等"携带用户自带订阅凭据"的 provider 做专门的前置处理。

### 7.2 各类凭据处理（均已证实）

| 类型 | 认证方式 | 凭据来源/存储 | 发给网关的形式 | 证据 |
|---|---|---|---|---|
| OpenAI API key | **桌面端不支持用户自带 OpenAI API key**；OpenAI 模型一律走 Embedr 网关的 `/openai/v1` 或 `/codex`，由 Embedr 账号授权与计费 | Embedr Firebase ID token | `Authorization: Bearer <Firebase>` | `models.js:2363`（`baseURL = ${cloudFunctionBaseUrl}/openai/v1`）；`models.js:2122`；`package.json` 与前端未见 BYOK 入口 |
| ChatGPT 订阅 | OAuth PKCE，Codex CLI client ID + 回环回调 | 明文 `chatgpt-codex-auth.json` | 双凭据：Firebase Bearer + `X-Embedr-Codex-Authorization` / `X-Embedr-Codex-Account-Id` | `openai-codex-auth.js` 全文；`models.js:2120-2127` |
| OpenCode 订阅 | 用户从 `https://opencode.ai/console/account` 复制 API key；桌面调用 `GET https://opencode.ai/zen/v1/models` 验证；按 `go/zen` 分组（Go 套餐 vs Zen 余额） | 明文 `opencode-auth.json`（同样 0600） | `X-Embedr-Opencode-Authorization: Bearer <apiKey>` + `X-OpenCode-Session`，路由 `/llmProxy/opencode/go|zen/v1` | `opencode-auth.js:6-13,30-63,111-120`；`models.js:125-126,2180-2230` |
| Anthropic / Google / Groq / Bedrock 等 | 无桌面凭据，全部由 Embedr 网关持有上游 key | 无本地存储 | Firebase Bearer | `models.js:2258,2314,2363-2463` |
| Git HTTPS 凭据（无关） | Electron `safeStorage` 加密 | 配置文件 | 不上送 | `src/main/git/credential-store.js:5,28,79,100` |

### 7.3 可复用性判断

- `openai-codex` 分支**不是**可通过配置复用的通用 provider：它依赖 Embedr 网关 `/llmProxy/codex`、Embedr Firebase 身份、自定义双向头、请求体改写与 SSE 归一化。脱离 Embedr 后端无法工作。
- 桌面包中与官方 Codex/OAuth 相关的唯一"通用资产"是：Codex CLI 公开 client ID、`codex_cli_simplified_flow`、端口 1455 回环、`chatgpt_account_id` 解析——这些都是 Codex CLI 协议的公开可观察行为，但**不是 OpenAI 为第三方应用提供的公开集成接口**。
- OpenCode 路径说明 Embedr 有能力做"用户自带订阅 key → 自己的网关 → 上游"的模式，但 ChatGPT 走的是 OAuth token 而非静态 key，复杂度更高。

---

## 8. 关键源文件与代码位置

| 文件（`app.asar →`） | 作用 | 关键行 |
|---|---|---|
| `package.json` | 应用元数据、依赖 | `name/version/main/dependencies` |
| `main.js` | 主入口、窗口与 IPC 初始化 | `61, 95, 131` |
| `preload.js` | `contextBridge` 暴露 API | `248-250, 459-465` |
| `src/main/app-lifecycle.js` | BrowserWindow `webPreferences` | `200-208` |
| `src/main/ipc-handlers.js` | 注册 ChatGPT/OpenCode 认证 handler | `16, 55` |
| `src/main/api-config.js` | 网关/LLM Proxy 地址解析 | `30-32, 83-85` |
| `src/shared/api-config.json` | 生产网关 `https://api.embedr.dev/v1` | `2-11` |
| `src/main/ai/openai-codex-auth.js` | ChatGPT OAuth（PKCE、回环、换/刷新 token、明文存储、IPC） | `7-17, 44-85, 104-140, 142-190, 216-339, 341-401` |
| `src/main/ai/models.js` | 模型路由、Codex 请求构造/头/SSE、429/401 处理 | `123-129, 182-187, 207-320, 392-432, 1169-1225, 1292-1479, 1764-1766, 2106-2178` |
| `src/shared/modelRequestOptions.cjs` | `speed=fast → service_tier`、reasoning effort | `4-27` |
| `src/main/ai/opencode-auth.js` | OpenCode API key 验证/存储（对比用） | `6-13, 30-63, 111-120` |
| `src/main/credential-files.js` | 阻止内置 agent 读取凭据文件名（非沙箱） | `4-15, 51-57` |
| `src/main/git/credential-store.js` | `safeStorage` 唯一使用处（Git 凭据） | `5, 28, 79, 100` |
| `src/main/ai/posthog-llm-telemetry.js` | 遥测/追踪（含 `subscription_pending` 等状态判定，不走推理） | `80-140, 601` |
| `functions/model-catalog.seed.json` | 模型目录 seed：8 个 `chatgpt/*` 订阅模型及字段 | `accountGroup`/`billingSource` 等 |
| `dist/assets/index-CfUMjt_k.js` | 设置/登录 UI、`CODEX_MODEL_NOT_ENTITLED` 展示、付费文案 | `@1297272`、`@1426955`、`@1929400-1937000` |
| `dist/assets/WelcomePage-*.js` | "Connect ChatGPT" 页面 | `@14988` |
| `resources/app-update.yml` | 更新通道 | 全文 |
| `Embedr.exe` | Electron `39.8.10` / Chromium `142.0.7444.265` | 版本串扫描 |

---

## 9. 证据强度汇总

| 发现 | 证据 | 置信度 |
|---|---|---|
| OAuth Authorization Code + PKCE(S256)，端口 1455，client ID `app_EMoamEEZ73f0CkXaXp7hrann` | `openai-codex-auth.js:7-17,169-190,216-273,299-318` | 已证实 |
| 复用 Codex CLI 公开 client 与非公开参数（`codex_cli_simplified_flow`、`originator=embedr`） | `openai-codex-auth.js:181-183` | 已证实 |
| 登录 token 由桌面直连 `auth.openai.com/oauth/token` 换取 | `openai-codex-auth.js:142-167,309-315` | 已证实 |
| Token 明文 JSON，未用 safeStorage/DPAPI | `openai-codex-auth.js:65-74`；`credential-store.js` 之外无 safeStorage | 已证实 |
| 推理经 Embedr 网关 `/v1/llmProxy/codex` | `models.js:2154`；`api-config.js:83-85`；`api-config.json:2` | 已证实 |
| 请求为 Responses API SSE，带 Tools/Reasoning/Service tier | `models.js:422-432,2106-2177,1106-1167` | 已证实 |
| 无本地 Codex/agent 运行时 | asar 文件树与 `node_modules` 无 codex 包；`resources/` 无 codex 二进制 | 已证实 |
| 网关把用户 ChatGPT token 转发到 ChatGPT Codex 后端 | 头名、`originator=codex_cli_rs`、版本号、目录 `upstreamRoute=chatgpt` | 高置信推断 |
| 消耗 ChatGPT 套餐额度而非 API 计费 | 目录 `billingSource=chatgpt_subscription`、无价格；UI 文案 | 高置信 |
| 网关是否存储 token、是否有自有配额/服务端付费门禁 | 服务端不可见 | 未知 |

---

## 10. Unknowns / Assumptions

1. **Embedr 网关实现不可见**：无法确认上游实际 URL、是否记录 token、是否加自己的 API key、是否二次限流、是否有服务端付费门禁。本报告所有"服务端转发"描述均为高置信推断。
2. **运行时未观测**：桌面端链路已由源码完整确立，遵守"不拦截/导出 token、不干扰会话"的边界，未启动 Embedr 或做抓包。若需证实网关行为，应在获授权且不携带真实用户 token 的环境下测试。
3. **远端目录覆盖**：`functions/model-catalog.seed.json` 是随包 seed；线上模型列表可能由 `getModelCatalog` 远端返回，模型 ID/数量会变化，但字段语义（`billingSource` 等）来自同一目录体系。
4. **渲染包中的 Embedr 付费门禁**：文案存在，但 helper 在当前打包产物恒真；无法判断是构建特性、已下线门禁还是占位实现，服务端行为未知。
5. **Web 运行时设备码流程**：前端含 `userCode`/`verificationUrl` 与 `runtime==='web'` 的进度回调，但桌面包主进程未实现设备码；Web 版后端实现不在本次范围。
6. **Electron 版本**来自 `Embedr.exe` 字符串提取，非官方 manifest。
7. **OpenAI 侧撤销延迟**：断开仅删本地文件，OpenAI 对未撤销 refresh token 的实际失效策略以 OpenAI 行为为准。

---

## 11. 验收问题直接回答

1. **如何发起认证？** 主进程生成 state+PKCE，启动 `localhost:1455` 回环服务，`shell.openExternal` 打开 `https://auth.openai.com/oauth/authorize`，用户浏览器登录批准后回调 `code`，主进程校验 state 后直连 `/oauth/token` 换取 token。
2. **OAuth client 与授权流程归谁？** client ID `app_EMoamEEZ73f0CkXaXp7hrann` 属于 OpenAI 的 Codex CLI（公开 client）；流程由 Embedr 桌面端自行实现并驱动，不是 Embedr 在 OpenAI 注册的第三方 client，也不是 SIWC 动态注册 client。
3. **凭据存哪？** `%APPDATA%\embedr\chatgpt-codex-auth.json`，明文 JSON（access/refresh/id token、accountId、profile、expiresAt），未用系统加密。
4. **是否直接与 OpenAI 通信？** 仅认证阶段（authorize/token）直连 `auth.openai.com`；推理不直连，全部经 `https://api.embedr.dev/v1/llmProxy/codex`。
5. **是否用本地 Codex 或其他 agent runtime？** 否。
6. **请求协议/模型接口？** OpenAI Responses API（LangChain `ChatOpenAIResponses`），SSE 流式，工具调用与 reasoning 参数，模型 ID `chatgpt/<name>` 映射为上游 `<name>`。
7. **为何计入 ChatGPT 订阅限制而非 API 计费？** 请求携带用户 ChatGPT 账号的 access token 与 account id，并以 Codex 后端元数据（`originator: codex_cli_rs`、`version: 0.177.4`）交网关转发；目录标注 `billingSource: chatgpt_subscription`、无 Embedr 价格。因此由 OpenAI 按 ChatGPT 套餐/Codex 额度核算（服务端段高置信推断）。
8. **第三方能否合法且技术上照做？** 技术上可复刻（协议均已观察到），但**不推荐**：使用别人应用的 OAuth client ID、`codex_cli_simplified_flow`、伪装 Codex 客户端版本/`originator` 均属未文档化/非授权用法，可能违反 OpenAI 条款并随时被上游封禁。合法路径是 OpenAI 官方 SIWC（开源/本地应用流程，或付费/远程托管需申请）或官方 Codex SDK/app-server。
9. **DSH 最小成本路径？** 见 `docs/reports/DSH_CHATGPT_SUBSCRIPTION_RECOMMENDATION.md`：短期用 API key 现有集成；合法的订阅接入优先走 SIWC 官方 OAuth（Harness `dsh-llm-pi-ai` 的 `openai` provider 已有 pi-ai SIWC 实现，只差安装级 host ID 与授权开关）或复用已有 `dsh-subagent-codex` 委托官方本地 Codex；不要把 Embedr 做法产品化。

---

## 12. 参考资料（公开文档）

- OpenAI Developers — Sign in with ChatGPT, ChatGPT plan usage in your open-source app（动态注册 `dynamic_agent_client`、`ext_agent_host_id`、Responses API `store:false`/`stream:true`）：<https://developers.openai.com/siwc/token-sharing-open-source>
- OpenAI Developers — Sign in with ChatGPT 预览限制：<https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations>
- OpenAI Developers — Codex SDK / App Server：<https://developers.openai.com/codex/sdk>
- OpenAI Developers — Codex Authentication：<https://developers.openai.com/codex/auth>
- OpenAI — Sign in with ChatGPT Terms（不收费、用户控制、仅限已连接应用等）：<https://openai.com/policies/sign-in-with-chatgpt-terms/>