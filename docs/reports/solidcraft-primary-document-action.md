# SolidCraft as the primary `.step` / `.stl` document action

Date: 2026-12-01
Scope: `packages/dsh-hardware-ui` (client document action), `packages/hardware-artifacts` (Host resolution + accepted inputs)

## 1. What was wrong

Two independent causes, both in code we own:

1. **Ordering.** The document header's action list is a DSH list slot sorted by
   `priority`, then `order` (ascending). DSH's own "open with the system default
   application" control registers on `sidebar.right.tab.document.actions` with no
   order, i.e. **0**. Our SolidCraft action registered with `order: 100`, so for a
   `.step` file it always rendered *after* the Windows-association control — the
   OS default app, not the toolchain configuration, effectively decided the
   leading option.
2. **Availability.** `applicationGate` accepted SolidCraft only when the Host
   report said `configured === true && guiAvailable === true`, and the Host
   resolved the GUI from four literal file names (`SolidCraft.exe` /
   `solidcraft.exe` in the root or `bin/`). A portable build whose GUI is named
   after its release, or kept one folder deeper, resolved to "no executable"; a
   pasted executable path was also stored as a *root* when its stem was not
   literally `solidcraft`, which resolved to nothing. Either way the action had
   no installation to speak for and the header showed no button (or a muted one).

Nothing in the product ever consulted a Windows installer record — the defect was
that the *name and shape* of a configured installation decided everything.

## 2. Changes

| File | Change |
| --- | --- |
| `packages/dsh-hardware-ui/src/client/index.ts` | SolidCraft document action registered at `order: -10` (ahead of the default `0`), KiCad unchanged at `90`. Comment states the rule: the toolchain configuration, never the OS default app, decides the primary option for `.step` / `.stl`. |
| `packages/dsh-hardware-ui/src/client/document/OpenInApplicationAction.tsx` | `applicationGate('solidcraft', …)` now treats the reported **GUI executable** as sufficient evidence (`supported`), and still accepts `configured && guiAvailable` for older Host reports. A configured portable installation is a configured installation. Button carries `data-open-in-primary` for the SolidCraft registration. |
| `packages/hardware-artifacts/src/toolchain/resolve.ts` | SolidCraft resolution scans the configured folder (root, `bin/`, and one nesting level) for any `solidcraft*` executable when the literal names miss, skipping its own plumbing (`*unins*`, `*update*`, `*setup*`, `*crash*`, `*report*`, `*repair*`); `installationRootOf` now treats *any* existing executable-suffixed file as an executable (`SolidCraft-0.49.1-win64.exe` collapses to its folder instead of being stored as a root). |
| `packages/hardware-artifacts/src/solidcraft-inputs.ts` | `.stl` added to `SOLIDCRAFT_INPUT_EXTENSIONS`, so the document action and `/open` accept it. |

### `.stl` — the one judgement call

`solidcraft-cli` takes only `<design.sc|part.step>` positionally; STL is an
`file.export*` target there, and other mesh formats need an installed importer
plugin. `.stl` is therefore listed on the **product requirement** (a `.stl`
document must hand off to the configured SolidCraft, with `.step`), not on CLI
evidence: the launch starts the GUI, and the GUI is what receives the file. If a
given SolidCraft build refuses STL, the honest fix is to drop `'stl'` from
`SOLIDCRAFT_INPUT_EXTENSIONS` (one token) — the action then stops claiming it.

## 3. Verification

Real portable installation on this machine, resolved through the changed code
(`pnpm exec tsx`, injected probe only):

```
C:\Users\yihuo\Downloads\solidcraft-0.49.1-windows-x64-portable
  -> { configured: true, guiAvailable: true,
       app: ...\SolidCraft.exe, cli: ...\solidcraft-cli.exe }
C:\Users\yihuo\Downloads\solidcraft-0.49.1-windows-x64-portable\solidcraft.exe
  -> { root: ...\solidcraft-0.49.1-windows-x64-portable, configured: true, guiAvailable: true }
```

Both the folder and the pasted executable now resolve to the same installation.

Tests:

- `pnpm vitest run packages/hardware-artifacts packages/dsh-hardware-ui` → **446 passed, 1 failed**.
  The failure is pre-existing and unrelated: `packages/dsh-hardware-ui/test/copy.test.ts`
  ("covers every error code the host route layer can put on the wire") misses
  `quote-unreachable` / `quote-unreadable`. It fails identically with this
  change stashed, so it is not caused here.
- New coverage: portable GUI with a release-named executable in a nested folder
  resolves (`capability.test.ts`); a release-named executable path stores as its
  installation root; `.stl` launches through the GUI while `.3mf` is still
  refused 415 (`service.test.ts`); `.stl` routes to SolidCraft, a portable report
  with no installer facts is `supported`, and the header marks the action primary
  (`document-open-in-app.test.tsx`); registration order is `[90, -10]`
  (`client.test.ts`).
- `pnpm --filter @huaqiu/hardware-artifacts typecheck`, `… dsh-hardware-ui typecheck`,
  and both `build` scripts pass.

## 4. Behaviour after the change

- `.step`, `.stp`, `.stl`, `.sc` → the header's first action is **Open in
  SolidCraft**, whenever a SolidCraft path is configured — portable or installed,
  whatever Windows associates the suffix with.
- No SolidCraft configured → the action is muted with "not configured" and points
  at Settings → Hardware Engineering (unchanged).
- KiCad documents are untouched: their action stays behind the system-default
  control at order 90.
