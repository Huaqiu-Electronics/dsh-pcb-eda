# Huaqiu Plugin Manager — DSH Plugin Implementation Specification

## 1. Objective

Implement a new DSH plugin in `dsh-pcb-eda` that provides a hardware-engineer-oriented plugin management experience and integrates with the Huaqiu Plugin Market.

Working package name:

`@huaqiu/dsh-plugin-market`

Confirm naming against existing repository conventions before implementation. Do not create a package named `hardware-engineering` as a DSH plugin.

The new plugin is responsible for:

- Hardware-oriented plugin discovery and management UI.
- Browsing Huaqiu-approved plugins.
- Plugin detail and version selection.
- Sharing eligible installed plugins.
- Host-side ZIP packaging and Datastream upload.
- Direct ZIP URL download and installation.
- Local plugin enable/disable/update/uninstall operations.
- Compatibility checks and local plugin state.

It must integrate with the DSH runtime without depending on npm, Git, or the original DSH plugin index.

## 2. Critical architectural distinction: DSH profile vs plugin

`hardware-engineering` is a DSH profile/package-selection definition, not a plugin.

The profile selects the set of Huaqiu plugins that should be:

1. Included in the desktop installation.
2. Registered as bundled plugins.
3. Activated on first launch according to the profile's initial activation configuration.

The profile must not implement plugin discovery, marketplace APIs, or plugin lifecycle logic.

The new Plugin Manager is itself a DSH plugin and should be selected by the `hardware-engineering` profile, alongside the other Huaqiu plugins.

Conceptually:

```text
DSH Desktop
└── hardware-engineering profile
    ├── @huaqiu/dsh-plugin-market
    ├── @huaqiu/kicad-...
    ├── @huaqiu/pcb-...
    ├── @huaqiu/...
    └── Other selected Huaqiu plugins
```

The list above is illustrative. Use the actual profile selection mechanism in the repository.

Do not duplicate the profile's selected-plugin list inside the Plugin Manager.

## 3. Source investigation before implementation

Inspect the current `dsh-pcb-eda` and `deepseek-harness` source before coding.

Identify:

- The copied DSH Plugin Manager implementation and its current ownership.
- Plugin manifest and entry-point conventions.
- Client/Host plugin architecture.
- Existing plugin enumeration and lifecycle APIs.
- Enable/disable and activation persistence.
- Install, update and uninstall mechanisms.
- Plugin filesystem layout and bundled plugin handling.
- Profile selection and desktop packaging workflow.
- First-launch plugin activation behavior.
- Huaqiu authentication and credential flow.
- Existing `@huaqiu/dsh-plugin-utils` package and its `huaqiu-upload` API.

Produce a short implementation map with exact file paths, symbols, and tests.

Do not invent DSH runtime APIs. Use the actual interfaces exposed by the maintained fork.

## 4. Package organization

Follow the current `dsh-pcb-eda` conventions. The following is a logical structure, not a requirement to create every directory as a separate package.

```text
packages/
└── dsh-plugin-market/
    ├── src/
    │   ├── client/
    │   │   ├── pages/
    │   │   ├── components/
    │   │   └── services/
    │   ├── host/
    │   │   ├── marketplace-api.ts
    │   │   ├── submission-service.ts
    │   │   ├── package-service.ts
    │   │   ├── download-service.ts
    │   │   ├── install-service.ts
    │   │   └── auth-service.ts
    │   ├── shared/
    │   │   ├── contracts/
    │   │   ├── schemas/
    │   │   └── types/
    │   └── index.ts
    ├── test/
    ├── package.json
    └── README.md
```

Keep the client and Host responsibilities separate.

- Client: presentation, user interaction and display of marketplace data.
- Host: authentication, filesystem access, packaging, upload, download, extraction and runtime lifecycle.
- Shared: serializable contracts and validation schemas.

Never put filesystem access, Datastream credentials, artifact download or ZIP extraction in the renderer.

## 5. Plugin Manager UI

Provide a hardware-engineer-friendly interface rather than reproducing the original DSH manager UI unchanged.

The exact design should follow the existing Huaqiu desktop product conventions.

Minimum functional sections:

### Discover

- Browse approved Huaqiu plugins.
- Search and filter by category.
- View plugin name, description, icon, publisher and compatibility.
- Open plugin detail.
- Select a version and install it.
- Distinguish installed, update available and not installed states.

### Installed

- List locally installed plugins.
- Display version and enabled/disabled state.
- Enable and disable.
- Update.
- Uninstall.
- Open plugin details.
- Share eligible plugins.

### Plugin detail

Display:

