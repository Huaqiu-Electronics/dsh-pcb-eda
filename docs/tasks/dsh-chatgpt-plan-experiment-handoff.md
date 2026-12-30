# ChatGPT plan narrow pi-ai experiment — handoff report

**Date:** 2026-12-30 · **Status:** mock-verified, live and packaged-Desktop gates blocked
**Branches:** `exp/chatgpt-plan-pi-ai` in both repositories · no push, merge, tag, npm publish, or release change

## 1. Branch commits

| Repository | Base | Final | Commits on top of base |
|---|---|---|---|
| `deepseek-harness` (worktree `siwc-experiment/deepseek-harness`) | `8d18f8c569` (`master`) | `272658ea79` | `c565bca707` chore(llm-pi-ai): pin pi-ai 1.4.0 and port fork patch · `6085eb7c4f` test(llm-pi-ai): prove 1.4 Responses plan wire with fake bearer · `272658ea79` feat(llm-pi-ai): add host-owned ChatGPT plan route |
| `dsh-pcb-eda` (worktree `siwc-experiment/dsh-pcb-eda`) | `fcbc1d6fc39656e0cfbc4443b635e926f1ab2052` (`origin/main`; remote had advanced past the spec's `02b53f51…`) | `ebcc23e6` + this report's docs commit | `ebcc23e6` feat(chatgpt-plan): add opt-in ChatGPT plan settings and billing indicator · docs commit for this report |

All local commits use the experiment identity `DSH Experiment <experiment@local>`. The release pin `0.9.7` and the public plugin catalog are unchanged; the new plugin is classified internal-only.

## 2. Diff summary

### Harness (`8d18f8c569..272658ea79`, 26 files, +7695 / −55)

- Dependency pin: `@earendil-works/pi-ai` exactly `1.4.0` in `packages/llm/llm-pi-ai/package.json` and `packages/experimental/subagent-oar/package.json`; `patches/@earendil-works__pi-ai@1.3.0.patch` renamed/regenerated to `patches/@earendil-works__pi-ai@1.4.0.patch` (24 changed lines, fork hunks preserved); `pnpm-workspace.yaml` `patchedDependencies` and `minimumReleaseAgeExclude` updated for pi-ai/pi-telemetry 1.4.0; `pnpm-lock.yaml` regenerated (+62/−17 lines).
- New host-owned plan modules under `packages/llm/llm-pi-ai/src/`: `chatgpt-plan-{adapter,catalog,errors,guard,loopback,oauth,service,shared,store}.ts`; small shared-seam extensions in `config.ts` (rejects `openai-chatgpt-plan` as a configurable profile), `stream.ts` (optional route-owned error mapper), `context.ts`/`replay.ts` (optional native replay-provider override), `index.ts` (opt-in lazy route publication + `ctx.chatgptPlan`).
- Tests: `tests/plan-doubles.ts`, `chatgpt-plan-{oauth,account,route,wiring}.spec.ts`, `plan-wire.spec.ts`, adjusted `conversation-updates.spec.ts`.

### dsh-pcb-eda (`fcbc1d6f..ebcc23e6` + docs)

- New package `packages/dsh-chatgpt-plan` (`@huaqiu/dsh-chatgpt-plan`): node half (`src/index.ts`, `routes.ts`, `capability.ts`, `types.ts`), browser half (`src/client/{index.ts,transport.ts,ChatgptPlanSection.tsx,BillingIndicator.tsx,SectionIcon.tsx,locales.ts}`), 6 test files (48 tests), README, manifest/tsdown/tsconfig/patch.
- Bundle/launcher wiring: `packages/hardware-engineering/{package.json,cordis.patch.yml,src/index.ts}` (dependency + row + ledger entry), `scripts/dev-workbench.mjs` (build list + profile plugin link), `scripts/utils/packages.mjs` (internal classification), `pnpm-lock.yaml` regenerated for the new workspace package.

## 3. Phase A — dependency and wire

- Frozen lockfile install passes in both worktrees (`pnpm install --frozen-lockfile --offline`).
- `pnpm exec tsc -b packages/llm/llm-pi-ai/tsconfig.json` exits 0.
- `pnpm exec vitest run packages/llm/llm-pi-ai` → **25 files / 532 tests passed** (includes 44 route, 22 OAuth, 11 account, 2 plugin-wiring tests).
- `pnpm exec vitest run packages/llm/llm-pi-ai packages/experimental/subagent-oar` → **26 files / 563 tests passed** (`subagent-oar`: 31).
- Wire proof: `tests/plan-wire.spec.ts` (4) and the route suite capture the actual adapter request shape. No blanket snapshot rewrites; the two Phase A expectation changes were verified against the 1.4 behavior.

## 4. Phase B — host-owned SIWC auth and dedicated route

- **Auth contract:** one stable host UUID per profile (`chatgpt-plan/host`), loopback-only `127.0.0.1/auth/callback` listener (prefers 1455, falls back to any free port), system browser open, state + nonce + S256 PKCE per attempt, one pending attempt per profile, pasted callback URL validated identically; new registrations use `dynamic_agent_client` with product name `Hardware Engineering`, reauthorization/enable-plan reuse the saved issued client id; ID token verified against official discovery/JWKS (issuer, audience = issued client id, expiry, nonce, subject); token-response scopes authoritative; identity-only result surfaces as `plan-disabled` and explicit consent retry.
- **Credential records:** separate `chatgpt-plan/*` scope (`host`, `state`, `registration-<id>`), serialized `modifyRecord` refresh, tokens never in logs/browser/API; sign-out revokes with bounded retry, clears tokens, retains non-secret mapping and reports unconfirmed revocation.
- **Dedicated route `openai-chatgpt-plan`:** provider label `ChatGPT plan`; separate pi-ai Responses path with canonical internal identity; fixed `https://api.openai.com/v1`, only `POST /v1/responses` and `GET /v1/models`; rejects profile/baseURL/auth-header/redirect/env/API-key fallback; payload guard enforces `store:false`, `stream:true`, developer role/instructions, `additional_tools`, no system input items, no unsupported keys; exactly one HTTP request per turn (`maxRetries: 0`); route is published only while a saved registration holds tokens, so a profile that never selects ChatGPT (or signs all accounts out) sees the stock provider list; `llm-pi-ai/request-headers` hooks never run for this route.
- **Catalog/limits:** plan `models` collection filtered by `visibility: list`, server order, display name label/slug request, per-registration cache, invalidation on switch/sign-out/refresh, unknown models get conservative text-only descriptors; structured mapping for 401/403/429/503/400/structured admission errors, `response.failed`, mid-stream `error`, missing terminal event, `response.incomplete` (`content_filter` → failed, `max_output_tokens` → `max-tokens`); account-switch/sign-out races abort or reject with `PLAN_ACCOUNT_CHANGED` and never mix account/model.

### Sanitized first-turn wire fixture (fake bearer, mocked transport)

Headers: `authorization: Bearer [redacted]`, `content-type: application/json`, `user-agent: deepseek-harness/0.2.2-rc.1 (+https://github.com/deepseek-ai/deepseek-harness)`, `session_id: siwc-plan-session`, `x-client-request-id: siwc-plan-session`.

```json
{
  "model": "gpt-plan-test",
  "input": [
    {
      "type": "additional_tools",
      "role": "developer",
      "tools": [
        {
          "type": "function",
          "name": "read_file",
          "description": "Read a local file.",
          "parameters": { "type": "object", "properties": { "path": { "type": "string" } }, "required": ["path"] }
        },
        {
          "type": "function",
          "name": "grep_files",
          "description": "Search project files.",
          "parameters": { "type": "object", "properties": { "pattern": { "type": "string" } }, "required": ["pattern"] }
        }
      ]
    },
    { "role": "developer", "content": "You are inspecting a sample KiCad project.\n\nInitial developer prompt." },
    { "role": "user", "content": [{ "type": "input_text", "text": "Read both files." }] }
  ],
  "stream": true,
  "prompt_cache_key": "siwc-plan-session",
  "store": false
}
```

Follow-up turns (covered in `chatgpt-plan-route.spec.ts`): the second step replays the two `function_call` items plus matching `function_call_output` items with no `previous_response_id`; a third turn adds the follow-up user message while preserving full history; later tool additions/removals are sent through `additional_tools` items and never flat `tools`.

## 5. Phase C — presentation plugin

- **Node routes** (`/api/v1/chatgpt-plan`): `GET /status`, `POST /sign-in/{start,cancel,callback}`, `POST /accounts/{select,sign-out}`, `POST /models/refresh`, `POST /explanation/ack`. Resolves `ctx.chatgptPlan` structurally per request, validates all methods, and rebuilds every response from the safe status projection (extra/secret-shaped fields dropped, unsafe URLs replaced with official `https://chatgpt.com/settings*` defaults).
- **Security:** loopback `Host` only, same-origin `Origin`/`Sec-Fetch-Site` checks, no CORS headers/preflight answer, JSON content type + `x-dsh-chatgpt-plan` CSRF header on every mutation, 16 KiB body cap, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`. Unmodified Harness → `GET /status` returns `{ ok: true, capability: 'missing' }`; the section reports incompatibility and the indicator stays hidden, with no fallback billing route.
- **UI:** `settings.section` id `huaqiu-chatgpt-plan` (nav label `ChatGPT`, order 88) + keyed spark icon; `ChatgptPlanSection` covers signed-out/loading/missing/error, pending sign-in polling with cancel (separate from the connected account), connected/plan-disabled/reauth-required/limit/signed-out states, account select/add/enable/renew/sign-out, refresh models, catalog errors, unconfirmed revocation link, **Manage usage** link, and the one-time billing explanation with acknowledgement. `conversation.input.dock` id `chatgpt-plan-billing` (order 6) renders `Billing path: ChatGPT plan · <account>` only while the session's selected provider is `openai-chatgpt-plan`, and an explicit unavailable chip for signed-out/reauth/limit/missing states; all other providers render nothing. Huaqiu login, quota UI, default model, and billing endpoints are untouched.
- **Checks:** `pnpm --filter @huaqiu/dsh-chatgpt-plan typecheck` pass; `test` **6 files / 48 tests passed**; `build` produces `lib/index.mjs`, `lib/index.d.mts`, `lib/client.js`; `pnpm --filter @huaqiu/hardware-engineering test` **20 passed**; `pnpm run test:scripts` **83 passed**; `pnpm -r typecheck` pass; `pnpm run check:publish` pass (33 publishable packages, 19 user-visible / 6 internal DSH plugins); `pnpm --filter @huaqiu/dsh-chatgpt-plan pack --dry-run` includes only intended files.

## 6. Gate status

| Gate | Result | Evidence |
|---|---|---|
| A1 Dependency | **Pass** | frozen installs, 1.4.0 pins, regenerated patch, tsc, 563 tests |
| A2 Wire matrix | **Pass (mock)** | 4 `plan-wire` + 44 route tests with captured requests; sanitized fixture above |
| B1 OAuth | **Pass (mock)** | 22 `chatgpt-plan-oauth` tests (first login, issued-client reuse, state/nonce/audience/issuer/signature/expiry, missing scope, callback mismatch, cancel, occupied 1455, failed flow stores nothing) |
| B2 Account | **Pass (mock)** | 11 `chatgpt-plan-account` tests (two registrations, persistent host id, switch/restart/reauth, concurrent rotating refresh, sign-out/revoke, transient vs terminal failure, no cleartext leakage) |
| B3 Egress | **Pass (mock)** | route suite egress guard, endpoint/header overrides, redirect, env/API-key fallback, stale-account races, request-header hook isolation, ordinary `openai` key route unchanged |
| B4 Catalog + limits | **Pass (mock)** | catalog discovery/cache/invalidation, 401/403/429/503/400/unsupported/incomplete mapping, no billing fallback, plugin-wiring publication/withdrawal tests |
| C1 Workbench dev | **Partial pass** | Live dev Workbench on `DSH_HOME=~/.dsh-workbench-siwc`, port 3082, Node v24.18.0, using experiment Harness checkout: profile links `@huaqiu/dsh-chatgpt-plan 0.9.7 <- packages/dsh-chatgpt-plan`; zero `entries did not activate` warnings; headless Chromium opened the app with **zero console/page errors**; `Settings` nav shows `ChatGPT`; section renders title/intro/**Continue with ChatGPT**/**Manage usage**; `GET /api/v1/chatgpt-plan/status` → capability `available`, `state: signed-out`; `POST /sign-in/cancel` with marker → 200, without marker → 403, foreign `Origin` → 403, bogus account select → structured `PLAN_ACCOUNT_CHANGED`; Huaqiu EDA AI login entry present; Settings → Models shows DeepSeek + 华秋 AI only (no ChatGPT plan provider while signed out). Live sign-in completion, plan model selection, billing indicator rendering and sign-out states were **not** exercised against a real account (see C3). |
| C2 Packaged Desktop | **Blocked / not run** | Requires a local unsigned Windows package from the experiment worktree; current host is macOS arm64 and no Desktop packaging pass was attempted. |
| C3 Live eligible account | **Blocked** | No eligible account/operator consent in a supported region (mainland China and Hong Kong are not on the supported list); no location/proxy workaround attempted. Real SIWC exchange, account model catalog, live multi-tool turns, refresh and sign-out remain unverified. |

## 7. Launch and removal (test artifacts only)

```sh
export PATH="/Users/admin/.nvm/versions/node/v24.18.0/bin:$PATH"   # harness requires Node >= 24.9
cd /Users/admin/code/siwc-experiment/dsh-pcb-eda
DSH_HOME="$HOME/.dsh-workbench-siwc" DSH_PORT=3082 pnpm dev:workbench --no-open
```

- The worktree layout (`siwc-experiment/{deepseek-harness,dsh-pcb-eda}`) already matches `scripts/utils/dev-web.mjs`; no Harness-path override was needed. The experimental Harness checkout's gitignored build artifacts (`lib/`, `apps/web/dist`, `.dsh-build`, native binary) were copied from the base checkout `/Users/admin/code/deepseek-harness` at `8d18f8c569` because the fresh worktree had none; host code runs from TypeScript source via `tsx`, so the branch's `llm-pi-ai` route is what executes. Run `pnpm run build:artifacts` in the experimental Harness before packaging or if client artifacts need rebuilding from this branch.
- The dev launcher points the experimental Harness install anchor (`apps/cli/node_modules/@huaqiu/hardware-engineering`) at `packages/hardware-engineering` and records the previous target in `~/.dsh-workbench-siwc/.standalone-install-anchor.json`. Restore it with `pnpm install` in the experimental Harness checkout.
- Remove only the experiment home and local artifacts: `rm -rf ~/.dsh-workbench-siwc` (and optionally rebuild/clean the gitignored artifacts in the experimental Harness checkout). Never delete `~/.dsh-workbench` or `~/.dsh-edge-headless` (production/dev defaults).

## 8. Account-grant behavior

- New sign-in requests `openid profile email offline_access resource.invoke chatgpt.tokens.use.direct`; the granted token-response scopes are stored per registration and are authoritative.
- Connected + direct scope → `connected`; identity-only/insufficient grant → `plan-disabled` (signed in, plan route refuses with `PLAN_NOT_ENABLED`; UI offers explicit **Enable ChatGPT plan** which restarts sign-in with `forceConsent` and the saved issued client id).
- Terminal refresh/grant failure → `reauth-required` with tokens retained for diagnosis until sign-out, requests stop with `PLAN_REAUTH_REQUIRED`; transient network failure retains credentials and retries boundedly.
- Usage/rate limit → selected account paused (`limit`), no automatic fallback to Huaqiu or API key, UI links to official usage; refreshing models resumes the route.
- Sign-out aborts/drains the selected account's in-flight streams, revokes the renewable token with bounded retry, clears local tokens, keeps non-secret mapping/host id, and withdraws the provider when no registration holds tokens.

## 9. Recommendation

**Go for further internal experimentation** (all mock security, route, catalog/limit, account and regression tests pass; C1 dev smoke is clean). **Do not proceed to a public feature proposal yet:** C2 packaged Desktop and C3 live eligible multi-tool turns remain unverified, and distribution/region eligibility is unresolved. Keep the feature off by default and the first public release unchanged until those gates pass and a product decision covers supported regions.
