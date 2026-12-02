# DSH Code Specification: Frame-Relative Fullscreen Geometry & Plugin Layout Reservations

## 1. Objective

Fix the fullscreen geometry conflict between the Engineering Workbench's injected ToolRail and DSH's right sidebar.

Establish a proper layout ownership boundary:

- **DSH host owns layout geometry.**
- **Plugins declare layout requirements.**
- **DSH calculates available workspace dimensions and positions its UI accordingly.**
- Plugins must not modify host layout geometry through DOM selectors, CSS `:has()`, or frame margins.

This work spans two repositories:

1. `deepseek-harness` — host layout implementation and plugin layout reservation API.
2. `dsh-pcb-eda` — Engineering Workbench integration.

Both repositories are maintained by us. Prefer implementing the proper host-side solution rather than introducing plugin-only CSS workarounds.

## 2. Current Problem

### 2.1 Engineering Workbench

File:

`packages/dsh-engineering-workbench/src/ToolRail.tsx`

The current implementation uses:

```css
:has(>[data-shell-overlay] .ew-rail) {
  margin-inline-end: 54px;
}
```

The rail itself is fixed to the viewport:

```css
.ew-rail {
  position: fixed;
  inset: var(--dsh-windows-titlebar-height, 0px) 0 0 auto;
  width: 54px;
}
```

This changes the host frame's available width without informing DSH's fullscreen panel.

### 2.2 DSH Right Sidebar

Relevant files:

- `packages/client/ui-layout/src/client/AppFrame.tsx`
- `packages/client/ui-layout/src/client/AppFrame.module.css`
- `packages/client/ui-sidebar-right/src/client/shell/SidebarRight.tsx`
- `packages/client/ui-sidebar-right/src/client/shell/SidebarRight.module.css`

Currently, fullscreen geometry is derived from viewport dimensions:

```tsx
width: fullscreen ? '100vw' : width,
'--dsh-sidebar-width': '100vw',
```

The panel is positioned relative to the frame's right edge.

This creates inconsistent coordinate systems:

- Positioning uses the frame.
- Sizing uses the viewport.

When the engineering rail reserves 54px, fullscreen panels shift 54px left.

### 2.3 Existing Behavior That Must Be Preserved

- Web/macOS fullscreen intentionally covers the chat and left sidebar.
- Windows native-caption presentation preserves the left sidebar.
- Auto-fullscreen below 768px remains supported.
- Existing fullscreen transition and delayed presentation reporting remain unchanged.
- Dock layer stacking and rail interaction must remain functional.
- Stock DSH behavior without plugin reservations must remain unchanged.

Do not solve this by changing z-index, focus management, animation timing, or the fullscreen presentation contract.

## 3. Deliverable A: Frame-Relative Fullscreen Geometry

Repository: `deepseek-harness`

### 3.1 Publish Measured Frame Geometry

File:

`packages/client/ui-layout/src/client/AppFrame.tsx`

The existing ResizeObserver already measures the frame width.

Expose that measurement through a CSS custom property on the frame:

```tsx
'--dsh-frame-width': `${viewportWidth}px`,
```

Requirements:

- Use the existing frame measurement as the source of truth.
- Do not introduce a second ResizeObserver.
- Keep the property reactive to frame resizing.
- Preserve existing grid calculations and frame state.
- Ensure the initial render has a safe fallback before measurement.

### 3.2 Update SidebarRight Fullscreen Sizing

File:

`packages/client/ui-sidebar-right/src/client/shell/SidebarRight.tsx`

Replace viewport-based fullscreen sizing with frame-relative sizing.

Expected behavior:

```tsx
width: fullscreen
  ? 'var(--dsh-frame-width, 100vw)'
  : width,

'--dsh-sidebar-width': fullscreen
  ? 'var(--dsh-frame-width, 100vw)'
  : `${width}px`,
```

The CSS variable `--dsh-sidebar-width` must remain consistent with the actual fullscreen panel width because docked items use it for their translation distance.

Do not change normal right-sidebar sizing.

### 3.3 Fix Windows Maximum Width

File:

`packages/client/ui-sidebar-right/src/client/shell/SidebarRight.module.css`

Replace the viewport-based Windows maximum width with frame-relative sizing:

```css
.panel[data-sidebar-right-panel='fullscreen'] {
  max-width: calc(
    var(--dsh-frame-width, 100vw) -
    var(--dsh-windows-sidebar-width, 0px)
  );
}
```

Verify the actual selector and existing cascade before implementation.

