# @huaqiu/dsh-plugin-market

The Huaqiu Plugin Market for DSH: a sidebar entry that lets a person **discover**
approved plugins, **install** them from their immutable ZIP URLs, manage what is
installed locally, and **share** an installed plugin as a distributable
artifact.

It is one bundle row in `@huaqiu/hardware-engineering`, so a desktop installation
ships it without any first-launch work.

## What it owns — and what it does not

Three systems decide three different things, and the split is deliberate:

| decision | owner |
| --- | --- |
| what is approved and available | the Huaqiu marketplace (`huaqiu-plugin-market`) |
| what is installed and enabled | DSH's plugin manager (the profile manifest) |
| what happens between those two | this plugin |

Concretely, this plugin owns exactly one piece of state: the artifacts it
downloaded, under `<DSH_HOME>/plugin-market/`. It never records "enabled" —
`dsh.profile.bundles` already does, and a second copy would eventually disagree.

## Install

```powershell
dsh plugin --profile web add @huaqiu/dsh-plugin-market
```

Restart the Web profile. Remove it with:

```powershell
dsh plugin --profile web remove @huaqiu/dsh-plugin-market
```

## Configuration

| key | default | meaning |
| --- | --- | --- |
| `marketBaseUrl` | `https://market.eda.cn` | the marketplace origin |
| `artifactAllowedHosts` | `www.eda.cn`, `file.eda.cn`, `eda.cn` | hosts an artifact URL may point at (`*.suffix` covers subdomains) |
| `requestTimeoutMs` | `20000` | deadline per marketplace request and per download |
| `maxArtifactBytes` | `104857600` | largest artifact accepted |
| `maxArchiveEntries` | `2000` | entry-count ceiling for an archive |
| `maxExpandedBytes` | `419430400` | expanded-size ceiling |
| `maxCompressionRatio` | `200` | per-entry compression-ratio ceiling |

Environment fallbacks: `HUAQIU_PLUGIN_MARKET_URL`,
`HUAQIU_PLUGIN_MARKET_ARTIFACT_HOSTS`.

`http` is accepted only on a loopback host, so the marketplace's own `pnpm dev`
(`http://127.0.0.1:3090`) works without weakening production.

## Install pipeline

Installation never uses npm, Git or a plugin index. The source is the ZIP URL the
marketplace names for one **approved version**, and each step is separately
reported so a failure says where it happened:

```
metadata → compatibility → download → verify → inspect → extract
        → manifest → register → enable
```

- **Nothing extracts before the digest matches.** A missing SHA-512 is a refusal,
  not a skip, and the size must match too.
- **Compatibility is judged on this Host's own versions**, and a silent
  requirement is not a refusal: a plugin that pins no `minManagerVersion` imposes
  no manager requirement, and a prerelease runtime is admitted by a range that
  would accept its release — the desktop itself ships prereleases, so
  `>=0.2.0-rc.1 <0.3.0-0` must install on `0.2.2-rc.1`.
- **The marketplace's approval does not excuse local validation.** The archive is
  re-checked here: absolute paths, traversal, duplicate names, symlinks, roots,
  entry counts, expanded size and compression ratios.
- **The manifest must agree with the metadata** on name and version, and must
  declare a bundle patch that the archive actually contains.
- **Registration is DSH's.** The extracted artifact becomes a profile dependency
  through `pluginManager.installBundle('file:…')`; a failure removes the new
  artifact and re-installs the previous version.
- **Bytes already on disk are reused, not re-downloaded** — the URL names an
  immutable version, so a second download cannot produce different bytes — but
  reuse skips *only* download and extraction. A stored directory installs
  nothing until registration runs. Requesting the version already installed
  registers nothing either: DSH answers `already-installed`, and the rollback
  after that answer would delete the bytes the live install runs from.
- **Uninstall removes what this plugin owns and nothing else.** The manager
  removes the dependency and the bundle entry; this plugin deletes the artifacts
  it extracted for that package, and only after the manager reported the removal
  applied — a failed uninstall keeps them, because they are the retry's only copy.
- **Enabled and activated are different answers.** `applied` means the rows
  started; `restart-required` means the install succeeded and the user must
  restart. Both are surfaced.

## Share workflow

Share packages an installed plugin — never a running process, never runtime state,
never the installation directory wholesale.

1. **Eligibility comes from DSH's own bundle metadata.** A registry installation
   is potentially shareable; a `link:` checkout, a `file:` install, a Git
   install and anything the installation ships are refused, each with its own
   sentence shown next to the disabled button.
