# Huaqiu DSH Desktop Agent Recovery — Implementation Report

## Audited revisions

- `deepseek-harness` (`master`): `8d18f8c569` (working tree changes uncommitted)
- `dsh-pcb-eda` (`main`): `1cb7ad92` (working tree changes uncommitted)

No publish, version bump, or pin changes were made.

## Effective defaults

Managed Huaqiu gateway provider (seeded and additively backfilled without
overwriting explicit user values or user-authored URLs):

- `retryPolicy`: `mode: normal`, `maxRetries: 5`,
  `retryableCodes: [EMPTY_RESPONSE, RATE_LIMIT, SERVER, TIMEOUT, TRANSPORT]`,
  `backoff: { initialDelayMs: 1000, maxDelayMs: 15000, jitterRatio: 0.2 }`
- `streamIdleTimeoutMs`: `300000` (semantic stream idle)
- `firstOutputTimeoutMs`: `120000` (first meaningful model output)
- Recovery elapsed budget: `120000` per logical step (injected monotonic clock;
  checked before backoff, after wait, at admission and before dispatch)
- Process-local admission: `maxConcurrent: 2`, `maxAdmissionWaitMs: 120000`
- Route circuit: `failureThreshold: 3` within `60000`, initial cooldown `30000`,
  probe failure doubles to `60000` then `120000` max, `recoveryJitterMs: 10000`
  applied once per cooldown window
- Retained server `Retry-After` eligibility cap: `24h`; larger hints are
  reported as unrepresentable and are not auto-scheduled

## Implemented behavior

### Harness (`deepseek-harness`)

- `packages/llm/llm-pi-ai`
  - Fetch-boundary transport capture preserves HTTP status, `Retry-After`
    (delta-seconds and HTTP-date at receipt), structured top-level provider
    `code`, sanitized local transport error code, and detects HTTP 200 SSE
    error envelopes without altering streaming or TLS behavior.
  - Failure classification uses captured status/code conservatively; quota
    (`insufficient_user_quota`), auth, invalid request, server, rate-limit and
    route-wide server codes stay distinct.
  - Added configurable `firstOutputTimeoutMs` (default 120s) with a
    semantic-first-output watchdog; SSE heartbeats/comments do not clear it.
    Existing semantic idle watchdog (`streamIdleTimeoutMs`, default 300s) and
    cleanup on success/error/cancel are preserved.
- `packages/llm/llm-retry`
  - Added process-local `llmAdmission` service (`src/admission.ts`) mounted at
    the actual `llm/stream` dispatch boundary; dormant unless a provider
    registers a route policy. It enforces shared concurrency, priority/FIFO
    queueing, bounded admission wait, cancellation, recovery deadline limits,
    route `Retry-After` eligibility, and the closed/open/half-open circuit with
    generation stamping, single demand-driven probe, stale-generation
    exclusion and no idle polling.
  - Retry scheduling now honors `max(local backoff, server minimum)` without
    jittering below the server minimum, enforces the 120s elapsed budget, and
    settles the turn while retaining process-local eligibility when a valid
    `Retry-After` exceeds the remaining budget.
  - Sanitized diagnostics log retry decisions, circuit transitions,
    Retry-After retention and admitted/settled outcomes without prompts,
    secrets, attachment data or URLs with credentials.
- `packages/client/ui-chat` / `ui-conversation`
  - Waiting indicator appears after ~5s while the running turn has no model
    output or running tool call, using the existing live tick (no extra timer).
  - Retry status copy now shows `AI connection interrupted. Retrying…` and
    `Next retry in {seconds}s`; terminal failures show localized service
    unavailable, cooldown-with-seconds and local connection copy; durable
    `providerRetryAfterMs` is preserved into the turn-error node.
  - Added generic user-confirmed new-turn Retry action (`RetryDraft.tsx`,
    `retry-origin.ts`): editable draft with warning and localized recovery
    instruction, deterministic versioned wrapper
    (`[DSH-RETRY v1 origin=...]`) for retry-of-retry provenance, origin
    resolution by durable turn/message identity, accessible image
    reconstruction, explicit missing-attachment omission/cancel handling,
    cooldown countdown/recheck, pending-submission dedupe, and submission via
    the normal same-session `prompt(..., 'queue')` API. Auth/quota turns keep
    their existing CTAs.
  - Added en/zh-CN copy (and English fallback in other locales) for all new
    recovery strings.

### Huaqiu plugin (`dsh-pcb-eda/packages/dsh-auth`)

- Provider entry seeds the managed recovery defaults; existing `huaqiu`
  profiles receive only missing defaults additively while preserving explicit
  `retryPolicy`, timeout values, custom settings and URLs. The same additive
  defaults maintenance runs in both standalone desktop mode and HQ Edge host
  mode (the host-mode maintenance still never seeds an absent provider/default
  model or rewrites TEST/custom URLs).
