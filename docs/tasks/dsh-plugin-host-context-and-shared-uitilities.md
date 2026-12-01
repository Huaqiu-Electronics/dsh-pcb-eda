# DSH Plugin Host Context & Shared Utilities — Implementation Specification

## Objective

Inspect the DSH source code in:

- DSH fork: `/Users/admin/code/deepseek-harness`
- Hardware Engineering plugin workspace: `/Users/admin/code/dsh-pcb-eda/packages`

Based on the actual DSH architecture, design and implement a new, independently reusable utilities package for DSH plugins.

The immediate requirement is to provide a standardized way for both client-side and server-side plugin code to identify their execution environment:

1. DSH Desktop (Electron desktop application).
2. DSH Server + DSH Web (server-hosted backend and browser frontend).

The new package should be reusable by other DSH plugins without duplicating host detection, runtime checks, shared types, or related utilities.

**This task is not an invitation to redesign DSH's plugin architecture.** Prefer existing DSH conventions, dependency injection, plugin lifecycle, and application composition mechanisms.

---

## Phase 1 — Source Code Inspection

Do not start implementing the abstraction before understanding how DSH actually initializes and loads plugins.

### 1.1 Inspect DSH application compositions

Inspect `/Users/admin/code/deepseek-harness` and identify:

- How DSH Desktop initializes its Electron main process, renderer, and backend/server components.
- How DSH Server initializes its backend independently of Electron.
- How DSH Web initializes the client application.
- Whether Desktop and Web reuse the same frontend application composition.
- Where application-level services and context are registered.
- How plugins are loaded and activated on the client and server sides.
- How Cordis contexts, services, injections, and plugin lifecycle are implemented.
- How desktop-specific services are exposed to renderer-side plugins.
- How client/server communication and remote plugin services are structured.

Pay particular attention to the distinction between:
- Electron main process.
- Electron renderer process.
- Node.js server process.
- Browser runtime.

Do not assume that Electron renderer and Node.js server are the same execution environment.

### 1.2 Inspect existing environment detection

Search for existing implementations or patterns involving:

- `isDesktop`, `isWeb`, `isServer`.
- `process.env` and runtime environment variables.
- `process.versions.electron`.
- Electron APIs and preload bridges.
- `window`, `navigator`, and browser runtime checks.
- DSH application configuration and target-host configuration.
- Desktop-only and server-only plugin registration.
- Capability or feature detection.

Identify existing mechanisms that could be reused.

Do not introduce duplicate detection mechanisms if DSH already provides an authoritative application-level source.

### 1.3 Inspect the plugin workspace

Inspect:

`/Users/admin/code/dsh-pcb-eda/packages`

Understand:

- Existing package naming conventions.
- Package boundaries and dependency relationships.
- pnpm workspace configuration.
- TypeScript configurations and build tooling.
- How packages export client-side and server-side entrypoints.
- How DSH plugins declare dependencies.
- How internal packages are consumed and linked.
- Existing shared types, utility functions, and duplicated environment-detection code.

Identify opportunities for consolidating duplicated utilities into a reusable package.

### 1.4 Produce an architecture audit

Before making structural changes, document:

1. The actual DSH runtime composition for Desktop and Server + Web.
2. The authoritative locations where host identity can be determined.
3. How host information can reach server-side plugins.
4. How host information can reach client-side plugins.
5. Whether the client and server contexts need different implementations.
6. Existing APIs or services that should be reused.
7. Proposed package structure and dependency boundaries.

Reference actual source files and relevant symbols. Avoid speculative architecture descriptions.

---

## Phase 2 — Design the Shared Utilities Package

Create a new standalone package under:

`/Users/admin/code/dsh-pcb-eda/packages`

Provisional name:

`@huaqiu/dsh-plugin-utils`

The final name should follow the conventions discovered during Phase 1.

### 2.1 Core design principles

- Reusable across independent DSH plugins.
- Independent of any specific hardware engineering functionality.
- No direct dependency on Electron in the shared entrypoint.
- No accidental dependency on browser globals in server-side code.
- No unnecessary dependency on the complete DSH application.
- TypeScript-first, with properly exported types.
- Follow existing DSH and workspace package conventions.
- Keep the API small and explicit.
- Prefer dependency injection over global environment inspection.
- Do not introduce another host detection mechanism if the DSH host already provides one.

### 2.2 Host context abstraction

Provide a standardized host context API.

The conceptual contract is:

```ts
type HostDeployment = 'desktop' | 'server';

type HostShell = 'desktop' | 'web';

interface ServerHostContext {
  side: 'server';
  deployment: HostDeployment;
  capabilities: ServerCapabilities;
}

interface ClientHostContext {
  side: 'client';
  shell: HostShell;
  capabilities: ClientCapabilities;
}
```

This is a conceptual starting point, not a requirement to copy the exact implementation.

Inspect DSH's actual plugin context and service registration mechanisms before deciding how to expose this API.

The desired plugin-facing experience should be as simple as:

**Server-side plugin:**

```ts
ctx.host.deployment === 'desktop';
```

**Client-side plugin:**

```ts
ctx.host.shell === 'desktop';
```

Capability-based checks:

```ts
ctx.host.capabilities.localFileSystem;
```

The final API must be consistent with actual DSH context conventions.

### 2.3 Distinguish three concepts

Do not conflate these concepts:

**Deployment identity**

Where the DSH backend is deployed:

- `desktop`
- `server`

**Client shell**

Which UI shell hosts the frontend:

- `desktop`
- `web`

**Capabilities**

Which operations are available in the current execution environment.

For example:

Server capabilities:

- Local/server filesystem access.
- Server-side subprocess execution.
- Server-side project operations.