2. **The walk** visits the resolved package directory and prunes only
   `node_modules/`, `.git/` and `.plugin-manager/`; it refuses a symlink that
   resolves outside the package and refuses non-regular files.
3. **The policy** is `selectDistributablePluginFiles` from
   `@huaqiu/dsh-plugin-utils/huaqiu-upload` — the same policy the update tooling
   uses. It ships the package as it is (entry points, `src/`, tests, docs, media,
   lockfiles) and drops only credential files: no second guess about what the
   runtime needs, because every earlier guess dropped something the manifest
   declared.
4. **The ZIP is deterministic**: STORE entries, fixed timestamps, sorted names, so
   the same package always produces the same bytes and the same digest.
5. **Upload** sends the finished archive verbatim through `uploadArchive` (an
   HTTP success *and* business code `200000` are both required), so the size and
   digest the submission declares are the ones the marketplace fetches.
6. **If the submission fails after the upload**, the artifact URL, digest and
   metadata are kept in `<DSH_HOME>/plugin-market/pending-submissions.json` so a
   retry does not upload a second copy. No credential is ever written there.

## Credentials

The Host's existing Huaqiu session (`ctx.huaqiuAuth`) is the only source of a
token. It is attached to authenticated marketplace requests inside
`src/host/marketplace-client.ts` and appears in no response body, no log line, no
config file and no manifest. There is no second login system, and no token is
sent to artifact storage.

Two headers go out on an authenticated request, because the marketplace cannot
derive one from the other:

- `x-user-token` — the credential;
- `x-huaqiu-user` (+ percent-encoded `x-huaqiu-nickname`) — who holds it, from
  the same session. Huaqiu's token endpoint answers `result: boolean` and no user
  id, so this is what gives a submission an owner.

A `401` from the marketplace is reported as-is and **does not invalidate the
Huaqiu session**: the marketplace is one consumer of the credential, not its
authority, and signing the person out of it would also drop ordering and every
other Huaqiu surface. `dsh-auth` re-validates the token upstream on its own
schedule, so a genuinely dead credential heals there.

## Security posture

- The renderer never touches the filesystem: every request lands on
  `/api/v1/huaqiu/plugin-market/*` and is served by the Host.
- Artifact URLs are `https` (or loopback `http`), credential-free, allow-listed,
  and **every redirect hop is re-validated** — a redirect into a private address
  is refused by the host allow-list itself.
- Responses are validated against the published contract before anything reads
  them, so a drifted marketplace fails at the boundary.

## Tests

`pnpm test` in this package runs 109 cases: SemVer parity with the marketplace,
eligibility classification, packaging policy and determinism, symlink escape,
URL/redirect refusals, ZIP structure refusals, one case per install stage,
register rollback and update rollback, stored-artifact reuse, already-installed
idempotence, uninstall cleanup and its failure path, submission retry without
re-upload, and the route table's status mapping.

## Installed list

`GET /installed` reports the bundles **the profile has**, not the bundles the
installation ships. `pluginManager.listBundles()` answers with ~40 optional and
experimental bundles a stock profile never added; offering Enable/Remove on those
would act on packages the profile does not own. A bundle is listed when it is
`enabled` (its patch layer runs now), `installed` (pnpm recorded it as a profile
dependency) or `availability: 'profile'`. `find`/`detail` stay unfiltered so a
lookup still explains a bundle that is not part of the profile.

Enabling a package that an enabled bundle already provides (the product bundle's
own plugins are `dependencies` *and* rows) is accepted by DSH and changes
nothing: the row id stays unique, because the include skips the second insert.
The panel reports exactly what the manager answered rather than inventing a
policy DSH does not have.

## Development loop

```bash
# from the repository root
pnpm launch-dsh:standalone      # builds the bundle and boots the web profile
```

The launcher repoints the dsh *installation*'s copy of
`@huaqiu/hardware-engineering` at this checkout before booting. Without that
step the boot composes the **published** bundle's patch and loads the published
copy of every row — a rebuilt `lib/` or an added row is silently ignored, because
`resolveBundleDir` resolves a profile bundle from the installation anchor before
the profile directory. `--keep-install-anchor` opts out; `pnpm install` in the
harness restores the pin.

Point the row at a local marketplace with `HUAQIU_PLUGIN_MARKET_URL=http://127.0.0.1:3090`
while `huaqiu-plugin-market` runs `pnpm dev`. The artifact host allow-list is
`HUAQIU_PLUGIN_MARKET_ARTIFACT_HOSTS`; a loopback marketplace still has to serve
its artifacts over `https` (the metadata contract requires an `https` artifact
URL), so a local stub needs `NODE_EXTRA_CA_CERTS` for its own certificate.