- Registers the managed `huaqiu` route admission policy (`maxConcurrent: 2`,
  bounded wait, circuit defaults) with `llmAdmission` in BOTH standalone
  desktop and HQ Edge host mode — there is no host-mode gate in the plugin.
  Endpoint resolution uses the shared `HQ_AI_ENV` table standalone and the
  injected overlay / explicit env / managed PROD target in host mode. If
  `llmAdmission` is absent, registration is skipped without affecting boot.
- The feature is developed and verified on the desktop (`master`) repositories
  first and is intended to be cherry-picked into `edge-headless`; plugin code
  contains no host-mode limitation that would need removal during that port.

## Commands and results

- `cd deepseek-harness && pnpm run typecheck`
  - PASS: 5 gates passed, 0 failed.
- `cd deepseek-harness && pnpm vitest run packages/llm/llm-retry/tests packages/llm/llm-pi-ai/tests packages/llm/llm/tests packages/client/ui-chat/tests`
  - PASS: 98 test files, 1797 tests passed.
- `cd deepseek-harness && pnpm run lint:contracts-ready`
  - No diagnostics in changed files. The full repository lint still reports
    60 pre-existing errors / 1 warning outside the changed files.
- `cd dsh-pcb-eda/packages/dsh-auth && pnpm run typecheck`
  - PASS after building the pre-existing unbuilt workspace dependency
    `@huaqiu/dsh-plugin-log` (`pnpm --filter @huaqiu/dsh-plugin-log build`,
    ignored `lib/` output only).
- `cd dsh-pcb-eda/packages/dsh-auth && pnpm vitest run`
  - PASS: 20 files passed, 1 skipped; 364 tests passed, 1 skipped
    (includes host-mode additive-defaults, explicit-setting preservation and
    dual-mode admission endpoint tests).
- Workbench dev-loop smoke check:
  `cd dsh-pcb-eda && pnpm dev:workbench --no-install --no-build`
  - Server started on `http://127.0.0.1:3080` and returned HTTP 401 without a
    token (expected auth behavior). `dsh-auth` activated. Two unrelated plugins
    (`dsh-huaqiu-workbench-themes`, `dsh-plugin-market`) failed to import
    because their workspace `lib/` outputs were not built under `--no-build`;
    the server was stopped after the smoke check.
- Desktop installer and packaged desktop UI testing were skipped per the task
  instruction; verification used package tests, typecheck, lint and the normal
  workbench dev loop.

## Platform coverage

- Verified on macOS (host Node/TypeScript tests and jsdom client tests).
- Windows/Linux installer, code-signing and packaged desktop shells were not
  tested.
- Host-mode (HQ Edge / `edge-headless`) compatibility is covered by dsh-auth
  unit tests on the desktop repositories; the actual cherry-pick and live
  HQ Edge embedded verification remain follow-up work on `edge-headless`.

## Deviations and limitations

- The admission/circuit seam lives inside the existing `llm-retry` plugin and
  is exposed as the `llmAdmission` service instead of adding a new workspace
  package, minimizing bundle/manifest churn while keeping the gate at the
  `llm/stream` dispatch boundary and dormant for unmanaged providers.
- Local admission queue waiting is enforced and covered by tests, but no
  transient durable UI status node is emitted while a request is queued;
  the `Waiting for an available AI request slot…` copy exists in locale and is
  not yet surfaced during the wait. Terminal busy/budget failures use the
  service-unavailable copy.
- The Retry draft submits through `ISession.prompt(..., 'queue')` directly
  (normal prompt API) without an optimistic `beginSubmission` echo; duplicate
  confirmations are guarded in the draft.
- Original file references cannot be reconstructed from durable message refs
  through existing client APIs; they are explicitly flagged as unavailable and
  require user confirmation to retry without them or cancel. Accessible image
  attachments are reconstructed via `readAttachment` as structured image parts.
- No non-model-visible metadata exists on user messages, so retry provenance
  uses the explicit versioned `[DSH-RETRY v1 origin=...]` text wrapper.
- Subagent/auxiliary priority relies on existing `purpose` metadata
  (`undefined` = foreground, `subagent` = lower, other purposes = auxiliary);
  metadata-poor callers share the foreground FIFO class.
- Circuit failure counting is deliberately conservative: only HTTP
  502/503/504 and provider codes `service_unavailable`, `server_error` or
  `overloaded` count toward opening; 429/Retry-After, transport/timeouts,
  cancellations, local network/TLS and account/auth/quota outcomes are excluded
  from breaker counting.
- Independent connect/response-header timers were not added to pi-ai; the
  existing `timeoutMs` remains the SDK total-request timeout. The 120s
  first-output watchdog bounds a hung dispatch (including hangs before headers)
  by aborting and settling the pending read.
