# Implementation Specification: Install KiCad and SolidCraft from the DSH Desktop Installer

**Repositories**
- Upstream desktop: `deepseek-ai/deepseek-harness`
- Huaqiu toolchain integration: `Huaqiu-Electronics/dsh-pcb-eda`

**Initial scope:** Windows x64 installer. Preserve existing behavior on macOS, Linux, and unsupported Windows architectures.

## 1. Objective

Move the initial KiCad and SolidCraft installation choices from the post-launch Hardware Environment wizard into the native DSH Windows installer.

The installer should offer two independently selectable components:

| Component | Default | User can skip |
|---|---:|---:|
| KiCad | Selected | Yes |
| SolidCraft | Selected | Yes |

The user must be able to explicitly uncheck either component. An unchecked component must not be downloaded, extracted, installed, or registered by this installer run.

The desired experience:

1. User starts the DSH installer.
2. Installer detects whether compatible KiCad and SolidCraft installations already exist.
3. Installer presents the component selection page, with both components selected by default when installation is applicable.
4. Existing compatible installations are reused rather than downloaded again.
5. User confirms installation.
6. DSH and selected toolchains are installed.
7. Installer finishes and optionally launches DSH.
8. DSH discovers the actual installed toolchains and opens without requiring a blocking setup wizard.

This is an optional toolchain provisioning feature, not a prerequisite for installing or launching DSH.

## 2. Architectural boundaries

### 2.1 `deepseek-harness`: desktop installer integration

Owns:
- Native NSIS component-selection UI.
- Selection defaults and user choices.
- Installer-side detection result presentation.
- Calling the toolchain provisioning entry point.
- Progress and failure presentation.
- Installer completion and launch behavior.
- Packaging the required Huaqiu provisioning integration, if needed.

Must not own:
- KiCad or SolidCraft version definitions.
- Download URLs or checksum maintenance.
- Archive extraction and directory layout.
- Toolchain-specific installation algorithms.
- Runtime toolchain availability as a separate source of truth.

Do not implement a second provisioning engine in NSIS.

### 2.2 `dsh-pcb-eda`: toolchain provisioning and runtime integration

Owns:
- Toolchain manifest and supported platform/version definitions.
- Existing installation discovery and compatibility checks.
- Download and SHA-256 verification.
- Extraction, staging, layout and atomic promotion.
- Cancellation, retry and failure reporting.
- Runtime discovery and actual installation paths.
- Settings-based repair and future upgrades.

The existing `packages/dsh-hardware-ui` toolchain controller and Host integration should be reused or refactored into a reusable provisioning service. Do not duplicate its installation lifecycle in the installer.

The installer should call a stable provisioning interface rather than know the internal details of the toolchain implementation.

## 3. Installer UX

### 3.1 Add a native Hardware Environment page

Add a page to the existing Windows NSIS flow, preferably after the welcome/install-directory confirmation and before provisioning begins.

Use the existing installer visual language:
- Native NSIS controls and current light/dark palettes.
- Existing typography, spacing and localization conventions.
- Existing DPI behavior.
- No separate Electron window or browser-based installer UI.

Suggested content:

**Hardware Environment**

Choose the applications to install with Huaqiu DSH.

- [x] KiCad — Install the PCB design application.
- [x] SolidCraft — Install the 3D mechanical design application.

If a compatible installation is detected, show that it will be reused. Do not make the user select a component merely to preserve an already installed application.

The page must allow either component to be unchecked independently.

### 3.2 Selection semantics

- Both components are selected by default when applicable.
- An existing compatible installation is treated as satisfied; do not download or overwrite it unnecessarily.
- An existing incompatible installation must not be silently overwritten. Explain the incompatibility and leave repair/replacement to an explicit user action.
- An unchecked component is not installed by this installer run.
- A component failure must not silently change the selection of the other component.
- Persist the user's selection only as an installer preference or receipt if useful. It must not be treated as proof that a toolchain is installed.

If both components are already satisfied by compatible installations, the page may show their detected status and allow the user to continue without provisioning work.

### 3.3 Back, cancel and retry