- Name and description.
- Publisher/attribution.
- Installed version.
- Available versions.
- Compatibility requirements.
- Release notes.
- Install/update controls.
- Enable/disable state.
- Share action when eligible.

The Share action should be attached to the plugin detail experience, not added as a global action to every installed-plugin row without a clear eligibility check.

### Submission status

Show:

- Submission version.
- Submission date.
- Review status.
- Rejection reason or reviewer feedback where available.

Do not implement a separate review UI inside DSH. Review belongs to the marketplace administration portal.

## 6. Marketplace API client

Implement a Host-side client for the versioned API exposed by `huaqiu-plugin-market`.

Use a configurable base URL. Do not hardcode production endpoints into UI components.

Minimum operations:

```ts
interface PluginMarketClient {
  listPlugins(query: PluginListQuery): Promise<PluginListResult>;

  getPlugin(name: string): Promise<PluginDetail>;

  listVersions(name: string): Promise<PluginVersion[]>;

  getVersion(
    name: string,
    version: string,
  ): Promise<PluginVersion>;

  createSubmission(
    input: CreateSubmissionInput,
  ): Promise<Submission>;

  getSubmission(id: string): Promise<Submission>;
}
```

Define request and response types from the marketplace OpenAPI contract. Prefer generated TypeScript types or shared Zod-compatible contracts rather than independently duplicating the API schema.

Requirements:

- Handle authentication and authorization failures.
- Handle network errors and timeouts.
- Support cancellation where the Host framework allows it.
- Handle pagination.
- Validate server responses at the API boundary.
- Never expose credentials in renderer-visible data.
- Do not treat a catalog listing as installation authorization; retrieve the selected version's installation metadata before downloading.

## 7. Authentication

Integrate with the existing DSH/Huaqiu authentication mechanism.

Inspect and reuse the existing Host authorization and credential APIs, including the existing `ctx.authorization.registerFlow` and `ctx.credentials` patterns where applicable.

Requirements:

- The plugin can browse public catalog information without login if the marketplace permits it.
- Sharing requires authenticated contributor identity.
- Submission status requires appropriate authenticated access.
- Credentials remain in the Host.
- Do not store tokens in plugin configuration, browser local storage, package manifests or logs.
- Do not require users to authenticate with GitHub or npm.

Do not create a second Huaqiu login system.

## 8. Sharing an installed plugin

The Share workflow packages a distributable plugin artifact. It does not upload a running process, runtime state, or the entire installation directory indiscriminately.

### Eligibility

Use the actual DSH bundle source metadata to classify installed plugins.

Initial policy:

- Registry-installed package with a valid distributable identity: potentially eligible after resolving the actual distributable artifact.
- Git-installed package: eligible only when its source and exact revision can be established and redistribution is authorized.
- `link:` development checkout: not eligible for normal installed-plugin sharing.
- `file:` installation: not eligible by default; offer an explicit source-submission flow only if implemented.
- Installation-owned, bundled or system plugins: not eligible for ordinary user sharing.
- Unknown source: do not guess. Mark as unsupported.

Do not assume the resolved runtime directory is the original distributable package.

### Package preparation

Reuse the existing utility:

```ts
import {
  uploadZip,
  selectDistributablePluginFiles,
} from '@huaqiu/dsh-plugin-utils/huaqiu-upload';
```

Follow its actual API and tests.

The default distributable allow-list should include the intended runtime package contents, such as:

- `package.json`
- `cordis.patch.yml`
- `README*`
- `lib/**`
- Locale JSON files.
- Supported icon assets.

Exclude by default:

- `node_modules/`
- `.git/`
- `.plugin-manager/`
- Credentials: `.env*`, `.npmrc`, `.yarnrc`, `.netrc`.

Everything else ships, including `src/`, tests, docs, lockfiles and build
configuration.

