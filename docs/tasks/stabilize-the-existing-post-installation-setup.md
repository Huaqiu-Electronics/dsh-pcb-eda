# Task: Stabilize the Existing Post-Installation Hardware Toolchain Setup

Repositories:
- `C:\code\deepseek-harness`
- `C:\code\dsh-pcb-eda`

## Objective

Retain the existing post-installation Hardware Environment flow. Fix the installer UI defects, dedicated setup-window behavior, and Windows toolchain promotion failures. Do not introduce a new Rust/Go helper or a second provisioning implementation.

Use the existing provisioning service, hardware UI components, installer handoff contract, and Electron integration.

## 1. Fix NSIS Hardware Environment page

Audit:
- `apps/desktop/installer/pages.nsh`
- `apps/desktop/installer/lifecycle.nsh`
- `apps/desktop/scripts/installer.nsh`
- All generated installer-page definitions and relevant electron-builder configuration.

Requirements:

1. The completion page must show one Hardware Environment heading, one description, and exactly two independent component checkboxes.
2. Both KiCad and SolidCraft are selected by default.
3. There must be exactly one visible Launch now checkbox when no component is selected.
4. When at least one component is selected, show a properly sized, multiline explanation that DSH will open Hardware Environment setup.
5. Do not overlap the launch checkbox and status message.
6. Separate welcome-page controls from completion-page controls where practical.
7. Preserve existing branding, progress UI, path selection, DPI behavior, and installer launch behavior.
8. Verify English and Chinese layouts at normal and high DPI.
9. Inspect the generated NSIS script and actual page control tree to identify the source of the duplicate Launch now label. Do not assume it is a localization issue.

Do not rewrite the custom installer UI or add another framework.

## 2. Fix dedicated setup-window startup

Audit:
- `apps/desktop/src/main.ts`
- `apps/desktop/src/toolchain-setup-window.ts`
- `packages/dsh-hardware-ui/src/client/index.ts`
- `packages/dsh-hardware-ui/src/client/toolchain/setup-window.tsx`
- `packages/dsh-hardware-ui/src/client/toolchain/use-handoff.ts`

First establish why the current installer handoff produces a second ordinary DSH workspace window instead of the intended dedicated setup surface.

Add diagnostics and an automated assertion for:
- The URL containing `hardware-toolchain-setup=1`.
- `isSetupWindow()` returning true.
- The setup window registering `ToolchainSetupWindow` in `shell.overlay`.
- The rendered document containing `[data-hardware-setup-window]`.
- The normal workspace onboarding modal not being rendered in the setup document.

Evaluate replacing the current two-window startup with a single primary BrowserWindow:

1. When launched with `--hardware-toolchain-setup`, initialize the Host and load the frontend in setup mode.
2. Do not first open a normal workspace window and then create a second DSH web window.
3. Render the dedicated full-page setup experience.
4. After installation, Open DSH navigates the same window to the normal workspace URL.
5. Preserve normal launch behavior when the installer argument is absent.

Prefer the single-window design if it can be implemented without duplicating Host startup, preload or authentication logic.

Do not break the existing single-instance handoff or normal first-run behavior.

If the single-window change proves too invasive, first fix and test the existing dedicated-window route without changing the architecture.

## 3. Fix Windows directory promotion

Audit `packages/hardware-artifacts/src/toolchain/install.ts`.

The observed failure is:

`EPERM: operation not permitted, rename <staging> -> <toolchains>/solidcraft/0.49.1`

Requirements:

1. Determine and log the state of both source and destination when promotion fails.
2. Add a cross-process installation lock for each toolchain/version promotion.
3. Ensure the destination is not unexpectedly present before promotion.
4. Implement bounded retry/backoff for transient Windows filesystem errors.
5. Preserve the previous installation as a rollback candidate.
6. Restore the previous directory if replacement fails and restoration is safe.
7. Never delete or overwrite a concurrently created destination.
8. Keep staging and archive data when appropriate for a safe retry.
9. Preserve the current checksum, extraction and executable validation requirements.
10. Return actionable, structured errors instead of exposing only raw `EPERM` text.

Test retry and rollback behavior using injected filesystem operations where possible. Do not rely on timing-dependent real permission failures as the only test.

## 4. Real archive tests

Use the available archives:

- `C:\tmp\dsh-toolchains\kicad-huaqiu-10.0.7-2-x86_64.zip`
- `C:\tmp\dsh-toolchains\solidcraft-0.49.1-windows-x64-portable.zip`

Update `packages/hardware-artifacts/test/toolchain/install-real.test.ts`:

- Use the correct version for each toolchain.
- Track all temporary directories and clean them all.
- Ensure the real archive pipeline exercises download simulation, checksum, extraction, layout, promotion and validation.
- Run the two archives independently first, then together.
- Verify a second installation reuses the completed installation rather than replacing it.

These local archives are test fixtures only; do not commit or publish them.

## 5. End-to-end verification

Build the actual Huaqiu Windows installer and run it on a clean Windows test environment.

Test these cases:

| Case | Expected |
|---|---|
| Both unchecked | Existing installer completion and launch behavior |
| KiCad only | One setup surface, KiCad only |
| SolidCraft only | One setup surface, SolidCraft only |
| Both selected | One setup surface, both tools |
| Existing compatible installation | Reuse without replacement |
| KiCad failure | DSH still launches; SolidCraft remains independently usable |
| SolidCraft failure | DSH still launches; KiCad remains independently usable |
| Cancel installation | Safe cancellation; DSH remains usable |
| Second installer invocation | No duplicate setup window or conflicting installation |
| Re-run after success | Existing toolchains are reused |

Verify the setup UI in the actual packaged application, not only through component tests.

Capture installer screenshots and logs for the English and Chinese completion pages, and record the actual Electron window URLs and setup-route registration results.

## 6. Required checks

In both repositories:
- Relevant unit and integration tests.
- Typecheck.
- Production build.
- Windows packaging.
- NSIS compilation.
- Actual packaged installer E2E tests.

Report:
- Root cause of each original symptom.
- Changed files and rationale.
- Tests executed and results.
- Remaining failures or limitations.

Do not declare the work complete based only on successful typecheck and NSIS compilation.