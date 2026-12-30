# Huaqiu AI Gateway Base URL Migration

**Code specification · 2026-12-30 · HQ Edge + DSH PCB EDA**

## 1. Objective and scope

Move the production OpenAI-compatible inference gateway from
`https://www.eda.cn/user-rest/ai/v1` to `https://ai.eda.cn/api/ai/v1`.
The new gateway must be an explicit, independently configured full base URL, not a path derived from the account website origin.

Support both:

- HQ Edge's bundled DSH (edge-headless, with HQ Edge host integration), including an existing HQ Edge installation whose user updates **only the published DSH plugins**.
- Standalone DSH Desktop / Web, with no HQ Edge integration, including existing persisted profiles.

This is a gateway-only change. Keep the current authentication/token source, provider ID, model IDs, capabilities, credentials, session data, user profile, subscription API, quota-reset API and subscription/storefront behavior. Do not introduce a new gateway provider, an additional settings page, a network proxy, or a new Harness API.

### Endpoint contract

| Purpose | PROD after migration | TEST (unchanged) |
|---|---|---|
| OpenAI-compatible inference base URL | `https://ai.eda.cn/api/ai/v1` | `http://www.fdatasheets.com/user-rest/ai/v1` |
| Chat completions request | `https://ai.eda.cn/api/ai/v1/chat/completions` | Existing TEST gateway + `/chat/completions` |
| User profile | `https://www.eda.cn/account/profile` | `http://www.fdatasheets.com/account` |
| Subscription balance GET | `https://www.eda.cn/sub-api/subscriptions/balances/current` | `http://www.fdatasheets.com/sub-api/subscriptions/balances/current` |
| List pending reset grants GET | `https://www.eda.cn/user-rest/api/ai/reset/my?status=0` | `http://www.fdatasheets.com/user-rest/api/ai/reset/my?status=0` |
| Consume a reset grant POST | `https://www.eda.cn/user-rest/api/ai/reset/use` | `http://www.fdatasheets.com/user-rest/api/ai/reset/use` |
| Subscription / storefront origin | `https://gen.eda.cn` | `http://gen.fdatasheets.com` |

No new TEST gateway was supplied. Preserve it and all existing per-endpoint overrides. The inference base URL ends at `/v1`, not `/chat/completions`. The adapter appends the protocol-specific suffix.

## 2. Current behavior (verified source trace)

