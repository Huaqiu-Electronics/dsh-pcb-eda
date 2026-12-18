# Huaqiu Plugin Manager — implementation map

Where each requirement of `huaqiu-plugin-manager-dsh-plugin-impl-spec.md` and
`huaqiu-plugin-market-impl-spec.md` actually lives, and which test pins it. Read
this instead of grepping: every symbol below is named exactly as it appears.

Ownership follows `huaqiu-plugin-cross-repos-impl-rules.md`:

| decision | owner |
| --- | --- |
| OpenAPI, DB, review state machine | `huaqiu-plugin-market` (new repo) |
| artifact URL + SHA-512 | marketplace publishes, DSH verifies |
| upload transport | `@huaqiu/dsh-plugin-utils/huaqiu-upload` |
| ZIP extraction + local lifecycle | `dsh-pcb-eda` (`@huaqiu/dsh-plugin-market`) |
| bundled plugin selection | `@huaqiu/hardware-engineering` |
| first-launch activation | DSH profile boot (no plugin work) |

## 1. Marketplace service — `/Users/admin/code/huaqiu-plugin-market`

Next.js 15 + TypeScript modular monolith, PostgreSQL + Prisma, Zod contracts as
the single source of truth, OpenAPI 3.1 published under `docs/api/openapi.yaml`.

| concern | file | symbol |
| --- | --- | --- |
| wire contracts | `src/contracts/{common,plugin,submission}.ts` | `pluginSummarySchema`, `installationMetadataSchema`, `createSubmissionSchema`, `submissionViewSchema` |
| HTTP boundary | `src/lib/http.ts` | `handle`, `json`, `readJson`, `errorResponse` |
| refusal vocabulary | `src/lib/errors.ts` | `AppError`, `AppErrorCode`, `toErrorBody` |
| SemVer matching | `src/lib/semver.ts` | `satisfies`, `compareVersions`, `isValidRange` |
| SSRF guard + allow-list | `src/modules/distribution/allowlist.ts` | `assertArtifactUrl`, `assertPublicHost`, `createHttpArtifactSource` |
| ZIP inspection (no extraction) | `src/modules/distribution/zip.ts` | `inspectZip`, `normalizeZipPath`, `singleRoot`-equivalent root detection |
| manifest rules | `src/modules/distribution/manifest.ts` | `readManifest`, `assertManifestMatches`, `isCompatibleWith` |
| artifact verification | `src/modules/distribution/artifact.ts` | `verifyArtifact`, `sha512Of`, `digestsMatch` |
| catalog | `src/modules/catalog/service.ts` | `createCatalogService` (`listPlugins`, `getPlugin`, `listVersions`, `getInstallationMetadata`) |
| submissions | `src/modules/submissions/service.ts` | `createSubmissionService` (`create`, `get`, `resubmit`, `list`) |
| review | `src/modules/review/service.ts` | `createReviewService` (`queue`, `approve`, `reject`, `withdrawPlugin`, `withdrawVersion`) |
| identity | `src/modules/identity/{service,providers/huaqiu}.ts` | `resolveActor`, `createHuaqiuIdentityProvider` |
| persistence | `src/infrastructure/database/{repository,prisma-repository,memory-repository}.ts` | `MarketplaceRepository`, `createPrismaRepository`, `createMemoryRepository` |
| public API | `src/app/api/v1/**` | `/plugins`, `/plugins/[name]`, `/plugins/[name]/versions/[version]`, `/submissions`, `/submissions/[id]`, `/admin/**` |
| public site | `src/app/(marketplace)/**` | `page.tsx`, `plugins/page.tsx`, `plugins/[name]/page.tsx` |
| review portal | `src/app/admin/**` | `submissions/page.tsx`, `submissions/[id]/page.tsx`, `plugins/page.tsx`, `users/page.tsx` |
| deployment | `Dockerfile`, `docker-compose.yml`, `.env.example` | multi-stage image, `db` + `migrate` + `market` services |

Tests (`tests/`, 90 cases): `semver.test.ts`, `archive.test.ts`,
`artifact.test.ts`, `catalog.test.ts`, `submission.test.ts`, `review.test.ts`,
`api.test.ts`.

## 2. DSH plugin — `packages/dsh-plugin-market`

