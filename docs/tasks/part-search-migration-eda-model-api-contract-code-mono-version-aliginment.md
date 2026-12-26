# Code Specification: Part Search Migration, EDA Model API Contract, Review Core and Monorepo Version Alignment

## 1. Objective

Complete the remaining architectural work in `Huaqiu-Electronics/dsh-pcb-eda` following the recent plugin decomposition.

The implementation must establish:

1. An internally maintained `@huaqiu/part-search` workspace package that replaces the existing external dependency.
2. A backend-controlled EDA model download contract where STEP is excluded by default and can be explicitly requested.
3. A shared KiCad review core, removing cross-package private source imports.
4. Verified `huaqiu_pn` identity handling for imported KiCad symbols.
5. A practical verification of schematic-generation delegation compatibility.
6. A single repository release version shared by every Huaqiu-owned workspace package.
7. No unnecessary changes to the existing plugin architecture, client behavior, or build workflow.

The primary implementation repository is:

`Huaqiu-Electronics/dsh-pcb-eda`

The existing implementation to migrate from is:

`/Users/admin/code/hq-edge/packages/part-search`

The new package must retain its npm identity:

`@huaqiu/part-search`

## 2. Scope and priority

| Priority | Work item | Requirement |
|---|---|---|
| P1 | Internal `@huaqiu/part-search` migration | Required |
| P1 | STEP availability contract | Required |
| P2 | Shared KiCad review core | Required |
| P2 | Symbol `huaqiu_pn` validation | Verify current behavior; fix only if necessary |
| P2 | Schematic delegation compatibility | Verify both runtimes; no unnecessary redesign |
| P3 | Archive and STEP SHA-256 metadata | Deferred |
| P3 | Scoped builds for local linking | Deferred |
| P1 | Repository-wide shared version | Required |

Priority indicates implementation importance, not a requirement to redesign all related packages.

---

# 3. P1 — Migrate `@huaqiu/part-search` into the monorepo

## 3.1 Current situation

`dsh-tool-part-search` currently depends on the external package:

`@huaqiu/part-search`

The implementation resides in the private HQ Edge repository:

`/Users/admin/code/hq-edge/packages/part-search`

The current arrangement creates an unnecessary dependency on a separately maintained private repository.

We want `dsh-pcb-eda` to own the complete implementation while preserving the package's public npm identity.

## 3.2 Target architecture

Create a new workspace package:

`packages/huaqiu-part-search/`

Its package name must remain:

`@huaqiu/part-search`

The package should contain the reusable Huaqiu part-search domain and service implementation, migrated from the existing HQ Edge package.

Target architecture:

```text
dsh-pcb-eda/
├── packages/
│   ├── huaqiu-part-search/
│   │   ├── src/
│   │   │   ├── ...
│   │   ├── package.json
│   │   └── tsconfig.json
│   │
│   ├── dsh-tool-part-search/
│   │   └── ...
│   │
│   └── hardware-engineering/
│       └── ...
```

The exact internal source structure should follow the existing implementation where practical. Do not introduce a new abstraction layer merely to make the migration look different.

## 3.3 Migration requirements

Migrate the existing package implementation, preserving its established behavior.

The new package must retain the existing capabilities:

- Part search.
- Part detail retrieval.
- Supply-chain information.
- Existing Huaqiu service integration and response handling.
- Existing error handling and relevant data normalization.
- Existing public API behavior wherever it remains applicable.

The migration must not introduce regressions in Search, Detail, or Supply Chain functionality.

### EDA model identity

The EDA model download workflow must use `huaqiu_pn` as its authoritative identity.

Do not use the old `PartIdentifier`-based EDA model lookup workflow.

`PartIdentifier` may remain in the package for existing search or supply-chain functionality where appropriate. Its continued existence must not imply that it remains an EDA model identity.

The intended model download API is:

```ts
downloadEdaModels(
  huaqiuPn: string,
): Promise<DownloadedEdaModels>;
```

Adapt the exact return type to the existing downloader and archive structure.

The implementation must support retrieving Symbol and Footprint from the same downloaded archive.

STEP is subject to the new backend contract in Section 4.

### Package ownership

The reusable part-search service belongs to `@huaqiu/part-search`.