Source baselines: [hq-edge main 5437c0b](https://github.com/Huaqiu-Electronics/hq-edge/tree/5437c0b9b6aec305e847c0942e97173f2f157ce3), [dsh-pcb-eda main f5ced1f](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/tree/f5ced1ffe9581de93950dcba32920e8a05be1a7e). HQ Edge currently pins Harness commit [866bc2c](https://github.com/Huaqiu-Electronics/deepseek-harness/tree/866bc2c8b12004461400f330c784ebc95b1b5364) in `config/dsh.lock.yaml`. This is a source-traced design, not a claim that the new upstream gateway has passed live inference tests.

### 2.1 HQ Edge / bundled headless DSH

```text
HQ_AI_ENV + HQ_AI_GATEWAY_URL (existing layered runtime configuration)
  -> hq-edge resolveAiEndpoints()
  -> central config.aiEndpoints -> DSH config -> DshSupervisor
  -> seedHqProfilePatchDefaults(profileDir, aiEndpoints.gatewayBaseUrl)
  -> <DSH_HOME>/profiles/web/cordis.patch.yml
       llm-pi-ai.config.providers.huaqiu.baseURL
       huaqiu / auto-model, openai-completions, HUAQIU_API_KEY
  -> Harness llm-pi-ai -> pi-ai OpenAI-compatible inference request

Separate path:
  HQ Edge auth plugin overlay -> dsh-auth -> HQ Edge loopback token
  -> HUAQIU_API_KEY credential reference
  Account URLs from separate overlay fields -> dsh-auth account routes
```

| Source | Role |
|---|---|
| [apps/server/src/config/aiEndpoints.ts:40–131](https://github.com/Huaqiu-Electronics/hq-edge/blob/5437c0b9b6aec305e847c0942e97173f2f157ce3/apps/server/src/config/aiEndpoints.ts#L40-L131) | Today `AI_PRESETS.prod.baseUrl = https://www.eda.cn` and `gatewayPath = /user-rest/ai/v1`; `composePreset()` joins them. Same origin also constructs the balance/profile endpoints. |
| [loadConfig.ts:565–594, 988–993](https://github.com/Huaqiu-Electronics/hq-edge/blob/5437c0b9b6aec305e847c0942e97173f2f157ce3/apps/server/src/config/loadConfig.ts#L565-L594) | Resolves the selector and separate override keys from process env, env.local, env.development and runtime.env; stores concrete `AiEndpoints`. |
| [dsh/config.ts:223–233](https://github.com/Huaqiu-Electronics/hq-edge/blob/5437c0b9b6aec305e847c0942e97173f2f157ce3/apps/server/src/dsh/config.ts#L223-L233) | Passes central endpoints to DSH supervisor; raw-env fallback uses same resolver. |
| [dsh/supervisor.ts:629–698, 860–890](https://github.com/Huaqiu-Electronics/hq-edge/blob/5437c0b9b6aec305e847c0942e97173f2f157ce3/apps/server/src/dsh/supervisor.ts#L629-L698) | `huaqiuProviderLines()`, `repointHuaqiuGatewayBaseUrl()`, `seedHqProfilePatchDefaults()` write/maintain the active provider row. Existing behavior actively rewrites its base URL from HQ Edge's config before DSH starts. |
| [supervisor.ts:2931–2947](https://github.com/Huaqiu-Electronics/hq-edge/blob/5437c0b9b6aec305e847c0942e97173f2f157ce3/apps/server/src/dsh/supervisor.ts#L2931-L2947) | Generates auth plugin overlay config for `@huaqiu/dsh-auth` and legacy `@hqedge/dsh-auth`. **Currently passes hqEdgeBaseUrl and the three account fields, but not aiGatewayBaseUrl**, despite the plugin supporting it. |
| [supervisor.ts:925–1015](https://github.com/Huaqiu-Electronics/hq-edge/blob/5437c0b9b6aec305e847c0942e97173f2f157ce3/apps/server/src/dsh/supervisor.ts#L925-L1015) | `retemplateAiEndpointConfig()` refreshes adopted/materialized overlay account fields. `seedHqProfilePatchDefaults()` runs on user-set activation (3096), adopted user-set boot (3358), and normal boot (3469). |

### 2.2 Standalone Desktop / Web

```text
HQ_AI_ENV + HQ_AI_GATEWAY_URL (or explicit plugin aiGatewayBaseUrl)
  -> dsh-auth gateway.ts resolveAiEndpoints()
  -> host.ts resolveAiEndpointsForConfig()
  -> index.ts apply(): standalone settings-injection effect
  -> provider.ts ensureHuaqiuGatewayProvider()
  -> ctx.settings.update("llm-pi-ai", { providers: { huaqiu: ... } })
  -> active DSH profile / llm-pi-ai -> inference

Browser login / persisted session -> standalone credential bridge
  -> HUAQIU_API_KEY; huaqiu / workbench-auto-model
```

| Source | Role |
|---|---|
| [packages/dsh-auth/src/gateway.ts:30–160](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/blob/f5ced1ffe9581de93950dcba32920e8a05be1a7e/packages/dsh-auth/src/gateway.ts#L30-L160) | Duplicated PROD/TEST preset mapping; gateway currently constructed from shared baseUrl + gatewayPath. `managedGatewayBaseUrls()` derives managed values from current presets. |
| [host.ts:54, 135–189](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/blob/f5ced1ffe9581de93950dcba32920e8a05be1a7e/packages/dsh-auth/src/host.ts#L135-L189) | Already has explicit `aiGatewayBaseUrl` plugin config. Overlay > gateway env > standalone presets. Account URLs are resolved separately; in host mode missing account injection remains absent. |
| [index.ts:144–229](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/blob/f5ced1ffe9581de93950dcba32920e8a05be1a7e/packages/dsh-auth/src/index.ts#L144-L229) | Host mode only mirrors the credential. **Provider provisioning is in the standalone branch**, waiting for settings and retrying while llm-pi-ai mounts. |
| [provider.ts:93–191](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/blob/f5ced1ffe9581de93950dcba32920e8a05be1a7e/packages/dsh-auth/src/provider.ts#L93-L191) | Seeds absent provider and default model for standalone; existing managed base URL can be re-pointed without replacing the provider. Custom URLs/default choices stay untouched. |
| [hardware-engineering/cordis.patch.yml:53–57](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/blob/f5ced1ffe9581de93950dcba32920e8a05be1a7e/packages/hardware-engineering/cordis.patch.yml#L53-L57), [release-manifest/plugins-release-manifest.json:51–66](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/blob/f5ced1ffe9581de93950dcba32920e8a05be1a7e/release-manifest/plugins-release-manifest.json#L51-L66) | Same auth package is activated by the standalone bundle and available in the Edge plugin release catalog (hosts: all; requiresHqEdge: false). |

The two pitfalls are (1) changing only the preset removes the old URL from the managed set, so existing standalone providers might remain on it, and (2) replacing only HQ Edge's shipped default does not help a user on an older HQ Edge executable who updates the plugin set. Older supervisors can even write the legacy URL again on every restart.

### 2.3 Final request and account boundary

Harness's pinned [llm-pi-ai/src/index.ts:174–230](https://github.com/Huaqiu-Electronics/deepseek-harness/blob/866bc2c8b12004461400f330c784ebc95b1b5364/packages/llm/llm-pi-ai/src/index.ts#L174-L230) resolves live provider profiles and the credential reference per request. The current [Settings service:302–350](https://github.com/Huaqiu-Electronics/deepseek-harness/blob/866bc2c8b12004461400f330c784ebc95b1b5364/packages/settings/settings/src/index.ts#L302-L350) exposes the effective value and merges sparse updates into the active profile patch. Its [README](https://github.com/Huaqiu-Electronics/deepseek-harness/blob/866bc2c8b12004461400f330c784ebc95b1b5364/packages/settings/settings/README.md) notes that higher-priority home/CLI overlays can refuse a conflicting form write. No adapter or Harness source change is required for the normal Edge and Desktop composition.

In dsh-auth, [service.ts:378–388](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/blob/f5ced1ffe9581de93950dcba32920e8a05be1a7e/packages/dsh-auth/src/service.ts#L378-L388) derives `subscriptionApiBaseUrl` from the **balance URL's origin**, not the inference gateway. [routes.ts:421–511](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/blob/f5ced1ffe9581de93950dcba32920e8a05be1a7e/packages/dsh-auth/src/routes.ts#L421-L511) calls balance and reset APIs with the existing token; [reset-grants.ts:19–76](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/blob/f5ced1ffe9581de93950dcba32920e8a05be1a7e/packages/dsh-auth/src/reset-grants.ts#L19-L76) constructs reset paths. Do not alter these implementations, browser auth flows or their API contracts for this migration.

## 3. Proposed configuration

### 3.1 Independent endpoint default in both repositories

Change the preset shape in the two endpoint modules. Replace only `gatewayPath` with explicit `gatewayBaseUrl`. Retain existing account-origin `baseUrl`, subscription origin, balance path and profile path. Do not change their values or construction.

Illustrative shape (same URLs in both repositories):

```ts
const LEGACY_PROD_AI_GATEWAY_BASE_URL =
  'https://www.eda.cn/user-rest/ai/v1'
const PROD_AI_GATEWAY_BASE_URL =
  'https://ai.eda.cn/api/ai/v1'

const AI_PRESETS = {
  prod: {
    baseUrl: 'https://www.eda.cn',
    gatewayBaseUrl: PROD_AI_GATEWAY_BASE_URL,
    subscriptionOrigin: 'https://gen.eda.cn',
    subscriptionBalancesPath: '/sub-api/subscriptions/balances/current',
    profilePath: '/account/profile',
  },
  test: {
    baseUrl: 'http://www.fdatasheets.com',
    gatewayBaseUrl: 'http://www.fdatasheets.com/user-rest/ai/v1',
    subscriptionOrigin: 'http://gen.fdatasheets.com',
    subscriptionBalancesPath: '/sub-api/subscriptions/balances/current',
    profilePath: '/account',
  },
} as const
```

Reuse the **existing** explicit configuration surfaces, rather than introduce a competing environment key:

- `HQ_AI_ENV`: existing environment selection, unchanged.
- `HQ_AI_GATEWAY_URL`: full inference URL override, including existing HQ Edge layered config sources.
- `aiGatewayBaseUrl`: concrete auth plugin overlay config (already part of HuaqiuAuthConfig).
- `llm-pi-ai.providers.huaqiu.baseURL`: the actual request destination; the sole persisted provider field this migration edits.

In both resolvers, normalize just a gateway value: trim whitespace and trailing slash(es); if it is exactly the old production URL, return the new production URL. An explicitly configured legacy production gateway is migrated too, so an obsolete runtime.env does not hold upgraded Edge on the retired route. Retain arbitrary explicit gateway overrides, and existing validation and invalid-selector policies. Do not perform a host-wide replacement of www.eda.cn, introduce URL aliases for other services, or match prefixes/substring occurrences of the legacy gateway. An old URL in a different provider is not the Huaqiu provider's managed migration target.

For example:
```text
HQ_AI_ENV=prod
HQ_AI_GATEWAY_URL=https://ai.eda.cn/api/ai/v1
```

This is optional configuration, not required for new installations. TEST keeps its known endpoint unless explicitly overridden.

### 3.2 HQ Edge changes

1. In `apps/server/src/config/aiEndpoints.ts`, use the explicit gateway base URL and exact legacy normalization for the gateway field only. Continue resolving in `loadConfig.ts` and `dsh/config.ts` through the existing path. No new runtime.env parser or setting.
2. In `apps/server/src/dsh/supervisor.ts`, include `aiGatewayBaseUrl: this.aiEndpoints.gatewayBaseUrl` in the auth plugin overlay construction. Extend `retemplateAiEndpointConfig()`'s Pick and desired mapping to include this same field, for both package names and adopted user sets. Preserve the existing account fields and their existing retemplating behavior. Fresh, normal, fast-path, user-selected and adopted plugin sets must all see the same concrete gateway URL.
3. Reuse `seedHqProfilePatchDefaults()` / `repointHuaqiuGatewayBaseUrl()`. Their current Edge policy is that the supervisor owns the Huaqiu gateway destination; use the newly resolved value on fresh and existing profiles, including old production provider rows. Operator-specific Edge gateways continue to be set via HQ_AI_GATEWAY_URL. Do not replace the whole profile, other providers, model catalog, credential reference or default model selection.
4. Keep the existing provider `huaqiu / auto-model`, `openai-completions`, `HUAQIU_API_KEY`, 1M context, 256k output limit and text/image capabilities. No Edge executable change is necessary for the plugin-only compatibility path in Section 4.

### 3.3 Standalone dsh-pcb-eda changes

1. In `packages/dsh-auth/src/gateway.ts`, apply the same independently configured preset and legacy normalization, including the explicit gateway override.
2. In `host.ts`, normalize the concrete `aiGatewayBaseUrl` overlay too. Retain resolution precedence and all separate account settings. The optional host overlay must not be confused with `hqEdgeBaseUrl` (loopback authentication).
3. Extend `managedGatewayBaseUrls()` to include the legacy PROD URL explicitly as well as the new PROD and existing TEST URL. Do not drop legacy recognition when updating the default.
4. Reuse `ensureHuaqiuGatewayProvider()` for standalone: absent provider -> seed as today; existing managed URL -> update only its `baseURL` to the effective resolved target. Do not overwrite custom provider URLs or an explicit user-chosen default model. Keep `workbench-auto-model` for standalone. Do not seed an Edge model here or perform any account migration.

## 4. Required plugin-only migration (both modes)

**The auth plugin itself must be able to repair the existing persisted gateway even when the HQ Edge executable, runtime pin and materialized overlay are unchanged.** Put this in the node half of `@huaqiu/dsh-auth`, in/alongside the existing provider maintenance helpers; not in a browser component, the marketplace installer, or HQ Edge-only plugin.

### Activation behavior

- Keep the two credential modes exactly as they are: host token polling for integrated Edge; browser/session-driven credentials for standalone.
- Move the existing settings-injection lifecycle out of the standalone-only branch so it can run in either mode, branching on the actual `service.hostMode` (not Electron, a process name, or whether the runtime binary is headless). A headless development invocation without HQ Edge is still standalone.
- For standalone, use the normal seeding/managed-URL logic in Section 3.3.
- For HQ Edge host mode, perform a **migration-only** operation. Inspect `settings.describe()` for the active `llm-pi-ai` row and effective `providers.huaqiu.baseURL`. If the provider exists and is exactly legacy PROD after trim/trailing-slash normalization, make a sparse update to its destination. Never create the provider/default model in host mode; HQ Edge owns those and uses a different model ID. No action for an absent provider or any other current URL.
- Use concrete `config.aiGatewayBaseUrl` from the upgraded supervisor, or a nonblank explicitly provided `HQ_AI_GATEWAY_URL`, if present; normalize the exact legacy value. If neither exists (old HQ Edge overlay), the known legacy PROD provider URL is sufficient evidence to migrate to the new PROD URL. **Do not infer TEST from account URLs or run standalone environment seeding** in old host mode. A host provider already using TEST or a custom gateway is left alone.
- Use `ctx.settings.update('llm-pi-ai', { providers: { huaqiu: { baseURL: target } } })` (or the existing equivalent path-level mutation), not direct file rewriting or a complete provider replacement. The settings API persists it and the adapter observes it on subsequent requests. Preserve all other model entries, model IDs, config knobs and defaults.
- Preserve the existing optional settings injection and bounded row-readiness retry (40 × 500 ms). Mount it irrespective of login state. Dispose timers on unload; avoid parallel updates. Use the describe revision for a guarded sparse write where supported; on a conflict re-read and apply the same exact-match decision rather than overwriting a user's intervening edit. Do not retry indefinitely on an invalid/read-only/higher-precedence configuration.
- Verify a successful migration against the effective provider value; report a useful warning if the settings API refuses the write or the effective route remains old. Keep plugin boot/account operations usable; do not log tokens, credential values or request bodies. Successful migration must affect the next newly started inference request without rebuilding or restarting Harness. In-flight requests retain their existing snapshot. If the runtime cannot mount the updated plugin until restart, the first activation after that restart performs the migration.
- This is idempotent state reconciliation, **not a one-time migration flag**. An older HQ Edge supervisor may rewrite the legacy URL on each boot. On each plugin activation, detect and repair it again. Once both repos are upgraded, subsequent boots see the new provider URL and make no migration write.

### Behavior matrix

| Runtime / current provider | Expected action |
|---|---|
| Fresh Desktop, PROD | Seed new PROD gateway, `workbench-auto-model` using current standalone behavior. |
| Existing Desktop, legacy PROD (+ optional trailing slash) | Change only baseURL to resolved gateway (new PROD by default); preserve custom model metadata and explicit model choice. |
| Desktop TEST, existing managed TEST | Keep TEST unless the operator explicitly changes environment/gateway as supported today. |
| Desktop configured custom provider URL | Preserve it. Existing explicit env override applies to managed providers per current standalone rules. |
| Fresh or upgraded HQ Edge | Supervisor seeds/repoints to its resolved gateway; inject matching concrete gateway into auth plugin. Plugin sees nonlegacy URL, no migration write. |
| Old HQ Edge + updated auth plugin, legacy PROD | Migrate to new production URL using settings, retaining `auto-model`. Repeat after every old-supervisor restart if necessary. |
| Old HQ Edge + updated plugin, TEST or custom URL | Leave the supervisor's effective route unchanged, even if standalone defaults are PROD. |
| Host has explicit new gateway overlay while persisted provider is legacy | Use the concrete gateway contract; preserve all provider fields except baseURL. |
| HQ Edge host, no Huaqiu provider / no settings or adapter | Do not seed any provider/model; skip safely (wait for late-mounted adapter within existing bounded retry). |

## 5. Verification and acceptance

### HQ Edge focused regression tests

- `apps/server/src/config/__tests__/aiEndpoints.test.ts`: PROD default/explicit gateway, legacy env value normalized, trailing slash handled; TEST table unchanged; custom override still works. Assert each account URL is byte-for-byte unchanged for both environments; ensure environment parsing/validation unchanged.
- `apps/server/src/dsh/__tests__/supervisor.test.ts`: fresh profile with new provider URL; old PROD profile re-pointed; original model `auto-model`, metadata, other providers, default selection retained. Exercise raw-env fallback and explicit gateway override. Assert fresh/auth overlay plus adopted/user-selected/fast-path overlay contain `aiGatewayBaseUrl` matching provider; existing balance/origin/profile fields unchanged. Cover the legacy auth package alias.
- Check startup with a configured external gateway and verify a regenerated overlay will not reintroduce the old production URL. Use existing profile writer/fixture tests, no real account or credential use.

### dsh-pcb-eda focused regression tests

- `packages/dsh-auth/test/gateway.test.ts` and `host.test.ts`: new explicit PROD preset, exact legacy recognition, same TEST values; gateway env and overlay precedence; all account fields remain unchanged including missing host account injections.
- `provider.test.ts`: legacy URL in effective settings, suffix/slash normalization, new URL no-op, TEST/no-op in host mode, custom and other providers unaffected; standalone environment switch still works; host mode no default/model seeding. Test sparse update including existing model metadata/default selection with a stateful settings mock and second activation.
- `apply-mount.test.ts`: host-only migration despite absent new host overlay; credential sync unchanged; delayed settings and adapter readiness, disposal; repeat activation after simulating an old supervisor writing the old URL again. Verify missing settings no-op; rejected/stale write produces warning and no false success. If a host-mode provider is absent, no write.
- Existing route tests (`routes.test.ts` etc.) must continue to pass. Capture/mock upstream requests: balance GET, reset listing GET, reset consumption POST all remain on the account API origin, with existing headers/body. Do not consume a real user's reset grant during verification.

Recommended package checks: DSH auth typecheck, test and build; HQ Edge server targeted config/supervisor tests, typecheck/build using each repository's existing workflows. Check source and packaged runtime, not just mock expectations.

### End-to-end release acceptance

Use separate existing or temporary DSH homes, not the user's live account/profile. In a test environment with authorized controlled token and a mock/approved inference gateway, capture actual request destinations.

1. **Fresh Desktop:** default provider works after login; inference goes to new gateway, profile/balance/reset requests unchanged; model `workbench-auto-model`.
2. **Existing Desktop:** start with old persisted Huaqiu URL, upgrade plugin/bundle; inspect effective settings and send a new test turn. Ensure custom providers, chosen default, credentials and sessions survive.
3. **Old HQ Edge, plugin upgrade only:** install updated plugin through existing supported plugin-set flow; host mode remains true. Keep old executable and Harness pin. Verify profile contains legacy before update, new production after activation, and next test turn uses new URL with `auto-model`. Restart the old HQ Edge twice and repeat, proving migration is not a once-only flag.
4. **Updated HQ Edge:** fresh and existing profiles; activate/adopt user-selected set; verify overlay gateway and persisted provider match; actual new request goes out correctly.
5. **TEST and custom route cases:** no accidental production redirects for actual TEST or custom host providers. Verify configured alternate gateway override and user-authored standalone proxy are respected.
6. **API compatibility:** confirm backend accepts current token as bearer credential, existing model IDs, streaming completion/tool calls and supported multimodal request shape at the new URL. Verify account endpoint calls stay unchanged, including reset method paths and token headers. Use mocks for reset consumption; no paid or production traffic merely to exercise migration.

Success means the next inference call after successful plugin activation uses the new gateway, not just that a YAML field was changed. The new gateway's live compatibility must be validated before production rollout; no network redirect or automatic fallback to the retired endpoint is part of this spec.

## 6. Delivery / rollout

Two small, independently reviewable changes:

- **dsh-pcb-eda:** explicit defaults + shared migration capability + tests/documentation (update dsh-auth README, outdated comments and any active PROD examples). Release the auth plugin through the existing coordinated plugin catalog/bundle process for both Edge and Desktop. Keep compatibility with bundled Harness and existing Edge min-version policy; do not require newer HQ Edge for the plugin-only fix.
- **hq-edge:** explicit default and host overlay handoff + tests/documentation (update active gateway config guidance, retain historical references as history). Keep current plugin-set adoption/profile ownership and credential sync.

The plugin release may be deployed first, because it contains the compatibility migration for existing Edge installers and Desktop. Then release the Edge change so its supervisor permanently writes the new default and stops reintroducing the legacy URL. Verify the actual published plugin version is present in the Edge plugin catalog and Desktop bundle, using the normal release machinery, rather than changing the Harness pin or profile format. Neither repo requires a new database migration, user logout, session reset or device-specific home path.
