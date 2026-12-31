# Huaqiu DSH Desktop — AI Service Failure Recovery
## First Public Release | Coding Agent Implementation Specification

**Revision:** 3.0 (client-only; replaces revision 2.1 for the first public release)  

> **Cross-host addendum:** The recovery feature must support both HQ Edge
> (`edge-headless`) and standalone desktop (`master`). There must be no
> host-mode limitation on the plugin side: managed recovery defaults and
> admission/circuit registration apply in both host modes. Work and test on the
> desktop (`master`) repositories first, then cherry-pick the feature into
> `edge-headless`; desktop verification does not replace that host-mode port.

**Status:** Implementation brief  
**Target:** Huaqiu DSH Desktop (Windows, macOS, Linux where currently supported)  
**Repositories:** `Huaqiu-Electronics/deepseek-harness` (desktop branch: `master`), `Huaqiu-Electronics/dsh-pcb-eda` (Huaqiu desktop plugin bundle)  
**Date:** 2026-12-31

## 1. Product objective and fixed constraints

When the existing Huaqiu AI service becomes slow, intermittently unavailable or completely unavailable, the desktop must remain usable. Recover transient inference failures automatically when the existing DSH inference lifecycle permits. Otherwise finish the failed turn, explain what happened, and let the user retry the original request in the same conversation.

The first public release uses the existing Huaqiu AI provider and its existing managed model configuration (`huaqiu/workbench-auto-model`). The gateway is a black box from the client's perspective: its deployed protocol, error payloads, authentication, quotas and capacity are not changing as part of this task.

**The desktop is the recovery boundary.** No new server-side release dependency is permitted, even if a backend change would make the client implementation simpler.

| Priority | Deliverable |
|---|---|
| P0 | Bounded same-step inference retry using existing DSH retry machinery |
| P0 | Deadline and stream/error handling audit, cancellation and reliable failed-turn settlement |
| P0 | Waiting/retrying/error status and normal same-session Retry as a user-confirmed new turn |
| P0 | Process-local admission and circuit cooldown for the managed Huaqiu route |
| P0 | Local diagnostics, deterministic fault-injection tests and packaged-desktop smoke tests |

### Explicitly excluded

- Alternative provider qualification, configuration, fallback or automatic provider/model switching. No Switch & retry action. Existing general-purpose model configuration is not redesigned or removed.
- Gateway/backend code, new error envelopes or headers, server-side retry/queue/capacity controls, request cancellation acknowledgements, new metrics endpoints, new authentication protocols or server rollout coordination.
- External monitoring, alerting, synthetic production probes, new analytics services, distributed circuit breakers or a production 200-user load test as a release gate.
- HQ Edge embedded integration, `edge-headless` forward-port/pinning and embedded release verification. Generic library changes may be reusable later.
- Exact interrupted-step resume, automatic new-turn resubmission, persistent parked runs, task migration, agent checkpoints, tool/project state reconciliation, exactly-once execution or new order-tool safety mechanisms.

Do not implement a new agent execution engine or Huaqiu-specific gateway plugin. Do not change EDA hosts, hardware engineering tools or ordering protocols.

## 2. Required repository inspection and ownership

Before coding, inspect the current desktop branch, resolved plugin versions, package manifests, runtime composition and tests. Identify the actual seams for inference dispatch, stream normalization, cancellation, session submission, message attachments, retry status and desktop local logs. Record the audited commit SHAs and effective Huaqiu provider settings in the implementation report. Links below are starting points inherited from revision 2.1; verify actual paths and APIs rather than assuming they are still current.