| concern | file | symbol |
| --- | --- | --- |
| bundle row | `cordis.patch.yml` | row `huaqiu-plugin-market`, `inject: ['webServer', 'pluginManager']`, `config.marketBaseUrl` |
| host entry | `src/index.ts` | `name`, `inject`, `apply(ctx, rawConfig)`, `createPackageLocator` |
| deployment config | `src/host/config.ts` | `resolveConfig`, `DEFAULT_MARKET_BASE_URL`, `isUsableBaseUrl` |
| marketplace client | `src/host/marketplace-client.ts` | `createMarketplaceClient`, `MarketError`, `listAllPlugins` |
| response decoders | `src/shared/validate.ts` | `decodePluginList`, `decodePluginDetail`, `decodeInstallationMetadata`, `decodeSubmission` |
| wire shapes | `src/shared/contracts.ts` | `Market*`, `InstalledPlugin`, `DiscoverItem`, `SharePreview`, `PLUGIN_MARKET_ROUTE_PREFIX` |
| credential bridge | `src/host/auth.ts` | `createAuthBridge`, `tokenResolverOf` |
| eligibility | `src/host/eligibility.ts` | `classifySource`, `evaluateShareEligibility` |
| packaging | `src/host/package-service.ts` | `createPackageService`, `sha512Hex`, `artifactFilename` — reuses `selectDistributablePluginFiles` / `createZip` / `uploadZip` |
| download + SSRF | `src/host/download.ts` | `assertArtifactUrl`, `downloadArtifact`, `hostAllowed` |
| ZIP read/extract | `src/host/zip.ts` | `readZip`, `extractZip`, `normalizeZipPath`, `UnsafeArchiveError` |
| store layout | `src/host/store.ts` | `pluginHome`, `versionDir`, `commitVersion`, `storedVersions`, `discardStaging` |
| install pipeline | `src/host/install-service.ts` | `createInstallService`, `verifyArtifact`, `checkCompatibility`, `readStagedManifest`, `InstallError.stage` |
| lifecycle adapter | `src/host/lifecycle.ts` | `createLifecycle`, `toInstalledPlugin`, `installStateOf`, `localized` |
| submission retry state | `src/host/pending.ts` | `createPendingStore`, `PendingRecord`, `newPendingId` |
| service layer | `src/host/service.ts` | `createPluginMarketService` (`status`, `discover`, `installed`, `detail`, `install`, `setEnabled`, `uninstall`, `sharePreview`, `shareSubmit`, `retrySubmission`, `submission`) |
| HTTP surface | `src/host/routes.ts` | `createMarketHandler`, `MARKET_ROUTE_PREFIX`, `statusForError` |
| runtime facts | `src/host/runtime.ts` | `resolveDshVersion`, `resolveManagerVersion` |
| browser half | `src/client/{index.tsx,app.tsx,api.ts,locales.ts}` | `apply`, `MarketPanel`, `api`, `copyFor` |

Tests (`test/`, 94 cases): `semver.test.ts`, `eligibility.test.ts`,
`download.test.ts`, `zip.test.ts`, `install-service.test.ts`, `share.test.ts`,
`marketplace-client.test.ts`, `routes.test.ts`, `service.test.ts`; fixtures in
`test/support/{zip,host}.ts`.

## 3. Bundle — `packages/hardware-engineering`

**Current status: `@huaqiu/dsh-plugin-market` is bundled.** Its online backend
is live, so the bundle mounts the panel again. The row injects `webServer` (Host
routes) and `pluginManager` (DSH-owned lifecycle); the marketplace base URL is
left to deployment configuration (`HUAQIU_PLUGIN_MARKET_URL`, then the product
default). The parity test requires the patch row, ledger entry and dependency
to agree, so all three were restored together.

| concern | file | symbol |
| --- | --- | --- |
| row | `cordis.patch.yml` | `- id: huaqiu-plugin-market` (after `dsh-huaqiu-about`), `inject: ['webServer', 'pluginManager']` |
| ledger | `src/index.ts` | `HARDWARE_ENGINEERING_PLUGINS` entry, `HARDWARE_ENGINEERING_PLUGIN_NAMES` |
| dependency | `package.json` | `"@huaqiu/dsh-plugin-market": "workspace:*"` |
| parity test | `test/bundle.test.ts` | patch ↔ ledger ↔ dependency assertions, plus a mirror of the plugin's own patch |

## 4. Requirement → implementation → test

