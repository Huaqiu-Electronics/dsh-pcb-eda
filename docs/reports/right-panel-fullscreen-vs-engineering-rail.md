# Right-panel fullscreen vs. the injected engineering rail — issue boundary and fixes

Scope: `dsh-pcb-eda/packages/dsh-engineering-workbench/src/ToolRail.tsx` (plugin) and
`deepseek-harness` (branch `desktop`, clean tree) `ui-layout` + `ui-sidebar-right`.
Both trees were read at their current checkout; no live Electron session was used.

## 1. Short answer

This is **not** a panel-chrome, focus, or z-index bug. It is a geometry mismatch at the
plugin/host seam:

- The plugin reserves a 54 px strip for its rail by shrinking **DSH's frame** with
  `margin-inline-end: 54px` (`ToolRail.tsx:18`).
- DSH sizes the fullscreen panel from **viewport units** — `width: 100vw`, and on
  Windows `max-width: calc(100vw - var(--dsh-windows-sidebar-width))` — but anchors it
  with `right: 0` to the **frame's** right column (`SidebarRight.tsx:342-345`,
  `SidebarRight.module.css:34-37,93-95`).
- With the rail installed the frame's right edge is 54 px left of the viewport's right
  edge. Every fullscreen panel is therefore shifted 54 px to the left.

Two observed symptoms are the two platform branches of that same 54 px shift:

| Presentation | What happens | Why |
|---|---|---|
| Web / macOS | The panel's leftmost 54 px is clipped off-screen; the left bar is covered (the latter is DSH's intended fullscreen behaviour). Panel spans `[-54, W-54]`, frame clips to `[0, W-54]`. | `width: 100vw` anchored at frame right `W-54`. |
| Windows with native caption, left bar expanded | The fullscreen panel overlaps the left bar by exactly 54 px. Panel spans `[S-54, W-54]` for sidebar width `S`. | `max-width: 100vw - S` anchored at the same `W-54`. |

Boundary: the plugin owns the reserved strip; DSH owns fullscreen sizing and the left
column. Neither side is wrong in isolation — the defect is that the plugin changes the
frame's box without telling the panel, while the panel derives its size from the
viewport.

**Minimal fix:** one plugin CSS block that overrides the fullscreen width/max-width to
the frame's width (`100vw - 54px`) instead of `100vw`.
**Robust fix:** DSH derives fullscreen geometry from the frame's measured box (a CSS
variable or a layout-inset fact) and the plugin publishes its 54 px inset through that
contract instead of mutating the frame with a `:has()` selector.

## 2. Geometry, precisely

Let `W` = viewport width, `R = 54` (rail), `F = W - R` (frame width after the plugin's
margin), `S` = left sidebar width, `T` = normal right-panel track width.

| State | Frame | Right panel | Rail |
|---|---|---|---|
| Normal, rail absent (stock DSH) | `[0, W]` | `[W-T, W]` | — |
| Normal, rail present | `[0, F]` | `[F-T, F]` | `[F, W]`, `position: fixed; right: 0` |
| Fullscreen, rail absent, web/macOS | `[0, W]` | `[0, W]` — DSH e2e invariant | — |
| Fullscreen, rail present, web/macOS | `[0, F]` | `x = F - W = -R`, width `W`; visible `[0, F]` | `[F, W]` |
| Fullscreen, rail absent, Windows | `[0, W]` | `[S, W]` — sidebar preserved | — |
| Fullscreen, rail present, Windows | `[0, F]` | `x = F - (W - S) = S - R` → 54 px overlap with `[0, S]` | `[F, W]` |

The frame's `overflow: hidden` (`AppFrame.module.css:7`) clips the negative left edge,
which is why the loss shows as "left part not visible" rather than an off-screen panel.

Stacking is fine and should not be "fixed": the rail lives in `shell.overlay`
(`AppFrame.tsx:328-330`, z-index 20 via `AppFrame.module.css:379-387`) while the fullscreen
dock host rises to layer 40 (`SidebarRight.module.css:82-85`). The two boxes are
horizontally disjoint *because of the frame margin*, so the rail is not painted over.
Any fix that moves the panel back to the viewport's right edge would put the fullscreen
panel (40) above the rail (20) and hide it — so that is not a usable minimal fix.

## 3. Boundary map

### Plugin side (`dsh-pcb-eda`)

