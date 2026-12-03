# DSH Plugin Market POC — Source Code Evidence Investigation

**Phase:** 0 — Read-only source investigation  
**Target repository:** `/Users/admin/code/deepseek-harness`  
**Deliverable:** `docs/research/huaqiu-plugin-market-source-audit.md`  
**Implementation status:** No implementation authorized

## 1. Objective

Inspect the current DSH source code and produce sufficient implementation evidence for extending the existing DSH Plugin Manager with a Huaqiu community sharing experience.

The proposed POC has two user-facing capabilities:

1. **Installed Plugins:** Continue using the existing DSH Plugin Manager to install, enable, disable, and manage local plugins. Add an action to share an eligible installed plugin with Huaqiu.
2. **Community Plugins:** Add a discovery page showing plugins approved and published by Huaqiu, allowing users to install them through existing DSH mechanisms.

Huaqiu owns submission, review, metadata, and distribution governance. DSH owns local plugin installation and runtime lifecycle.

**Do not implement anything in this investigation.**

## 2. Repository and investigation constraints

Target repository:

```text
/Users/admin/code/deepseek-harness
```

Use the currently checked-out source as the authority.

Requirements:

- Inspect actual implementation, not just README or documentation.
- Trace execution paths from UI to backend and filesystem/package operations.
- Record exact file paths, symbols, line ranges, and relevant call chains.
- Identify upstream versus Huaqiu fork modifications where Git history can establish them.
- Distinguish confirmed behavior, inferred behavior, and missing evidence.
- Do not assume official DSH documentation describes the current fork accurately.
- Do not modify source files, manifests, lockfiles, generated artifacts, or Git state.
- Do not introduce new dependencies or run destructive commands.
- Run only safe read-only tests or existing inspection commands where useful.

The investigation must produce an English Markdown report.

## 3. Investigation areas

### A. Repository architecture and plugin subsystem ownership

Establish the architecture relevant to plugin management.

Inspect:

- Desktop application architecture and renderer entry points.
- Main process and backend service architecture.
- Plugin manager modules and their dependencies.
- Plugin-related IPC, RPC, HTTP, and internal service interfaces.
- Shared types and schemas between frontend and backend.
- Existing plugin discovery and management UI routes.
- Existing plugin-related configuration and persistence.

Answer:

1. Which subsystem owns the authoritative installed-plugin state?
2. Which subsystem owns plugin enable/disable state?
3. Which subsystem performs actual package installation and removal?
4. Which subsystem discovers available plugins?
5. Which operations are renderer-only, main-process-only, or shared?
6. Are plugin management capabilities available in Desktop only, or also Web/Server?
7. Which existing extension points allow adding Huaqiu functionality without modifying core plugin lifecycle behavior?

Provide an architecture diagram and relevant source references.

### B. Plugin identity, manifest, and package structure

Establish the actual DSH plugin identity model.

Inspect:

- Plugin manifest schema.
- `package.json` conventions.
- `dsh.bundle` definition.
- Plugin identifiers and package names.
- Plugin version handling.
- Plugin author and repository metadata.
- Plugin dependency declarations.
- Plugin entry points.
- Client-side and server-side plugin declarations.
- Plugin package validation.

Answer:

1. What uniquely identifies a plugin inside DSH?
2. Does DSH use npm package name, manifest ID, directory name, or another identifier?
3. Is there an independent plugin ID?
4. Which metadata is required and which is optional?
5. Is the plugin version sourced from `package.json` or another manifest?
6. Can the same plugin be installed from different sources?
7. Does DSH distinguish plugin identity from installation source?
8. Does a plugin package contain enough information to redistribute it independently?

Provide the actual schema and representative source examples.

Do not propose a new identity model. First establish what already exists.

### C. Installed plugin discovery and local filesystem representation

This is particularly important for the Share action.

Trace how DSH discovers installed plugins and resolves their physical locations.

Inspect:

- Plugin installation directories.
- Runtime home and plugin home configuration.
- Package-manager installation locations.
- Global and local plugin installation.
- Symlinks and package references.
- npm cache or package-store references.
- Development-mode plugin paths.
- Plugin metadata persistence.

Answer:

1. How does DSH enumerate installed plugins?
2. Does it retain the original installation source?
3. Can it resolve the actual installed package directory?
4. Does it know whether a plugin originated from npm, Git, local development, or another source?
5. Can it identify the original source archive?
6. Can it reliably retrieve the installed plugin's original package version?
7. Are installed plugins stored as complete package directories or references to external locations?
8. Can the package directory be safely archived and redistributed?
9. Which installed plugin types cannot be shared?

Explicitly classify sharing eligibility:

| Plugin type | Can DSH locate it? | Can it be packaged? | Evidence / limitation |
|---|---|---|---|
| npm-installed | Investigate | Investigate | |
| Git-installed | Investigate | Investigate | |
| Local development | Investigate | Investigate | |
| Bundled plugin | Investigate | Investigate | |
| Remote-only plugin | Investigate | Investigate | |

Do not assume that an installed directory is equivalent to the original distributable source.

### D. Existing enable/disable lifecycle

Trace the actual enable/disable implementation.

Inspect:

- UI controls.
- Backend operations.
- Configuration changes.
- Plugin registry updates.
- Runtime reload/restart requirements.
- Plugin activation and deactivation.
- Error handling and rollback behavior.

Answer:

1. Is enable/disable a persisted configuration change?
2. Does it install or uninstall anything?
3. Does disabling immediately unload a plugin?
4. Does enabling require a reload or restart?
5. Are disabled plugins still included in plugin discovery?
6. Can plugin state be changed independently per host or profile?
7. Are there restrictions on disabling bundled plugins?
8. What happens if a plugin fails to activate?

The Huaqiu implementation must reuse these semantics rather than introducing its own enabled state.

### E. Existing plugin installation and update mechanism

Trace the entire installation flow.

Inspect:

- Plugin discovery results.
- Installation confirmation.
- Package source resolution.
- npm installation commands and options.
- Git installation behavior.
- Dependency resolution.
- Version selection.
- Package validation.
- Installation directories.
- Installation errors and rollback.
- Plugin update and uninstall operations.

Answer:

1. Which package source types are actually supported?
2. Does DSH support custom npm registries?
3. Can a plugin index specify a registry independently?
4. Does DSH install exact versions or version ranges?
5. Can the index pin an immutable package version?
6. What happens when a package version is updated upstream?
7. How does DSH distinguish update availability from installed version?
8. Can an approved Huaqiu plugin be installed without requiring npm authentication?
9. Does installation work with the configured mainland China network environment?
10. Can the existing installer handle Huaqiu-hosted package artifacts without modifications?

Record actual command arguments and source resolution behavior where possible.

### F. Custom plugin indexes and discovery

Investigate the complete custom plugin index implementation.

Inspect:

- Index JSON schema.
- Index URL configuration.
- Built-in indexes.
- User-added indexes.
- Index loading and refresh.
- Index caching.
- Index validation.
- Plugin merging and deduplication.
- Category and label handling.
- Version and compatibility filtering.
- Source resolution.
- Index removal.
- UI rendering.

Answer:

1. What is the exact index schema?
2. Can Huaqiu publish a standalone static JSON index?
3. Can Huaqiu add editorial metadata through supported index fields?
4. Can the index distinguish Huaqiu Verified, Huaqiu Recommended, and Community plugins?
5. How are duplicate plugins handled across indexes?
6. Can a plugin appear in multiple indexes?
7. Can Huaqiu's index coexist with existing official and user-added indexes?
8. Can the current UI distinguish Huaqiu's catalog from other indexes?
9. What happens when the index is unavailable?
10. Can the index be updated without restarting DSH?

Include the actual schema and a representative index entry taken from the current source.

Do not assume custom index functionality exists merely because it is documented.

### G. Plugin Manager UI extension points

Inspect the existing plugin management UI.

Identify:

- Installed plugin list.
- Discover or marketplace page.
- Plugin detail views.
- Plugin cards.
- Search and category filtering.
- Enable/disable controls.
- Install/update/uninstall actions.
- Dialogs and notifications.
- Navigation and routing.
- Existing empty states.

Answer:

1. Can the existing Installed Plugins page expose a Share action?
2. Can Community Plugins be introduced as another page or tab?
3. Can existing plugin cards be reused?
4. Can Huaqiu trust labels be displayed without changing the core plugin model?
5. Can installed and community-listed versions be reconciled in the UI?
6. What frontend components and state-management mechanisms should be reused?
7. Which components are shared with other application surfaces?

Provide concrete file paths and component names.

Avoid proposing a redesigned marketplace UI at this stage.

### H. Existing authentication and network infrastructure

Investigate the authentication and network capabilities available to the Huaqiu integration.

Inspect:

- Existing Huaqiu login integration.
- User identity propagation.
- Access token storage.
- HTTP clients and API service conventions.
- Proxy support.
- Upload handling.
- Network timeout and retry mechanisms.
- Desktop and Web authentication differences.

Answer:

1. Can the current authenticated Huaqiu user be identified from the plugin manager?
2. Can an existing access token authorize a plugin submission?
3. Where should authentication occur?
4. Does DSH already have reusable multipart upload or file-transfer support?
5. How are large uploads handled?
6. What happens when a user is offline?
7. Are there restrictions on accessing Huaqiu services from DSH Web or Server?

Do not introduce a second authentication mechanism if the existing Huaqiu integration can be reused.

### I. Security and package-sharing boundaries

Inspect actual plugin packaging and runtime behavior to establish the risks of sharing installed plugins.

Investigate:

- Plugin package contents.
- Dependency directories.
- Build scripts and install scripts.
- Credentials and configuration storage.
- Runtime data locations.
- Local databases and caches.
- Symlinks and path traversal risks.
- Native binaries.
- Environment-dependent files.
- Package extraction and validation.

Answer:

1. Which files should be included in a distributable package?
2. Which files must be excluded?
3. Does DSH have an existing packaging or archive utility?
4. Are symbolic links handled safely?
5. Can a malicious plugin archive escape the intended extraction directory?
6. Can a plugin contain private credentials or local user data?
7. Is there an existing integrity verification mechanism?
8. Can Huaqiu review the exact artifact that DSH will install?

Pay particular attention to the distinction between:

- Original plugin source.
- Installed package contents.
- Generated build output.
- User-specific runtime data.

The investigation must not assume that uploading an installed directory is safe.

### J. Compatibility and testing

Inspect:

- DSH version detection.
- Plugin engine compatibility.
- Manifest compatibility declarations.
- Platform-specific installation behavior.
- Windows/macOS/Linux differences.
- Existing plugin manager tests.
- Integration and end-to-end tests.

Answer:

1. How is DSH version compatibility declared?
2. How is compatibility enforced?
3. Are platform-specific plugin dependencies supported?
4. Can Huaqiu publish a package compatible with multiple DSH versions?
5. Which existing tests cover installation, enable/disable, and index discovery?
6. What additional test seams are available for the Huaqiu sharing integration?

## 4. Required implementation feasibility analysis

After completing the source investigation, evaluate the following proposed POC operations.

| Operation | Expected implementation owner | Investigation result |
|---|---|---|
| Enumerate installed plugins | Existing DSH | |
| Resolve distributable package | Existing DSH or adapter | |
| Select plugin for sharing | DSH UI | |
| Generate submission archive | Huaqiu integration | |
| Authenticate submitter | Existing Huaqiu auth | |
| Upload package | Huaqiu API | |
| Review submission | Huaqiu backend | |
| Publish approved package | Huaqiu distribution | |
| Generate plugin index | Huaqiu backend | |
| Discover approved plugins | Existing DSH index mechanism | |
| Install community plugin | Existing DSH installer | |
| Enable/disable installed plugin | Existing DSH manager | |