| spec § | requirement | implementation | test |
| --- | --- | --- | --- |
| 5 | Discover / Installed / Detail / Share | `client/app.tsx` (`MarketPanel`), `host/service.ts` | `service.test.ts`, `eligibility.test.ts` |
| 6 | versioned API client, no hardcoded endpoints | `host/marketplace-client.ts`, `host/config.ts` | `marketplace-client.test.ts` |
| 6 | validate responses at the boundary | `shared/validate.ts` | `marketplace-client.test.ts` ("drifted from the contract") |
| 6 | a listing is not installation authorization | `host/install-service.ts` installs from `getVersion` only | `install-service.test.ts` |
| 7 | reuse existing Huaqiu auth; no second login | `host/auth.ts` over `ctx.huaqiuAuth` | `service.test.ts` ("refuses before uploading when nobody is signed in") |
| 7 | the marketplace can attribute a submission to its owner | `marketplace-client.ts` sends `x-huaqiu-user` / `x-huaqiu-nickname` from the same session as the token; `host/auth.ts` `user()` | `marketplace-client.test.ts` ("names the caller alongside the token") |
| 7 | a marketplace 401 is not a credential verdict | `service.ts` no longer calls `auth.invalidate()` on `MarketError('unauthorized')` | `service.test.ts` ("does not sign the Host out of Huaqiu…") |
| 8 | eligibility from real bundle metadata | `host/eligibility.ts` | `eligibility.test.ts` |
| 8 | ship the package as it is, minus dependencies and credentials | `host/package-service.ts` → `isDistributablePluginFile` ships the whole package directory — entry points, `src/`, tests, docs, media, lockfiles — and excludes only `node_modules/`, `.git/`, `.plugin-manager/` and credential files (`.env*`, `.npmrc`, `.yarnrc`, `.netrc`) | `share.test.ts` ("packages the package as it is, minus dependencies and credentials", "ships a declared patch that lives outside the conventional roots"), `huaqiu-upload.test.ts` ("ships the package as it is, minus dependencies, VCS state and credentials", "never filters out publisher source") |
| 8 | SHA-512 over actual ZIP bytes | `sha512Hex(createZip(...))` | `share.test.ts` (determinism) |
| 8 | retry submission without re-upload | `host/pending.ts`, `service.shareSubmit` / `retrySubmission` | `service.test.ts` (two retry cases) |
| 9 | metadata → compatibility → download → verify → inspect → extract → manifest → register → enable | `host/install-service.ts` (`InstallStage`) | `install-service.test.ts` (one case per stage) |
| 9 | no extraction before verification | `verifyArtifact` precedes `readZip`/`extractZip` | `install-service.test.ts` (digest, size, truncated) |
| 9 | local archive validation despite approval | `host/zip.ts` | `zip.test.ts` (traversal, duplicates, symlinks, roots) |
| 9 | atomic install, retain previous, rollback | `store.commitVersion`, `install-service.restorePrevious` | `install-service.test.ts` (register failure, update rollback) |
| 10 | enable/disable/update/uninstall via DSH | `host/lifecycle.ts` over `ctx.pluginManager` | `lifecycle.test.ts`, `service.test.ts` (status, uninstall) |
| 10 | uninstall removes only what the plugin owns | `service.uninstall` → `store.removeAllVersions` after the manager applied | `service.test.ts` (removes / keeps on failure) |
| 10 | Installed means "the profile has it" | `lifecycle.inProfile` | `lifecycle.test.ts` (optional bundles excluded) |
| 11 | profile selects the plugin; ships in the desktop | `hardware-engineering/cordis.patch.yml` + dependency | `hardware-engineering/test/bundle.test.ts` |
| 11 | first launch does not download or reinstall | profile boot only; the plugin never installs on start | this document, §6 |
| 12 | update availability, never a silent downgrade | `installStateOf`, pending-version comparison | `eligibility.test.ts` ("distinguishes an update…") |
| 13 | compatibility before install; metadata = manifest | `checkCompatibility`, `readStagedManifest` | `install-service.test.ts` (compatibility, identity, version, platform) |
| 15 | no filesystem in the renderer, no review UI | `client/*` calls routes only; review lives in the market admin portal | `routes.test.ts` |

## 5. What is deliberately not implemented

- No npm/Git install path: the only source is an approved ZIP URL.
- No review UI in DSH: approval is the marketplace portal's job.
- No plugin-manager replacement: `ctx.pluginManager` remains the lifecycle owner.
- No marketplace state in the renderer: policies, tokens and paths stay on the
  Host.

## 6. First-launch activation and the update policy

The profile is the source of truth for what ships, and DSH activates the rows a
profile selects at boot. The plugin is bundled again (see §3), so its row mounts
at first launch in the shipped product. So:

- **Bundled plugins** need no first-launch work from this plugin: the bundle
  patch inserts their rows and DSH starts them. No download, no install, no
  second activation — there is nothing for `@huaqiu/dsh-plugin-market` to do at
  boot, which is why it registers routes and nothing else.