- Back returns to the previous installer page without starting provisioning.
- Cancel during provisioning requests cancellation and waits for the provisioning process to reach a safe state.
- Do not terminate an extraction or promotion operation in a way that leaves a partially promoted installation.
- If one component fails, allow the user to retry that component or continue without it.
- Do not force a full DSH reinstall to retry a toolchain.

### 3.4 Localization

Update all shipped installer locale files consistently, including at least:
- `en_US.json`
- `zh_CN.json`

Use the existing installer i18n validation and test workflow. Do not hardcode English strings in NSIS source.

## 4. Provisioning contract

Define a stable installer-to-provisioner contract. The implementation may use a packaged executable, a Node entry point, or another mechanism compatible with the existing desktop packaging model. Select the smallest mechanism that can reliably run before the installed DSH application launches.

The contract must support:

### Input

- Installer-selected components: `kicad`, `solidcraft`.
- Target installation scope and user context.
- Target platform and architecture.
- Optional existing installation information.
- Cancellation signal or equivalent cancellation mechanism.

### Output

For each component independently:
- `already-installed`
- `installed`
- `skipped`
- `failed`
- `cancelled`

Include:
- Detected or installed version.
- Actual installation path.
- Compatibility result.
- Failure category and actionable message.
- Whether retry is safe.

Do not use a single global success boolean to represent both toolchains.

The contract must be versioned. Installer and provisioner versions that are incompatible must fail safely with a clear diagnostic, rather than guessing at the request or response format.

## 5. Manifest and release management

Maintain a single versioned manifest in `dsh-pcb-eda` as the source of truth.

For each toolchain and supported release, define:
- Product identifier.
- Version.
- Supported OS and architecture.
- Download URL.
- Expected SHA-256.
- Archive format.
- Expected extraction layout.
- Installation layout and executable discovery rules.
- Compatibility requirements.
- Whether the distribution may be installed automatically.

Do not duplicate these values in NSIS scripts, locale files, or desktop application code.

Pin versions for each DSH release. Do not resolve an unbounded latest-download URL at installation time.

### Distribution and licensing gate

Before enabling either component by default in a public installer:
- Confirm that Huaqiu has permission to download and install the selected distribution automatically.
- Confirm redistribution rights if the installer bundles the payload.
- Prefer direct downloads from the authorized distribution source when redistribution is not permitted.
- Do not assume that a publicly accessible download URL grants redistribution rights.

If permission is not established for a component, do not ship a default-enabled installation flow for it.

## 6. Installation lifecycle

Use the existing provisioning lifecycle where possible:

`discover → validate → download → verify → extract → layout → promote → discover again`

Requirements:

1. **Discover:** Detect existing installations before downloading.
2. **Validate:** Check version, architecture, executable availability and required layout.
3. **Download:** Use the pinned manifest URL.
4. **Verify:** Verify SHA-256 before extraction.
5. **Extract:** Extract into a staging directory, never directly into the final installation directory.
6. **Layout:** Apply required directory layout and application-specific preparation.
7. **Promote:** Promote the completed staging directory atomically where filesystem constraints permit.
8. **Discover again:** Verify the final installation using the same runtime discovery rules DSH will use.

### Failure handling

- Failed download: preserve the existing installation; allow retry.
- Checksum mismatch: reject the payload and clean up staging data.
- Extraction failure: do not promote partial output.
- Layout failure: retain or clean staging data according to a safe recovery policy; never report success.
- Promotion failure: preserve the previous valid installation.
- Cancellation: clean up temporary data when safe.
- Disk-space or permission failure: report the affected component and actionable reason.

Provisioning KiCad and SolidCraft must be independent. A failure in one must not invalidate a successful installation of the other.

## 7. Installation paths and ownership

Define explicit ownership for toolchain directories.

- Prefer a predictable per-user managed installation location.
- Do not silently replace an installation managed by another application or installed system-wide.
- Do not elevate privileges implicitly.
- Do not modify system PATH or global registry settings unless explicitly required by the product and approved as part of the installation contract.
- Preserve existing user-selected paths when they are valid.
- Record actual paths only after successful installation and post-installation validation.