| Location | Role in this issue |
|---|---|
| `dsh-engineering-workbench/src/client.tsx:74-76` | Registers `ToolRail` in the root list slot `shell.overlay`, `order: 60`. The slot's overlay layer is a frame child, which is what makes the `:has()` rule below match. |
| `src/ToolRail.tsx:18` | `:has(>[data-shell-overlay] .ew-rail){margin-inline-end:54px}` — matches `AppFrame`'s `.frame` (its direct child carries `data-shell-overlay` and contains the rail). This is the **only** host-geometry mutation. |
| `src/ToolRail.tsx:19` | `.ew-rail{position:fixed;inset:var(--dsh-windows-titlebar-height,0px) 0 0 auto;width:54px;...}` — fixed to the viewport, not to a layout column. |
| `src/ToolRail.tsx:40-45` | The `<nav>` itself; no z-index, pointer events are opted in. |
| `src/caption-menu.ts` | Adds buttons to the Windows caption only; no layout effect. Not involved. |

### Host side (`deepseek-harness`)

| Location | Contract |
|---|---|
| `packages/client/ui-layout/src/client/AppFrame.tsx:143-168` | `ResizeObserver` measures **the frame** and stores `viewportWidth` — so host layout already knows the frame is `W-R`, but the panel does not use that value. |
| `AppFrame.tsx:170-200,288-306` | Three-column grid solve; `data-rightbar-fullscreen` is published on the frame. The left sidebar keeps its grid track during fullscreen. |
| `AppFrame.tsx:328-330` | Renders `shell.overlay` (where the rail is) inside the frame. |
| `AppFrame.module.css:1-9,379-387` | Frame `overflow: hidden`; overlay layer z-index 20. |
| `ui-sidebar-right/src/client/shell/SidebarRight.tsx:342-345` | Inline `width: fullscreen ? '100vw' : width` and `--dsh-sidebar-width: 100vw`; `data-sidebar-right-panel='fullscreen'`. **This is the mismatched line.** |
| `SidebarRight.tsx:398-405` | `autoFullscreen = viewportWidth < 768`; `fullscreen = autoFullscreen || layout.mode === 'fullscreen'`; `track = shown && !autoFullscreen`. |
| `SidebarRight.tsx:82-98,424-449` | `syncPresentation` reports shown/track/fullscreen; the fullscreen report is deliberately delayed until the slide completes. |
| `SidebarRight.module.css:31-48,82-95` | Panel is `position:absolute; right:0` inside the right column; dock layer 40; Windows `max-width: calc(100vw - var(--dsh-windows-sidebar-width))`. |
| `ui-dockkit/src/components/dockkit.module.css` | Dock host uses `z-index: var(--dsh-dockkit-dock-layer, 10)`. |
| `apps/web/tests/sidebar-right.e2e.ts:510-539` | Stock invariant: fullscreen panel `boundingBox()` is `{x:0, y:0, ...viewport}` and the underlying columns do not move. This test passes without the plugin and would fail with the rail installed. |
| `docs/research/hardware-engineering-ux-source-audit.md` | Records the product decision: "Fullscreen intentionally covers chat." |

### What is *not* the bug