> **Implementation note (what the lists above turned into).** They are
> illustrative, not the shipped rule. Read as an allow-list, they assumed every
> plugin is a compiled `lib/` package: a theme shipping `index.js`, `client.js`,
> an HTML/JS runtime under `tavern/` and media under `assets/` lost its entry
> point, and the marketplace correctly refused the artifact ("the declared entry
> point is missing"); `dsh-tiny-aquarium` lost `src/` and `presets.json` the same
> way. The shipped rule is therefore **package the package directory as it is**,
> minus `node_modules/`, `.git/`, `.plugin-manager/` and credential files
> (`.env*`, `.npmrc`, `.yarnrc`, `.netrc`). `src/`, tests, docs and lockfiles are
> included: the publisher decides what their artifact contains, and the only
> things dropped are the ones that are never artifact content.

### Archive safety

Before packaging:

- Require normalized relative POSIX entry paths.
- Reject absolute paths, drive-letter paths and `..` segments.
- Resolve symlinks and reject targets outside the package root.
- Reject unsupported file types.
- Avoid duplicate ZIP entry names.
- Enforce total file count and size limits.

Use a deterministic archive layout and filename.

### Upload and submission

1. Resolve the selected plugin's identity and version.
2. Determine eligibility.
3. Show the contributor the package identity, version and intended distributable contents.
4. Generate the ZIP on the Host.
5. Calculate SHA-512 from the actual ZIP bytes.
6. Upload with `uploadZip` or `uploadArchive`.
7. Obtain the Datastream artifact URL.
8. Call the marketplace submission API with the artifact URL, digest, manifest and metadata.
9. Display the returned submission status.

The upload utility is transport functionality. Do not put marketplace approval rules inside it.

Handle Datastream business errors even when HTTP status is 200. A successful upload must require both the expected HTTP status and successful response business code, as specified by the existing utility.

If upload succeeds but submission creation fails, preserve enough non-sensitive local context to let the user retry submission without unnecessarily re-uploading the artifact. Do not silently publish or mark the submission successful.

## 9. Direct ZIP URL installation

Do not use npm, Git, or the DSH plugin index.

The installation source is the immutable ZIP URL returned by the marketplace API.

Implement the following Host-side pipeline:

```text
Get version metadata
       |
       v
Validate metadata and compatibility
       |
       v
Download ZIP
       |
       v
Verify SHA-512 and size
       |
       v
Inspect archive entries
       |
       v
Extract into staging directory
       |
       v
Validate plugin manifest
       |
       v
Register/install version
       |
       v
Enable on user request
```

### Download

- Download through the Host.
- Apply timeout and maximum-size limits.
- Support cancellation.
- Restrict URL schemes to HTTPS in production.
- Prevent redirects to disallowed hosts or private network addresses.
- Do not send Huaqiu authentication tokens to artifact storage unless explicitly required by the storage contract.

### Integrity

- Calculate SHA-512 over downloaded bytes.
- Compare against the marketplace API value.
- Reject missing or mismatched checksums.
- Do not extract before integrity verification succeeds.

### ZIP validation

Reject:

- Absolute paths.
- Path traversal.
- Duplicate normalized paths.
- Symlinks or unsupported entry types.
- Unexpected archive roots.
- Excessive file counts.
- Excessive expanded size.
- Excessive compression ratios.
- Invalid or missing package manifests.

Enforce limits for compressed size, expanded size, file count and processing time.

### Extraction and installation

- Extract into a dedicated staging directory.
- Ensure every destination path remains under the staging root.
- Validate the expected package layout.
- Validate the plugin identity and version against marketplace metadata.
- Validate compatibility before registration.
- Commit the installation atomically using the filesystem capabilities available on the target platform.
- Never overwrite an active version in place.
- Retain the previous installed version until the new version has passed validation and activation checks.
- Clean up failed staging directories safely.

The marketplace's approval status does not remove the need for local archive validation.

## 10. Local plugin lifecycle

The new manager must own the user-facing workflow, but should reuse DSH runtime lifecycle APIs where they are appropriate and stable.

Support:

- Installed plugin enumeration.
- Install.
- Enable.
- Disable.
- Update.
- Uninstall.
- Version inspection.
- Compatibility checks.

Keep the following operations distinct:

- Downloading an artifact.
- Verifying an artifact.
- Installing a package.
- Registering a package.
- Enabling a plugin.
- Activating a plugin in the runtime.

Do not assume installation automatically means activation.

Persist local state using the established DSH mechanisms where possible. Avoid creating a second independent source of truth for plugin enabled state.

For update:

1. Download the new version.
2. Verify and stage it.
3. Validate compatibility.
4. Preserve the current version.
5. Switch versions.
6. Activate through the DSH runtime lifecycle.
7. Roll back if activation fails.

For uninstall, do not remove user data or configuration that is not owned by the plugin package.

## 11. Profile and desktop packaging integration

This is a mandatory integration requirement.

The `hardware-engineering` profile is the authority for the set of plugins bundled with the desktop distribution.

> Status (2026-12-10): this selection is deferred — the online marketplace
> backend is not live yet, so `@huaqiu/hardware-engineering` no longer declares
> the `huaqiu-plugin-market` row or its dependency. Restore both when the
> backend is ready.

The profile must select:

- `@huaqiu/dsh-plugin-market` (deferred, see above).
- Other required Huaqiu plugins.
- Their required versions and any relevant platform constraints.

Use the actual DSH profile/package-selection and desktop bundling mechanisms discovered in source investigation.

The profile must not download the marketplace catalog or install plugins dynamically during first launch.

### Build-time behavior

The desktop packaging workflow must:

1. Resolve the selected plugins for the `hardware-engineering` profile.
2. Resolve their exact package versions.
3. Include their distributable runtime packages in the desktop installation.
4. Record enough metadata to identify the bundled versions and profile selection.
5. Validate that required plugins are present in the final package.

Avoid depending on an external marketplace connection during desktop installation.

### First-launch behavior

On first launch:

- Register the selected bundled plugins with the local DSH runtime.
- Activate the selected plugins according to the profile's initial activation policy.
- Ensure the Plugin Manager is available.
- Avoid downloading or reinstalling packages that are already bundled.
- Avoid activating the same plugin twice.
- Preserve the user's subsequent enable/disable preferences across normal restarts and upgrades.

Define how first-launch initialization is detected using the existing DSH runtime/profile mechanisms. Do not use a fragile "plugin directory exists" test as the sole indicator.

### Separation of concerns

The profile determines the initial bundled plugin set.

The Plugin Manager manages the local installed plugin set and marketplace additions after installation.

Do not let the marketplace silently change the desktop's build-time profile selection.

## 12. Marketplace version and update behavior

The marketplace may publish new versions independently of desktop releases.

The Plugin Manager should:

- Compare installed versions with approved versions.
- Display update availability.
- Allow the user to select an approved version.
- Enforce compatibility before installation.
- Keep updates separate from enable/disable state.
- Never silently replace a plugin while it is running.

For plugins bundled by the desktop profile, define the update policy explicitly. A user-installed newer version should not be silently downgraded by a subsequent desktop launch or profile initialization.

## 13. Compatibility

Validate:

- DSH runtime compatibility.
- Plugin Manager compatibility.
- OS/platform requirements.
- Required native binaries or external dependencies where declared.
- Required capabilities and permissions where supported by the DSH runtime.

The marketplace metadata and local package manifest must agree on identity and version.

Do not assume all plugins have identical platform support.

## 14. Testing

Minimum tests:

### Marketplace client

- Catalog response validation.
- Pagination.
- Authentication handling.
- Network failure.
- Timeout and cancellation.
- Invalid installation metadata.

### Sharing

- Eligible and ineligible source classification.
- Package allow-list.
- Excluded user data.
- Symlink escape rejection.
- Path traversal rejection.
- Deterministic ZIP output where supported.
- Datastream success and business failure.
- Submission retry after upload.

### Installation

- Valid ZIP.
- Invalid ZIP.
- Incorrect digest.
- Oversized archive.
- Path traversal.
- Duplicate paths.
- Invalid manifest.
- Identity/version mismatch.
- Incompatible plugin.
- Failed extraction cleanup.
- Atomic update.
- Activation failure and rollback.

### Runtime lifecycle

- Enumeration.
- Enable/disable persistence.
- Uninstall.
- Restart behavior.
- Existing plugin state migration where applicable.

### Desktop profile integration

- Selected plugins are present in the final desktop package.
- Unselected plugins are not accidentally bundled.
- Plugin Manager is included.
- First-launch activation works.
- Subsequent launches do not repeat initialization.
- User preferences survive restarts and desktop upgrades.

Use the existing DSH test infrastructure and add integration tests for the real Host/runtime boundary.

## 15. Non-goals

- Do not implement the marketplace backend in this repository.
- Do not create a `hardware-engineering` DSH plugin.
- Do not reuse the original DSH plugin index as the Huaqiu catalog.
- Do not install through npm or Git.
- Do not expose filesystem operations in the renderer.
- Do not implement review or approval UI.
- Do not create a second authentication system.
- Do not let the marketplace manage local runtime state.
- Do not rewrite unrelated DSH runtime components.
- Do not change the profile mechanism merely to support this plugin unless source investigation demonstrates that a minimal extension is necessary.

## 16. Acceptance criteria

1. The new Huaqiu Plugin Manager is a valid DSH plugin.
2. It provides Discover, Installed, Detail and Share experiences.
3. It consumes the versioned Huaqiu Marketplace API.
4. It uploads distributable ZIP artifacts through the existing Datastream utility.
5. It submits artifact references to the marketplace.
6. It installs approved plugins directly from ZIP URLs.
7. It verifies artifact integrity and validates ZIP contents before extraction.
8. It supports local enable/disable/update/uninstall through the DSH runtime.
9. The `hardware-engineering` profile selects the Plugin Manager and the other required Huaqiu plugins.
10. The selected plugins ship with the desktop installation.
11. Selected plugins are registered and activated on first launch.
12. Normal restarts do not repeat first-launch initialization or reset user preferences.
13. The marketplace and DSH plugin can be developed, tested and released independently.