Client capabilities:

- Desktop IPC.
- Native file dialogs.
- Browser APIs.
- Desktop-specific integrations.

Avoid using a single `isDesktop` flag to represent all three concepts.

### 2.4 Capability design

Capabilities should describe actual available functionality, not merely the application name.

In particular, distinguish resources by execution location:

- User-local filesystem.
- Server filesystem.
- User-local process execution.
- Server process execution.

A server process being able to access its filesystem must not imply that it can access the user's local KiCad projects.

Similarly, client-reported capabilities must not be treated as authorization for privileged server operations.

The server remains responsible for authorization and capability enforcement.

Avoid implementing an elaborate permission framework for this POC. Start with a small, typed capability contract.

---

## Phase 3 — Implement the Package

Implement the new package using the architecture established by the audit.

### 3.1 Package responsibilities

The package should provide:

1. Shared host-context types.
2. Client-side host-context access.
3. Server-side host-context access.
4. Typed capability definitions.
5. Small reusable runtime/environment helper functions where justified.
6. A stable public API for other DSH plugins.

Keep host-context initialization separate from host-context consumption.

The application composition or host bootstrap should own host identity and supply it to plugins.

Individual plugins must not independently infer deployment identity through environment variables, Electron globals, or filesystem heuristics.

### 3.2 Client/server entrypoints

Consider separate entrypoints, following existing workspace conventions:

```text
@huaqiu/dsh-plugin-utils
@huaqiu/dsh-plugin-utils/client
@huaqiu/dsh-plugin-utils/server
```

The root entrypoint should only expose browser-safe and runtime-neutral APIs.

The client entrypoint may expose browser/client-specific helpers.

The server entrypoint may expose Node.js/server-specific helpers.

Do not import Electron or Node.js-only modules from the shared root entrypoint.

Avoid exporting unnecessary abstractions simply to fill out the package.

### 3.3 Host context initialization

Determine the appropriate injection mechanism from the DSH source audit.

Expected ownership:

- DSH Desktop composition supplies desktop deployment identity to the backend.
- DSH Server composition supplies server deployment identity to the backend.
- Desktop renderer composition supplies desktop shell identity to the frontend.
- DSH Web composition supplies web shell identity to the frontend.

If the same frontend composition is reused in Electron and the browser, use the existing shell bootstrap or injection mechanism to supply the distinction.

Do not rely on frontend URL inspection or assumptions about localhost.

Do not make plugins responsible for initializing the host context.

### 3.4 Backward compatibility

- Do not break existing plugin activation or loading.
- Do not require unrelated plugins to migrate immediately.
- Avoid changing DSH core unless integration genuinely requires it.
- If DSH core changes are necessary, keep them minimal and document the exact changes.
- Do not introduce duplicate host context instances or conflicting service registration.

---

## Phase 4 — Integration Validation

Validate the implementation against the following scenarios.

| Scenario | Expected deployment | Expected shell |
|---|---|---|
| DSH Desktop backend | desktop | N/A |
| DSH Desktop renderer | N/A | desktop |
| DSH Server backend | server | N/A |
| DSH Web frontend | N/A | web |

Test that:

1. Server plugins can reliably access deployment identity.
2. Client plugins can reliably access shell identity.
3. Desktop-only capabilities are not exposed in DSH Web.
4. Browser-safe imports work without Electron or Node.js runtime dependencies.
5. Server-side imports do not require browser globals.
6. The shared package can be imported by another workspace plugin.
7. Capability checks behave correctly when a capability is unavailable.
8. Missing or invalid host initialization fails clearly rather than silently assuming Desktop.

Where practical, build and test the package independently.

Add focused unit tests for host context creation, validation, and capability checks.

---

## Phase 5 — Demonstrate Reusability

Use the existing `dsh-pcb-eda` plugin workspace as the first consumer.

Add a minimal integration example demonstrating:

- Server-side detection of Desktop versus Server deployment.
- Client-side detection of Desktop versus Web shell.
- Capability-based feature selection.

Do not unnecessarily refactor the existing Hardware Engineering plugin.

The purpose is to demonstrate that another plugin can consume the shared package without implementing its own environment detection.

---

## Deliverables

1. **Architecture audit:** Actual DSH application composition, plugin lifecycle, host detection, and injection points.
2. **Architecture decision:** Proposed API and explanation of why it fits the existing DSH architecture.
3. **New package:** Independently reusable `@huaqiu/dsh-plugin-utils` (or a better convention-compliant name).
4. **Integration:** Minimal integration with `dsh-pcb-eda` demonstrating client/server usage.
5. **Tests:** Focused tests covering the runtime scenarios.
6. **Documentation:** Package README covering installation, exports, API, and usage examples.

## Constraints

- Work with the actual source code; do not invent DSH APIs.
- Do not rewrite existing DSH application compositions.
- Do not introduce a new cross-process protocol unless the source audit proves it necessary.
- Do not make Electron a dependency of the shared package.
- Do not introduce unnecessary abstractions or speculative future features.
- Follow existing TypeScript, pnpm, lint, build, and test conventions.
- Keep changes focused and independently reviewable.
- Create an atomic Git commit for each meaningful implementation stage.

## Expected Final Report

Report:

1. What was discovered in the DSH architecture.
2. Which existing mechanisms were reused.
3. The final public API and package exports.
4. Files created or modified in both repositories.
5. How Desktop and Server + Web are distinguished.
6. Test and build results.
7. Any DSH core changes required and why.
8. Remaining limitations or follow-up work.

Do not claim successful integration based solely on TypeScript compilation. Demonstrate that the actual Desktop and Server + Web compositions provide the correct host context.