The DSH plugin should own only its DSH integration responsibilities:

- Tool registration.
- DSH-specific input and output schemas.
- Agent-facing descriptions.
- KiCad-specific import and integration operations.
- Plugin lifecycle and runtime integration.

Avoid duplicating the reusable part-search service implementation inside `dsh-tool-part-search`.

## 3.4 Dependency replacement

Update `packages/dsh-tool-part-search/package.json` to use the workspace package.

For example:

```json
{
  "dependencies": {
    "@huaqiu/part-search": "workspace:*"
  }
}
```

Use the repository's established workspace dependency convention if it differs.

Remove any dependency resolution that still obtains the package from the private HQ Edge repository or an unintended external package version.

Verify that a clean workspace installation resolves the local package.

## 3.5 npm publishing and future repository extraction

Keep the npm package identity:

`@huaqiu/part-search`

It is important that this package can be consumed independently by other Huaqiu product lines and community projects.

In this task:

- Maintain the package as part of the `dsh-pcb-eda` monorepo.
- Preserve its npm package name.
- Include it in the repository-wide shared version set.
- Keep it eligible for npm publishing.
- Do not create a separate GitHub repository yet.
- Do not modify the HQ Edge repository as part of this implementation.

Future direction, explicitly outside this task:

Move the package into its own public repository under `Huaqiu-Electronics`, retaining the same npm package identity and a compatible release process.

The extraction should not require consumers to change their import paths or package name.

## 3.6 Acceptance criteria

- [ ] `packages/huaqiu-part-search` exists.
- [ ] Its package name is `@huaqiu/part-search`.
- [ ] Search, Detail, and Supply Chain behavior is preserved.
- [ ] `dsh-tool-part-search` consumes the local workspace package.
- [ ] No implementation dependency on the private HQ Edge package remains.
- [ ] EDA model lookup uses `huaqiu_pn`.
- [ ] Old `PartIdentifier`-based EDA model lookup is removed.
- [ ] Existing tests are migrated or reproduced.
- [ ] Clean workspace installation and package builds pass.
- [ ] The package remains independently publishable to npm.

---

# 4. P1 — Change the backend EDA model download contract

## 4.1 Background

The current EDA model download API is:

```http
POST https://www.eda.cn/api/chiplet/products/downloadSymbolAndFootprint
```

Example request:

```json
{
  "huaqiu_pn": "G1736645"
}
```

The existing archive download workflow may include STEP files.

However, STEP files can be relatively large. Downloading them by default increases:

- API response size.
- Network transfer time.
- Archive extraction time.
- Agent tool-call latency.
- Unnecessary work for schematic-only operations.

Our current normal workflow requires Symbol and Footprint. STEP is not required for the current model-import flows.

Therefore, STEP should not be included in the default API response.

## 4.2 Target API behavior

The backend should support selective model downloads.

Default behavior:

- Symbol: included.
- Footprint: included.
- STEP: excluded.

Optional behavior should allow callers to request the model types they need.

The proposed request contract is:

```json
{
  "huaqiu_pn": "G1736645",
  "model_types": ["symbol", "footprint"]
}
```

Supported model types:

```ts
type EdaModelType =
  | "symbol"
  | "footprint"
  | "step";
```

Proposed behavior:

| Request | Returned content |
|---|---|
| Only `huaqiu_pn` | Symbol + Footprint |
| `["symbol"]` | Symbol only |
| `["footprint"]` | Footprint only |
| `["symbol", "footprint"]` | Symbol + Footprint |
| `["symbol", "footprint", "step"]` | Symbol + Footprint + STEP |
| `["step"]` | STEP only |

The backend may adapt the precise parameter name and response implementation to its existing API conventions, provided the behavior remains equivalent.

### Compatibility requirements

- Existing requests without `model_types` must continue working.
- The default must exclude STEP.
- The API must not require existing clients to send a new parameter.
- The backend must validate requested model types.
- The backend should avoid generating or packaging unrequested model assets.

## 4.3 Backend implementation proposal (Chinese)

以下内容可直接作为后端需求说明：

### EDA 模型下载接口支持按模型类型选择下载内容

**背景**

当前 EDA 模型下载接口：

```http
POST /api/chiplet/products/downloadSymbolAndFootprint
```

