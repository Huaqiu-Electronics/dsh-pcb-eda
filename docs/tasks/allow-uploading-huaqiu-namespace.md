# Allow uploading huaqiu namespace

I'd recommend **removing the namespace-based restriction and allowing locally developed plugins to be submitted for backend review**, without introducing an employee mode, environment variable, or developer whitelist.

After inspecting the current repository, there are actually two separate concerns.

## 1. Current implementation

### Official plugin identification

In [lifecycle.ts#L206-L209](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/blob/main/packages/dsh-plugin-market/src/host/lifecycle.ts#L206-L209), there's a hardcoded namespace check.

```ts
export function isHuaqiuBuiltin(name: string): boolean {
  return name.startsWith(HUAQIU_BUILTIN_SCOPE)
}
```

Where:

```ts
export const HUAQIU_BUILTIN_SCOPE = '@huaqiu/'
```

This incorrectly assumes every `@huaqiu/*` package is a product builtin. It affects the Installed page's Official badge and removal eligibility.

### Publishing eligibility

The actual publishing restriction is in [eligibility.ts](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/blob/main/packages/dsh-plugin-market/src/host/eligibility.ts).

| Plugin source | Current publishing eligibility |
|---|---|
| Registry-installed plugin | ✅ Allowed |
| Desktop-bundled plugin | ❌ Blocked |
| Official plugin | ❌ Blocked |
| Local `link:` plugin | ❌ Blocked |
| Local `file:` plugin | ❌ Blocked |
| Git-installed plugin | ❌ Blocked |
| Marketplace-installed plugin | ❌ Blocked |
| Unknown source | ❌ Blocked |

Importantly, [share-service.ts#L203-L222](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/blob/main/packages/dsh-plugin-market/src/host/share-service.ts#L203-L222) prefers the native DSH bundle's `official` property when evaluating eligibility.

```ts
official: bundle?.official ?? plugin.official,
```

Therefore, **removing `isHuaqiuBuiltin()` alone may not resolve your colleagues' publishing issue.** Their locally developed plugins may also be excluded because they were installed through `link:` or `file:`.

The frontend simply filters by `candidate.eligible` in [app.tsx#L2069](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/blob/main/packages/dsh-plugin-market/src/client/app.tsx#L2069).

Preview and submission also independently enforce eligibility on the host.

## 2. Recommended publishing policy

Given that your backend already requires administrative approval before public visibility, I'd simplify the client-side policy considerably.

| Plugin source | Proposed publishing eligibility |
|---|---|
| `@huaqiu/*` independently installed plugin | ✅ Allowed |
| Registry-installed plugin | ✅ Allowed |
| Local `link:` plugin | ✅ Allowed |
| Local `file:` plugin | ✅ Allowed |
| Git-installed plugin | ✅ Allowed |
| Desktop installation-supplied plugin | ❌ Blocked |
| Marketplace-installed plugin | ❌ Blocked |
| Invalid or unresolved package | ❌ Blocked |

Keep the last three restrictions to avoid accidentally redistributing desktop components, republishing downloaded marketplace artifacts, or uploading malformed packages.

## 3. Minimal implementation

### A. Remove namespace-based builtin identification

Modify [lifecycle.ts](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/blob/main/packages/dsh-plugin-market/src/host/lifecycle.ts) and [service.ts](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/blob/main/packages/dsh-plugin-market/src/host/service.ts).

Replace:

```ts
const official =
  bundle.official ||
  (isHuaqiuBuiltin(bundle.name) && !managed)
```

With:

```ts
const official =
  bundle.official ||
  bundle.availability === 'installation'
```

If the desktop distributes `@huaqiu/hardware-engineering` as a profile dependency, explicitly identify that product bundle through the desktop's bundled package inventory or an exact package-name list.

Remove the blanket `@huaqiu/` prefix assumption.

Preserve existing management protection for `@huaqiu/dsh-plugin-market`.

### B. Simplify publishing eligibility

Modify [eligibility.ts](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/blob/main/packages/dsh-plugin-market/src/host/eligibility.ts).

```ts
export function evaluateShareEligibility(
  facts: EligibilityFacts,
): ShareEligibility {
  if (facts.availability === 'installation') {
    return refusal('bundled', 'share.bundled')
  }

  if (facts.managed === true) {
    return refusal('market', 'share.marketInstalled')
  }

  if (!facts.installed) {
    return refusal('unknown', 'share.notInstalled')
  }

  const kind = classifySource(facts.source)

  switch (kind) {
    case 'registry':
    case 'link':
    case 'file':
    case 'git':
      return acceptance(kind, 'share.distributable')

    default:
      return refusal('unknown', 'share.unknown')
  }
}
```

Add the corresponding `share.distributable` notice and translations.

This makes publishing eligibility independent of the Official badge.

### C. Reuse existing packaging validation

[package-service.ts](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/blob/main/packages/dsh-plugin-market/src/host/package-service.ts) already provides much of the required infrastructure.

- Package directory resolution
- Package identity validation
- DSH bundle metadata validation
- Bundle patch validation
- Distributable file selection
- Archive generation

Retain these checks. For local development directories, verify that the existing file selection excludes credentials, development configuration, `.git`, and `node_modules`, and includes the required build outputs.

No separate publishing implementation is necessary.

## 4. Expected developer workflow

```mermaid
flowchart TD
    A["Develop @huaqiu/dsh-my-plugin"] --> B["Build and install locally"]
    B --> C["Test in DSH Desktop"]
    C --> D["Plugin Market → Publish"]
    D --> E["Select plugin and preview package"]
    E --> F["Submit for review"]
    F --> G{"Backend admin review"}
    G -->|Approved| H["Visible in marketplace"]
    G -->|Rejected| I["Return feedback to developer"]
    I --> A
```

Colleagues should be able to develop, test, and submit plugins without publishing them to npm first.

## 5. Backend responsibilities

I'd leave the following decisions to the backend.

- Publisher authentication
- Existing plugin ownership and update permissions
- Package-name conflicts
- Version conflicts
- Administrative review
- Public visibility
- Official publisher certification

In particular, anyone can declare `"name": "@huaqiu/xxx"` in their local `package.json`. The namespace itself should never grant official certification or ownership.

## 6. Scope

| Component | Changes |
|---|---|
| `dsh-plugin-market` host | Required |
| `dsh-plugin-market` frontend | Minor translations if needed |
| DSH fork | None expected |
| Backend API | None expected, assuming existing review and ownership enforcement |
| Desktop installer | None |
| New configuration | None |
| Database migration | None |

**My recommendation is to make this the default behavior for everyone.** Your colleagues and community developers can follow exactly the same publishing workflow. Backend approval remains the gate for public distribution.

One additional distinction worth preserving is that publishing operates at the **installable bundle level**. A child plugin inside `@huaqiu/hardware-engineering` would still need its own valid, independently installable DSH bundle to be published separately.