The runtime must not infer that a toolchain exists merely because a directory exists. Validate the expected executable and compatibility.

### Uninstaller behavior

The DSH uninstaller must not silently remove:
- Existing user-managed KiCad installations.
- System-wide KiCad installations.
- Existing SolidCraft installations not owned by this DSH installation.

For toolchains installed into a DSH-managed directory, define explicit ownership metadata and a documented removal policy before implementing automatic cleanup.

Default policy: uninstalling DSH does not remove external toolchains. Any future managed-toolchain cleanup must be explicit, scoped, and tested independently.

## 8. Runtime integration and first-launch behavior

The actual installed state reported by the DSH Host remains authoritative.

The installer may provide an installation receipt to accelerate discovery, but the Host must verify the actual installation before exposing a toolchain as available.

The current Hardware Environment setup state must be revised.

Existing behavior has a state-model problem:
- `toolchainSetup: 'deferred' | 'complete'` represents wizard disposition.
- `setupComplete(status)` currently requires both KiCad and SolidCraft to be configured, even though SolidCraft is described as optional.

Do not continue treating wizard completion as equivalent to toolchain availability.

### Required behavior

Track independently:
- KiCad availability and actual path.
- SolidCraft availability and actual path.
- User onboarding disposition, if still needed.

A missing optional component must not force the user through a blocking first-launch wizard.

Examples:

| KiCad | SolidCraft | First-launch behavior |
|---|---|---|
| Available | Available | Open workspace |
| Available | Missing | Open workspace; SolidCraft can be configured later |
| Missing | Available | Open workspace; KiCad can be configured later |
| Missing | Missing | Open workspace; show non-blocking setup guidance if appropriate |

The application must support users who deliberately unchecked one or both installer components.

### Settings

Settings remains the place to:
- Discover existing installations.
- Change installation paths.
- Install a missing component.
- Repair an installation.
- Upgrade a managed installation when supported.

Reuse the same provisioning service and manifest used by the installer. Do not create a separate Settings-only installation implementation.

## 9. Preserve upstream installer behavior

The upstream installer is already a customized native NSIS implementation. Keep the new feature within its existing page and lifecycle architecture.

Inspect and modify only the necessary installer integration points, including:
- `apps/desktop/installer/pages.nsh`
- `apps/desktop/installer/lifecycle.nsh`
- `apps/desktop/scripts/installer.nsh`
- `apps/desktop/installer/locales/*.json`
- Installer packaging/preparation scripts where needed.

Do not replace the existing installation progress implementation or native UI with a new framework.

### Huaqiu fork-specific requirement

The Huaqiu fork currently differs behaviorally from upstream:
- It places a launch checkbox on the welcome page.
- It has a separate finish page.
- Its lifecycle and finish-page handling differ from upstream.

Audit these differences before applying upstream changes. Preserve the Huaqiu launch-checkbox behavior unless there is an explicit product decision to change it.

Do not blindly copy upstream installer files over the fork.

## 10. Progress and completion

The installer should present provisioning progress for each selected component.

At minimum, show:
- Current component.
- Current lifecycle phase.
- Download or extraction progress when available.
- Completion or failure status.

Avoid presenting a fabricated percentage when the underlying operation cannot provide reliable progress.

If DSH installation succeeds but one toolchain fails:
- DSH installation remains successful.
- The installer completion page reports the failed component.
- The user can still launch DSH.
- The failure is recoverable from Settings.

The launch checkbox must continue to work with the Huaqiu installer flow.

A failed optional toolchain must never make the installer report that DSH itself failed.

## 11. Testing requirements

### Provisioner tests

Cover:
- Both toolchains absent.
- Both toolchains already installed and compatible.
- One installed, one missing.
- One installed but incompatible.
- User selects only KiCad.
- User selects only SolidCraft.
- User skips both.
- Download failure.
- Checksum mismatch.
- Extraction failure.
- Layout failure.
- Promotion failure.
- Cancellation during download.
- Cancellation during extraction.
- Retry after failure.
- Insufficient disk space.
- Permission failure.
- Unsupported architecture.
- Existing installation outside the managed directory.
- Existing installation must not be overwritten.