请求示例：

```json
{
  "huaqiu_pn": "G1736645"
}
```

当前接口默认返回 Symbol、Footprint 以及可能包含的 STEP 模型文件。

由于 STEP 文件通常较大，而目前大部分原理图和 PCB 模型导入流程并不需要 STEP，默认下载 STEP 会增加接口响应体积、网络传输时间、文件解压时间以及整体工具调用耗时。

**需求**

希望接口支持通过一个可选参数控制需要下载的模型类型。

建议新增可选参数：

```json
{
  "huaqiu_pn": "G1736645",
  "model_types": ["symbol", "footprint"]
}
```

支持以下类型：

- `symbol`：原理图 Symbol 模型。
- `footprint`：PCB Footprint 模型。
- `step`：3D STEP 模型。

**默认行为**

当请求没有传入 `model_types` 时：

- 默认返回 Symbol。
- 默认返回 Footprint。
- 默认不返回 STEP。

**可选行为**

当调用方明确传入：

```json
{
  "huaqiu_pn": "G1736645",
  "model_types": ["symbol", "footprint", "step"]
}
```

接口才返回完整的 Symbol、Footprint 和 STEP 模型文件。

调用方也可以只请求需要的模型类型。

**兼容性要求**

1. `model_types` 必须为可选参数。
2. 不传该参数时，原有调用方式继续有效。
3. 默认不包含 STEP。
4. 指定模型类型时，只返回请求的模型文件。
5. 不应为了兼容旧请求而继续默认打包 STEP。
6. 对非法模型类型进行明确的参数校验。

**预期收益**

- 减少默认接口响应体积。
- 降低模型下载和解压耗时。
- 减少 Agent 工具调用延迟。
- 在真正需要 3D 模型时，仍然能够按需获取 STEP。

## 4.4 Client-side implementation requirements

**Do not change the existing plugin client behavior for this API change.**

The existing plugin should continue sending the existing request:

```json
{
  "huaqiu_pn": "G1736645"
}
```

It must receive Symbol and Footprint without STEP after the backend change.

Specifically:

- Do not add a new client-side `model_types` parameter.
- Do not introduce a new STEP download operation.
- Do not change the existing model import workflow.
- Do not add conditional STEP download logic.
- Do not modify the existing agent tool interface merely to support this backend optimization.

The backend owns the default selection behavior.

Future product features may explicitly request STEP by using the optional API parameter, but that is outside this task.

## 4.5 Existing downloader behavior

Review the current ZIP extraction and model validation code.

Adjust only what is necessary to make it compatible with the new default archive contents.

Requirements:

- Symbol and Footprint remain available in the default archive.
- STEP must not be treated as a required asset.
- Absence of STEP must not produce an error or degraded-import warning.
- Symbol and Footprint import behavior must remain unchanged.
- If a STEP file is present in a response, existing compatible handling must not cause regressions.

Do not add unnecessary STEP-related client complexity.

## 4.6 Acceptance criteria

- [ ] Backend API supports an optional model-type parameter.
- [ ] Default API response contains Symbol and Footprint only.
- [ ] STEP is returned only when explicitly requested.
- [ ] Existing request format remains compatible.
- [ ] The existing plugin sends no new parameter.
- [ ] Default plugin workflow completes without STEP.
- [ ] Symbol and Footprint import behavior remains unchanged.
- [ ] No STEP-related client-side warning or failure occurs.

---

# 5. P2 — Extract shared KiCad review core

## 5.1 Current problem

The PCB review package currently imports private implementation files directly from the schematic review package.

Example of the current coupling:

```ts
import ... from
  "../../dsh-kicad-schematic-review/src/tool-context.js";

import ... from
  "../../dsh-kicad-schematic-review/src/runner.js";
```

This creates cross-package source coupling and makes the PCB review package depend on the internal directory structure of another plugin.

## 5.2 Target architecture

Create a new internal workspace package:

`packages/dsh-kicad-review-core/`

Move reusable review infrastructure into this package.

Potential shared responsibilities include:

- Review tool context.
- Review execution helpers.
- Common finding/result structures.
- Shared evidence and reporting utilities.
- Common runtime abstractions where genuinely shared.

