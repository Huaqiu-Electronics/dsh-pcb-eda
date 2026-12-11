Yes. That's a better separation: **reuse the wizard's installation capabilities, but not its navigation or workspace presentation.**

I would extract the existing wizard into a reusable toolchain setup experience, then provide two different presentation shells:

1. **Dedicated installation dialog/window** — launched from the installer handoff, focused exclusively on downloading and installing the selected toolchains.
2. **Hardware Environment settings** — embedded in the normal DSH workspace, allowing users to discover, install, repair, or change toolchain paths later.

Both use exactly the same controller, state model, and UI components.

## **1. Target architecture**

**Shared toolchain provisioning layer**

Discovery · Validation · Download · Verify · Extract · Promote · Cancellation

**Shared Hardware UI components**

Toolchain selection · Installation progress · Status · Errors · Retry · Completion

Installer flow

**Dedicated dialog**

Standalone Electron window, no workspace navigation.

Normal DSH flow

**Workspace settings**

Embedded Hardware Environment settings experience.

## **2. Refactor the wizard by responsibility**

The existing `packages/dsh-hardware-ui/src/client/wizard.tsx` should no longer be the owner of the entire experience.

Separate it into these responsibilities:

| Layer                         | Responsibility                                             |
| ----------------------------- | ---------------------------------------------------------- |
| Toolchain controller          | Provisioning operations, status, progress, cancellation    |
| Toolchain setup model         | Selected components, availability, validation, setup phase |
| Shared UI components          | Selection, progress, errors, completion                    |
| Workspace presentation        | Settings navigation and workspace-specific integration     |
| Dedicated dialog presentation | Standalone installation window and lifecycle               |

The important point is to extract capabilities, not duplicate the wizard.

### **Suggested package layout**

Adapt to the actual existing package conventions rather than moving everything unnecessarily:

```
packages/dsh-hardware-ui/src/
  client/
    toolchain/
      model.ts
      controller.ts
      use-toolchain-setup.ts

      components/
        toolchain-selection.tsx
        toolchain-progress.tsx
        toolchain-result.tsx
        toolchain-status.tsx

      presentations/
        workspace/
          hardware-environment.tsx
        dialog/
          toolchain-setup-dialog.tsx

    wizard.tsx                 # compatibility adapter or removed after migration
```

If the existing controller already has a suitable abstraction, preserve it. Avoid extracting a new generic framework merely to achieve this separation.

## **3. Dedicated dialog behavior**

The installer-launched flow should be deliberately focused.

**Hardware Environment Setup**

Installation

Prepare the hardware design tools for Huaqiu DSH.

**KiCad**

Downloading installation package

68%

**SolidCraft**

Waiting

Queued

Cancel installation

Illustrative UI — actual progress must come from the existing controller.

Suggested lifecycle:

1. Receive the installer handoff.
2. Initialize the shared setup model.
3. Show the selected toolchains and their current availability.
4. Start provisioning through the existing controller.
5. Show per-tool progress and errors.
6. Allow safe cancellation.
7. Show completion or partial success.
8. Offer **Open DSH** or **Close**.

Don't force the user to navigate through a project workspace, select a project, or create a session just to install toolchains.

## **4. Electron integration**

There are two possible ways to host the dedicated experience:

**Option A — Dedicated Electron BrowserWindow (recommended)**

Create a small, dedicated Electron window that renders the existing DSH frontend route/component.

Advantages:

- Separate window lifecycle.
- No workspace layout dependency.
- Can be launched directly by NSIS.
- Can be closed independently.
- Existing renderer components and Node/Host integration can be reused.

**Option B — Existing DSH window with a modal**

This is simpler to implement but still depends on the main workspace window and its startup/navigation lifecycle. It is not a genuinely independent installation experience.

I recommend Option A, provided the current DSH desktop architecture supports creating a secondary window without introducing another application instance.

The dedicated window must still use the existing authenticated Host/IPC/transport integration. Do not create another provisioning backend just for this window.

## **5. Important lifecycle and concurrency rules**

These are the details that will prevent subtle bugs.

### **Single provisioning owner**

There must be one provisioning controller/service instance per application runtime, not one independent installer per renderer window.

- Workspace settings and the dialog must observe the same underlying toolchain state.
- Only one installation job per component may run at a time.
- Duplicate requests must be rejected or joined safely.
- Closing the dialog must not accidentally destroy the underlying provisioning operation unless the user explicitly cancels it.

### **Window closure semantics**

Distinguish three actions:

| Action              | Behavior                                                       |
| ------------------- | -------------------------------------------------------------- |
| Cancel installation | Request cancellation from the controller                       |
| Close dialog        | Close the presentation only; operation policy must be explicit |
| Open DSH            | Close/transition out of setup and show the normal workspace    |

My preference: closing the dialog should not implicitly cancel an installation. Otherwise, an accidental window close can interrupt a long download.

### **Completion semantics**

Partial success must be a valid terminal state.

For example:

- KiCad installed successfully.
- SolidCraft failed.
- Dialog reports both outcomes.
- User can retry SolidCraft.
- DSH can still open.

Never make completion depend on both tools being present.

## **6. Revised coding plan**

I'd change the agent's plan to this order:

| Phase  | Deliverable                                                                 |
| ------ | --------------------------------------------------------------------------- |
| A1     | Audit current wizard, controller, model and Host boundaries                 |
| A2     | Extract reusable toolchain setup model/controller without changing behavior |
| A3     | Extract reusable selection, progress, status and result components          |
| A4     | Refactor existing workspace wizard to consume those shared components       |
| B1     | Add dedicated Electron toolchain setup window/route                         |
| B2     | Implement installer handoff and open the dedicated window                   |
| B3     | Implement completion, retry, cancellation and window lifecycle              |
| Verify | Unit tests, component tests, typecheck, packaging, NSIS compile             |

## **7. Additional acceptance criteria**

- The existing workspace wizard continues to work after refactoring.
- The dedicated dialog can run without a project or workspace being open.
- Both presentations use the same provisioning controller and UI components.
- Progress remains correct if the user switches between windows.
- Closing the dialog does not accidentally cancel an operation.
- Reopening the dialog reflects the current actual installation state.
- A second window cannot start a conflicting installation.
- Partial success and retry work independently per toolchain.
- The dialog works on a clean first launch and on an existing DSH installation.

**One architectural decision I would insist on:** don't create a second Electron application or a second DSH runtime just for the installer. Create a secondary BrowserWindow in the existing process, backed by the existing Host and shared toolchain service. That preserves the reuse objective and avoids introducing a second source of truth for installation state.