### Installer tests

Extend the existing native Windows installer test workflow.

Cover:
- Both components selected by default.
- Either component can be unchecked.
- Both components can be unchecked.
- Existing compatible installations are reused.
- No download occurs for unchecked components.
- One component fails while the other succeeds.
- Toolchain failure does not roll back DSH.
- Launch checkbox still works.
- Back and cancel behavior.
- English and Chinese installer variants.
- Upgrade from an existing DSH installation.
- Existing installation directory validation remains unchanged.

### Runtime tests

Cover:
- Host discovers installations created by the installer.
- Host does not trust an installer receipt without validating the actual installation.
- Missing optional toolchain does not block startup.
- Settings can install or repair a skipped/failed component.
- Runtime discovery works for manually installed toolchains.
- Invalid or stale recorded paths are rejected safely.

### Uninstaller tests

Cover:
- DSH uninstall leaves user-managed KiCad untouched.
- DSH uninstall leaves system-managed KiCad untouched.
- DSH uninstall leaves SolidCraft installations untouched by default.
- Any explicitly owned managed directory is handled only according to the documented removal policy.

## 12. Delivery plan

Implement in the following order.

### Phase A — Contract and state model

In `dsh-pcb-eda`:
1. Audit the existing toolchain controller, Host methods and manifest.
2. Define the reusable provisioning interface.
3. Define per-tool result states and actual installation status.
4. Separate onboarding disposition from toolchain availability.
5. Fix optional SolidCraft semantics in `setupComplete` and first-launch behavior.
6. Add tests for independent toolchain status.

**Acceptance:** The Host can install, discover and validate each toolchain independently without depending on the first-launch wizard.

### Phase B — Installer integration

In `deepseek-harness`:
1. Audit current upstream NSIS page and progress lifecycle.
2. Audit the Huaqiu-specific installer changes.
3. Add the native component-selection page.
4. Package and invoke the provisioner using the versioned contract.
5. Display per-component progress and outcomes.
6. Preserve existing DSH installation and launch behavior.

**Acceptance:** A Windows installer user can independently select KiCad and SolidCraft, and the installer invokes the same provisioning implementation used by DSH Settings.

### Phase C — Release and recovery qualification

1. Confirm download and redistribution permissions.
2. Pin manifest versions and checksums.
3. Verify clean-install and upgrade behavior.
4. Verify partial failure and retry behavior.
5. Verify first launch with all four availability combinations.
6. Verify uninstall ownership boundaries.
7. Run the native installer tests on Windows x64.
8. Document the supported toolchain versions and recovery path.

**Acceptance:** Toolchain provisioning is reliable, optional, independently recoverable, and does not compromise DSH installation.

## 13. Non-goals

Do not include these in this implementation:
- Rewriting the NSIS installer.
- Building a general-purpose package manager.
- Installing arbitrary third-party applications.
- Automatically upgrading toolchains on every DSH launch.
- Requiring both KiCad and SolidCraft for DSH startup.
- Removing user-managed installations during DSH uninstall.
- Adding a cross-platform installer UI for macOS/Linux.
- Replacing the existing Settings-based provisioning capability.

## 14. Final acceptance criteria

The implementation is complete when:

1. The Windows installer presents KiCad and SolidCraft as independently selectable components, both selected by default when permitted and applicable.
2. Unchecking a component guarantees that this installer run does not download or install it.
3. Compatible existing installations are detected and reused.
4. The installer and DSH Settings share the same provisioning implementation and manifest.
5. Download integrity and safe staging/promotion are enforced.
6. A failure in either toolchain never rolls back a successful DSH installation.
7. DSH launches without requiring both toolchains.
8. Actual toolchain availability is determined by Host discovery and validation, not installer selection state.
9. DSH uninstall does not unexpectedly remove external toolchain installations.
10. Existing upstream and Huaqiu installer behavior remains intact outside the explicitly changed flow.