Do not move schematic-specific or PCB-specific review logic into the shared package.

Target dependency structure:

```text
dsh-kicad-review-core
        ▲
        │
   ┌────┴─────┐
   │          │
Schematic   PCB
 Review     Review
```

Both review plugins should consume the shared package through its declared public exports.

## 5.3 Implementation constraints

- Remove direct imports from another package's `src/` directory.
- Define explicit package exports.
- Keep the public API as small as practical.
- Avoid circular dependencies.
- Preserve existing review tool names, schemas, outputs and behavior.
- Do not introduce a generalized review framework beyond the current requirements.
- Keep KiCad-specific behavior in the appropriate plugin.

## 5.4 Acceptance criteria

- [ ] `dsh-kicad-review-core` exists.
- [ ] Shared implementation is extracted.
- [ ] Both review plugins consume the shared package.
- [ ] No cross-package private source imports remain.
- [ ] Existing review tests pass.
- [ ] Both plugins build and load independently.

---

# 6. P2 — Verify Symbol `huaqiu_pn` identity validation

## 6.1 Objective

Ensure every imported KiCad Symbol has exactly one authoritative `huaqiu_pn` property.

The previous review identified a possible issue in `checkModelIdentity()`:

The function returns a boolean for some validation conditions, but its caller may not check the returned result.

Before changing the implementation, determine whether the current import normalization already guarantees the required final identity.

## 6.2 Required behavior

The final imported Symbol must:

1. Contain exactly one `huaqiu_pn` property.
2. Contain the requested Huaqiu part number.
3. Never retain a conflicting or duplicate `huaqiu_pn`.
4. Preserve other unrelated Symbol properties.
5. Avoid introducing duplicate identity properties during import or normalization.

Expected cases:

| Input condition | Expected behavior |
|---|---|
| Correct single `huaqiu_pn` | Accept |
| Missing `huaqiu_pn` | Explicitly normalize or reject |
| Incorrect `huaqiu_pn` | Reject or safely replace according to established import semantics |
| Duplicate `huaqiu_pn` | Reject or normalize deterministically |
| Unrelated properties | Preserve |

The important invariant is the final imported Symbol identity, not whether every upstream archive already contains the property.

## 6.3 Implementation approach

First inspect:

- `checkModelIdentity()`.
- Its callers.
- `withPartNumber()`.
- The complete Symbol import flow.
- Existing identity-related tests.

If the current implementation already guarantees the final invariant, add or improve tests and avoid unnecessary code changes.

If not, make the smallest correction necessary.

## 6.4 Acceptance criteria

- [ ] Final imported Symbol contains exactly one `huaqiu_pn`.
- [ ] Its value matches the requested Huaqiu part number.
- [ ] Conflicting and duplicate identities cannot silently pass.
- [ ] Existing Symbol import behavior remains compatible.
- [ ] Tests cover missing, correct, conflicting and duplicate identity properties.

---

# 7. P2 — Verify schematic delegation compatibility

## 7.1 Background

The new schematic-generation package delegates drawing work through the upstream DSH subagent mechanism.

The implementation uses:

```ts
subagents.startActivation({
  provider: "spawn",
  delivery: "parent",
  // ...
});
```

The concern is whether the runtime capabilities required by the implementation are actually available in both supported environments:

- HQ Edge.
- DSH Workbench.

Both environments currently use the same pinned upstream DSH version.

## 7.2 Required verification

Verify the exact pinned upstream DSH version and its runtime capability support.

Check:

- `subagents`.
- `spawn` provider availability.
- Parent delivery and completion handling.
- Filesystem access required by the delegated agent.
- Required tool availability.
- Cancellation and failure handling.

Run a minimal end-to-end delegation test in both environments.

Test:

1. Root agent invokes `generate_kicad_schematic`.
2. A delegated drawing task starts successfully.
3. The delegated task can access the expected project and reference resources.
4. Completion is delivered to the parent agent.
5. Failure and cancellation are reported correctly.
6. Repeated invocation does not create unintended duplicate tasks.

## 7.3 Scope limitation

Because both environments use the same pinned upstream DSH version, do not redesign the delegation architecture solely based on hypothetical runtime differences.

If the existing implementation works in both environments, no source changes are required.

If a capability is missing, first identify whether it is caused by:

- Different runtime configuration.
- Different exposed permissions or tools.
- An actual upstream runtime limitation.
- An implementation defect.

Only fix the demonstrated incompatibility.

## 7.4 Acceptance criteria

- [ ] HQ Edge delegation works.
- [ ] Workbench delegation works.
- [ ] Required filesystem and tool capabilities are available.
- [ ] Parent completion notification works.
- [ ] Failure and cancellation are handled.
- [ ] No duplicate tasks are created unexpectedly.

---

# 8. P3 — Archive and STEP SHA-256 metadata

## Decision: Defer

The previous specification considered recording SHA-256 hashes for the downloaded archive and individual model files.

However:

- STEP is not required in the current default workflow.
- Archive and model-level hash metadata are not necessary to complete the current migration.
- The new backend contract already reduces unnecessary downloads.

Do not expand the current implementation to add archive or STEP hashing.

Keep this as a future traceability improvement if there is a demonstrated need for:

- Download integrity verification.
- Model provenance.
- Reproducible imports.
- Debugging upstream model changes.

No new metadata fields or client-side hash handling are required in this task.

---

# 9. P3 — Scoped builds for local plugin linking

## Decision: Defer

The current local linking and packaging workflow is acceptable in terms of execution time.

Do not optimize build scoping in this task.

Preserve the existing commands:

```bash
pnpm link-plugins:kicad
pnpm unlink-plugins:kicad
pnpm plugin-status:kicad
```

Do not change their behavior or introduce additional build-selection infrastructure.

Future optimization may consider building only the dependency closure of the selected plugin, but only if workspace growth makes the existing workflow materially slow.

---

# 10. P1 — Repository-wide shared version policy

## 10.1 Objective

Adopt one repository release version across every Huaqiu-owned workspace package.

This includes:

- Publicly published packages.
- Bundled-only DSH plugins.
- Internal reusable libraries.
- Private workspace packages.
- The workspace root package, where versioned.

All packages in this repository must identify the same repository release.

Example:

```text
Repository release: 0.7.0

@huaqiu/hardware-engineering             0.7.0
@huaqiu/part-search                      0.7.0
@huaqiu/dsh-tool-part-search             0.7.0
@huaqiu/dsh-tool-eda-module-search       0.7.0
@huaqiu/dsh-kicad-schematic-generation   0.7.0
@huaqiu/dsh-kicad-pcb-review             0.7.0
@huaqiu/dsh-kicad-schematic-review       0.7.0
@huaqiu/dsh-kicad-review-core             0.7.0
@huaqiu/dsh-hardware-design-workflow     0.7.0
```

The names above illustrate the intended policy; use the actual package names in the repository.

## 10.2 Versioning scope

The shared version policy applies to all packages owned and maintained inside `dsh-pcb-eda`.

It does not apply to packages outside this repository.

Examples of excluded packages:

- External npm dependencies.
- Upstream DeepSeek Harness packages.
- Independently versioned third-party packages.
- Packages maintained in other repositories, including the existing HQ Edge repository.

Do not change external dependency versions merely to make them match the repository version.

## 10.3 Public packages versus bundled-only packages

Shared versioning does not imply that every package must be independently published or discoverable.

Maintain the existing distribution classification:

| Category | Repository version | npm publication |
|---|---|---|
| `hardware-engineering` | Shared version | Yes |
| Independently consumable Huaqiu packages | Shared version | Yes |
| Catalog plugins | Shared version | Yes, where designated |
| Bundled-only plugins | Shared version | No, unless independently required |
| Internal workspace libraries | Shared version | Only when explicitly designated |
| Build and tooling packages | Shared version if workspace packages | No |

The existing package classification in `scripts/utils/packages.mjs` should remain the authoritative source for distribution classification.

Do not conflate:

- Package version.
- npm publish eligibility.
- DSH plugin discoverability.
- Bundle inclusion.

These are separate properties.

## 10.4 `pnpm bump` behavior

Use the existing `pnpm bump` release mechanism.

Extend it if necessary to support the shared-version policy.

Required behavior:

1. Determine the requested repository release version.
2. Update every Huaqiu-owned workspace package to that version.
3. Update the workspace root version if applicable.
4. Keep internal workspace dependency references consistent with the repository's dependency convention.
5. Regenerate the lockfile when required.
6. Validate that no workspace package has a different version.
7. Preserve independent versions of external dependencies.
8. Preserve the existing package publication classification.
9. Produce one coherent release state.

The command should support the existing versioning conventions, including patch, minor, major and explicit prerelease versions where already supported.

Add validation or dry-run support if missing:

```bash
pnpm bump --check
pnpm bump --dry-run
```

The exact CLI syntax should follow the existing `pnpm bump` implementation rather than introducing an incompatible command interface.

## 10.5 Release and publishing behavior

Use one repository release version and one repository-level Git tag.

For example:

```text
v0.7.0
```

Publishing should remain selective.

The release process must not publish every workspace package merely because its version has changed.

Only packages explicitly classified as publishable should enter the npm publication process.

Bundled-only capabilities must remain part of the `hardware-engineering` distribution unless there is a deliberate future decision to expose them independently.

## 10.6 Acceptance criteria

- [ ] Every Huaqiu-owned workspace package shares the same version.
- [ ] Workspace root version is aligned where applicable.
- [ ] External dependencies retain their independent versions.
- [ ] Packages outside this repository are unaffected.
- [ ] `pnpm bump` updates the complete workspace version set.
- [ ] Internal dependency references remain valid.
- [ ] Lockfile remains consistent.
- [ ] Package distribution classification is preserved.
- [ ] npm publishing remains selective.
- [ ] Version validation detects package drift.
- [ ] One repository release tag identifies the tested package set.

---

# 11. Testing and release validation

## 11.1 Required validation

Run the repository's existing validation commands and add focused coverage for the new package and behavior.

At minimum:

### Workspace

- Clean dependency installation.
- TypeScript compilation.
- Package builds.
- Relevant unit tests.
- Plugin package classification tests.
- Local plugin linking and status checks.

### Part search

- Search.
- Detail.
- Supply Chain.
- Local workspace dependency resolution.
- npm package build and packaging validation.

### EDA models

- Default backend archive contains Symbol and Footprint.
- Default backend archive excludes STEP.
- Explicit STEP request returns STEP.
- Existing plugin client request remains unchanged.
- Symbol and Footprint imports still work.
- Missing STEP does not cause an error.

### Review core

- Both review packages compile against the new shared package.
- No private source imports remain.
- Existing review tool registrations and outputs are unchanged.

### Symbol identity

- Final Symbol has exactly one correct `huaqiu_pn`.
- Invalid identity cases are covered by tests.

### Delegation

- Verify both HQ Edge and Workbench against the same pinned upstream DSH runtime.

### Versioning

- Run the shared-version validation.
- Run the bump dry-run if available.
- Verify that all in-repository packages align.
- Verify that external package versions remain unchanged.

## 11.2 Regression constraints

Do not:

- Rewrite the existing hardware design workflow.
- Reintroduce the retired monolithic schematic-generation plugin.
- Change agent-facing tool names without necessity.
- Change the existing part-search user experience.
- Require STEP downloads for normal schematic or PCB workflows.
- Make every internal package independently discoverable.
- Publish every workspace package automatically.
- Change upstream DSH dependency versions as part of this task.
- Introduce a separate release system alongside `pnpm bump`.
- Add build-scoping optimizations without a demonstrated performance problem.

---

# 12. Definition of Done

The task is complete when:

1. `@huaqiu/part-search` is fully migrated into the monorepo, retaining its npm identity and existing functionality.
2. `dsh-tool-part-search` uses the local workspace package.
3. The backend defaults to Symbol + Footprint and excludes STEP.
4. The existing plugin client does not need to change for the backend optimization.
5. KiCad review plugins consume a shared review core rather than importing each other's private source.
6. Imported Symbols have exactly one authoritative `huaqiu_pn`.
7. Schematic delegation has been verified in both HQ Edge and Workbench.
8. All Huaqiu-owned workspace packages share one repository release version.
9. `pnpm bump` and the release validation workflow enforce that version policy.
10. Existing plugin linking, package classification, and hardware-engineering installation continue working.

The result should be a simpler and more consistent monorepo release architecture, while keeping the existing user-facing hardware-engineering behavior stable.
