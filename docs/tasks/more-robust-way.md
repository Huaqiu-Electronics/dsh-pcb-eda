Yes — I think this is a cleaner design, and likely the least invasive option.

Instead of adding a new provisioning UI or progress protocol to NSIS, use the existing DSH application as the installation experience. NSIS only decides whether to hand off to it.

The key distinction is:

- **Nothing selected:** preserve the current installer completion and launch behavior exactly.
- **At least one selected:** finish installing DSH, launch the Electron application directly into the existing toolchain download page, then let the application own the entire provisioning workflow.

This reuses the existing Node-side controller, web UI, progress reporting, cancellation, and error handling instead of creating a parallel installer implementation.

## **Revised design: installer-to-Electron handoff**

**NSIS installation completes**

**Hardware Environment selection**

KiCad

Selected by default

SolidCraft

Selected by default

**Nothing selected**

Existing installer completion and launch flow

**One or more selected**

Launch Electron into toolchain setup

**Electron owns provisioning**

Existing hardware UI → existing Node controller → existing Host provisioning → progress, cancellation and results.

This removes almost all toolchain-specific logic from NSIS. I would adopt this approach, with a few important safeguards.

## **1. NSIS should only perform a handoff**

The two paths should be explicit:

| User selection   | Installer behavior                              |
| ---------------- | ----------------------------------------------- |
| Neither selected | Preserve existing completion/launch behavior    |
| KiCad only       | Launch Electron with KiCad setup requested      |
| SolidCraft only  | Launch Electron with SolidCraft setup requested |
| Both             | Launch Electron with both requested             |

For the selected path:

1. Finish installing DSH.
2. Persist the requested component IDs.
3. Launch the installed Electron executable with a dedicated setup-launch argument.
4. Do not wait for Electron to finish provisioning.
5. Exit the installer without displaying another redundant completion page.

If launching Electron fails, do not silently lose the user's selection. Preserve a recoverable setup request and provide an appropriate fallback.

## **2. Reuse the existing hardware UI, not a new installer UI**

The Electron application should open the existing toolchain download/setup page directly.

Do not:

- Build another React page for installer provisioning.
- Create an NSIS progress window.
- Implement a second Node installation controller.
- Introduce another download protocol between NSIS and Electron.

The existing components should continue to own:

- Installation status.
- Download progress.
- Verification and extraction progress.
- Cancellation.
- Error reporting.
- Retry.
- Final installation validation.

The installer merely requests that the existing experience be opened with a particular selection.

## **3. Introduce a small, explicit launch contract**

I would avoid encoding a complicated setup configuration into command-line arguments.

For example, the installer could launch:

```
dsh.exe --hardware-toolchain-setup
```

The requested components can be passed through a small, versioned handoff file:

```
{
  "version": 1,
  "source": "installer",
  "components": ["kicad", "solidcraft"]
}
```

The file should be stored in an appropriate per-user DSH state directory, not the installation directory.

The application should:

1. Validate the handoff schema.
2. Validate the requested component IDs.
3. Discover actual toolchain availability again.
4. Remove already-satisfied components from the pending installation set.
5. Open the existing setup page with the remaining requested components preselected.
6. Consume the handoff only after successfully accepting it.

The handoff is a request, not authoritative installation state. Never trust it as proof that an installation succeeded.

For duplicate launches, define deterministic behavior: an existing DSH process should receive the setup request through the existing single-instance mechanism, rather than opening a second independent provisioning session.

## **4. Important: don't let first-run onboarding override the handoff**

There are potentially two competing entry points:

- Normal first-launch profile/workspace initialization.
- Explicit hardware toolchain setup requested by the installer.

The explicit setup request must take priority over ordinary onboarding navigation, but it must not bypass required application initialization.

I would define the startup sequence as:

```
Electron process starts
    ↓
Initialize normal DSH runtime
    ↓
Resolve installer handoff
    ↓
Initialize project/workspace context
    ↓
Open existing Hardware Environment page
    ↓
Provision requested components
    ↓
Return to normal workspace
```

Do not make the user complete a generic wizard first and then navigate to the same download page.

Also, a user who skipped one component must not subsequently be forced to install it by `setupComplete()`.

## **5. Revised agent implementation plan**

I'd replace the current plan with this:

| Phase  | Work                                                                         | Repository         |
| ------ | ---------------------------------------------------------------------------- | ------------------ |
| A1     | Extract/reuse provisioning service and stabilize Node-side contract          | `dsh-pcb-eda`      |
| A2     | Fix independent KiCad/SolidCraft state and optional setup semantics          | `dsh-pcb-eda`      |
| A3     | Add installer handoff parsing and direct setup-page navigation               | `dsh-pcb-eda`      |
| B1     | Add native Hardware Environment selection page after DSH core installation   | `deepseek-harness` |
| B2     | Implement the two NSIS branches and Electron process handoff                 | `deepseek-harness` |
| B3     | Verify packaged executable, handoff persistence and single-instance behavior | Both               |
| Verify | Tests, typecheck, Windows packaging and NSIS compilation                     | Both               |

### **What to remove from the previous plan**

- Standalone provisioning UI wrapper.
- NSIS progress reporting for toolchain downloads.
- NSIS polling of provisioner progress.
- NSIS parsing of toolchain result JSON.
- Separate installer-specific download and extraction implementation.

A CLI can still be useful for automated tests and diagnostics, but it is no longer necessary as the installer integration boundary.

## **6. Additional edge cases the agent must test**

| Scenario                     | Expected behavior                                            |
| ---------------------------- | ------------------------------------------------------------ |
| Both unchecked               | Existing installer behavior, unchanged                       |
| Only KiCad selected          | Electron opens setup page with KiCad selected                |
| Only SolidCraft selected     | Same, for SolidCraft                                         |
| Both selected                | Both appear in the existing setup page                       |
| KiCad already installed      | Skip KiCad; don't reinstall                                  |
| One selected component fails | Other component can still complete                           |
| User cancels setup           | DSH remains installed and usable                             |
| Electron startup fails       | Request remains recoverable                                  |
| Installer is run twice       | No duplicate provisioning session                            |
| DSH already running          | Deliver request to existing process or handle restart safely |
| User closes Electron         | No installer rollback or orphaned installation               |
| First launch after upgrade   | Normal onboarding and existing workspace remain intact       |

## **My strongest recommendation**

**Do not let the installer own provisioning at all. Let it own only intent.**

That gives you a very clean architecture:

- NSIS: install DSH, collect selection, launch DSH.
- Electron: choose the correct page and manage the user experience.
- Existing hardware UI: display progress and results.
- Node/Host: execute provisioning.
- Shared manifest: define supported toolchain releases.

This is a substantially smaller integration surface and avoids maintaining two separate installation workflows.