# Bundle customer huaqiu 

My recommendation: **keep&#x20;**`huaqiu-ui-custom`**&#x20;as an independent source project, but bundle its runtime artifact into the DSH desktop fork (**`deepseek-harness`**), not as a DSH plugin.**

The important distinction is that this is a **desktop Browser Guest integration capability**, rather than an ordinary DSH plugin feature.

It needs to execute before the website's own scripts, control document-start injection, and participate in the Browser guest's document lifecycle. Those responsibilities belong to the desktop host.

## **1. Recommended ownership boundaries**

Independent source project

**huaqiu-ui-custom**

Owns all website-specific customization:

- Website hostname/path matching.
- PCB, PCBA and BOM page styles.
- Dark/light theme.
- DOM adjustments and event handling.
- SPA and iframe lifecycle.
- Idempotent cleanup.
- Build, validation and preview tools.

It knows nothing about DSH, Electron or the desktop packaging process beyond its small integration adapter.

Build and release a versioned runtime artifact

Runtime owner

**deepseek-harness (DSH fork)**

Owns:

- Bundled artifact and version.
- Resource loading.
- Browser guest integration.
- Document-start injection.
- Top-level document and same-origin iframe lifecycle.
- Enable/disable and disposal.
- Fallback to the bundled version.

Provides the customized Browser guest

Consumer

**dsh-pcb-eda / dsh-engineering-workbench**

Consumes the existing Browser guest experience.

It should not:

- Import website CSS.
- Know website selectors.
- Manage injection.
- Maintain its own theme implementation.
- Bundle another copy of the customization.

This keeps the responsibilities clean.

## **2. Why not a DSH plugin?**

I would avoid making this a conventional DSH plugin for several reasons.

| Requirement                  | DSH plugin                     | DSH fork                 |
| ---------------------------- | ------------------------------ | ------------------------ |
| document-start injection     | Depends on host API            | Native ownership         |
| Before website scripts       | Difficult without host support | Directly supported       |
| Browser guest lifecycle      | Indirect                       | Direct                   |
| Same-origin iframe injection | Requires host cooperation      | Direct                   |
| SPA navigation               | Plugin-managed                 | Bundle-managed           |
| Packaging                    | Plugin lifecycle               | Desktop resources        |
| Rollback                     | Plugin disable/update          | Replace bundled artifact |

There is also an architectural distinction:

A DSH plugin should provide a capability to the agent or workbench.

`huaqiu-ui-custom` changes the presentation of an external website inside an existing desktop container. It is closer to a browser integration adapter.

Making it a plugin would introduce another lifecycle and dependency without providing much benefit.

**One possible future exception:** if DSH eventually provides a stable, first-class `BrowserGuestCustomization` extension API supporting document-start scripts, isolated execution, iframe policies and disposal, the customization could become a plugin consuming that API. There is no reason to build that abstraction just for this feature now.

## **3. Source versus output artifacts**

I would establish a strict rule:

**The source project owns source code. The DSH fork consumes only the built runtime artifact.**

The source project should retain its existing structure:

```
huaqiu-ui-custom/
├── manifest.json
├── shared/
│   ├── theme.css
│   ├── dark.css
│   └── runtime.js
├── pages/
│   ├── bom/
│   ├── pcb-viewer/
│   ├── pcb-pricing/
│   ├── pcb-order/
│   └── pcba/
├── electron-inject.cjs
├── scripts/
├── dist/
│   ├── huaqiu-ui-custom.user.js
│   └── assets.json
├── package.json
└── README.md
```

The source project can continue producing three kinds of deliverables:

| Artifact     | Purpose                            | Consumer                    |
| ------------ | ---------------------------------- | --------------------------- |
| Source files | Development and maintenance        | UI customization developers |
| `user.js`    | Complete runtime bundle            | DSH desktop                 |
| ZIP          | Review, debugging and distribution | Developers / QA             |

The Electron injector is useful for standalone integration testing, but I would not make DSH depend on its runtime loader. DSH already owns Browser guest lifecycle management.

## **4. Where should the artifacts live?**

I recommend committing the versioned runtime artifact into the DSH fork.

For example:

```
deepseek-harness/
├── resources/
│   └── huaqiu-ui-custom/
│       ├── huaqiu-ui-custom.user.js
│       └── version.json
├── src/
│   └── ...
└── ...
```

`version.json` can record:

```
{
  "version": "0.1.36",
  "artifact": "huaqiu-ui-custom.user.js",
  "sha256": "<artifact-sha256>"
}
```

The values above are illustrative metadata, not actual generated hashes.

### **Why commit the artifact?**

1. Reproducible desktop builds: no network dependency during packaging.
2. The DSH fork always builds against a known customization version.
3. Code review can identify exactly when the UI customization changes.
4. Rollback is simply reverting the artifact and metadata.
5. No plugin installation or runtime download is necessary.

I would not commit the entire source project or development scripts into `deepseek-harness`.

Also, don't commit the versioned ZIP into the DSH fork. It is not needed at runtime.

## **5. Runtime integration boundary**

The DSH fork should have one small integration module.

For example:

```
desktop/
└── browser-guest/
    └── customization/
        ├── huaqiu-ui-custom.ts
        └── index.ts
```

Its responsibility is intentionally narrow:

```
interface BrowserGuestCustomization {
  attach(guest: BrowserGuest): () => void
}
```

Conceptually:

```
Desktop startup
    |
    v
Load bundled customization into memory
    |
    v
Create Browser guest
    |
    v
Install document-start injection
    |
    v
Check hostname + pathname
    |
    +-- Not matched --> Do nothing
    |
    +-- Matched ----> Inject complete user.js
                         |
                         v
                    Customization bootstrap
                         |
                         +-- BOM page
                         +-- PCB viewer
                         +-- Same-origin iframe
                         +-- SPA navigation
```

A few important boundaries:

- The DSH host decides when and where injection is possible.
- The customization bundle decides what to modify.
- The website retains ownership of all business behavior.
- The host must not independently reimplement the bundle's SPA navigation logic.
- Each document must have one injection owner.
- Disposal must remove the customization's styles, DOM modifications and listeners without resetting website form data.

I would also keep the customization enabled by default for the intended Huaqiu Browser guest, rather than introducing a general-purpose plugin management interface.

## **6. What about future updates?**

Your existing integration document already anticipates external updates. I would preserve that direction, but keep it out of the first implementation.

**Phase 1 — Bundled resource**

Implement now

- Bundle the user.js in the DSH fork.
- Load it into memory before Browser guest creation.
- Inject at document-start.
- Update through normal DSH releases.
- No remote requests or update UI.

  **Phase 2 — Optional external update**
- Download a versioned package in the desktop main process.
- Verify checksum.
- Retain the last known-good artifact.
- Prefer the validated external version.
- Fall back to the bundled version.
- Apply JavaScript changes on the next natural document creation or application restart.

One distinction worth preserving: a CSS-only update could potentially be applied without reloading the page, but JavaScript updates should not force-refresh an active BOM or order form.

## **7. Final decision**

| Question                                 | Decision                                               |
| ---------------------------------------- | ------------------------------------------------------ |
| Where to maintain source?                | Independent `huaqiu-ui-custom` repository              |
| Where to build?                          | Source repository                                      |
| What to consume?                         | Complete `user.js` bundle                              |
| Where to store runtime artifact?         | `deepseek-harness/resources/huaqiu-ui-custom/`         |
| Who owns injection?                      | DSH desktop fork                                       |
| Who owns page-specific customization?    | `huaqiu-ui-custom`                                     |
| Is it a DSH plugin?                      | No                                                     |
| Does dsh-pcb-eda need changes?           | No, unless it owns the relevant Browser guest creation |
| Remote updates in first phase?           | No                                                     |
| Does it need a separate runtime service? | No                                                     |

**My preferred architecture is:**

- `huaqiu-ui-custom` is an independently versioned frontend customization package.
- `deepseek-harness` vendors its compiled runtime bundle as a desktop resource.
- The DSH desktop host provides a small, generic document-start injection mechanism.
- `dsh-pcb-eda` and the engineering workbench remain consumers, without knowing how the customization works.

This gives you independent development and testing of the website customization without turning a relatively small UI feature into another DSH plugin subsystem.