| Repository / area | Responsibility |
|---|---|
| [deepseek-harness / llm](https://github.com/Huaqiu-Electronics/deepseek-harness/tree/master/packages/llm/llm) | Existing error types, retry policy and inference dispatch boundary |
| [llm-pi-ai](https://github.com/Huaqiu-Electronics/deepseek-harness/tree/master/packages/llm/llm-pi-ai) | Actual SDK/transport errors, response lifecycle, deadlines, abort signal and terminal-stream integrity |
| [llm-retry](https://github.com/Huaqiu-Electronics/deepseek-harness/tree/master/packages/llm/llm-retry) | Single owner of bounded inference retries, retry status and local scheduling integration |
| [agent](https://github.com/Huaqiu-Electronics/deepseek-harness/tree/master/packages/core/agent), [agent-loop](https://github.com/Huaqiu-Electronics/deepseek-harness/tree/master/packages/core/agent-loop) and existing chat client | Existing terminal-turn lifecycle, original message lookup, ordinary message submission, recovery draft and UI |
| [dsh-pcb-eda / dsh-auth](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/tree/main/packages/dsh-auth) | Managed Huaqiu provider defaults, current auth/quota/error CTA integration |
| Desktop packaging and existing logging | Bundle actual updated packages, local diagnostics and platform smoke testing |

Check that llm-retry is mounted for the desktop profile and whether direct `ctx.llm.stream()` callers bypass it. Reuse the generic DSH runtime where possible. Huaqiu-specific defaults and existing business error aliases belong in the Huaqiu plugin, not hard-coded into generic DSH provider logic. Do not enable new global retry/throttle behavior for unrelated providers. No duplicated retry wrappers at agent, SDK and plugin levels.

If an existing retry, request admission, history or attachment feature already satisfies a requirement, reuse it. Do not build a parallel facility. If a proposed seam does not exist, add the smallest compatible extension, test it and document the decision.

## 3. End-to-end behavior

### 3.1 Transient inference failure: automatic recovery within the existing turn

1. User starts a normal turn. The runtime uses its existing Huaqiu route selection and message lifecycle.
2. While waiting for meaningful AI output, show a nonmodal waiting indicator after approximately 5 seconds. This is a slow-response indicator, not proof of a gateway outage.
3. On an eligible transient inference failure, retry that inference within the existing open turn using llm-retry. Existing accepted conversation history and already completed tool results are retained by the normal agent lifecycle. Do not rerun the entire user turn automatically.
4. While backing off or waiting for admission, show retry/wait status and next retry eligibility when known; keep Stop available. Do not show a terminal error for an attempt still being retried.
5. If retry succeeds, continue the existing turn normally. Do not splice competing streams, promote incomplete tool arguments or dispatch duplicated tool calls from discarded attempt output. Use the existing attempt boundary; if a stream interruption cannot be retried safely by that mechanism, settle the failed turn instead.
6. On exhausted budget, open circuit, permanent error or an unsupported recovery case, settle the current turn using the ordinary terminal failure path. Release inference resources and restore the composer. Do not leave a running spinner or a background auto-resubmission loop.

### 3.2 Sustained failure: user-confirmed Retry as a new turn

Retry is a convenience over the existing normal message submission API, not an execution-resume protocol.

- Show Retry on an eligible terminal failed turn. Preserve the original failed turn and its history.
- Resolve the originating user message using existing turn/message identity, not simply the most recent user message in the session. If a session is busy, follow its existing submission/queue rules; do not bypass them or silently interrupt another turn.
- Open an editable retry draft showing the original request, its structured content, attachments and the recovery instruction below. Preserve pasted screenshots, images and file references using existing supported message/attachment mechanisms. If missing/inaccessible, flag the affected item and require the user to reattach, explicitly omit it or cancel. If origin resolution is ambiguous, prefill only known content or ask the user to resend manually.
- Show the warning that the previous attempt's operations may already have completed. This warning applies to all retries, including ordering tasks. Only explicit user confirmation submits a new normal user message in the same session.
- If a local cooldown is active, the draft can be edited, but submission must respect eligibility. Show remaining time or an actionable explanation; do not silently schedule a future new-turn send. Recheck admission when the user confirms.
- Deduplicate pending confirmation/submission for the same UI action. Use existing message submission semantics; do not create a separate recovery RPC.
- Retry of a failed Retry resolves the underlying original request and includes exactly one recovery instruction. Prefer existing non-model-visible message metadata for original-message provenance; if unavailable, use an explicitly delimited, deterministic, versioned wrapper recognizable by the client. Do not rely on fuzzy matching ordinary user prose. Preserve structured blocks rather than flattening attachments to text. If the user deliberately edits the original request, the edited request becomes the new original.
- The agent runs a normal new turn with existing history and available tools. It may inspect the actual task state; no project snapshots, transaction logs or tool replay are added.

Recommended instruction, localized using normal chat UI localization:

> The previous attempt to complete this request was interrupted or failed. First check the current task status and what has already been completed using the available conversation history, files and tools. Then continue the original request from the current situation rather than assuming nothing has been done. If the status cannot be determined, explain the uncertainty or ask me. Do not assume an order or purchase failed because the previous turn failed; check its status and ask me before submitting it again.

This instruction is visible to the user and model, not a hidden persistent system prompt. It is a heuristic, not an enforcement mechanism. Prior operations may repeat, including ordering actions; the client does not guarantee recovery, project consistency or transaction idempotency. Manual edited resend remains a valid fallback if a convenient Retry draft cannot be reconstructed.

### 3.3 Desktop restart, Stop and isolation

- Use existing DSH session history restoration only. After restarting, a previously failed conversation can be reopened and manually retried. Offer the same draft when existing history permits reliable origin/attachment reconstruction. There is no automatic restart of an interrupted turn.
- Stop cancels the current inference or queued admission, retry timer and future automatic attempts for that turn using existing cancellation primitives. Do not claim that canceling the local request stops work already running at the gateway or reverses billing.
- Session disposal / desktop shutdown cancels its pending local work and releases local resources. Do not send a new automatic turn on wake/relaunch.
- Gateway inference failures are conversation-scoped; the rest of the desktop, other conversations, and permitted local workbench operations remain accessible. Existing protected operations still enforce authentication. A gateway or account endpoint transport failure is not evidence of logout; preserve existing login/subscription flows and mandatory desktop login policy.

## 4. Error classification against the CURRENT gateway

No new gateway contract. Inspect actual normalized SDK errors and current Huaqiu payloads/fixtures (including any already exposed HTTP status, error code, structured body, Retry-After and SSE error). Preserve existing mappings and existing quota/auth CTAs. Do not derive machine behavior from localized UI messages. When status/code/header is unavailable, use the safely observable category or unknown; do not invent evidence.

| Observable failure | Client behavior | Shared route health |
|---|---|---|
| HTTP 502/503/504 from actual AI endpoint, or verified current route-wide server/unavailable code | Bounded same-step retry | Count when attributable to managed route |
| Temporary transport failure, premature EOF or timeout | Bounded retry if existing adapter classifies transient and attempt can settle safely | Count only when route attribution is supported; ambiguous/local failures excluded |
| HTTP 429 or existing rate-limit code | Respect available Retry-After, scoped backoff within budget; never loop indefinitely | Exclude unless existing evidence explicitly establishes route-wide overload |
| Explicit current quota/credit error (e.g. existing insufficient_user_quota alias if confirmed) | Preserve quota/subscribe action; no blind retry | Exclude |
| Missing/invalid credential, HTTP 401/403 without an applicable recognized quota code | Existing login/credential handling; refresh only if already supported, bounded | Exclude |
| Proxy refusal, diagnosed local network error, invalid TLS/hostname | Network/settings explanation or bounded existing transient transport retry when appropriate; never disable TLS validation | Exclude |
| Context/payload limit, HTTP 400/413, unsupported model/capability | Existing compaction/validation or actionable error | Exclude |
| Length-truncated output / incomplete tool-call JSON at output limit | Existing length handling or incomplete-output error; no blind identical inference repeat | Exclude |
| HTTP 200 streaming error envelope | Detect and classify using current available payload/SDK metadata; do not report success | Same evidence-based rules |
| Explicit cancel / disposal | Cancel, no automatic retry | Exclude |
| Unknown or conflicting error | Preserve existing conservative handling; terminal actionable error unless existing validated transient classification applies | Exclude |

Do not infer route-wide failure from an ambiguous 429, account-scoped throttle or unclassified transport failure. Do not infer quota from status alone. A known current business/auth/validation error takes precedence over a generic retryable status classification. The error UI should describe observed failure, not claim a confirmed global outage.

If header/status details are lost at the SDK boundary, minimally preserve them when already available from existing transport. Otherwise document the limitation; no mandatory new response fields, request headers or server behavior. Use mock versions of the actual deployed protocol, not a hypothetical new backend contract. If real sanitized fixtures are unavailable, label synthetic fixtures as such.

## 5. Automatic inference retry and deadlines

### 5.1 Managed profile defaults

Verify the installed schema. The following is the prior spec's proposed starting configuration, not a requirement to add unsupported field names:

```yaml
providers:
  huaqiu:
    retryPolicy:
      mode: normal
      maxRetries: 5
      retryableCodes:
        - EMPTY_RESPONSE
        - RATE_LIMIT
        - SERVER
        - TIMEOUT
        - TRANSPORT
      backoff:
        initialDelayMs: 1000
        maxDelayMs: 15000
        jitterRatio: 0.2
    streamIdleTimeoutMs: 300000
```

- Five retries after the first attempt, at most six actual inference dispatches for the default logical step. Eligibility is further restricted by error classification, cancellation, circuit and deadline checks. Do not default to always mode.
- Backoff nominally 1, 2, 4, 8, 15 seconds (30 seconds total); preserve existing capped symmetric ±20% jitter. Apply the later of local backoff and server-supplied minimum eligibility; never jitter below a minimum. Do not add separate duplicated retry loops.
- Recovery elapsed budget: 120 seconds from the first eligible failed attempt's terminal observation. Check before backoff/sleep, when admitted and before dispatch. Do not abort a healthy ongoing inference solely because the retry budget elapsed. Inference has its own existing deadlines.
- Provision managed Huaqiu defaults additively, using the actual profile seeding/migration mechanism. Preserve explicit custom settings and URLs. The release acceptance budget applies to the default managed configuration, not arbitrary user overrides. Keep the current selected model alias unchanged.
- A completed inference resets its logical-step retry state. A later inference gets its own budget; a 50-step agent turn is not globally limited to six calls. A new explicit user turn gets a new logical-step budget but cannot bypass existing process-local cooldowns.

### 5.2 Retry-After and clock handling

Honor Retry-After only when supplied by the existing gateway/transport: nonnegative delta-seconds or HTTP-date. Convert date at receipt using wall time; retain a relative monotonic deadline. Ignore malformed/negative values; past dates are immediately eligible. Respect equivalent delay data only if the current protocol/adapter actually provides a documented meaning.

Scope rate-limit hints conservatively to the affected managed route plus credential/account identity if available; an explicitly verified route-wide hint may apply to that route. Unknown account identity must not be used as proof of a shared service failure. Do not log raw credentials. Keep current-process eligibility for automatic and manual sends. Combine relevant deadlines using max, including circuit cooldown. If no Retry-After is observed, use default jittered backoff.

If a valid delay exceeds the remaining recovery budget, end the current turn and retain the eligibility deadline in process memory; report the wait. Do not schedule automatic sends beyond a proposed 24h scheduling sanity limit; honor the actual deadline, not a truncated early dispatch. If it cannot be represented safely, report an unavailable/unrepresentable retry window and do not auto-dispatch on that hint. There is no persistent cooldown database or cross-device state.

Use an injectable monotonic clock for tests/live elapsed decisions. Reevaluate on timer wake, queue admission and OS sleep/wake; no burst of catch-up attempts or repeated dispatch. Wall-clock adjustments must not cause earlier dispatch. If elapsed budget is consumed during suspend, ordinary terminal failure is accepted. Stop must interrupt timers and admission.

### 5.3 Deadline and streaming audit

Prefer existing llm-pi-ai configuration and stream lifecycle. Verify actual timer scope and abort propagation before adding a watchdog. The targets below are proposed defaults for the managed route.

| Control | Target / decision |
|---|---|
| Connection | 10s where a distinct HTTP TCP/TLS connection timer is genuinely supported |
| Response headers | 30s where independently observable |
| First meaningful output | 120s after actual dispatch, configurable for slow/reasoning models |
| Semantic stream idle | Reuse existing 300s streamIdleTimeoutMs or equivalent |
| Transport idle | 60s only if raw transport activity and heartbeat behavior are observable and understood; otherwise do not introduce a misleading timer |
| Total inference/run | Preserve supported existing per-request/output limits; never impose a fixed total turn limit solely for recovery |

Do not repurpose a WebSocket-specific timer as an HTTP connect timer. Document any combined timeout or SDK visibility limitations. No header/connection timer is allowed to continue aborting a healthy stream after its relevant phase ends. SSE heartbeats are not semantic progress; meaningful reasoning, content and tool-call deltas are. The first-output watchdog stops after genuine progress; subsequent semantic idle resets on genuine progress. Clear timers/listeners on success, error and cancel.

Audit premature EOF, stream error events, protocol-required terminal events, and length-truncated/malformed tool-call output. Respect actual protocol-specific finish semantics; do not accept a false success or promote incomplete tool arguments. Only retry the same inference when the existing attempt boundary can safely discard the failed attempt and preserve accepted history. The client is not responsible for detecting or recovering remote orphaned work.

## 6. Process-local admission and circuit cooldown

Retain a small in-memory safeguard for the existing managed Huaqiu route. This protects a single desktop/process against retry storms; it does not guarantee fleet-wide rate limiting or gateway availability.

### 6.1 Route health

Reuse an existing admission seam if possible. Key route health by normalized managed endpoint/environment and actual logical route; do not conflate unrelated custom endpoints. Keep account-specific delay state distinct from shared route health.

| Parameter | Initial value |
|---|---|
| OPEN threshold | 3 consecutive eligible route-attributable failure observations within 60s |
| Initial cooldown | 30s |
| Failed eligible half-open probe cooldown | Double to 60s then 120s max |
| Recovery jitter | 0–10s nonnegative, applied once per cooldown window, not per UI refresh |
| Half-open | One actual user-demand inference attempt per route/process |
| Idle behavior | No probe, background health polling or new inference when idle |

- CLOSED: process each actual attempt's terminal observation once in completion order. Count only eligible route-attributable failures. Maintain up to three consecutive qualifying failure timestamps, prune older than 60s, reset on valid terminal inference success. Ignore local/account/canceled/unknown-scope outcomes (neither increment nor reset). On threshold, transition OPEN; previously dispatched attempts settle normally.
- OPEN: fail fast with local retry eligibility; do not hold a turn parked until cooldown ends. After the maximum applicable cooldown and Retry-After deadline, admit one real request on next demand and transition HALF_OPEN atomically. No scheduled synthetic probe.
- HALF_OPEN: valid terminal inference success closes and resets; eligible route failure reopens with doubled bounded cooldown. Noneligible/unknown failure or cancellation releases the probe and reopens for the current cooldown duration without incrementing the failure count or claiming recovery.
- Increment generation on phase transitions; stamp attempts at admission. Ignore stale-generation completions for breaker transitions/counters, while still settling those requests and releasing their permits.
- A queued request must recheck cooldown, cancellation and recovery budget immediately before actual dispatch. An open-circuit rejection is not itself a network attempt or a breaker failure. No repeated local rejection loop.
- Valid terminal inference success is the recovery signal, not HTTP connectivity/auth success. If all available failure evidence is ambiguous, bounded retry remains the protection; do not fabricate route health evidence.

### 6.2 Local concurrency

Default: at most 2 simultaneous managed Huaqiu inference dispatches per DSH runtime process, configurable using existing settings/policy facilities. Main agent, subagents and auxiliary inference should share this bound within that process, including direct stream callers that do not use llm-retry. Design admission at the actual LLM dispatch boundary, not at user-turn or agent lifetime level. No new retry loop for direct callers.

Prioritize foreground turn > subagent > auxiliary, FIFO within a class where existing call metadata reliably identifies classes; otherwise use FIFO and document the actual metadata limitation rather than redesigning the agent core. Non-preemptive. Acquire immediately before actual inference dispatch; release on settlement or cancellation. Never hold a permit for retry backoff, cooldown, tool execution or a parent agent waiting on child-agent completion. Optional auxiliary work can be deferred if existing APIs support it.

Remove aborted queued requests promptly. Queue waiting must be cancellable; use a bounded 120s default admission wait for managed inference if no existing bound exists, further limited by remaining automatic recovery budget. Report local busy/timeout rather than counting it as a gateway failure. Avoid unbounded timers/listeners; reuse the runtime's scheduling and disposal mechanisms. If a permit cannot be acquired, do not reserve a half-open probe indefinitely; admission/probe reservation must occur together or be safely rolled back.

The bound is per actual DSH runtime process, not per Electron window or globally across desktop installations. Record actual process architecture and effective scope in the implementation report. No interprocess coordination is required.

## 7. Desktop UX and diagnostics

Reuse the existing conversation error card, input composer, Stop action, localization and theme tokens. No new recovery settings page or gateway-specific blocking modal.

| Context | English | 简体中文 |
|---|---|---|
| Waiting for first meaningful output | Waiting for AI response… | 正在等待 AI 响应… |
| Transient failure while retrying | AI connection interrupted. Retrying… | AI 连接中断，正在重试… |
| Retry delay known | Next retry in {seconds}s | {seconds} 秒后重试 |
| Local admission wait | Waiting for an available AI request slot… | 正在等待可用的 AI 请求资源… |
| Terminal service failure | AI service temporarily unavailable. Please retry. | AI 服务暂时不可用，请重试。 |
| Cooldown | AI requests are temporarily paused on this device. Try again in {seconds}s. | 当前设备的 AI 请求暂时暂停，请在 {seconds} 秒后重试。 |
| Local connection failure | Cannot connect to the AI service. Check your network or proxy settings. | 无法连接 AI 服务，请检查网络或代理设置。 |
| Retry action | Retry | 重试 |
| Pending draft confirmation | Send retry | 发送重试请求 |
| Draft warning | Previous operations may have completed. Check current status before continuing. | 上次操作可能已完成，请先确认当前状态再继续。 |
| Missing attachments | Some original attachments are unavailable. Reattach them or confirm retry without them. | 部分原始附件不可用，请重新添加或确认不带附件重试。 |

Use existing localization keys where appropriate. Auth and quota CTAs keep their current behavior and take precedence over a generic retry suggestion; no retry shortcut should bypass them. Distinguish automatic inference retry from a user-confirmed new-turn retry. Do not display "resumed" or "recovered task" when only a new turn was submitted. Countdown updates must stop when the UI/session is disposed. Support existing theme modes and keyboard navigation.

Use the existing desktop local logging facility, not a new service or persistent telemetry queue. Record only sanitized diagnostic categories, observed HTTP status/known stable code if available, attempt ordinal and local opaque correlation ID, duration, retry/backoff/admission decision, circuit phase, and cancellation/settlement. Reuse existing retention/rotation. No tokens, authorization headers, raw URLs with credentials/query secrets, prompts, attachments or design contents. Keep existing analytics unchanged unless an already-supported event can be reused safely without a server dependency; telemetry delivery is not a release gate.

## 8. Acceptance criteria (P0)

Use existing repository test infrastructure, fake clocks, controllable mock HTTP/SSE server and local desktop fixtures. Do not require paid provider calls, production outage drills or changes to deployed gateway routes.

| ID | Scenario | Required result |
|---|---|---|
| AC01 | Two HTTP 503 responses then successful stream | Existing same-step retry succeeds, no premature terminal error, completed history retained |
| AC02 | 429 with Retry-After (delta/date), missing header and malformed header | Valid minimum respected; safe default when absent/malformed; no shared breaker trip without route evidence |
| AC03 | Huaqiu gateway hangs before headers/first output or during stream | Supported deadlines abort and settle attempts; no indefinitely blocked UI; composer restored on terminal outcome |
| AC04 | Heartbeats only vs meaningful reasoning/tool/content deltas | Heartbeats do not defeat semantic watchdog; real progress prevents false timeout |
| AC05 | EOF/incomplete terminal event, HTTP 200 SSE error, length with incomplete tool arguments | No false success, no invalid tool dispatch; only safely classified transient failures retried |
| AC06 | Actual auth/quota/business errors, 400/413, context or TLS failure | Existing relevant CTA/validation; no blind retry or breaker trip |
| AC07 | Long turn with 50 successful inference/tool steps followed by outage | Bounded per-step recovery; previous accepted history remains; terminal failure accepts next request |
| AC08 | Retry terminal failed turn | Editable draft, original request/attachments and one recovery instruction; explicit confirmation sends normal new same-session turn |
| AC09 | Repeated Retry/confirmation clicks and Stop during backoff/queue/stream | No duplicate pending UI submission, no later dispatch for canceled retry; local resources released |
| AC10 | Reopen session after desktop restart | Existing history restored; draft where origin supported, manual resend otherwise; no automatic restart |
| AC11 | Retry a failed Retry with text, screenshots, images and file references | Exactly one wrapper; original structured content preserved; missing/inaccessible attachments explicitly handled |
| AC12 | Repeated route-attributable errors and recovery | 3 within 60s opens, fail fast, one demand-driven half-open probe, 30→60→120s max cooldown (plus defined jitter); valid terminal success closes |
| AC13 | Ambiguous 429/local refusal/other account errors | Do not falsely declare route unavailable; correct local/actionable feedback and no inferred logout |
| AC14 | Old in-flight attempt fails after circuit reopened and closed | Stale generation ignored for health; own request settles and permit released |
| AC15 | 20 concurrent local inference demands, including direct calls and two parents waiting for child inference | Configured dispatch bound held; observed scheduling policy respected, no deadlock/permit leak; queue cancellation works |
| AC16 | Sleep/wake, clock adjustment or retry timer fired late | Recheck deadlines and budget, no early dispatch or catch-up storm |
| AC17 | Retry-After longer than budget or active cooldown; repeated manual Retry | Failed turn settles; draft accessible, no early or automatically scheduled new-turn submission |
| AC18 | Sustained gateway failure, then recovery, followed by quota exhaustion | Retry is possible after eligibility; existing quota CTA, no false task-success claim |
| AC19 | Gateway unavailable while using workbench or another conversation | Ordinary permitted local operations and navigation remain usable; protected operations retain existing auth checks |
| AC20 | Project changed or prior tool/order outcome uncertain before Retry | Visible warning and recovery instruction; no automatic whole-turn replay, no new tool/order reconciliation requirement |
| AC21 | Huaqiu desktop packaging, existing explicit settings and unrelated providers | Managed default alias unchanged, defaults additive, explicit settings preserved, unrelated behavior unchanged; actual bundle consumes updated implementation |
| AC22 | Dark/light and zh-CN/en UI, keyboard and error card lifecycle | Correct nonmodal status, countdown, Stop, draft and CTA; no stale timers or blocking gateway modal |
| AC23 | Repeated injected outages and cancellation under load | No unbounded local queue/timer/listener growth; release permits on every terminal path; sanitized diagnostic logs only |

### Local release rehearsal

1. From a test desktop/profile, inject transient 503, ambiguous 429, 60-second outage and 5-minute outage into a controllable gateway-like mock. Verify in-place retry, terminal settlement and successful explicit Retry after recovery.
2. Exercise concurrent local agent/subagent/auxiliary requests, throttling, cancel and recovery. Record actual dispatch counts (not just turn count), max local concurrency, timings and cleanup.
3. Exercise a long conversation with tool results and multimodal content; retry after failure and after application restart. Use harmless fake/read-only tools for fault tests; do not place real orders.
4. Verify auth/quota UI with existing fixtures, missing attachments, theme/language and local workbench accessibility. Inspect logs for sensitive data.
5. Build and smoke-test the real packaged desktop on Windows and other currently supported platforms using the normal release practice. Record platform coverage and any unavailable platform honestly. No HQ Edge or backend release gate.

These are client reliability tests only. They cannot establish that the production gateway can serve 200 users, that remote requests were canceled or that prior tool actions were rolled back.

## 9. Coding-agent execution plan and deliverables

Implement in small reviewable increments; use repository-specific instructions and current build/test commands.

1. **Audit before modifications:** record existing effective config, retry owner, actual dispatch paths, error/stream lifecycle and auth/quota mapping. Identify current supported Retry/history UI and attachment handling. Find managed provider seeding and packaging/pin entrypoints. Create a minimal failure-reproduction test.
2. **Inference layer:** implement or reuse conservative classification, deadlines, bounded retry and cancellation. Cover existing protocol errors with deterministic tests. Keep same-step recovery isolated from new-turn submission.
3. **Local admission:** integrate per-process concurrency and circuit state with actual dispatch seam. Test time, race, cancellation and stale completions. Avoid holding permits across tool/child work.
4. **Desktop conversation:** wire existing retry status into waiting/retry UI, terminal settling, normal Retry draft, origin references/attachment handling and existing quota/auth CTAs.
5. **Huaqiu defaults and packaging:** update managed profile policy/config additively, build actual desktop plugin bundle/fork artifacts, ensure the installer/dev desktop resolves them. No changes to backend services or embedded HQ Edge release branch.
6. **Verify:** run relevant unit/integration tests, typecheck/lint/build using each repository's existing scripts; repeat local release rehearsal and check existing tool tests. Summarize real commands/results and failures.

Suggested review separation: (A) generic inference/error/retry/admission changes in deepseek-harness; (B) generic chat recovery UX in deepseek-harness; (C) Huaqiu managed settings/CTA integration and desktop consumption in the appropriate repositories. Do not introduce architecture or unrelated refactoring merely to match proposed names.

**Deliverables:** reviewable code changes in the relevant desktop repositories/branches, regression and mock-stream tests, tested packaging/consumption changes if necessary, and a short implementation report containing audited commit SHAs, actual effective defaults, behavior deviations, commands/results, platform coverage, remaining limitations and PR/commit references. No claims of tests, commits or builds that were not actually performed. Follow the project's normal commit/review policy; do not publish a public release without authorization.

## 10. Definition of done and accepted limitations

P0 is complete when all applicable desktop acceptance tests pass for the managed default policy, the actual desktop consumes the updated code, and fault injection demonstrates that transient outages recover when supported and sustained failures settle without making the application unusable. Users can explicitly retry the original content in the same conversation after failure. The feature must work without any new backend behavior or fallback provider.

Known limitations: the desktop cannot establish global gateway status/capacity, coordinate load among separate processes/installations, guarantee remote cancellation or billing behavior, or verify that previous tool/EDA/order actions completed. A process restart clears in-memory admission/cooldown state. Some errors cannot be differentiated without metadata the current gateway exposes; conservative classification is required. Retry is not exact-step resumption or a guarantee against duplicate operations. Existing order tools' safeguards are unchanged; a visible warning and recovery prompt are not transactional protection.

This is a revision of the supplied revision 2.1 specification, not a report of fresh repository inspection or runtime verification. Paths, configuration examples and numerical defaults are inherited/proposed starting points, except where this revision explicitly narrows or clarifies policy. The coding agent must validate them against the actual desktop checkout before implementation. New choices in this revision: a bounded local admission wait (120s), FIFO fallback when priority metadata is unavailable, demand-only half-open probes, and explicit manual-send cooldown enforcement. No production capacity or server availability guarantee is made.
