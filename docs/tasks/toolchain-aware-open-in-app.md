## Additional Scope — Toolchain-aware Open in External Application Actions

### 1. Objective

Extend the existing document action integration to support both configured KiCad and SolidCraft desktop applications.

The document action system must use the validated application installations configured in Hardware Engineering Toolchain Settings.

The desired behavior is:

- KiCad-supported design documents → Open in KiCad.
- SolidCraft-supported 3D model documents → Open in SolidCraft.

This is a unified document-action capability, not two independent integrations.

### 2. Application routing

Implement a small internal document-to-application routing mechanism using verified document formats and validated toolchain capabilities.

| Document type | Target application |
|---|---|
| `.kicad_sch` | Configured KiCad GUI |
| `.kicad_pcb` | Configured KiCad GUI |
| `.kicad_pro` | Configured KiCad GUI |
| `.kicad_wks` | Configured KiCad GUI, only after verifying support |
| `.step`, `.stp` | Configured SolidCraft GUI, if verified supported |
| `.stl`, `.3mf`, `.obj`, `.gltf`, `.glb`, `.ply`, `.amf` | Configured SolidCraft GUI, individually according to verified input support |

The table is an initial candidate mapping, not permission to assume that every SolidCraft format is supported.

Audit the actual configured application versions and their input capabilities before enabling each action.

Do not expose an action for a document format that the target application cannot open.

### 3. KiCad toolchain resolution

Reuse the existing KiCad toolchain configuration.

Audit and identify the actual configured GUI executable path and any required installation-root or environment information.

The KiCad GUI action must:

- Launch the configured KiCad GUI executable.
- Pass the active document's absolute path as a separate argument.
- Use the correct working directory if the distribution requires one.
- Preserve the existing DSH MDI tab.
- Avoid relying on PATH, Windows registry discovery or system file associations.
- Work with the portable or per-user KiCad installation supported by the existing toolchain configuration.

Do not assume `kicad-cli.exe` is the GUI executable. GUI and CLI capabilities must remain distinct.

Do not introduce a new KiCad installation setting if the existing toolchain configuration already owns it.

### 4. Unified document action integration

Reuse:

`sidebar.right.tab.document.actions`

Register application actions through the existing extension point.

The implementation should avoid duplicating document action logic between KiCad and SolidCraft.

Use a minimal internal mapping/resolution layer that can:

1. Identify the active document format.
2. Determine the appropriate external application.
3. Read the corresponding validated toolchain capability.
4. Determine whether the application supports the document format.
5. Resolve the configured executable and working directory.
6. Launch the application through the existing DSH Desktop subprocess API.

Keep the user-facing labels application-specific:

- `Open in KiCad`
- `Open in SolidCraft`

Use existing DSH conventions for icons, tooltips, visibility and error reporting.

Do not add a generic application selector or new global navigation.

### 5. Toolchain changes and fallback policy

The configured toolchain is authoritative.

When the user changes the configured KiCad or SolidCraft installation:

- Subsequent document actions must use the newly validated installation.
- Stale executable paths must not be used.
- Action availability must reflect the latest configuration.
- Running external processes must not be forcibly terminated by a configuration change.

If an application is not configured or fails validation:

- Do not silently use another installed version.
- Do not fall back to PATH or system file associations.
- Explain that the toolchain needs configuration and direct the user to the existing Hardware Engineering Settings.

### 6. Document state and launch behavior

Apply the existing unsaved-document policy to both applications.

- Save unsaved document changes before launching when the existing DSH document API supports it.
- Never silently open a stale on-disk file.
- Pass the path as an individual process argument.
- Do not construct shell command strings.
- Do not block the MDI UI.
- Do not terminate an external application when its originating MDI tab closes.

Verify KiCad's actual multiple-instance and file-open behavior. Do not invent flags to force reuse of an existing instance.

### 7. Testing

Add coverage for:

- `.kicad_sch`, `.kicad_pcb` and `.kicad_pro`.
- Additional KiCad formats only when their support is verified.
- KiCad configured and validated.
- KiCad missing, invalid or removed.
- KiCad configuration changed while DSH remains running.
- SolidCraft configured and validated.
- SolidCraft missing, invalid or removed.
- Document paths containing spaces and non-ASCII characters.
- Unsaved document behavior.
- Launch failures.
- No PATH or system-association fallback.
- Both actions registered without duplicating document action infrastructure.

### 8. Acceptance criteria

- [ ] KiCad design files expose `Open in KiCad`.
- [ ] The action launches the explicitly configured KiCad GUI.
- [ ] SolidCraft-supported models expose `Open in SolidCraft`.
- [ ] The action launches the explicitly configured portable SolidCraft GUI.
- [ ] Both actions use the same DSH document action extension point and shared launch infrastructure.
- [ ] Format support is verified rather than inferred.
- [ ] Toolchain configuration changes take effect without restarting DSH where supported by the existing configuration lifecycle.
- [ ] Neither action uses PATH or operating-system file associations as fallback.
- [ ] Existing MDI document state and save behavior are preserved.