- **Market-installed plugins** become profile dependencies
  (`file:<DSH_HOME>/plugin-market/packages/<name>/<version>`), so they are
  activated by the same mechanism on the next boot. `installBundle` activates
  immediately when HMR is available and reports `restart-required` when it is not.
- **A later desktop upgrade cannot silently downgrade a user-installed version**:
  the profile's own dependency mapping wins over the installation's bundle, and
  the artifact directory is outside the desktop installation, so replacing the
  application does not remove it. Reverting is an explicit user action.
- **Enable/disable persistence** is DSH's: `dsh.profile.bundles` records the
  selection, `setBundleEnabled` writes it, and this plugin keeps no copy.

This is also why the plugin's own store never stores "enabled": there is one
source of truth and it is the profile manifest.

## 7. Verified in the running web profile

A live walk against the booted profile (`pnpm dsh web`, stub marketplace over
`https://127.0.0.1:3091`, `NODE_EXTRA_CA_CERTS` trusting its certificate)
established, beyond the unit suite. It was recorded while the row was still
bundled; it documents the plugin's behaviour, not today's product composition
(see §3):

| Observation | Result |
|---|---|
| Row activation | `huaqiu-plugin-market` mounts; `GET /api/v1/huaqiu/plugin-market/status` → 200 with `marketBaseUrl`, `dshVersion`, `managerVersion`, `platform`, `pluginHome` |
| Lazy host services | `/installed` reads the real plugin manager (6 profile bundles of ~40 the installation ships) though the row declares only `webServer` |
| Catalog outage | `/discover` → 200 with `warning` and no error; `/plugins/<name>` → 502 `network` |
| Catalog happy path | `/discover`, `/plugins/<name>`, `/plugins/<name>/versions/<v>` all 200 against the stub, with `installState`/`compatible`/`eligibility` computed here |
| Install | metadata → compatibility → https download → SHA-512 verify → inspect → extract → commit → `installBundle(file:…)` → `applied`; `enabled` and `activated` true; artifact under `<DSH_HOME>/plugin-market/packages/fixture__plugin/1.0.0`; profile gains the `file:` dependency and the bundle |
| Reuse | a second install with the bytes already stored skips download **and still registers** (`already extracted locally; the download was skipped`) |
| Already installed | requesting the installed version registers nothing and keeps the bytes |
| Enable/disable | `applied`, and `/installed` reflects `enabled: false, installed: true` |
| Uninstall | profile dependency and bundle entry gone; the stored artifact deleted; failure path keeps the bytes |
| Browser half | sidebar entry `[data-hqpm-entry]` mounts in the product shell, the panel renders Discover with the stub's card, the 安装 button posts to `/install` and the card flips to `v1.0.0 已安装`; no page errors (one unrelated 404 from `@huaqiu/dsh-xiaoqiu`) |
| Boot after enabling a provided bundle | DSH accepts the change and the next boot still succeeds — the duplicated row id is skipped by the include, so no policy guard is needed here |

**A dev-loop trap worth recording.** `resolveBundleDir`
(`packages/boot/app-boot/src/profile.ts`) resolves a profile bundle from the
**installation anchor first** — the `package.json` of the running `dsh` app. The
harness pins `@huaqiu/hardware-engineering@0.7.32` in `apps/cli/package.json`, so
the profile's `link:` never won: the boot composed the *published* bundle's
patch and loaded the published copy of every row, complete with its own
`node_modules`. Every workspace edit to a row, a route or a host half was
discarded, and the symptom was a bare `401 unauthorized` — the `/api` admission
route answering for a prefix nobody had registered. `scripts/launch-dsh-standalone.mjs`
now repoints that copy at the checkout (`--keep-install-anchor` opts out, and
`pnpm install` in the harness restores the pin).

## 8. What remains unverified

- **The packaged desktop** (build, signing, install, the 24-row activation
  fixture): release-target verification, owned outside this loop.
- **A live marketplace and Datastream**: `market.eda.cn` does not resolve in this
  environment, so `/discover` reports the documented outage path and Share ends at
  "sign in to Huaqiu first". The stub proves the contract, not the deployment.
- **Real Share upload**: needs a signed-in Huaqiu account and the Datastream
  endpoint; the packaging, digest and retry paths are covered by unit tests with
  an injected transport.
- **Cross-platform behaviour**: exercised on darwin only; the platform gate and
  the archive rules are platform-independent code paths.
