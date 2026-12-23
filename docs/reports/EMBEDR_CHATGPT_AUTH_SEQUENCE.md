# Embedr ChatGPT 认证与请求时序图

> 配套报告：`EMBEDR_CHATGPT_INTEGRATION.md`。所有参与者与消息均来自 Embedr 0.4.6 桌面端静态分析；Embedr 网关到 ChatGPT 后端一段为高置信推断（服务端闭源）。

## 1. 登录阶段（桌面端直连 OpenAI Auth）

```mermaid
sequenceDiagram
    autonumber
    actor U as 用户
    participant R as Embedr Renderer<br/>(Vue / sandbox)
    participant M as Embedr Main<br/>(src/main/ai/openai-codex-auth.js)
    participant B as 系统浏览器
    participant O as OpenAI Authorization<br/>auth.openai.com

    U->>R: 点击 "Connect ChatGPT"
    R->>M: IPC openai-codex:login
    M->>M: state = random(24B)<br/>code_verifier = random(64B)<br/>code_challenge = BASE64URL(SHA256(verifier))
    M->>M: http.createServer().listen(1455)
    M->>B: shell.openExternal(
    Note right of B: https://auth.openai.com/oauth/authorize<br/>?response_type=code<br/>&client_id=app_EMoamEEZ73f0CkXaXp7hrann<br/>&redirect_uri=http://localhost:1455/auth/callback<br/>&scope=openid profile email offline_access<br/>&code_challenge_method=S256&code_challenge=...<br/>&state=...&id_token_add_organizations=true<br/>&codex_cli_simplified_flow=true<br/>&originator=embedr<br/>)
    B->>O: GET /oauth/authorize
    O-->>B: ChatGPT 登录页
    U->>O: 输入账号并批准
    O-->>B: 302 Location: http://localhost:1455/auth/callback?code=...&state=...
    B->>M: GET /auth/callback?code&state
    M->>M: 校验 state；若不是 /auth/callback 则 404；<br/>出错渲染 "Authorization failed"
    M-->>B: 200 HTML "Embedr is connected"（内嵌 window.close()）
    M->>O: POST /oauth/token<br/>grant_type=authorization_code & client_id & code<br/>& code_verifier & redirect_uri
    O-->>M: { access_token, refresh_token, id_token, expires_in, ... }
    M->>M: 解 JWT（claim https://api.openai.com/auth）<br/>取 chatgpt_account_id / email / name
    M->>M: fs.writeFileSync(userData/chatgpt-codex-auth.json, 明文, 0600)
    M-->>R: { provider:'openai-codex', authenticated:true,<br/>accountId, email, name, expiresAt, needsRefresh }
    R->>R: 刷新 Models / Settings 状态，显示已连接
```

## 2. 使用阶段（桌面端经 Embedr 网关）

```mermaid
sequenceDiagram
    autonumber
    actor U as 用户
    participant R as Embedr Renderer
    participant M as Embedr Main<br/>(models.js: getChatModel)
    participant O as OpenAI Auth<br/>auth.openai.com
    participant F as Firebase Auth<br/>(Embedr 账号)
    participant G as Embedr Gateway<br/>api.embedr.dev/v1/llmProxy/codex
    participant C as ChatGPT Codex Backend<br/>(推断：chatgpt.com/backend-api)

    U->>R: 选择 chatgpt/gpt-6.x 并发送消息
    R->>M: 发起模型请求（provider=openai-codex）
    alt access token 将在 5 分钟内过期
        M->>O: POST /oauth/token<br/>grant_type=refresh_token & client_id<br/>& refresh_token
        O-->>M: 新 access_token / refresh_token
        M->>M: 覆盖写入 chatgpt-codex-auth.json
    end
    M->>F: 取有效 Firebase ID token（必要时刷新）
    F-->>M: idToken
    M->>M: mutateOpenAICodexRequestBody：<br/>system/developer → instructions；<br/>丢弃空 assistant 项
    M->>G: POST /v1/llmProxy/codex/responses<br/>Authorization: Bearer <Firebase ID token><br/>X-Embedr-Codex-Authorization: Bearer <access_token><br/>X-Embedr-Codex-Account-Id: <chatgpt_account_id><br/>OpenAI-Beta: responses=experimental<br/>originator: codex_cli_rs<br/>version: 0.177.4<br/>session_id / x-client-request-id / x-embedr-* 遥测头
    G->>C: 转发（推断：携带用户 access token 与 account id）
    C-->>G: SSE（Responses 事件流）
    G-->>M: SSE
    M->>M: normalizeOpenAICodexSseResponse<br/>跟踪 output 项 / 补全 function calls<br/>改写为 response.completed
    M-->>R: 流式增量 / tool calls
    R-->>U: 渲染回复

    alt 错误：套餐不含该模型
        G-->>M: 403/错误体 CODEX_MODEL_NOT_ENTITLED
        M-->>R: 警告 "Model not available on your ChatGPT plan"
    else 错误：额度/限流拒绝（确定性）
        G-->>M: 429 + retryable:false / terminal code
        M->>M: 改写为 403 + x-embedr-usage-limit-remap:1（不重试）
    else 错误：Embedr 会话过期
        G-->>M: 401/403 UNAUTHORIZED
        M->>F: 强制刷新 Firebase ID token
        M->>G: 原请求重试一次（AUTH_RETRY_HEADER=1）
    else 错误：ChatGPT token 刷新失败
        M-->>R: 抛出错误 / status authenticated:false + refreshError
    end
```

## 3. 断开阶段

```mermaid
sequenceDiagram
    participant R as Embedr Renderer
    participant M as Embedr Main
    participant FS as %APPDATA%\embedr\chatgpt-codex-auth.json

    R->>M: IPC openai-codex:logout
    M->>FS: fs.unlinkSync(...)
    M-->>R: { authenticated:false, signedOut:true }
    Note over M: 不调用 OpenAI 撤销端点；<br/>refresh token 仍在 OpenAI 侧有效直至过期或被撤销
```

## 4. 各参与者职责一览

| 参与者 | 实际职责 | 是否本地进程 |
|---|---|---|
| Embedr Renderer（Vue） | 展示设置/登录 UI，调用 IPC，展示错误横幅 | 是（沙箱） |
| Embedr Main（Node/Electron） | OAuth PKCE、回环回调服务、换/刷新 token、明文落盘、构造并发送 Responses 请求、SSE 归一化 | 是 |
| 系统浏览器 | 承载 OpenAI 登录与授权页面 | 是 |
| OpenAI Authorization（`auth.openai.com`） | `/oauth/authorize` 与 `/oauth/token` | 否（远端） |
| Embedr Gateway（`api.embedr.dev`） | 校验 Embedr 账号、接收 ChatGPT token 头、转发、套餐/额度错误归一化、遥测 | 否（远端，闭源） |
| ChatGPT Codex Backend | 校验 ChatGPT 账号/套餐与额度、执行模型推理 | 否（远端，推断） |
| 本地 Codex CLI / agent runtime | **不存在** | — |
| 本地凭据文件 | `%APPDATA%\embedr\chatgpt-codex-auth.json`（明文） | 是 |