For every operation, classify the result as:

- **Existing:** Reusable without changes.
- **Extension:** Requires an adapter, UI extension, or additional API.
- **Modification:** Requires changing existing DSH behavior.
- **New:** No suitable implementation exists.
- **Unknown:** Insufficient source evidence.

For every Extension, Modification, New, or Unknown result, provide the precise reason.

## 5. Required source evidence format

Every important conclusion must be supported by source references.

Use this format:

```text
File: src/path/to/file.ts
Symbol: PluginManager.install
Lines: 120-168

Observed behavior:
- Resolves the package source.
- Invokes the package installer.
- Updates installed plugin state.

Relevance:
- Huaqiu Community Plugins can potentially reuse this operation.

Confidence:
- Confirmed
```

Use these confidence levels:

- **Confirmed:** Directly established by implementation.
- **Inferred:** Strongly suggested by implementation but not explicitly guaranteed.
- **Unknown:** Cannot be established from inspected source.

Do not use documentation-only evidence for conclusions about runtime behavior when the implementation can be inspected.

## 6. Required deliverable structure

Create:

```text
docs/research/huaqiu-plugin-market-source-audit.md
```

The report must contain:

1. Executive summary.
2. Repository architecture and plugin subsystem map.
3. Plugin identity and manifest findings.
4. Installed plugin representation and source resolution.
5. Enable/disable lifecycle.
6. Installation, update, and uninstall mechanisms.
7. Custom plugin index schema and behavior.
8. Plugin Manager UI extension points.
9. Authentication and network capabilities.
10. Package-sharing security considerations.
11. Compatibility and testing infrastructure.
12. POC feasibility matrix.
13. Recommended implementation boundaries.
14. Missing evidence and unresolved questions.
15. Appendix: key files, symbols, and source references.

Include Mermaid diagrams where they help explain actual execution flows.

## 7. Expected final recommendations

The investigation must conclude with evidence-based answers to these questions:

**Question 1 — Sharing**

Can the existing Plugin Manager reliably package an installed plugin for submission, or must the sharing workflow retrieve its original source separately?

**Question 2 — Installation**

Can Huaqiu publish approved plugins through the existing custom index and package installer without modifying DSH's installation protocol?

**Question 3 — Identity**

Can the existing package name and version serve as the initial marketplace identity, without introducing a separate plugin ID?

**Question 4 — UI**

What is the smallest change required to introduce:
- Share plugin from Installed Plugins.
- Community Plugins discovery.

**Question 5 — Integration boundary**

Which changes belong in the Huaqiu DSH fork, and which should remain in the Huaqiu backend?

**Question 6 — Upstream compatibility**

Which changes can be implemented as isolated extensions, and which would require modifications to DSH core behavior?

**Question 7 — POC risks**

What are the three to five most significant technical risks that must be resolved before implementation?

## 8. Explicit non-goals

Do not:

- Implement the marketplace.
- Build a new plugin manager.
- Introduce a new plugin identity system.
- Implement a new plugin installer.
- Build an npm registry.
- Build a new authentication system.
- Modify the DSH plugin manifest.
- Modify the DSH package installation protocol.
- Introduce a new frontend framework or dependency.
- Refactor unrelated plugin management code.
- Make speculative recommendations unsupported by source evidence.

## 9. Completion criteria

The investigation is complete only when:

- The existing plugin lifecycle is understood from UI to runtime.
- Installed plugin filesystem representation is established.
- Package redistribution feasibility is demonstrated or its limitations are documented.
- The exact custom index schema and installation behavior are established.
- The smallest UI extension points are identified.
- Authentication and upload integration possibilities are established.
- Security boundaries for sharing local plugin contents are documented.
- Every major conclusion has source-level evidence.
- The POC feasibility matrix is complete.
- Unresolved questions are explicitly listed.

**Final instruction:** This is an evidence-gathering task, not a design or implementation task. Do not start coding. If a behavior cannot be established from source, report it as unknown rather than inventing an implementation assumption.