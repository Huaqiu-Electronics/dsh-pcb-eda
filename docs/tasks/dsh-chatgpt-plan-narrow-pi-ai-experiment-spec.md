# Code specification: ChatGPT plan integration via the narrow pi-ai upgrade

**Experiment, not a release change** | 2026-12-30 | Target: Huaqiu DSH 0.2.2-rc.1

## 1. Objective and decision

Enable a user of the local Hardware Engineering Workbench to explicitly select their own eligible ChatGPT plan as an inference billing path. Reuse the existing DSH agent loop, tool execution, sessions, model selection, and pi-ai Responses adapter. Prove the path with real multi-tool agent turns before considering a product rollout.

**Use the official Sign in with ChatGPT (SIWC) direct OAuth + Responses API flow.** Start by pinning pi-ai 1.4.0, carrying forward our existing patch. Do not merge latest upstream DSH, upgrade Node, rewrite the agent loop, or use the Codex backend/private ChatGPT endpoints. A sign-in UI alone is not the proof of success. The original Claude spike is useful evidence about the wire-format change; its proposed reuse of the ordinary OpenAI credential slot is not safe.

The first public release stays on its existing main/master line. This experiment has its own source branches, build artifacts, and DSH home. No release, tag, npm publication, auto-update, production deployment, or merge into the release line is part of this task.

## 2. Repositories and branch isolation

Verified remote starting points (2026-12-30):

