# @huaqiu/dsh-auth

Huaqiu account plugin: browser↔node credential flow for the Huaqiu PCB EDA tool set.

- Dual-face package. Browser half: auth.eda.cn overlay iframe + strict-origin postMessage
  handling + localStorage cache + push to node. Node half: `huaqiuAuth` capability
  (`getAccessToken` / `getUserInfo`) backed by an in-memory cache fed over the
  plugin-owned `webServer` route `/api/v1/huaqiu/auth`.
- **HQ Edge host mode.** When the plugin is loaded with a `config.hqEdgeBaseUrl`
  (injected by the HQ Edge supervisor as overlay entry `config`), the node half
  fetches the operator credential directly from HQ Edge's
  `GET /api/v1/auth/token` and is authoritative on boot — no browser login
  required. Resolution order inside `getUserInfo()`: host session → pushed
  (browser) session → persisted file (`~/.dsh/auth/session.json`) → null.
  Env fallback (`HQ_EDGE_BASE_URL` / `HQ_EDGE_AUTH_PATH` / `HQ_EDGE_HOST_TTL_SECONDS`)
  covers installs without a supervisor. See `src/host.ts`.
- **Live missing-credential login (HQ Edge only).** The node plugin listens to the
  RC.2 SDK's `agent/request-finish` waterfall. Only a non-cancelled Huaqiu
  `error` finish with `MISSING_CREDENTIAL`, not already handled by a downstream
  retry policy, opens the host's native login dialog. Concurrent failures share
  a single login and the failed turn settles without waiting or automatically
  rerunning it. Historical session errors do not open dialogs. Standalone login
  remains browser-owned (including the mandatory Desktop sign-in).
- Node-side persistence: the last known session is written to `~/.dsh/auth/session.json`
  on every `setCredentials`, so standalone auth survives a process restart (previously
  the in-memory cache was empty until the next browser login).
- **Huaqiu AI gateway, out of the box (standalone).** After a browser login the node
  half mirrors the EDA token into `HUAQIU_API_KEY` through the in-memory credential
  channel (`src/standaloneCredentials.ts`), and seeds the `llm-pi-ai` provider `huaqiu`
  (OpenAI-compatible, `workbench-auto-model`, 1M/256k, text+image) plus
  `agent-default-model` into the settings document (`src/provider.ts`). Endpoints come
  from the same `HQ_AI_ENV` selector HQ Edge uses — `prod` has account origin
  `www.eda.cn` with the explicit inference gateway `https://ai.eda.cn/api/ai/v1`,
  `test` is `fdatasheets.com` with `http://www.fdatasheets.com/user-rest/ai/v1` —
  overridable per endpoint with `HQ_AI_GATEWAY_URL` /
  `HQ_AI_SUBSCRIPTION_BALANCES_URL` / `HQ_AI_SUBSCRIPTION_ORIGIN` /
  `HQ_AI_PROFILE_URL`. The gateway base URL is independent of the account origin and
  ends at `/v1` (the adapter appends `/chat/completions`). The SAME selector also drives
  the subscription-balance endpoint, the subscription origin the browser uses for
  GEN/ERC and the「Go to profile」URL (`GET /api/v1/huaqiu/auth/config` reports all
  three), so a `test` build never mixes a test gateway with a prod quota page.
- **Gateway URL normalization and migration (both modes).** Gateway values are trimmed
  and trailing slashes are stripped; only an exact match for the retired production URL
  `https://www.eda.cn/user-rest/ai/v1` is mapped to `https://ai.eda.cn/api/ai/v1`.
  Arbitrary explicit gateways (TEST, self-hosted proxies) are preserved. Standalone
  treats the new PROD, TEST and legacy PROD URLs as managed: an existing managed
  provider's `baseURL` is re-pointed to the resolved gateway with a sparse update,
  while custom provider URLs and explicit default-model choices are never overwritten.
  In HQ Edge host mode the plugin is **migration-only**: it inspects the effective
  `providers.huaqiu.baseURL` and, only when the provider exists and is exactly the
  retired PROD URL, makes a revision-guarded sparse `baseURL` update to the concrete
  gateway from the overlay / explicit `HQ_AI_GATEWAY_URL` (or the new PROD gateway when
  an old HQ Edge overlay supplies neither). It never seeds a provider or default model
  in host mode and leaves TEST or custom host providers untouched. This reconciles the
  persisted settings on every activation, so an old HQ Edge executable that rewrites
  the legacy URL on each boot is repaired again without restarting Harness; the next
  inference request reads the updated provider profile.
- Phase 0A POC. The chosen browser→host channel is a `webServer` route
  (`apiProxy`'s dispatch table is closed — see `docs/tasks/phase0-implementation-spec.md` §7).
- Status: host mode + persistence + standalone gateway provisioning + gateway URL migration implemented
  (spec `docs/tasks/dsh-auth-artifact.md`).
