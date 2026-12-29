# DSH AI Gateway Resilience & Turn Recovery
## Implementation Specification and Acceptance Criteria

**Revision:** 2.1 — implementation-ready review resolution (supersedes 2.0)
**Target:** Huaqiu DSH Desktop and HQ Edge embedded DSH
**Scale:** Approximately 200 concurrent product users at peak, including launch events.
**Audience:** DSH, Huaqiu plugin, HQ Edge and gateway maintainers.

## 1. Objective and scope

A transient AI gateway failure should be recovered automatically when practical. A sustained failure must not leave the conversation or desktop indefinitely blocked. Users can retry the failed task by submitting the original prompt in a new turn within the same session, including after changing models or restarting the application.

**Design principle:** retry inference in place when the existing DSH mechanism permits; otherwise finish the failed turn and retry the user request as a new turn. Let the agent inspect current task progress rather than implementing project/tool recovery in the runtime.

The previous specification's exact-step continuation, durable park/resume state machine, project reconciliation, tool-side-effect safety and subagent resurrection requirements are explicitly removed. Tool and project failures during task recovery are accepted limitations. Restarting the turn is allowed.

| Priority | Deliverable |
|---|---|
| P0 | Existing bounded DSH inference retries, improved error classification, timeout audit and recovery feedback |
| P0 | Retry failed turn in the same conversation; reuse existing model picker for manual Switch & retry |
| P0 | Process-local route breaker and bounded inference concurrency; honor Retry-After |
| P0 | Independent basic gateway monitoring and 200-user launch rehearsal |
| P0 | Qualify one domestic alternative provider via existing DSH configuration, subject to credentials/approval |
| P1 | Opt-in automatic provider fallback/retry of a failed turn, with a strictly bounded budget; optional recovery notifications |
| Deferred | Managed independent DR gateway, cross-process breaker, new persistence or distributed infrastructure |
| Out of scope | Tool and project safety/recovery, exactly-once execution, EDA write reconciliation, custom checkpoints, exact interrupted-step restart, subagent restoration |

No automatic external fallback without authorization. No dedicated Huaqiu gateway plugin, no new database, no core agent execution redesign, no changes to EDA host protocols or hardware engineering tools.

## 2. Existing implementation and repository boundaries

Reuse:

- [llm-retry](https://github.com/Huaqiu-Electronics/deepseek-harness/blob/master/packages/llm/llm-retry/README.md): already supports bounded same-step retry, durable retry events and cancellation. Direct ctx.llm.stream() callers are single-attempt.
- [Retry policy](https://github.com/Huaqiu-Electronics/deepseek-harness/blob/master/packages/llm/llm/src/retry-policy.ts): normal mode with transient-code allowlist; always mode includes permanent failures and is not appropriate here.
- [pi-ai configuration](https://github.com/Huaqiu-Electronics/deepseek-harness/blob/master/packages/llm/llm-pi-ai/src/config.ts): timeoutMs, streamIdleTimeoutMs (300s default), websocketConnectTimeoutMs, retryPolicy.
- [pi-ai stream](https://github.com/Huaqiu-Electronics/deepseek-harness/blob/master/packages/llm/llm-pi-ai/src/stream.ts): terminal stream and provider error normalization.
- [Agent](https://github.com/Huaqiu-Electronics/deepseek-harness/blob/master/packages/core/agent/README.md) and [agent-loop](https://github.com/Huaqiu-Electronics/deepseek-harness/blob/master/packages/core/agent-loop/README.md): standard session restore, inbox, model selection and failed-turn closure. Model selection is captured per step and retries; switching the model can take effect on the next turn without adding a special same-step route change API.
- [Huaqiu provider seeding](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/blob/main/packages/dsh-auth/src/provider.ts) and [quota CTA](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/blob/main/packages/dsh-auth/src/client/ui/turn-error-cta.tsx).
- [Base bundle](https://github.com/Huaqiu-Electronics/deepseek-harness/blob/master/packages/bundle/base/cordis.patch.yml): llm-retry already mounted.

Inspect the current checkout and existing tests before modifying. Generic handling belongs in deepseek-harness; Huaqiu policy in dsh-pcb-eda and hq-edge. Proposed config/event names are not assertions that APIs already exist.

| Repository/package | Responsibility |
|---|---|
| deepseek-harness / llm, llm-pi-ai | Normalize supported error codes, transport/stream deadlines, route admission and cancellation |
| deepseek-harness / llm-retry | Existing retry owner, bounded retry policy, process-local recovery coordination |
| deepseek-harness / chat and model-management packages | Existing turn error UI, Retry and Switch & retry UX; use normal agent message submission |
| dsh-pcb-eda / dsh-auth | Huaqiu provider-specific defaults, existing auth/quota recovery |
| dsh-pcb-eda / dsh-analytics | Sanitized retry/failure metrics |
| hq-edge | Equivalent Huaqiu defaults for embedded DSH |
| AI gateway backend/ops | Structured errors, Retry-After, capacity and independent monitoring |
| Hardware Engineering tools and EDA hosts | No new work in this feature |

Keep huaqiu/workbench-auto-model (standalone) and huaqiu/auto-model (embedded) unchanged. Respect explicitly configured providers and models. Never switch production to test.

### 2.1 Desktop / HQ Edge branch parity

The fork targets `master` for Desktop and `edge-headless` for embedded HQ Edge. At review time the Git blob SHAs for `packages/llm/llm-retry/src/index.ts` and `packages/llm/llm-pi-ai/src/stream.ts` matched across both branches. Implement generic changes once on master, then forward-port the relevant commits (merge/cherry-pick according to the fork's release practice) to edge-headless. Do not merge desktop-only product changes unnecessarily. Verify package builds, tests, effective provider defaults and actual HQ Edge embedded web UI using artifacts built from the updated branch; ensure embedded packaging/pin consumes those artifacts. Use the embedded DSH conversation's existing send-message/model-selection controls, not new EDA host RPCs. Inspect the actual embedded UI composition; if a convenience Retry action cannot be exposed there, editable prompt resend and existing model selection are the accepted minimal fallback, documented in the smoke test. Do not claim identical UI until verified.

## 3. Recovery behavior

### 3.1 Level 1 — Automatic inference retry

For eligible transient errors, use the existing llm-retry plugin to repeat the failed inference request in the same open turn. Reuse the current session mechanism; no new checkpoints or replay controller. Earlier accepted model/tool history remains available under existing DSH behavior.

Show a nonmodal waiting status after about 5s without meaningful output on an initial attempt (not an outage assertion). Show reconnecting only after a classified transient failure when retrying/backoff lasts about 5s; use the same status slot. Show next retry time when known; preserve existing Stop behavior. Do not show a permanent error for an attempt still being retried.

If the retry budget is exhausted, the circuit is open, or the failure is permanent/actionable, allow the ordinary failed turn to reach its existing terminal state. Release running inference resources and make the composer usable. Display the reason and applicable recovery actions.

### 3.2 Level 2 — Retry as a new turn (P0)

Reuse the conversation's existing retry/regenerate action if appropriate. If none meets this contract, add the smallest chat UI action over the ordinary send-message API. Do not create a separate agent runtime recovery API.

1. The failed turn remains in conversation history.
2. User clicks Retry, or selects another configured model and clicks Switch & retry.
3. Resolve the original user request from the failed turn using existing history/message identity, including structured content blocks, pasted screenshots, images, file references, and any other supported attachment handles. Reuse existing message/attachment facilities; don't convert to plain text or silently lose context. Detect missing, deleted or inaccessible attachments and clearly flag them before submission; let the user reattach, skip explicitly, or cancel. If the original request is ambiguous, prefill available content or invite the user to resend it; do not guess.
4. Submit a normal new user message in the same session, including the original request and a short recovery instruction exactly once. Preserve a stable original message reference through existing non-model-visible message metadata if supported; otherwise use an explicitly delimited deterministic wrapper that can be reliably recognized and unwrapped, not vague text matching. Retry of a Retry turn resolves the original request and never nests the instruction; edited content is treated as the new original if deliberately changed. Existing chat/model settings and session selection determine the route. No new database or durable task marker.
5. Agent proceeds like an ordinary turn with available conversation history. It may inspect local/project/task state according to its existing abilities. No additional project APIs, tool controls, replay ledger or verification framework.
6. Retry is a normal new turn: tool calls may repeat, previous tool/project outcomes may be uncertain, and progress is not guaranteed. The user accepts these limitations.
7. No automatic repeated new-turn submissions in P0. Deduplicate clicks while a submission is pending; respect ordinary session busy/inbox behavior. If the user stops, do not automatically submit again.

Suggested recovery instruction (append to / wrap the unchanged original request using the normal user message mechanism; localized where appropriate):

> The previous attempt to complete this request was interrupted or failed. Before proceeding, first check the current task status and what has already been completed using the available conversation history, files and tools. Then continue the original request from the current situation rather than assuming that nothing has been done. If the status cannot be determined, explain the uncertainty or ask me. Do not assume an order or purchase failed just because the previous turn failed; check its status and ask me before submitting it again.

Use a visible Retry draft/preview before submission, showing original content, attachments and recovery instruction; allow editing and cancel. If the request includes order/purchase intent, the existing Retry action is never an automatic new-turn submit. The recovery instruction is only a heuristic, not an enforcement or project/tool safety mechanism. Do not insert hidden persistent system instructions or duplicate unrelated user prompts.

If a user simply manually re-sends their original prompt, this is also a supported workaround; specialized retry UI is convenience only.

### 3.3 Restart behavior

Existing DSH session restore/repair remains unchanged. Reopening the application does not automatically restart the failed turn or reconstruct it. The user can reopen the same conversation and resend the original request with the recovery instruction. Show Retry on reopened failed turns when the existing history contains enough original-message/attachment information to build the same draft; this is best effort, not a separate durable checkpoint or mandatory new history API. Manual resend is always an acceptable workaround, including in the embedded host. No durable parked marker, resumption claim, execution snapshot or task migration is required. Existing session persistence remains the only source of history.

### 3.4 Model fallback

P0: reuse the existing model selector. If the original turn is still active, let it settle or stop it before sending the retry. Change the session model using the existing selection mechanism and send the retry as a new turn. No special same-step model reselection or reprepare API.

Use only explicitly configured, authorized and credentialed routes. Clearly display the effective model and potential third-party charges. Reuse existing capability validation and normal context/compaction behavior; do not implement a new cross-model context/reasoning translation layer. If the fallback cannot handle the conversation, report the error and let the user choose another model or resend with a smaller context.

P1 optional automatic fallback: only after explicit opt-in and preconfigured eligible route; at most one automatic new-turn submission per user request after old turn settles. The recovery instruction must be visible. No automatic re-submission after explicit Stop. Keep fallback model stable for that turn. On later turns return to preferred route only if previously authorized, health verified and user choice respected. Automatic new-turn retries can repeat operations; opt-in must disclose this. Do not enable automatic new-turn retries for known order/purchase intent; any wider irreversible-action detection is outside P0. Otherwise require manual action.

## 4. Failure handling

Classify using available stable codes and provider payload metadata; pi-ai may not expose HTTP status consistently. Retain existing errors and recovery paths; extend only necessary gaps. Do not classify from translated UI copy.

| Failure | Detection | Action | Shared breaker |
|---|---|---|---|
| Brief gateway transport failure | reset, gateway DNS temporary failure, 502/503/504, TRANSPORT | bounded same-step retry | yes only when attributable to route |
| Local proxy/network | ECONNREFUSED to configured HTTP/SOCKS proxy; local network failure | explain local connection issue; bounded retry only where appropriate | no; ambiguous attribution is excluded |
| Shared overload | 429/503/529 with OVERLOAD or explicit route-wide equivalent | Retry-After / backoff; throttle | yes if identified as route-wide |
| Account rate limit | 429 with ACCOUNT_RATE_LIMIT; ambiguous 429 | scoped delay (unknown scope conservatively treated as nonshared) | no |
| Stream cuts / embedded error | EOF/error before required terminal result, HTTP 200 SSE error envelope | classify failure and use existing settlement/retry only if transient | yes if route-related |
| Output length truncation | finish_reason=length, incomplete tool-call JSON | report incomplete output / existing length recovery; no automatic identical-prompt retry | no |
| Hang | first meaningful response or idle timeout | abort attempt, classify TIMEOUT, retry | yes if eligible |
| Auth invalid/missing | 401/403, AUTH, MISSING_CREDENTIAL | refresh once only if supported; otherwise existing sign-in | no |
| Quota | QUOTA, ACCOUNT_QUOTA, insufficient_user_quota | existing quota CTA / user-selected other model | no |
| Context/payload limit | 413, CONTEXT_WINDOW_EXCEEDED | existing compaction or error | no |
| Bad request, model/capability error | 400, UNKNOWN_MODEL, unsupported option | report or existing repair; no blind retry | no |
| Invalid TLS / certificate | certificate or hostname validation | report; do not bypass verification | no |
| Explicit cancel | user stop or disposal | cancel recovery | no |

Preserve existing inference protocol integrity: malformed/partial streamed tool arguments must not be promoted to a successful model response. This is an LLM streaming concern, not a new tool safety feature. Do not implement additional tool dispatch, mutation, project validation or exactly-once requirements.

An unavailable account endpoint is not evidence of explicit logout. Existing permitted local operations should remain usable and existing protected operations should continue enforcing auth. Avoid broad auth refactors; fix only gateway-failure-induced blocking.

### 4.1 Minimal Huaqiu gateway error contract (proposed; backend and client must agree)

Use an OpenAI-compatible error object in HTTP non-2xx responses and the same shape in streamed error events when headers have already been sent. The following is the required minimum, not a claim that production already returns these codes.

```json
{
  "error": {
    "code": "OVERLOAD",
    "message": "Inference capacity temporarily unavailable",
    "type": "server_error"
  }
}
```

Required: error.code (stable machine-readable string), error.message (sanitized diagnostic string). Optional error.type for compatibility. Additional fields allowed. HTTP status and canonical code must agree for non-stream error responses; for in-stream errors the explicit code is authoritative. Preserve already deployed Huaqiu payload codes and map them to canonical forms; no breaking migration of subscription UI.

| error.code | HTTP status before stream | Retry scope / normalization |
|---|---|---|
| OVERLOAD | 429 or 503 | route-wide capacity; eligible breaker and retry |
| ACCOUNT_RATE_LIMIT | 429 | authenticated account/credential scoped throttle; no shared breaker |
| UPSTREAM_UNAVAILABLE | 502/503/504 | upstream/route unavailable; eligible retry and breaker for implicated route |
| QUOTA_EXCEEDED | 402 (or existing 403) | QUOTA/ACCOUNT_QUOTA; no retry; preserve insufficient_user_quota alias |
| AUTH_REQUIRED / INVALID_CREDENTIAL | 401/403 | existing credential recovery; no breaker |
| INVALID_REQUEST / CONTEXT_TOO_LONG | 400/413 | existing validation/compaction; no breaker |

Unknown codes retain existing classification, but ambiguous 429/transport failures cannot establish shared gateway failure. Do not infer quota from HTTP status alone. When account- or route-scoped delay is known, use standard Retry-After header; if SSE headers were already emitted, optionally include error.retry_after_seconds (nonnegative integer, delta from receipt). If both are available use the later eligibility deadline. No raw secrets or upstream internal exception dumps.

Canonical example: HTTP 429 plus Retry-After: 30 and the OVERLOAD JSON above. For HTTP 200 SSE, emit `data: {"error":{"code":"OVERLOAD","message":"Inference capacity temporarily unavailable","retry_after_seconds":30}}\n\n` and terminate; do not emit a fabricated successful finish reason. Verify pi-ai adapter actually propagates the error/code/Retry-After; if SDK does not surface them, extend the existing adapter/transport seam minimally, never classify localized UI strings.

### 4.2 Correlation and cancellation

For managed Huaqiu routes only, generate a random opaque X-Request-Id per logical inference step, reused across its transport attempts; X-Attempt-Number is a positive 1-based integer incremented only for actual dispatch. A new user Retry turn starts new correlation IDs. Use existing request-header extension seam/adapter metadata; avoid writing IDs into model-visible content. Do not forward Huaqiu-specific metadata to independent providers without explicit configuration. Backend accepts/validates bounded identifiers (e.g. UUID and bounded integer), records authenticated account scope plus request ID and attempt, echoes X-Request-Id where supported, and adds an internal unique upstream-attempt ID for any backend failover. Treat client headers as untrusted trace metadata, not authentication or an idempotency guarantee. Legacy clients without headers remain accepted, with gateway-generated request ID.

On client HTTP disconnect/cancel, gateway cancels the associated queued request and in-flight upstream request via existing cancellation primitives where supported; no cancellation of unrelated requests merely because a request ID is reused. Log orphaned upstream requests if cancellation unsupported. Do not automatically retry an aborted attempt. Correlation does not guarantee provider billing reversal.

## 5. Retry, hang and admission policy

### 5.1 Initial Huaqiu provider defaults

Reuse supported existing retry schema (verify installed version):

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

Nominal local backoff: 1, 2, 4, 8, 15 seconds (30 seconds total), excluding request durations and jitter. Verified existing llm-retry formula: base = min(initialDelay * 2^(retry-1), maxDelay); delay = min(base * (1 - jitterRatio + 2*jitterRatio*random), maxDelay). Preserve symmetric ±20% with hard final cap. At random=0 all delays total 24s; at random=1 total 33s; at 0.5 total 30s. No jitter may shorten a Retry-After minimum. Never use always mode as default. Migrate managed Huaqiu profile defaults additively; preserve explicit user settings and custom URLs. Mirror HQ Edge provisioning.

Retry budget: five retries, proposed 120s elapsed recovery budget measured from first eligible failure, checked before further retry/sleep. Do not terminate healthy ongoing reasoning solely due to elapsed recovery time. Avoid nested SDK/client retries. Use an injected monotonic clock (performance.now or equivalent) for live elapsed/deadline comparisons. Parse Retry-After per RFC 9110 as nonnegative delta-seconds or HTTP-date: convert HTTP-date once at receipt using wall time, then store relative monotonic eligibility. Ignore malformed/negative values; past date means immediately eligible. Apply a 24h sanity cap to automatic scheduling: if a valid delay exceeds cap, abandon automatic retry and report a long provider cooldown; never truncate it and send early. Retain the actual representable eligibility deadline without scheduling a long timer; if not representable, require explicit provider recovery/configuration rather than automatic dispatch. If within cap but beyond remaining attempt/elapsed budget, end turn and retain scoped next eligibility for the current process. Use the maximum of applicable account/route Retry-After deadline and breaker cooldown deadline (plus nonnegative recovery jitter where configured), including at half-open and manual Retry. No arbitrary budget resets from profile changes or duplicate clicks. At wake/timer callback recompute eligibility and budget; at most one dispatch, no catch-up loop. OS suspend behavior varies for monotonic clocks; elapsed sleep may consume budget and produce an ordinary terminal failure, never premature send or a retry burst. Wall-clock edits alone must not burn elapsed budget. No new sleep-detection subsystem or persistent cooldown database.

Backend may make one bounded upstream alternate attempt before streaming starts, if already available; account for actual requests. Once response streaming begins, never splice another model response onto it.

### 5.2 Timeout audit

| Control | Initial target |
|---|---|
| HTTP connect | 10s where actual transport supports distinct TCP/TLS deadline |
| Response headers | 30s where separately observable; includes backend queue |
| First meaningful token/reasoning delta | 120s, configurable for slow models |
| Transport idle | 60s if raw activity and heartbeat contract available |
| Semantic stream idle | 300s, reuse existing idle mechanism if appropriate |
| Total request/turn | Retain configurable existing request output/maxTokens and any actual configured turn/run limits; do not cap a long run solely by retry budget |

SSE heartbeat is not model progress, reasoning delta is. Slowly dribbling tokens can defeat semantic idle timeout; rely on existing supported maxTokens and configurable per-request deadline/turn limit if present, not a new mandatory global turn ceiling. Do not repurpose WebSocket connect timeout for HTTP. If adapter cannot observe raw transport activity, document limitation and use supported semantic watchdogs. Backend queue wait (5s maximum) is shorter than response-header deadline (30s); TCP connect measures connection establishment, not application queue wait. If the transport exposes only a combined deadline, verify actual queue + handshake fits it and avoid treating it as a distinct connect timeout. Audit SSE HTTP 200 embedded errors; EOF before expected terminal event, including [DONE] without a finish_reason where required by the OpenAI-compatible protocol; and finish_reason=length with invalid tool JSON. Respect protocol-specific finish semantics and provider compatibility settings, distinguish length from transport failure; do not blindly retry identical length-truncated output. No additional timeout framework.

## 6. Small-scale circuit breaker and concurrency

Implement process-local route health; no Redis or cross-desktop state. Key by normalized endpoint/environment and appropriate route scope. Account quota/credential/context/validation errors excluded; ambiguous account 429 must not trip a shared gateway breaker.

| Policy | Proposed starting value |
|---|---|
| Open | 3 consecutive eligible failures within 60s |
| Initial cooldown | 30s |
| Maximum cooldown | 120s |
| Half-open | One eligible real inference/probe per route and process |
| Local inference concurrency | 2 per DSH process, configurable |
| Recovery jitter | 0–10s |
| Probe | On next eligible demand; optional tiny real completion, single-flight |

When circuit open, fail fast with actionable retry eligibility instead of waiting for a full network timeout. Current turn can end normally and show Retry. An open circuit is not a new parked run. Half-open on next eligible demand; no continuous idle desktop polls. Process terminal outcomes in observation/completion order, once per actual attempt, not request start order. In CLOSED, route-attributable eligible failures increment the consecutive counter; reset on valid success or when the previous eligible failure is outside the 60s rolling observation window (three eligible failures must fall within 60s). Ignore account/local/canceled/unknown-scope outcomes for shared health (neither increment nor clear). Increment a circuit generation on every phase transition, and capture generation on attempt admission. Ignore stale-generation completions for breaker transitions/counters (but settle their own requests and release permits). OPEN cooldown starts at 30s; failed eligible half-open probe doubles to 60 then 120s max; only a valid terminal inference success closes and resets. A half-open noneligible failure or cancellation releases the probe reservation and returns to open with existing cooldown policy, without counting a route failure or declaring success. Half-open may not start before max(cooldownEnd, applicableRetryAfter). Use existing request admission seam where possible. Account auth success or HTTP health check alone is not inference success.

Main agent, subagents and auxiliary calls share inference concurrency; priority foreground turn > subagent > auxiliary, FIFO within each class, non-preemptive. Optional auxiliary work may be deferred/skipped during overload. Acquire only immediately before the actual inference dispatch and release on terminal settlement/cancellation; no slot held during retry backoff, cooldown, tool execution, child-agent completion or other non-inference work. A parent waiting for a child cannot monopolize a permit; tests should run two parents concurrently with child inference. Ensure aborted queued requests remove themselves and disposal releases permits; don't introduce another agent retry loop for auxiliary work or modify tool execution behavior.

At backend, reuse existing ingress/metrics. Start simulated load test with configurable upstream concurrency 50, queue 50 waiting/5s max, adjust based on measured upstream quota and latency. Return structured overload and Retry-After rather than unlimited queue. Cancel disconnected requests where supported. No requirement to serve all 200 simultaneous attempts instantly.

Example: 200 active users / 30s mean inter-request interval × 10s mean inference duration = about 67 average in-flight inference requests, ignoring burst/subagent/retry effects. These values are assumptions, not production measurements.

## 7. Domestic fallback POC

Use existing llm-pi-ai provider profiles, no new provider implementation if compatible.

| Candidate | Endpoint / docs |
|---|---|
| 阿里云百炼 | https://dashscope.aliyuncs.com/compatible-mode/v1 — [official docs](https://help.aliyun.com/zh/model-studio/compatibility-of-openai-with-dashscope) |
| 硅基流动 | https://api.siliconflow.cn/v1 — [official docs](https://docs.siliconflow.cn/) |
| 火山方舟 | https://ark.cn-beijing.volces.com/api/v3 — [official docs](https://docs.volcengine.com/docs/ark/compatible-with-openai-sdk?lang=zh) |
| DeepSeek official | [API docs](https://api-docs.deepseek.com/) |

First POC: 百炼 or 硅基流动. Qualify one actual configured model on mainland network using ordinary chat, streamed tool calls, and a failed multi-step huaqiu/* turn with several prior completed tool calls/results, reasoning blocks and representative image/file content; then select the alternate model and retry in the same conversation. Verify successful request serialization and actual provider response or actionable rejection. A blank-chat test is insufficient; report 400/unsupported reasoning or context behavior and disqualify incompatible fallback routes rather than add cross-model history translation. Check context limits, vision where required, reasoning replay compatibility, auth/quota, actual endpoint reachability and data policy. No guarantee of compatibility simply because a provider advertises OpenAI API support.

Use existing credential store; no shared key embedded into source/binaries. Authorization, data disclosure and charges must be explicit. No unauthorized prompt forwarding. P0 can ship without a paid default fallback if no business approval/credentials: Retry remains available and user-configured providers remain selectable. Independent Huaqiu-managed DR gateway is deferred, not mandatory at 200 users.

## 8. UX

Reuse the existing chat error card and model selector; no dedicated recovery settings page.

Use existing localization system, chat error card and theme tokens rather than another modal. Huaqiu-specific quota and login CTAs remain in dsh-auth; generic recovery text belongs with the generic chat UI. Final P0 copy (localize other supported locales following existing practice):

| Meaning | en | zh-CN |
|---|---|---|
| Initial slow response | Waiting for AI response… | 正在等待 AI 响应… |
| Transient retry | AI connection interrupted. Reconnecting… | AI 连接中断，正在重试… |
| Retry timing | Next retry in {seconds}s | {seconds} 秒后重试 |
| Terminal gateway error | AI service temporarily unavailable. Try again or switch models. | AI 服务暂时不可用，请重试或切换模型。 |
| Local proxy/network failure | Cannot connect through the configured proxy or network. Check your connection. | 无法通过当前代理或网络连接，请检查网络设置。 |
| Retry action | Retry | 重试 |
| Model action | Switch & retry | 切换模型并重试 |
| Stop | Stop | 停止 |
| Retry draft warning | Previous operations may have completed. Check current status before continuing. | 上次操作可能已完成，请先确认当前状态再继续。 |
| Missing attachment | Some original attachments are unavailable. Reattach them or confirm retry without them. | 部分原始附件不可用，请重新添加或确认不带附件重试。 |

During retry, show next attempt time if known; Stop available. Terminal failure shows Retry and Switch & retry; the latter opens existing model picker and only submits after explicit selection and confirmation of the retry draft. Test dark/light theme with existing tokens, keyboard navigation and no gateway-specific modal interruption.
- Auth/quota: retain existing login and subscription CTA.
- New turn retry: distinguish visibly from in-place retry; retain prior failed-turn history and explain that prior operations may have completed. No assertion that project state has been saved/reconciled.
- Composer responsive after failure; user can edit or resend the request. No global blocking dialog for gateway failures. Other conversations and ordinary local workbench remain accessible.
- No task-level Resume button, new persistent recovery state or automatic restart after app relaunch in P0. Existing session persistence is enough.

## 9. Monitoring

One independent low-cost monitor plus existing gateway metrics and DSH analytics is sufficient. From an external host, ideally two independent mainland network locations, run HTTP connectivity checks every 30–60s and tiny real inference requests approximately every 60s, with dedicated limited credentials. Verify terminal response, not just HTTP 200. No user design data.

Notify team chat (企业微信/飞书/钉钉), escalate sustained failure and report recovery. With two healthy probes: alert when both report three consecutive inference failures; one failing probe while other succeeds is a regional warning. Degraded quorum: if one probe fails three times and the other probe heartbeat is missing >3min, alert as unconfirmed/degraded gateway incident; if both heartbeats missing, alert monitoring failure, not confirmed gateway outage. Clear incident after three consecutive successful probes from healthy locations; label degraded quorum explicitly. Use existing monitoring service or small script; no new observability platform.

Track sanitized request failure category, inference latency, retry count, circuit state, overload/queue length, fallback/new-turn retry usage and outcome; offline analytics queue capped at 500 events AND 1 MiB, TTL 7 days, evict oldest first; if existing analytics has stricter caps reuse them. No new persistent analytics subsystem; drop safely if existing storage unavailable. Identify synthetic probes via dedicated authenticated monitoring identity, exclude them from user analytics/user-facing SLA metrics while reporting separate synthetic availability. Never log credentials, prompts or design contents.

## 10. Acceptance criteria

Use existing test framework and a mock OpenAI-compatible streaming server. Fake clocks where feasible; no routine paid API tests. These criteria intentionally cover inference and conversation recovery, not engineering tool/project correctness.

| ID | Scenario | Required outcome |
|---|---|---|
| AC01 | 503 twice then success | Existing same-step retry succeeds, no premature terminal error |
| AC02 | 429 with Retry-After | Minimum delay respected; finish turn/actionable feedback if budget exceeded |
| AC03 | Connection/no meaningful token/idle timeout | Supported deadline triggers; attempt settles and no indefinitely blocked UI |
| AC04 | SSE heartbeat only vs reasoning delta | Heartbeat does not defeat semantic timeout; reasoning counts as progress |
| AC05 | EOF halfway through stream; HTTP 200 SSE embedded error; [DONE] without required finish_reason; length with incomplete tool JSON | Normal failure settlement; stable embedded error classification; no false success or identical length retry |
| AC06 | Auth, quota, 400, context error | No blind retry or shared breaker trip; existing relevant action |
| AC07 | Failure after 50 successful inference/tool steps | Bounded retries; if exhausted, failed turn ends and same session can accept a new request |
| AC08 | Click Retry on failed turn | Original user request and recovery instruction submitted in a normal new turn |
| AC09 | Click Retry repeatedly / Stop in retry | No duplicate pending UI submissions; no further automatic retry after stop |
| AC10 | Switch to configured alternate model after failure | New turn uses the selected model; no same-step model change contract needed |
| AC11 | Reopen saved session after failure | Existing history loads; Retry draft when history supports original request/attachments, otherwise manual resend; no auto-restart |
| AC12 | Circuit opened by repeated eligible errors | Fail fast; half-open admission single-flight; route recovery works |
| AC13 | 20 subagent inference attempts / two parents waiting for child inference | Configured admission bound and priority respected; no deadlock, retry storm or leaked permits |
| AC14 | Missing/unauthorized fallback | No external prompt sent; error and retry path remain |
| AC15 | Gateway returns but account quota exhausted | Existing quota/credential error; no false task-success message |
| AC16 | Standalone master and HQ Edge edge-headless packaged builds | Correct aliases, additive defaults, custom config preserved; retry/model selection using actual embedded UI (manual resend fallback documented) |
| AC17 | Huaqiu gateway unavailable | Chat error local to conversation; ordinary local workbench remains usable |
| AC18 | User changes project or tool fails before retry | Existing behavior allowed; retry prompt asks agent to check current status; no new tool/project logic |
| AC19 | Ordinary non-Huaqiu provider | Existing behavior remains unless opted into generic recovery policy |
| AC20 | Sustained full outage, then service restored | User can start new retry turn after eligibility; no need to recreate session |
| AC21 | Retry a failed Retry turn with image, screenshot and file attachments | One recovery wrapper; original multimodal content preserved or missing data explicitly flagged before submission |
| AC22 | R1 starts before circuit opens and closes via probe, then R1 fails late | Stale generation ignored for breaker; circuit remains CLOSED; R1 still settles |
| AC23 | Local HTTP/SOCKS proxy refuses connection | Local network explanation, no gateway breaker trip or logout |
| AC24 | Wall-clock jump / OS sleep-wake during backoff | Monotonic eligibility and budget reevaluated, no early attempt, duplicate dispatch or catch-up storm; if elapsed budget exhausted terminal error is acceptable |
| AC25 | Canonical overload vs account limit, Retry-After header/date/SSE delay and concurrent completions | Correct scope/eligibility and correlation headers; three qualifying failures in window; 30→60→120s cooldown, no premature half-open |
| AC26 | Gateway request disconnects while queued or streaming | Associated queued/upstream work canceled where supported, correlated logs, no unrelated request cancellation |
| AC27 | Dark/light + zh-CN/en recovery UX; monitoring probe loss and offline telemetry overflow | Correct labels/status and no modal; degraded-quorum alert and bounded queue; synthetic probes excluded from user metrics |

No acceptance gate for exactly-once tool side effects, state reconciliation, interrupted step IDs, project revision locks, or subagent restoration. Existing tool tests must remain green.

### Launch rehearsal

1. Ramp 0→200 active simulated users over 2 minutes, sustain 15 minutes.
2. Burst 200 simultaneous inference attempts; validate bounded admission, queue and overload responses.
3. Simulate 60s and 5-minute gateway outages during a long run; verify in-place retry, terminal failure and ordinary retry turn.
4. Inspect actual upstream request count, retry amplification, P95 latency, memory/queue growth and cancellation. Tune concurrency before release.
5. Test one mainland fallback route with authorized credentials where available. Verify independent alert drill.
6. Smoke test Windows standalone and embedded HQ Edge; avoid regressions on macOS/Linux.

## 11. Task breakdown and release gates

| Owner | Work |
|---|---|
| Developer A | llm-pi-ai timeout/error audit, llm-retry policy, local breaker/admission and mock-server tests |
| Developer B | Chat error recovery actions and normal retry turn, model switch, Huaqiu auth/provider settings, HQ Edge parity |
| Developer C / existing backend support | Domestic provider qualification, gateway overload configuration, analytics, monitoring and launch rehearsal |

No dedicated agent core recovery or hardware engineering developer needed. If two contributors are available, combine backend/POC with existing ops support. Proposed delivery estimate: approximately one engineering week of coding for two developers plus parallel backend/ops support, and 1.5–2 calendar weeks including domestic POC, independent monitoring and full launch rehearsal. Estimate depends on actual UI/adapter seams and provider credentials; prioritize reuse.

Deliver small PRs to appropriate repositories, existing build/typecheck/lint/tests, fault-injection report and launch rehearsal report. No new recovery database or persistent task schema; reuse existing message metadata if available or deterministic wrapper. Report actual commands/results; do not fabricate completion. Rollout stages and reversible configuration where practical.

P0 completion: all applicable inference/chat acceptance tests pass, deterministic fault drills and 200-user load rehearsal completed, selected fallback documented (or fallback-free retry-only mode explicitly retained), no unrelated tools/project changes. P1 features are not release blockers.

## 12. Known limitations and decisions

Revision 2.1 preserves revision 2.0's ordinary retry-turn semantics and out-of-scope project/tool recovery boundary; the review hardens inference, retry UX and operational contracts only. Repeated or failed engineering operations remain possible; the agent's recovery prompt is a heuristic, not transactional reconciliation or guaranteed task continuity. Exact interrupted-step restart and automatic startup resumption are not promised. No source changes, real provider connectivity checks, load tests or runtime tests were performed as part of this specification revision. Defaults and estimates are proposed and should be tuned against measured behavior.

### Existing irreversible-action boundary (verified repository source, not a new requirement)

- PCB: [hardware-artifacts/src/tools.ts](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/blob/main/packages/hardware-artifacts/src/tools.ts) `hardware_place_pcb_order` requires agent-supplied confirm=true, with an explicit user request treated as confirmation; this is not a fresh human confirmation dialog for every attempt. The [PO-01/PO-02 implementation report](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/blob/main/docs/tasks/place-order-po-01-po-02-implementation-report.md) also documents removal of the separate order-panel confirmation in favor of a user click that uploads/creates an order.
- PCBA: [bom/host.ts](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/blob/main/packages/dsh-engineering-workbench/src/bom/host.ts) exposes bom_submit_order with required snapshotId; it describes placing a real order and has no separate confirm argument. Snapshot validation does not establish exactly-once behavior.
- 3D/CNC: [mech-order/host.ts](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/blob/main/packages/dsh-engineering-workbench/src/mech-order/host.ts) creates a temporary quote record and hands off to official quote URL. Final external checkout behavior not verified from plugin source; do not claim a universal confirmation guarantee.
- Existing behavior is unchanged. Duplicate order preparation/submission can occur on a fresh turn, and the prompt asking the model to check/confirm is not a hard safety guarantee. P0 keeps new-turn retry user-initiated with visible warning; no order-tool changes, no exactly-once, transaction/reconciliation or fresh mandatory order confirmation requirements. Any stronger guarantee belongs to a separately scoped ordering feature.

**Definition of done:** transient gateway failures use existing bounded recovery; sustained failures do not block the application; after failure, users can retry the original request in the same conversation, with an instruction to inspect current task status, optionally selecting an authorized alternative model first.