| Repository | Starting branch | Verified SHA | Experiment branch |
|---|---|---|---|
| [deepseek-harness](https://github.com/Huaqiu-Electronics/deepseek-harness/tree/d1408b315e705025a219aea8339bac87d9a3427c) | master | `d1408b315e705025a219aea8339bac87d9a3427c` | `exp/chatgpt-plan-pi-ai` |
| [dsh-pcb-eda](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/tree/02b53f510dc1e758836bddc5235089fe2f2d0c0c) | main | `02b53f510dc1e758836bddc5235089fe2f2d0c0c` | `exp/chatgpt-plan-pi-ai` |

Fork's edge-headless is separately based at `b12c9acba8be747f77246444a7180ae25d3c936b`. **Leave it and hq-edge untouched** for this first local Desktop experiment. Support for Edge/headless is a separate follow-up after eligibility and local UX are established; in particular, no remote hosted sign-in relay.

Local agent: run from the existing checkouts, verify origin, inspect status, and preserve all local user edits. Prefer sibling Git worktrees so colleagues can keep fixing launch bugs.

~~~sh
# In the deepseek-harness checkout
git remote -v
git status --short
git fetch origin master
mkdir -p ../siwc-experiment
git worktree add -b exp/chatgpt-plan-pi-ai ../siwc-experiment/deepseek-harness origin/master

# In the dsh-pcb-eda checkout
git remote -v
git status --short
git fetch origin main
git worktree add -b exp/chatgpt-plan-pi-ai ../siwc-experiment/dsh-pcb-eda origin/main
~~~

If the remote advanced, use the latest appropriate release-line head after confirming it is still 0.2.2-rc.1; record both exact starting commits. If an experiment branch already exists, inspect and reuse rather than overwrite. Record commits as separate logically reviewable changes: dependency bump; authenticated route; UI integration; test evidence. Local commits are expected; pushing experiment branches requires the user's normal repository workflow. Do not cherry-pick unfinished work into main/master.

**Dev isolation:** use an absolute dedicated `DSH_HOME` (e.g. ~/.dsh-workbench-siwc) and unused web port, e.g. 3082 (override if occupied; never kill another process). Existing Workbench and Edge defaults are 3080/3081 and distinct homes. The dev launcher in dsh-pcb-eda can modify the Harness installation anchor; use the experiment Harness checkout only. The current `scripts/utils/dev-web.mjs` resolves HARNESS_DIR as the sibling directory named deepseek-harness; the worktrees above preserve that layout in a separate parent. If local paths differ, add a dev-only explicit Harness-path override on the experiment branch and assert the resolved directory is the experimental checkout before touching its install anchor. Keep any optional ECAD viewer links local to the experiment. Link local built packages into the experimental composition, not global npm. Keep the experiment profile/session/settings/credentials separate even during packaged Desktop testing. Never import the live release profile wholesale.

## 3. Scope and user behavior

* Desktop-first, local execution; use local DSH Web for fast development and packaged Windows Desktop for acceptance (macOS smoke if available).
* Feature off unless this experiment is enabled explicitly. No behavior changes for a user who has never selected ChatGPT.
* Settings → ChatGPT exposes **Continue with ChatGPT**, the active account, saved account selection/add account, grant state, sign out, and Manage usage (official ChatGPT usage settings). Use the approved sign-in branding. First successful plan permission: show a one-time explanation.
* Add a separate model provider/route labeled **ChatGPT plan**. The current Huaqiu auto-model, Huaqiu login, ordinary OpenAI API key, BYOK providers, quota/reset-card UI, billing/account endpoints, and default model remain independent. Signing in does not select a model or replace a key automatically. Selecting a model on this route is the affirmative billing choice; show the active billing path near the composer. A user can switch back explicitly.
* Desktop product login remains unchanged. ChatGPT sign-in does not substitute for Huaqiu login or grant access to Huaqiu tools/services.
* A selected ChatGPT route must stop with actionable status when no active eligible authorized account/model exists, never fall back silently to a billable API key or Huaqiu gateway. Preserve the existing session on failure. A failed registration must not replace an already working account.
* Do not promise unlimited/free inference; eligibility, plan/app/workspace limits and availability are determined by OpenAI. Link to actual usage rather than calculating a reset date. No changes to procurement, DFM, KiCad, or toolchain features.

**Eligibility gate:** The official self-service flow targets open-source, locally run apps. Check current [SIWC overview](https://developers.openai.com/siwc/token-sharing-open-source), [supported countries/territories](https://help.openai.com/en/articles/7947663-chatgpt-and-openai-api-supported-countries-and-territories), plan eligibility and product terms before a live test or rollout. Paid or remotely hosted offering requires the stated interest-form path. China mainland and Hong Kong are not on the current supported list. Do not attempt location workarounds, use a proxy to circumvent restrictions, reuse someone else's grant, or work around account/plan limits. If there is no eligible local tester, complete mock tests and mark live validation blocked. Do not imply that the China-facing public product can offer this feature just because local development works.

## 4. Source trace and implementation boundaries

### Harness 0.2.2-rc.1 (transport, authorization, credentials and routing)

Current source under `packages/llm/llm-pi-ai/src/`:

| File/seam | Current behavior | Experiment change |
|---|---|---|
| [login.ts](https://github.com/Huaqiu-Electronics/deepseek-harness/blob/d1408b315e705025a219aea8339bac87d9a3427c/packages/llm/llm-pi-ai/src/login.ts) | Blocks catalog openai OAuth deliberately (`UNSERVED_OAUTH`); generic registration uses `ctx.authorization` | Keep generic openai auth unchanged; introduce distinct SIWC flow |
| [auth.ts](https://github.com/Huaqiu-Electronics/deepseek-harness/blob/d1408b315e705025a219aea8339bac87d9a3427c/packages/llm/llm-pi-ai/src/auth.ts) | `credentialStoreFrom` maps pi provider ID to `llm-pi-ai/<provider>`, opaque grant or API key; serialized modifyRecord | Use independent SIWC scoped records, never the ordinary openai record |
| [index.ts](https://github.com/Huaqiu-Electronics/deepseek-harness/blob/d1408b315e705025a219aea8339bac87d9a3427c/packages/llm/llm-pi-ai/src/index.ts) | Registers adapter/directory; resolves apiKeyEnv; header hook; live config | Own special route's registration, catalog, credential resolution |
| [adapter.ts](https://github.com/Huaqiu-Electronics/deepseek-harness/blob/d1408b315e705025a219aea8339bac87d9a3427c/packages/llm/llm-pi-ai/src/adapter.ts) | Resolves profile/model, creates pi context, streams through `Models.streamSimple` and converts events | Reuse existing adapter/context/streaming; isolate SIWC request and preserve logical route |
| `config.ts`, `provider.ts`, `catalog.ts`, `models.ts` | Arbitrary routes/endpoints; catalog defaults and configurable headers | SIWC route uses adapter-owned fixed transport/auth and account-specific model descriptors; reject arbitrary endpoint/auth overrides |

The ordinary `openai` route can have a user-defined base URL and shares one credential slot with API-key auth. Therefore **do not just remove openai from UNSERVED_OAUTH or store an OAuth token in llm-pi-ai/openai**. Generic custom providers also do not automatically inherit authentication/compatibility for canonical OpenAI. The security and correctness boundaries belong in the Harness, not a frontend plugin.

### dsh-pcb-eda (presentation)

Create an independent opt-in plugin, suggested identifier `@huaqiu/dsh-chatgpt-plan`, modeled on the existing [dsh-huaqiu-about settings slot](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/tree/02b53f510dc1e758836bddc5235089fe2f2d0c0c/packages/dsh-huaqiu-about) and `dsh-auth` same-origin host routes. Follow the existing package exports, tsdown node/client output, Cordis injection, client slots, locale pattern, and plugin tests. Do not add authentication implementation or a second pi-ai dependency to the browser/client. Consume a typed narrow host capability exposed by the experiment Harness.

Start with plugin mounted separately in the experiment profile. If a local workbench bundle composition is easier, modify the experiment branch's hardware-engineering dependency, cordis.patch.yml and typed membership ledger together, plus lock and dev launcher links. Keep public enablement off. No npm publishing or change to release pin `0.9.7`; use local links or packed private scratch artifacts and verify the running process resolves the experiment adapter and UI.

## 5. Phase A — narrow pi-ai dependency spike (first commit)

1. Pin `@earendil-works/pi-ai` to exactly **1.4.0** in `packages/llm/llm-pi-ai/package.json` and `packages/experimental/subagent-oar/package.json`. Search workspace for other pins and decide explicitly; avoid broad upgrades.
2. Regenerate `patches/@earendil-works__pi-ai@1.3.0.patch` for 1.4.0. Apply original patch to a clean 1.4 tarball with pnpm patch workflow, preserve every behavioral fork hunk (or document upstream equivalent with evidence). The earlier review found `git apply --check` succeeded; the local agent must reproduce and check resulting behavior. Review `pnpm-workspace.yaml` patchedDependencies and release-age exceptions for exact pi-ai/pi-telemetry versions needed by the new lock. Do not disable minimum-release-age protection globally or change unrelated packages. Regenerate pnpm-lock.yaml and verify frozen install. Keep Node/pnpm versions matching the fork (root currently Node >=24.9.0; pnpm 11.28.5).
3. Capture baseline adapter and subagent tests on 1.3, then rerun after bump. The Claude spike reported 447/449 passing and two expected differences (tool format and a removed Codex catalog model); independently confirm. Only update those expectations when the new behavior is verified. Check Huaqiu chat/completions, Anthropic, ordinary OpenAI Responses+API key, custom gateways, retries, images and tool-update regression. No blanket snapshot rewrite.
4. Prove with a fake bearer on the real adapter path and an intercepted HTTPS transport that 1.4 handles the required tool declaration form. **Do not assume pi-ai version number alone makes it compliant.** Capture initial tools, later additions, removals, multi-turn full history, parallel tool calls and results. Verify the protocol rules in section 8. No live API or real credentials required for this phase.
5. If 1.4 needs a small compatibility or OAuth fix, use a targeted patch on the experiment branch; explain the exact missing capability. Avoid a jump to latest pi-ai/full upstream solely to clear one test. If the necessary change becomes broad, stop and report the narrower alternative with evidence.

Exit: frozen lock install, typecheck and adapter tests pass, request captures confirm valid SIWC shape, no unrelated regressions. Do not proceed by weakening tests.

## 6. Phase B — dedicated host-owned sign-in and account records

Use existing library OAuth helpers where they satisfy the current official contract. The earlier 1.4 inspection found its helper alone did not establish complete ID-token validation, returning registration reuse, or dynamic callback-port handling. Implement only the missing pieces, preferably a narrow SIWC helper in the Harness adapter. Do not ship raw unvalidated pi-ai OAuth payloads as trusted identity.

### Authentication contract

* Persist one opaque stable host identity per experimental profile/installation before first login (UUIDv4 URI `urn:uuid:...` is supported). Retain through restart/sign-out; distinct local installations have distinct host IDs.
* Start a loopback-only listener on 127.0.0.1, using an available port, fixed callback path /auth/callback. If 1455 is taken (e.g. Codex CLI), use another available port; no kill or takeover. Open the system browser, not an embedded Huaqiu iframe. Generate state, nonce and S256 PKCE for each attempt, timeout/cancel and dispose listener. Safely handle concurrent clicks with one pending attempt per profile. Optional pasted **full callback URL** only into the matching local attempt, with identical state/URI validation; never ask user for tokens or cookies.
* New registration uses `dynamic_agent_client`, actual product name (stable across installs), stable host ID. Reauthorization uses that account's issued client ID and retained hints where appropriate. Use documented endpoint `https://auth.openai.com/api/accounts/authorize` and form exchange `https://auth.openai.com/api/accounts/oauth/token`; resource `https://api.openai.com/v1`, required identity, refresh and direct inference scopes per official spec. Do not use a client secret or another application's client ID. Bind callback code to pending state, validate expected client ID (new requires issued ID, returning may omit it), use exact redirect URI and verifier; reject replay/mismatch. No active account change until validation succeeds.
* Validate signed ID token against official OIDC discovery/JWKS using an established validator (issuer, audience = issued client ID, expiry, nonce and verified subject). Verify returning subject/issuer matches saved registration. Token-response scopes are authoritative; identity alone is insufficient. Identity-only result may be shown as signed in, plan use disabled; offer explicit consent again according to the official recovery guidance.
* No login through remote browser or public HTTP service. No bypass of country, workspace, or account controls.

See [registration](https://developers.openai.com/siwc/token-sharing-open-source/sign-in) and [accounts/session lifecycle](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions) for canonical parameters and current consent behavior.

### Credential storage and lifecycle

Use existing `ctx.credentials` protected local record facility if its OS permissions and semantics meet requirements; inspect Windows ACL and Unix file mode, locking and backups. If needed, target the smallest compliant protected-store improvement. Do not serialize secrets into settings/YAML, model profiles, logs, analytics, request diagnostics, browser localStorage, test artifacts or tool-visible/project state.

Proposed logical record (choose final scoped key grammar compatible with dsh-credentials):

~~~ts
type ChatGPTRegistration = {
  schemaVersion: 1
  id: string          // opaque stable local registration key
  label: string       // distinguishes registrations, even same email
  issuer: string
  subject: string     // verified identity
  email?: string
  issuedClientId: string // identifies associated account/workspace registration
  grantedScopes: string[]
  tokens?: {
    accessToken: string
    refreshToken: string
    idToken: string
    expiresAt: number
  }
}
~~~

Separate host ID and selected registration ID; keep each registration's tokens independently protected. `llm-pi-ai/openai` and ambient API keys remain unchanged. Do not rely on email to identify a workspace. Account switch fetches a new catalog for the chosen registration and does not destructively modify another record. Keep pending OAuth and active account in separate state until validated.

Serialize refresh operations per registration via existing modifyRecord lock across processes, replacing rotated refresh tokens atomically. Refresh against the documented token endpoint using issued client ID and resource; do not escalate scopes silently. A missing or terminally invalid grant stops requests and asks for reauthorization; transient network errors retain credentials. Sign out stops new calls, cancels/drains selected-account in-flight requests, revokes the renewable token using the discovered official revocation endpoint (bounded retry), clears local access/refresh/ID tokens and retains non-secret registration mapping/host ID. If revocation was unconfirmed, state that and link to ChatGPT settings disconnect. Switching account or sign-out invalidates its active model catalog and any stale asynchronous results. No access token in browser-facing APIs.

## 7. Dedicated model route and egress invariants

Recommended logical DSH provider ID: `openai-chatgpt-plan`. Implement a narrowly special-cased, opt-in route in `dsh-llm-pi-ai` (or an internal delegated adapter class under the same package). Do not create another SDK stack. This route is separate from `openai`, `openai-codex`, and `workbench-auto-model`.

At the DSH boundary the model identity remains `openai-chatgpt-plan/<slug>`, including session history, billing status, errors and model selectors. At the pi-ai boundary, reuse canonical OpenAI Responses implementation with internal provider identity `openai` in a **separate collection/request path**; do not add/replace the ordinary OpenAI provider in the shared collection. Why: 1.4's plan request compatibility depends on canonical model/provider/endpoint/auth details. An arbitrary DSH route alias may break detection. Alternatively patch a narrow explicit plan-mode flag through pi-ai if the isolated collection cannot express this without weakening identity or auth. Never classify auth by string prefix as the sole security check. Record decision in experiment report.

For that route:

* The dedicated server-side credential resolver returns only a validated selected account's OAuth access token. No env/API-key fallback even if OPENAI_API_KEY or Huaqiu credentials exist. Resolve model and account consistently per call, so a concurrent account switch cannot use the prior model with a later account's token.
* Fixed `https://api.openai.com/v1` and protocol openai-responses; inference only via `POST /v1/responses`, catalog only via `GET /v1/models`. Reject noncanonical endpoint overrides (also model-level overrides), custom auth headers and unauthorized redirects; check final outbound request at transport. Official auth endpoints only for OAuth, token refresh, OIDC/JWKS/revocation. No custom/Huaqiu gateway, proxy relay, third-party header hooks, SDK telemetry or arbitrary browser traffic carrying OAuth credentials. Preserve TLS validation. Inspect `llm-pi-ai/request-headers` and launch environment mechanisms to ensure generic egress hooks cannot leak/replace the token on this route.
* Never put secrets into request logs or tool context. Explicitly test a malicious custom baseURL, redirect, Authorization override, colliding route ID and missing credentials.
* Standard API-key routes and Huaqiu routing retain existing behavior. The dedicated route must not run under a gateway or change Huaqiu gateway resilience/reset/balance semantics. No automatic charge-bearing fallback after a limit or unsupported capability.

### Model discovery

Use the selected account's OAuth bearer to load `https://api.openai.com/v1/models`. Read the plan-specific `models` collection; show only entries with visibility `list`, preserving server order, use display_name for label and slug for request. Do not assume ordinary OpenAI API catalog shape. Cache only non-secret model metadata by local registration; invalidate on sign-out/switch, refresh on login and model picker refresh. If discovery fails, give an actionable error; do not display a fabricated list or silently use API-key discovery. If a model has unknown pi-ai metadata, create a route-owned descriptor using documented model capabilities and conservative text-only behavior; do not guess support for images/reasoning/capacity. If necessary make the first test use a documented, account-listed model with verified capability metadata while showing unavailable models clearly. Live experiment must be able to choose an account-authorized model, even if pi-ai's static list is stale.

## 8. Responses compatibility and errors

Preserve the existing DSH session/context/tool execution and streaming adapters. Validate final serialized payload, not just model metadata or intermediate context.

| Contract | Expected for plan route only |
|---|---|
| HTTP body | `store: false`, `stream: true`; full needed history in input each call; no HTTP previous_response_id |
| Developer prompt | instructions or developer role; no system-role message input items |
| Tools | namespace or `additional_tools` input items; prefer pi-ai 1.4's additional_tools support, including initial tools and later changes; no flat top-level function/custom tools |
| Local tools | ordinary schema-validated function calls/results handled in DSH; existing tool permissions and approval gates unchanged |
| Unsupported capabilities | omit unsupported request keys, e.g. temperature, max_output_tokens, conversation, background, truncation, top_p, metadata; disable hosted tool_search, file search, image generation, code interpreter, native computer use, hosted MCP; do not emit unsupported service-tier flags |
| History | correct call IDs, arguments, tool results, cancellation, prompt/tool updates and replay on session resume; test two calls in one turn plus next turn |
| Streaming | only completion event confirms completed inference; error/failed/incomplete/missing-completion or disconnect = failed/interrupted; preserve user/session history; no duplicate side effects |

Source: [Models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference), [preview constraints](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations). Use a plan-route-specific normalization if 1.4 emits unsupported options, but avoid changing other providers. Do not use undocumented endpoints, token extraction from ChatGPT Web, or `openai-codex` as a workaround. Disable unsupported UI controls only for the plan route. Local MCP/DSH tools can still be exposed as normal function tools where permitted; this is not hosted Responses MCP.

Map errors to existing DSH agent failure/CTA surfaces with provider-specific messages. Preserve sanitized status, machine error code/param and request ID. A direct admission error may have a nonstandard detail envelope; do not infer a stable code from its text. In particular:

* Eligibility/policy 403: explain unavailability and stop.
* Missing/denied scope: require explicit plan enablement, not OAuth retry loop.
* Terminal auth/refresh 401 or revoked grant: require reauth; bounded refresh for genuinely expired access. Never replay a partially executed tool turn automatically.
* Plan rate/usage limit: pause new plan requests, Manage usage; no automatic Huaqiu quota reset or purchase, no actual reset-time prediction.
* 400 unsupported capability: correct payload or disclose unsupported task; do not retry unchanged.
* 503/network: retain credentials, bounded backoff before stream starts, existing safe user-directed retry afterward. No provider-wide behavior changes.

See [official errors/recovery](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery). The Harness should distinguish plan limit errors from Huaqiu capacity or account balance errors.

## 9. Presentation contract (Phase C)

Use the existing settings.section/section.icon slots and client locale pattern. Recommended host capability methods: getStatus, startSignIn(selectedRegistration?), cancelSignIn(attemptId), selectAccount(id), refreshModels, signOut(id). For browser rendering use authorized same-origin host API or existing DSH authorization flow if practical; verify local origin/session/origin checks, CSRF protection on state mutations and no broad CORS. Sensitive OAuth URL/nonce/hints stay host-side where practical; browser only sees safe identity labels/status, not credentials. Start sign-in opens system browser, cancel is idempotent, no password or token input. UI detects missing/disabled host capability on unmodified Harness and hides feature or reports incompatibility rather than crashing or introducing a fallback.

State: disabled → signed out → connecting → connected (plan enabled / plan not granted) → reauth needed / limit / temporary unavailable. Pending signin is separate from prior connected account. Show active account and selected route, usage link. Sign-out/switch refreshes model availability and handles a saved session selecting a now-unavailable model explicitly; do not auto-select another billing route. Keep Huaqiu's mandatory desktop login, account/profile/subscription balance and reset UI exactly as before. Do not populate Huaqiu usage counters from ChatGPT response usage. Follow [SIWC UI guidance](https://developers.openai.com/siwc/ui-ux-guidelines).

## 10. Acceptance tests and execution order

First run automated tests with synthetic tokens and intercepted/mocked network; never commit actual account credentials or full OAuth URLs. All captures redact authorization headers, codes, hints, tokens and personal data. Use existing adapter integration tests as the entry point, not a new ad hoc curl client that bypasses DSH.

| Gate | Required evidence |
|---|---|
| A1 Dependency | Frozen install, 1.4.0 only for intended pi-ai consumers, patch verified, targeted adapter/subagent typecheck and regression tests pass |
| A2 Wire matrix | Actual adapter request captures for initial tools, additions/removal, parallel/multi-turn results, developer instructions, no prohibited options, full history, proper terminal event handling |
| B1 OAuth | First login, prior issued-client reuse, state/nonce/audience/issuer/signature/expiry checks, missing scope, callback mismatches, cancellation, occupied 1455, no token from failed flow stored |
| B2 Account | Two registrations (can mock same email), persistent host ID, switch/restart/reauth, rotating refresh concurrent, sign-out+revoke, transient vs terminal failure; no cleartext leakage |
| B3 Egress | Attempt endpoint/header override, redirect, env fallback and stale account race; **zero OAuth-bearing requests** to a non-allowlisted destination; ordinary key preserved and works |
| B4 Catalog + limits | Correct GET/model visibility/order/slug, cache invalidation and failed discovery, 401/403/429/503/unsupported handling and incomplete stream; no automatic billing fallback |
| C1 Workbench dev | Settings plugin from actual experiment build, Huaqiu login coexistence, sign-in/model select, user-visible billing indicator, sign-out/disabled state; current sessions retained and default model unaffected |
| C2 Packaged Desktop | Local unsigned Windows package from experiment worktree, dedicated profile, restart, test model selector/account; optional macOS, verify no public installer or updater artifacts modified |
| C3 Live eligible account | User/operator initiates auth with consent in supported region. Actual account-specific model list, one streamed text turn, one real multi-tool DSH turn (e.g. inspect a sample KiCad project and read a local file, no production orders or writes), follow-up turn/resume, refresh, sign-out; show sanitized successful completion/request IDs |

Example commands, run in the matching experimental checkout after checking repo AGENTS.md and current scripts:

~~~sh
# Harness
pnpm install --frozen-lockfile
pnpm exec vitest run packages/llm/llm-pi-ai
pnpm exec vitest run packages/experimental/subagent-oar
pnpm run typecheck

# Plugins
pnpm install --frozen-lockfile
pnpm --filter @huaqiu/dsh-chatgpt-plan typecheck
pnpm --filter @huaqiu/dsh-chatgpt-plan test
pnpm --filter @huaqiu/dsh-chatgpt-plan build
~~~

Regenerate lock after intended manifest changes before frozen verification. Use existing test/build scripts and native prerequisites if commands need setup; do not claim unrelated existing failures are new regressions without baseline comparison. Run the experiment's local Workbench dev launcher and actual Desktop artifact as separate gates. For real network test, use the operator's eligible account only after explicit sign-in; if unavailable, don't fake a success. Mock 429/503/expired-refresh instead of intentionally exhausting subscription quota. No commercial PCB data, no real supply-chain order, no production credentials in the test project.

**Regression sweep**: ordinary OpenAI API key remains present and usable after SIWC login/signout; Huaqiu auth, old/new AI base URLs, balance/reset and default route intact; at least Huaqiu gateway and existing non-OpenAI provider adapter tests pass. Community plugin updates/normal Desktop startup independent of the experiment. Actual launch remains protected by unchanged master/main.

## 11. Handoff and exit decision

Deliver two local branch commit histories, exact base and final SHAs, diff summary, lock/patch details, commands and pass/fail counts, sanitized wire fixture examples (first turn & tools), account-grant behavior, live test evidence or explicit blocker, packaging result and unresolved risks. Record how to launch the local pair of branches and remove only the test home/artifacts; never delete production profile. Recommend whether to proceed, revise, or stop.

**Go for further internal experimentation:** all mock security, route and regression tests pass. **Go for a future public feature proposal:** live eligible multi-tool turns and packaged Desktop tests pass, authorization/eligibility and intended distribution are confirmed, and the product decision covers supported regions. Neither implies default enablement or approval to merge. Until then, the first public release remains unchanged.

Time-box the dependency/wire spike first (roughly half a day), then dedicated auth/route (1–2 engineering days as an estimate, not a promise), then UI and end-to-end verification. Do not spend days polishing settings before proving a complete streamed tool turn with the new transport. If pi-ai 1.4 cannot satisfy live protocol with a small maintainable patch, stop for a design review instead of broadening to upstream migration.

## References and provenance

* Prior internal Claude draft: “ChatGPT plan integration for the dsh workbench.md” (2026-12-30); 1.4 was evaluated on scratch with fake credentials, no live OpenAI request. The current specification supersedes that draft's account storage and no-adapter-change assumptions.
* Fork source snapshots in sections 2 and 4 checked 2026-12-30; exact patch/lock paths, auth/adapter logic, plugin settings and launcher behavior verified. Local coding agent should recheck when starting.
* [OpenAI SIWC overview](https://developers.openai.com/siwc/token-sharing-open-source), [sign-in contract](https://developers.openai.com/siwc/token-sharing-open-source/sign-in), [account/refresh lifecycle](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions), [model enumeration and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference), [preview constraints](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations), [errors](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery), [UI guidelines](https://developers.openai.com/siwc/ui-ux-guidelines). These are the protocol authority; follow any updates before real account testing.
* [pi subscription documentation](https://docs.earendil.com/pi/latest/subscriptions#chatgpt-plan): useful implementation reference, not permission to use a different provider or bypass official flow.

**Task scope:** produce and pass an experimental implementation on the two isolated branches; no production change, and no full upstream sync.