- The left bar disappearing on web/macOS in fullscreen is DSH's designed presentation
  (panel covers the frame; only Windows' native caption reserves the sidebar).
- Auto-fullscreen below 768 px, retained track, delayed report, drag handles, and
  dock-layer stacking all behave as documented.
- The fullscreen/collapse buttons and command target were fixed in an earlier pass
  (`docs/m1/failure-register.md`, X-11) and are unrelated.

If the product actually wants the left bar to stay visible on **all** platforms in
fullscreen, that is a change to DSH's presentation contract, not to the rail: it belongs
in `SidebarRight.tsx` / `AppFrame.tsx`, and the plugin cannot deliver it alone.

## 4. Minimal fix — plugin-only CSS

Keep DSH's meaning of fullscreen ("cover the frame"), and make the panel's fullscreen
width equal the frame rather than the viewport. Add to `railStyles` in `ToolRail.tsx`:

```css
:root { --ew-rail-width: 54px; }

/* One source of truth for the strip, including the frame margin above. */
:has(>[data-shell-overlay] .ew-rail){margin-inline-end:var(--ew-rail-width)}

/*
 * DSH sets width:100vw inline. Fullscreen must cover the frame (100vw - rail),
 * not the viewport: the panel is anchored at the frame's right edge, so a
 * viewport-sized panel shifts R pixels left and clips its left edge.
 * !important is required because DSH writes both width and this variable inline.
 */
/* The frame's `.frame` class is CSS-module-hashed in DSH, so the plugin must
   re-use the same structural `:has()` selector it already uses for the margin. */
:has(>[data-shell-overlay] .ew-rail) [data-sidebar-right-panel='fullscreen']{
  width:calc(100vw - var(--ew-rail-width))!important;
  --dsh-sidebar-width:calc(100vw - var(--ew-rail-width))!important;
  max-width:calc(100vw - var(--dsh-windows-sidebar-width,0px) - var(--ew-rail-width))!important;
}
```

Notes on the choice of selectors and declarations:

- Use `[data-sidebar-right-panel='fullscreen']` (set on the panel in the same render as
  the mode switch) rather than `[data-rightbar-fullscreen]` on the frame, which DSH
  intentionally sets only after the slide finishes. The width must change with the mode,
  not after the animation.
- `--dsh-sidebar-width` is the distance the docked items translate when opening
  (`SidebarRight.module.css:52-80`); keeping it equal to the panel width avoids a slide
  that starts 54 px beyond the panel.
- The `max-width` declaration is harmless on web/macOS (the fallback sidebar width is
  `0px`, so it equals the width) and is what removes the 54 px overlap with an expanded
  left bar on Windows.
- The rail stays visible and clickable: the panel still ends at the frame's right edge,
  so it never enters the rail strip and the stacking question never arises.

**Trade-offs.** Zero host changes and a single CSS block, but it overrides an inline
style with `!important` and keys off two DSH internals (the inline width and the
panel data attribute). Those are stable in the current source but need a re-check when
upgrading DSH. The stock e2e expectation (`x:0, width:viewport`) must be reinterpreted as
"panel equals frame" whenever the rail is mounted.

**Cheaper variant, if the rail is not needed in fullscreen:** hide the rail and cancel the
margin while the panel is fullscreen:

```css
:has(>[data-shell-overlay] .ew-rail):has([data-sidebar-right-panel='fullscreen']){margin-inline-end:0}
:has(>[data-shell-overlay] .ew-rail):has([data-sidebar-right-panel='fullscreen']) .ew-rail{display:none}
```

This restores stock DSH geometry exactly (including its e2e invariant) with no width
override, at the cost of losing the engineering tools while the panel is fullscreen. Prefer
the width override if the rail is meant to be always available.

## 5. Robust fix — one fact for the frame box

The durable fix is to stop making fullscreen geometry from `100vw` while positioning
from the frame. Two layers, smallest first.

### R1 (small host change): publish the measured frame width

`AppFrame` already measures the frame in its `ResizeObserver`. Publish that number as a
custom property on the frame and have the panel consume it:

```tsx
// AppFrame.tsx — merge into the frame's style object
'--dsh-frame-width': `${viewport}px`,
```

```css
/* SidebarRight.module.css — baseline keeps today's behaviour with no rail */
.panel[data-sidebar-right-panel='fullscreen']{
  max-width:calc(var(--dsh-frame-width,100vw) - var(--dsh-windows-sidebar-width,0px));
}
```

```tsx
// SidebarRight.tsx:342 — replace the inline 100vw
width: fullscreen ? 'var(--dsh-frame-width, 100vw)' : width,
'--dsh-sidebar-width': fullscreen ? 'var(--dsh-frame-width, 100vw)' : `${width}px`,
```

With the rail installed the frame is `W-R`, so the panel covers `[0, W-R]`; on Windows it
covers `[S, W-R]`. The plugin's `margin-inline-end` can stay, but the width override and
its `!important` disappear. This also fixes any future overlay that reserves frame
space, and keeps stock DSH unchanged when no inset exists.

### R2 (contract change): declare the inset instead of sniffing the DOM

Replace the plugin's `:has(>[data-shell-overlay] .ew-rail){margin-inline-end:54px}` with
an explicit fact reported through `ctx.layout` (a new `reportFrameInset(right: number)`
action, or a dedicated root slot with a published width):

1. `ToolRail` reports `54` on mount and `0` on unload via `ctx.effect`.
2. `createLayoutStore` holds `frameInsetRight`; `AppFrame` uses it in `computeColumns`
   and sets `--dsh-frame-inset-right` on the frame.
3. The rail consumes the same variable for its fixed `right` offset, so the strip and
   the frame box are derived from one number rather than two copies of `54`.

Longer term, a first-class `shell.rail` grid column next to `rightbar` would remove the
fixed positioning altogether; that is a larger change and not needed to fix this bug.

### Validation to add

- Web e2e with a rail/inset installed: fullscreen panel `boundingBox()` equals the
  **frame** box; its left edge is `0`; the rail is the rightmost 54 px and hit-tests to
  its buttons; exiting fullscreen restores the pre-mode box.
- Windows-titlebar case with the left bar expanded: fullscreen panel starts exactly at
  the sidebar's right edge (no overlap); with the bar collapsed it starts at `0`.
- Auto-fullscreen on a narrow frame (`<768`) and `prefers-reduced-motion`: same box
  assertions, no clipping, no animation of hidden tracks.
- Keep the existing stock assertions (`sidebar-right.e2e.ts:510-539`) unchanged — with
  no inset, frame == viewport and they must still pass.

## 6. Recommendation

Apply the **minimal width override** now: it is plugin-local, keeps the rail usable in
fullscreen, removes both symptoms, and does not touch DSH. Then upstream **R1** (and, if
the seam will be reused, **R2**) so fullscreen means "cover the frame" in one place and
the plugin stops deriving host geometry from the DOM.

## 7. Implementation status

The specification in `docs/tasks/frame-relative-fullscreen-geometry.md` chose the robust
route, so the CSS workarounds in §4 are **superseded, not applied**. Implemented:

- `deepseek-harness`: `AppFrame` publishes `--dsh-frame-width` from its existing
  ResizeObserver, applies aggregated four-edge reservations as frame margins, and
  `SidebarRight` consumes the variable for fullscreen width, slide distance, and the
  Windows `max-width`. `ctx.layout.reserve({ owner, edge, size })` returns a disposer;
  reservations are per owner/edge, aggregated, reactive, token-guarded against stale
  disposers, validated, and released on plugin/layout unload. `ctx.layout.reservations`
  and `ctx.layout.insets` expose live projections. An optional
  `__DSH_LAYOUT_RESERVATIONS__` page bridge seeds the same API for embedders/e2e.
- `dsh-pcb-eda`: `ToolRail` no longer contains any `:has()`/margin rule; it takes its
  width from the host reservation observable and falls back to 54 px on an older host.
  `client.tsx` declares a `right: 54` reservation in a `ctx.effect` and adds `layout` to
  its injected services and package manifest.

### Left-sidebar parity with stock DSH

The reservation changes only the frame's **right** edge. DSH's own rules for the left
sidebar are deliberately left untouched:

| Presentation | Left sidebar while right panel is fullscreen |
| --- | --- |
| Web / macOS, sidebar expanded | Covered by the panel (stock DSH behaviour; the panel spans the frame from `x = 0`) |
| Native caption (Windows), sidebar expanded | Kept visible: with reservation `R`, panel starts at `x = S`, exactly the sidebar's right edge |
| Native caption (Windows), sidebar collapsed | Covers the frame from `x = 0`; the collapsed native-caption track is zero-width |
| Drawer (`<768`, non-Windows) sidebar | Drawer keeps its own z-index above the fullscreen panel, as before |

This is asserted by `apps/web/tests/sidebar-right.e2e.ts` in the reserved-strip block:
an expanded native-caption sidebar hit-tests above the fullscreen panel, its right edge
equals the panel's left edge, the panel's right edge is `W - R`, and toggling the
sidebar collapsed → expanded moves that left edge from `0` back to `S`. Making the left
sidebar visible on **all** platforms would be a DSH presentation-contract change, not a
rail fix; it is not part of this implementation.

Validation: DSH client typecheck clean; affected client suites 585 passed with one
pre-existing theme-presenter failure (also fails on the unmodified tree); the full
`sidebar-right` browser suite passed 24/24, including reserved-frame fullscreen and the
native-caption expanded-sidebar case with sidebar toggling. Engineering workbench:
typecheck clean, 40/40 tests, bundle rebuilt with no `margin-inline-end` in the output.
A live Electron launch was not available.
