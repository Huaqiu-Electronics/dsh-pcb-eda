# Investigation Spec: Reverse Engineer Embedr's ChatGPT Subscription Integration

## 1. Objective

Investigate the installed Embedr Windows desktop application and establish how it integrates with an existing ChatGPT Plus/Pro subscription without requiring a separate OpenAI API key.

The investigation must identify the actual implementation, not merely infer it from UI text or documentation.

**Target installation:**

```text
C:\Users\yihuo\AppData\Local\Programs\Embedr
```

Application structure:

```text
Embedr/
├── locales/
└── resources/
    ├── app.asar
    └── app.asar.unpacked/
        └── node_modules/
            ├── @lydell/
            │   └── node-pty-win32-x64/
            └── @serialport/
                └── bindings-cpp/
```

The application appears to be Electron-based, with its primary application code packaged in `resources/app.asar`.

## 2. Investigation boundaries

- Read-only inspection of the installed application.
- Do not modify Embedr installation files.
- Do not modify, copy, export, or disclose user authentication tokens, passwords, cookies, or private account data.
- Do not interfere with existing authenticated sessions.
- Do not bypass authentication, subscription checks, usage limits, or access controls.
- Do not make unauthorized API requests using extracted credentials.
- Do not attempt to impersonate Embedr or another client.
- Redact sensitive information in all logs and reports.

The purpose is to understand the architecture and determine whether an equivalent integration can be implemented through supported interfaces.

## 3. Investigation tasks

### Phase A — Electron application inspection

Inspect:

```text
resources/app.asar
resources/app.asar.unpacked/
```

Tasks:

1. Identify the Electron version and application entry points.
2. Extract application source into a temporary investigation directory, without changing the installed application.
3. Identify the frontend framework, main process, preload scripts and renderer architecture.
4. Inspect `package.json` and dependency manifests.
5. Identify authentication-related dependencies and libraries.
6. Locate model provider registration, provider configuration and model selection logic.
7. Identify whether ChatGPT integration is implemented in the Electron main process, renderer, a child process or a separate local service.

Produce an architecture overview with relevant file paths and code references.

### Phase B — ChatGPT authentication flow

Trace the complete connection process shown in the application:

```text
User selects Connect ChatGPT
        |
        v
Embedr initiates authentication
        |
        v
Browser opens ChatGPT authorization page
        |
        v
User authenticates with OpenAI
        |
        v
User approves Embedr
        |
        v
Authorization is returned to Embedr
        |
        v
Embedr establishes authenticated session
```

Determine:

- Is this OAuth 2.0, device authorization, or another authorization protocol?
- Which application or service initiates authorization?
- What is the authorization endpoint?
- Is a client ID used?
- What redirect mechanism is used?
- Is PKCE involved?
- Is the authorization code exchanged by Embedr or a backend service?
- What token types are involved?
- How are access-token expiration and refresh handled?
- Is there a revocation or disconnect mechanism?

Record endpoint names and protocol parameters where they are publicly documented or observable without exposing credentials.

**Important:** Distinguish an actual OpenAI-supported OAuth integration from a proprietary or undocumented authentication mechanism.

### Phase C — Credential storage and lifecycle

Identify how Embedr persists the authenticated connection.

Inspect relevant application code for:

- Electron safeStorage.
- Windows Credential Manager.
- DPAPI.
- OS keychain integration.
- Local application databases.
- Electron userData directory.
- Encrypted configuration files.
- In-memory credential management.

Determine:

1. Whether credentials are stored locally or remotely.
2. Whether tokens are encrypted at rest.
3. Whether tokens are shared with an Embedr backend.
4. Whether refresh happens automatically.
5. What happens after application restart.
6. What happens when the user signs out of Embedr.
7. What happens when ChatGPT authorization is revoked.

Do not retrieve or report actual token values.

### Phase D — ChatGPT request transport

This is the most important phase.

Trace the path from a user prompt in Embedr to the ChatGPT model response.

Identify:

- Provider adapter implementation.
- Request construction.
- HTTP or other transport mechanism.
- Service endpoints.
- Authentication header types.
- Streaming protocol.
- Conversation/session management.
- Tool/function calling support.
- Model discovery and model identifiers.
- Error and rate-limit handling.
- Subscription entitlement handling.

Determine which of the following architectures is actually used:

**Architecture A — Direct subscription-backed requests**