Do not accidentally change the Windows native-caption or expanded-left-sidebar behavior.

### 3.4 Geometry Invariant

Let:

- `W` = viewport width.
- `R` = total right-side layout reservation.
- `F = W - R` = available frame width.
- `S` = preserved Windows left-sidebar width.

Expected fullscreen panel geometry:

| Platform | Panel horizontal bounds |
|---|---|
| Web/macOS | `[0, F]` |
| Windows, expanded left sidebar | `[S, F]` |
| Windows, collapsed left sidebar | `[0, F]` |

With no reservations, `F = W`, preserving existing stock DSH behavior.

## 4. Deliverable B: Plugin Layout Reservation API

Repository: `deepseek-harness`

This is the architectural improvement that removes the need for the Engineering Workbench to modify the host frame through CSS.

### 4.1 API Design

Extend the existing plugin context layout API.

First inspect:

- Existing `ctx.layout` interface.
- Layout store implementation.
- Plugin lifecycle and `ctx.effect` cleanup behavior.
- Existing plugin context type exports and public API conventions.

Do not introduce a parallel layout system if an existing abstraction can be extended.

Proposed API:

```ts
interface LayoutReservation {
  owner: string;
  edge: 'left' | 'right' | 'top' | 'bottom';
  size: number;
}

interface LayoutContext {
  reserve(reservation: LayoutReservation): () => void;
}
```

Example:

```ts
const release = ctx.layout.reserve({
  owner: 'engineering-workbench',
  edge: 'right',
  size: 54,
});
```

The returned disposer releases the reservation.

The exact naming and integration should follow the existing DSH plugin API conventions.

### 4.2 Reservation Semantics

Implement the following behavior:

1. Reservations are owned by individual plugins.
2. Multiple plugins can reserve space independently.
3. Reservations from different owners must not overwrite each other.
4. Repeated registration from the same owner must have deterministic behavior.
5. Disposing a reservation immediately updates layout state.
6. Plugin unload automatically releases all reservations owned by that plugin.
7. Invalid sizes must be rejected or safely handled according to existing API conventions.
8. Layout updates must be reactive.

For multiple reservations on the same edge, aggregate their sizes.

For opposite edges, calculate available workspace dimensions independently.

Avoid introducing persistence: reservations are runtime layout state, not user preferences.

### 4.3 Host Layout Integration

Extend the existing layout store and `AppFrame`.

The host should:

- Aggregate active reservations.
- Calculate available frame dimensions.
- Expose the resulting dimensions to host components.
- Apply the corresponding frame geometry.
- Update measurements when reservations change.
- Restore the original geometry when reservations are released.

The engineering rail should no longer need to use a CSS margin to resize the frame.

Do not implement a dedicated engineering-rail special case in `AppFrame`.

### 4.4 Reservation and Measurement Separation

Keep these concepts distinct:

- **Reservation:** space requested by plugins.
- **Frame geometry:** actual dimensions available to the host.
- **Viewport geometry:** physical application viewport.

Do not assume that reservation totals always equal the actual difference between viewport and frame dimensions. Account for existing host layout constraints, platform-specific chrome, and minimum dimensions.

The fullscreen panel must consume the actual available frame dimensions rather than reconstructing them from reservation values.

### 4.5 Positioning Contract

The rail must be positioned using the same reservation geometry.

For the right-side reservation:

- The rail occupies the reserved right-side strip.
- The strip remains outside the host's available content area.
- The rail remains visible and interactive during fullscreen.
- The rail must not overlap the fullscreen dock host.

Preserve the existing Windows titlebar offset.

Avoid coupling plugin styles to DSH's hashed CSS module class names.

## 5. Deliverable C: Engineering Workbench Integration

Repository: `dsh-pcb-eda`

File:

`packages/dsh-engineering-workbench/src/ToolRail.tsx`

### 5.1 Remove CSS-Based Host Mutation

Remove:

```css
:has(>[data-shell-overlay] .ew-rail) {
  margin-inline-end: 54px;
}
```

Remove any other CSS that directly changes host frame geometry.

### 5.2 Register Layout Reservation

Use the new DSH layout reservation API.

Conceptually:

```ts
ctx.layout.reserve({
  owner: 'engineering-workbench',
  edge: 'right',
  size: 54,
});
```

Ensure registration and cleanup follow the plugin lifecycle.

Do not reserve space when the rail is not mounted or enabled.

### 5.3 Rail Positioning

The rail should use the host's layout reservation information to position itself.

Requirements:

- Width remains 54px.
- Right-side positioning matches the reserved strip.
- Windows titlebar offset remains intact.
- No overlap with fullscreen panel or dock host.
- Existing button behavior and navigation remain unchanged.

Avoid duplicating layout constants across host and plugin if the API can expose the effective reservation geometry.

## 6. Testing Requirements

### 6.1 Host Unit Tests

Test:

- Registering a reservation.
- Releasing a reservation.
- Multiple reservations on the same edge.
- Reservations on opposite edges.
- Multiple plugin owners.
- Plugin unload cleanup.
- Invalid reservation sizes.
- Reactive layout updates.

### 6.2 Host E2E Tests

Extend:

`apps/web/tests/sidebar-right.e2e.ts`

Add scenarios with a simulated right-side reservation.

Validate:

**Web/macOS**
- Without reservation, fullscreen panel matches the viewport.
- With 54px reservation, fullscreen panel matches the available frame.
- Panel left edge remains at zero.
- Rail occupies the rightmost 54px.
- Rail buttons remain clickable.
- Exiting fullscreen restores normal geometry.

**Windows**
- Expanded left sidebar remains uncovered.
- Fullscreen panel starts exactly at the sidebar's right edge.
- Panel ends at the frame's right edge.
- Collapsed sidebar allows fullscreen panel to start at zero.

**Responsive**
- Auto-fullscreen below 768px.
- Frame resize while fullscreen.
- Reservation changes while fullscreen.
- Reservation disposal while fullscreen.
- Reduced-motion mode.

Keep existing stock DSH assertions unchanged when no reservation exists.

### 6.3 Engineering Workbench Tests

Validate:

- Rail registration on mount.
- Reservation release on unmount.
- Correct 54px positioning.
- Correct Windows titlebar offset.
- Fullscreen rail visibility.
- No host frame CSS mutation.

## 7. Non-Goals

Do not:

- Change the product's fullscreen presentation behavior.
- Redesign the left sidebar.
- Change dockkit stacking layers.
- Modify chat or session behavior.
- Introduce a new rail component framework.
- Implement a generalized multi-column workspace manager.
- Rewrite the existing layout store.
- Introduce persistent layout preferences.
- Add special handling for the Engineering Workbench inside generic host components.

A first-class `shell.rail` slot may be considered in a future architectural iteration, but is not required here.

## 8. Implementation Strategy

Work in the following order:

### Phase 1 — Inspect Existing Architecture

In both repositories:

- Verify the current source locations and implementation.
- Inspect `ctx.layout` and plugin lifecycle APIs.
- Inspect frame measurements and sidebar sizing.
- Identify existing layout-store abstractions.
- Identify compatibility implications between the two repository revisions.

Do not assume the proposed interfaces already exist.

### Phase 2 — Implement Frame-Relative Geometry

Implement Deliverable A first.

Add regression tests and verify that stock DSH behavior remains unchanged.

### Phase 3 — Implement Reservation Contract

Implement Deliverable B.

Prefer extending existing plugin context and layout abstractions over introducing new parallel infrastructure.

### Phase 4 — Integrate Engineering Workbench

Implement Deliverable C.

Remove the CSS-based host mutation and migrate to the reservation API.

### Phase 5 — Validate Both Repositories

Run relevant type checks, lint, unit tests, and E2E tests.

Verify the integration using the actual DSH desktop host where available.

## 9. Acceptance Criteria

The work is complete when:

- [ ] Fullscreen geometry is based on actual frame dimensions.
- [ ] Existing stock DSH fullscreen behavior remains unchanged.
- [ ] Windows left-sidebar preservation remains unchanged.
- [ ] Plugin layout reservations are explicit and lifecycle-managed.
- [ ] Multiple plugin reservations coexist correctly.
- [ ] Engineering Workbench no longer changes host frame geometry using CSS.
- [ ] Engineering rail remains visible and interactive in fullscreen.
- [ ] No overlap or clipping occurs.
- [ ] Existing fullscreen animations and dock transitions remain functional.
- [ ] Regression tests cover reserved and unreserved layouts.
- [ ] Both repositories build and pass their relevant tests.

## 10. Engineering Constraints

- Follow existing DSH code conventions and public API design.
- Keep changes focused and independently reviewable.
- Avoid unrelated refactoring.
- Do not introduce duplicate sources of truth for layout geometry.
- Prefer small, atomic commits.
- Do not modify generated files unless required by the repository's build process.
- Document any public plugin API changes.

**Final architectural rule: Plugins declare layout reservations; DSH owns the geometry, measurement, and rendering of the available workspace.**