```text
Embedr
   |
   v
ChatGPT subscription authentication
   |
   v
OpenAI service
   |
   v
Model response
```

**Architecture B — Embedr backend proxy**

```text
Embedr Desktop
   |
   v
Embedr Backend
   |
   v
OpenAI service
   |
   v
Model response
```

**Architecture C — Local agent/runtime integration**

```text
Embedr Desktop
   |
   v
Local CLI / Agent Runtime
   |
   v
ChatGPT subscription authentication
   |
   v
Model response
```

**Architecture D — Other**

Document the actual implementation, including any combination of the above.

Do not assume that ChatGPT web sessions, Codex authentication and OpenAI API authentication are interchangeable.

### Phase E — Subscription and usage accounting

Establish how Embedr distinguishes subscription-backed requests from API-key-backed requests.

Investigate:

- How Plus/Pro subscription eligibility is determined.
- Whether subscription plan information is obtained from OpenAI or Embedr.
- How model availability is determined.
- Whether requests consume ChatGPT/Codex subscription limits.
- Whether Embedr applies its own limits.
- How usage errors are surfaced.
- Whether the application has a separate billing or credit system.

Do not infer billing behavior solely from UI labels. Seek implementation evidence or documented behavior.

### Phase F — Comparison with other providers

Identify whether Embedr implements a generic provider interface or separate authentication and transport adapters.

Inspect how it handles:

- OpenAI API keys.
- ChatGPT subscriptions.
- OpenCode subscriptions.
- Other supported AI providers.

Determine whether the ChatGPT integration can be reused through an existing provider abstraction or requires a dedicated runtime.

## 4. Runtime investigation

If static analysis cannot establish the complete request flow, conduct controlled runtime observation.

Use:

- Electron process inspection.
- Child-process inspection.
- Process command-line arguments.
- Localhost connection inspection.
- DNS and network destination metadata.
- Application logs with sensitive fields redacted.

Do not intercept or export authentication tokens, session cookies or private request bodies.

The objective is to establish which processes communicate with which services, and whether a local runtime or backend proxy is involved.

## 5. Deliverables

Create:

### A. `EMBEDR_CHATGPT_INTEGRATION.md`

A technical report containing:

1. Executive summary.
2. Electron application architecture.
3. Authentication sequence diagram.
4. Credential lifecycle.
5. Request transport architecture.
6. Subscription and usage accounting.
7. Provider abstraction.
8. Relevant source files and code locations.
9. Evidence supporting each finding.
10. Unknowns and assumptions.

### B. Authentication sequence diagram

Show the actual sequence between:

- Embedr desktop.
- Browser.
- OpenAI authorization service.
- Embedr backend, if applicable.
- Local agent runtime, if applicable.

### C. Integration feasibility assessment

Classify the findings:

| Capability | Finding |
|---|---|
| Publicly documented integration | Yes / No / Unknown |
| Supported subscription authentication | Yes / No / Unknown |
| Third-party application eligibility | Yes / No / Unknown |
| Local credential management | Yes / No / Unknown |
| Streaming support | Yes / No / Unknown |
| Tool calling support | Yes / No / Unknown |
| Reusable provider implementation | Yes / No / Unknown |
| Compatible with DSH architecture | Yes / No / Unknown |

For every conclusion, include evidence and confidence.

### D. DSH implementation recommendation

Recommend the smallest viable architecture for supporting ChatGPT subscriptions in our DSH fork.

Evaluate these approaches separately:

1. Officially supported OpenAI/Codex integration.
2. Officially supported third-party OAuth integration, if available.
3. Delegating to an officially supported local Codex runtime.
4. Existing OpenAI API-key integration as a fallback.

Do not recommend shipping an undocumented authentication workaround as a production feature.

## 6. Acceptance criteria

The investigation is complete only when the agent can answer:

1. How does Embedr initiate ChatGPT authentication?
2. Who owns the OAuth client and authorization flow?
3. Where are credentials stored?
4. Does Embedr communicate directly with OpenAI?
5. Does it use a local Codex or other agent runtime?
6. Which request protocol and model interface does it use?
7. Why do requests count against ChatGPT subscription limits instead of API billing?
8. Can a third-party application legally and technically implement the same integration?
9. What is the minimum-effort implementation path for DSH?

**Do not implement anything during this investigation.**

First establish the facts, identify the supported integration boundaries, and deliver the technical report. Any subsequent implementation requires a separate decision.