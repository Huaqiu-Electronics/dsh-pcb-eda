# **Code Specification: Simplify Hardware Toolchain Provisioning and Fix Installation Cancellation**

**Repository:** [Huaqiu-Electronics/dsh-pcb-eda](https://github.com/Huaqiu-Electronics/dsh-pcb-eda?utm_source=chatgpt.com)

**Scope:** `packages/hardware-artifacts` and `packages/dsh-hardware-ui`, including the desktop native-tool packaging.

## **1. Objective**

Simplify the existing toolchain provisioning implementation while fixing the installation page's cancellation hang.

The implementation should use mature external executables for downloading and extraction instead of maintaining complex Node.js streaming, extraction monitoring and filesystem validation logic.

The intended behavior:

1. A reliable, high-performance downloader downloads the archive.
2. SHA-256 verifies the completed archive.
3. 7-Zip extracts the verified archive.
4. Successful extraction leads to installation promotion.
5. The Host persists the installed toolchain configuration.
6. Cancellation terminates the active operation, cleans up correctly and returns the UI to an actionable state.

**Do not redesign the provisioning architecture. Do not introduce another service or framework.**

## **2. Findings in the current implementation**

There are some concrete simplification opportunities in the current source.

| Current implementation                                               | Required change                                                  |
| -------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `install.ts` uses Node `fetch` and stream pipeline                   | Replace archive download with aria2                              |
| Node Transform calculates download progress                          | Use aria2 progress                                               |
| Node SHA-256 is calculated while streaming                           | Verify the completed archive                                     |
| `readZipDirectory()` and `commonDirectory()`                         | Retain only if needed to resolve the archive's wrapper directory |
| Built-in ZIP extraction fallback                                     | Remove from the Windows Desktop installation path                |
| `extractZipWith7za()` calculates file counts                         | Remove                                                           |
| `tally()` iterates through ZIP entries                               | Remove                                                           |
| Post-extraction layout checks                                        | Remove                                                           |
| `resumeStaging()` validates a completion marker and executable paths | Simplify or remove                                               |
| `cancel()` immediately removes the running job from its map          | Fix cancellation lifecycle                                       |
| UI removes the watched job immediately after cancel                  | Keep observing until the Host reports a terminal state           |

Relevant implementation files:

- [toolchain/install.ts](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/blob/main/packages/hardware-artifacts/src/toolchain/install.ts?utm_source=chatgpt.com)
- [toolchain/sevenzip.ts](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/blob/main/packages/hardware-artifacts/src/toolchain/sevenzip.ts?utm_source=chatgpt.com)
- [toolchain/manager.ts](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/blob/main/packages/hardware-artifacts/src/toolchain/manager.ts?utm_source=chatgpt.com)
- [client/toolchain.ts](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/blob/main/packages/dsh-hardware-ui/src/client/toolchain.ts?utm_source=chatgpt.com)
- [client/toolchain/setup.ts](https://github.com/Huaqiu-Electronics/dsh-pcb-eda/blob/main/packages/dsh-hardware-ui/src/client/toolchain/setup.ts?utm_source=chatgpt.com)

### **Particularly important: cancellation bug**

The current `ToolchainInstaller.cancel()` effectively does this:

```
entry.controller.abort()
this.running.delete(tool)
return true
```

This is problematic.

The actual asynchronous installation operation has not necessarily stopped when `abort()` returns.

There are two consequences:

- The Host stops reporting the job as active before the child process and cleanup have finished.
- A new installation can start while the old installation is still cleaning up.

There is also a race: the old job's `finally` unconditionally calls `this.running.delete(tool)`, potentially deleting a newer job registered for the same tool.

The UI controller compounds this by removing the job from `watched` immediately after sending the cancellation request.

**The cancellation lifecycle must be fixed at both the Host and UI layers.**

## **3. Target installation architecture**

Use the existing Host-owned installer and dedicated setup window. Keep the two tools independent: KiCad and SolidCraft can install concurrently, and one can succeed even if the other fails or is cancelled.

**1. Download — aria2c**

Download directly to a temporary archive. Native progress, retry and resume.

**2. Verify — SHA-256**

Compare against the manifest. Reject mismatches.

**3. Extract — 7za.exe**

Use native 7-Zip percentage output. No JavaScript extraction monitoring.

**4. Promote and persist**

Move the installation into its final location and save configuration.

The normal installation stages are:

```
download → verify → extract → promote → done
```

Terminal alternatives:

```
failed
cancelled
```

Remove `layout` as a separate installation phase.

## **4. Downloader implementation**

### **4.1 Use aria2**

Bundle `aria2c.exe` with the existing native toolchain executables.

For the Windows Desktop distribution:

- Add aria2 to `apps/desktop/scripts/native-tools.mjs`.
- Package it alongside `7za.exe`.
- Resolve it through the same native executable discovery mechanism.
- Do not download aria2 dynamically during toolchain installation.
- Do not depend on a system-wide aria2 installation.

For other supported desktop platforms, package the corresponding platform-specific aria2 binary if automatic provisioning is supported there.

Do not introduce a new installer service.

### **4.2 Download behavior**

Use aria2's native capabilities:

| Setting              | Requirement                   |
| -------------------- | ----------------------------- |
| Parallel connections | Up to 8 per server            |
| Resume               | Enabled                       |
| Retry                | 5 attempts                    |
| Retry interval       | 2 seconds                     |
| Connection timeout   | 15 seconds                    |
| Transfer timeout     | 30 seconds                    |
| Split size           | 8 MiB                         |
| File allocation      | Avoid expensive preallocation |
| Progress             | Native console output         |

Use a conservative single-connection fallback when the server does not support HTTP range requests properly.

The downloader must:

1. Receive the URL and expected SHA-256 from the existing validated manifest.
2. Download to a temporary archive.
3. Keep aria2's resume metadata alongside the partial archive.
4. Resume interrupted downloads when the artifact identity matches.
5. Report aria2's native progress.
6. Return only after the download process exits.
7. Reject non-zero exit codes.

Use `spawn()` with argument arrays, never shell command concatenation.

### **4.3 Download completion and checksum**

After aria2 succeeds:

1. Calculate SHA-256 of the completed temporary archive using Node's streaming crypto API.
2. Compare it against `entry.sha256`.
3. Reject an empty archive.
4. Rename the archive to its verified filename only after successful verification.

Do not calculate or report download progress inside Node.js.

The checksum operation can be indeterminate in the UI.

A checksum mismatch must never trigger extraction.

### **4.4 Retry behavior**

- Network interruption: retain the partial archive and resume on retry.
- HTTP failure: retry according to aria2's policy.
- Invalid checksum: discard the invalid archive and resume metadata; download again.
- Verified archive: reuse it on subsequent extraction or promotion retries.

Do not retain a partially downloaded archive as a verified artifact.

## **5. Extraction implementation**

### **5.1 7-Zip is the extraction authority**

Keep the existing 7-Zip executable and process implementation.

Use:

```
const args = [
  'x',
  archivePath,
  `-o${scratch}`,
  '-y',
  '-bsp1',
  '-bso0',
]
```

Requirements:

- Extract into the existing temporary staging/scratch arrangement.
- Preserve the current archive wrapper-directory handling.
- Use native 7-Zip percentage output.
- Treat exit code `0` as successful extraction.
- Treat non-zero exit codes as extraction failure, retaining useful stderr/stdout diagnostics.
- Wait for process termination before proceeding.

The existing archive directory reader may remain only where needed to determine the wrapper-directory prefix. It must no longer calculate file counts, extracted sizes or progress.

### **5.2 Remove extraction monitoring**

Remove:

- `tally()`.
- Extracted-file counters.
- Uncompressed-byte progress calculations.
- JavaScript extraction progress callbacks.
- Recursive directory enumeration.
- File-by-file checks.
- Post-extraction expected executable checks.
- `.dsh-extract-complete` validation logic.

Do not introduce filesystem watchers or directory polling.

**A successful 7-Zip process exit is the extraction success condition.**

### **5.3 Built-in ZIP fallback**

For the Windows Desktop installation path, remove the built-in JavaScript ZIP extraction fallback.

If the packaged 7-Zip executable is unavailable, report an actionable installation error rather than silently switching to a much slower JavaScript implementation.

Keep unrelated ZIP utilities used by other features untouched.

## **6. Installation promotion and persistence**

Keep the existing final directory structure:

```
<DSH home>/toolchains/
  .tmp/
  .staging/
  .trash/
  kicad/
    <version>/
  solidcraft/
    <version>/
```

Retain the existing promotion implementation where it provides necessary Windows filesystem protection.

Simplify its responsibilities:

1. Receive a successfully extracted staging directory.
2. Promote it into the final version directory.
3. Preserve the previous installation when replacement fails.
4. Clean up temporary files after successful promotion.
5. Persist the toolchain configuration.

Do not perform recursive filesystem validation during promotion.

Do not call `hooks.validate()` as an installation prerequisite or perform a version-probe subprocess before reporting successful installation.

Use the manifest version and the final installation root when persisting configuration.

The normal toolchain resolver remains responsible for determining whether a configured tool is available when queried or used. That is separate from the installation process.

### **Retry preservation**

- Download failure: keep resumable partial download.
- Checksum failure: discard invalid archive.
- Extraction failure: retain verified archive; remove incomplete staging.
- Promotion failure: retain staging and verified archive where safe.
- Success: remove temporary archive and staging data.

Do not retain a staging directory merely because it exists. It must only be reused when the installer knows that the previous extraction completed successfully. Otherwise, extract again from the verified archive.

## **7. Fix installation cancellation**

Required bug fix

This is an equally important part of the task. Cancellation must mean that the installation has actually stopped, not merely that the UI has sent an abort request.

### **7.1 Host-side cancellation lifecycle**

Modify `ToolchainInstaller.cancel()`.

**Current problematic behavior:**

```
entry.controller.abort()
this.running.delete(tool)
return true
```

**Required behavior:**

```
cancel(id: string): boolean {
  for (const entry of this.running.values()) {
    if (entry.id !== id) continue

    entry.controller.abort()
    return true
  }

  return false
}
```

The actual running entry must remain registered until the asynchronous installation operation has settled.

Only `run()`'s `finally` block should remove it.

Also fix the cleanup race:

```
finally {
  const current = this.running.get(tool)

  if (current?.id === id) {
    this.running.delete(tool)
  }
}
```

This prevents an old job from deleting a newer job's registration.

### **7.2 Every external process must support cancellation**

Both aria2 and 7-Zip must receive the same job's `AbortSignal`.

On cancellation:

1. Send termination to the child process.
2. Wait for the child process to exit.
3. Close associated streams and timers.
4. Await the download/extraction operation.
5. Clean up temporary files according to the current stage.
6. Publish the terminal `cancelled` snapshot.
7. Release the running-job registration.

Do not treat `child.kill()` returning as proof that the process has terminated.

On Windows, ensure the downloader and extractor do not leave child processes running. If the executable spawns child processes, terminate the associated process tree.

No detached child processes.

### **7.3 Cancellation must work at every stage**

| Stage                 | Expected cancellation behavior                                                       |
| --------------------- | ------------------------------------------------------------------------------------ |
| Download              | Stop aria2, retain resumable partial archive                                         |
| Checksum              | Abort hash stream and retain verified archive if already verified                    |
| Extraction            | Stop 7-Zip and remove incomplete staging                                             |
| Promotion preparation | Stop before committing the directory replacement                                     |
| Promotion commit      | Finish the atomic operation if already committed; do not report a false cancellation |
| Completed             | Cancellation returns false                                                           |

Add abort checks between asynchronous stages, especially after download, checksum and extraction.

**Important:** Promotion has a commit boundary. If the final directory has already been successfully promoted, do not roll it back just because a cancellation request arrived immediately afterward. Report the actual successful result.

### **7.4 Cancellation must not trigger the ZIP fallback**

The current extraction fallback must distinguish an ordinary 7-Zip failure from cancellation.

If the signal is aborted, immediately propagate cancellation. Never start another extraction attempt after the user cancels.

### **7.5 Terminal job state**

A cancelled job must produce a final snapshot:

```
{
  id,
  tool,
  version,
  phase: 'cancelled',
  message: 'Installation cancelled',
  errorCode: 'cancelled',
  startedAt,
  finishedAt,
}
```

Keep terminal snapshots available for the UI to retrieve.

Do not remove a job's state just because it is no longer running.

## **8. Fix the UI cancellation behavior**

Modify:

`packages/dsh-hardware-ui/src/client/toolchain.ts`

`packages/dsh-hardware-ui/src/client/toolchain/setup.ts`

### **8.1 Keep observing the job until cancellation completes**

The current controller removes the job ID from `watched` immediately after sending the cancellation request.

Change this behavior:

- Send the cancellation request.
- Keep the job in `watched`.
- Continue polling the Host.
- Wait until `phase` becomes `cancelled`, `failed` or `done`.
- Then remove the job from `watched`.
- Refresh authoritative toolchain status.

The UI must never decide that cancellation has completed merely because the cancel API returned successfully.

### **8.2 Cancel button behavior**

While cancellation is pending:

- Disable the corresponding cancel button.
- Display `Cancelling...`.
- Keep the installation card visible.
- Do not remove the progress card.
- Do not reset progress prematurely.
- Do not block the other tool's installation.

When cancellation completes:

- Remove the running progress indicator.
- Show an actionable idle/cancelled state.
- Allow the user to retry.
- Preserve the successfully installed state of the other tool.

### **8.3 Fix setup state mapping**

Currently, `toolSetupState()` handles `failed`, but does not explicitly handle `cancelled`.

Add a cancelled state to the setup model, or map cancellation to an explicit retryable waiting state.

The page-level `setupOutcome()` must treat cancellation as terminal, not as an active installation.

Expected behavior:

| KiCad     | SolidCraft | Page result                 |
| --------- | ---------- | --------------------------- |
| Cancelled | Cancelled  | Idle, retry available       |
| Installed | Cancelled  | Partial, continue available |
| Cancelled | Installed  | Partial, continue available |
| Installed | Installed  | Complete                    |
| Failed    | Cancelled  | Retry available             |
| Cancelled | Failed     | Retry available             |

### **8.4 Cancel all versus cancel one**

If the page-level Cancel Installation button covers both tools, it must send cancellation requests for all currently running jobs.

Wait for both jobs to reach terminal states before considering the overall cancellation complete.

A card-level cancel button must only cancel its own toolchain.

### **8.5 Closing the setup window**

Preserve the existing behavior:

- Closing the window does not cancel installation.
- Installation continues in the Host.
- Reopening the window recovers current job status.
- Explicitly clicking Cancel Installation cancels the job.

## **9. Progress reporting**

Keep progress intentionally simple.

| Stage     | UI behavior             |
| --------- | ----------------------- |
| Download  | aria2 native percentage |
| Verify    | Indeterminate           |
| Extract   | 7-Zip native percentage |
| Promote   | Indeterminate           |
| Done      | 100%                    |
| Failed    | Error                   |
| Cancelled | Cancelled               |

Do not simulate progress.

Do not calculate progress based on directory size, file count, elapsed time or estimated remaining work.

The UI must remain responsive while aria2, SHA-256 and 7-Zip execute.

## **10. Files and responsibilities**

| File                                                     | Required changes                                                                                                 |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `packages/hardware-artifacts/src/toolchain/install.ts`   | Simplify stage machine, use downloader, remove ZIP fallback and extraction inventory, fix cancellation lifecycle |
| `packages/hardware-artifacts/src/toolchain/sevenzip.ts`  | Retain 7-Zip process handling and native progress; remove tally and extraction counts; reliable termination      |
| `packages/hardware-artifacts/src/toolchain/manager.ts`   | Keep existing Host ownership and configuration persistence; expose authoritative terminal job states             |
| `packages/hardware-artifacts/src/toolchain/promote.ts`   | Preserve Windows-safe promotion; honor cancellation before commit                                                |
| `packages/dsh-hardware-ui/src/client/toolchain.ts`       | Retain job subscription while cancellation is pending; refresh terminal state                                    |
| `packages/dsh-hardware-ui/src/client/toolchain/setup.ts` | Handle cancelled state and page outcome correctly                                                                |
| `packages/dsh-hardware-ui/src/client/transport.ts`       | Preserve existing cancellation API contract; ensure the response does not imply process termination              |
| `apps/desktop/scripts/native-tools.mjs`                  | Bundle aria2 alongside 7-Zip                                                                                     |
| Existing packaging tests                                 | Verify both native executables are included in the packaged desktop                                              |

Avoid unrelated changes to manual toolchain configuration, discovery, KiCad integration, SolidCraft integration or other ZIP consumers.

## **11. Acceptance tests**

These tests are mandatory.

### **A. Download**

| Test                            | Expected                         |
| ------------------------------- | -------------------------------- |
| Large KiCad archive             | aria2 downloads successfully     |
| HTTP range supported            | Parallel download works          |
| HTTP range unsupported          | Single-connection fallback works |
| Network interruption            | Download resumes                 |
| Retry after interruption        | Does not restart unnecessarily   |
| Invalid SHA-256                 | Installation rejected            |
| Download process exits non-zero | Actionable error                 |
| Verified archive reused         | No unnecessary redownload        |

### **B. Extraction**

| Test                                  | Expected                      |
| ------------------------------------- | ----------------------------- |
| Real KiCad archive with 10,000+ files | Successful extraction         |
| Real SolidCraft archive               | Successful extraction         |
| 7-Zip reports progress                | UI displays native percentage |
| 7-Zip exits successfully              | Promotion begins              |
| 7-Zip exits non-zero                  | Installation fails            |
| 7-Zip unavailable                     | Actionable error              |
| Extraction fails halfway              | Incomplete staging cleaned    |
| No recursive file enumeration         | Confirmed                     |

### **C. Cancellation**

Regression-critical

| Test                                 | Expected                          |
| ------------------------------------ | --------------------------------- |
| Cancel during KiCad download         | aria2 terminates                  |
| Cancel during SolidCraft download    | aria2 terminates                  |
| Cancel during SHA-256                | Hash operation stops              |
| Cancel during 7-Zip extraction       | 7-Zip terminates                  |
| Cancel during promotion preparation  | No partial installation           |
| Cancel immediately after starting    | No stuck job                      |
| Cancel twice                         | Safe and idempotent               |
| Cancel completed job                 | Returns false                     |
| Start another job after cancellation | No interference from previous job |
| Cancel one tool                      | Other tool continues              |
| Cancel both tools                    | Both reach terminal states        |
| Close window during installation     | Installation continues            |
| Reopen after cancellation            | Correct cancelled state displayed |

### **D. UI**

- No indefinitely spinning installation cards.
- No progress cards that remain after cancellation.
- No page that stays blocked after all jobs are cancelled.
- Retry is available after cancellation.
- Partial success remains usable.
- Closing and reopening the setup window correctly restores state.
- No stale polling loop after all jobs terminate.

## **12. E2E verification on Windows**

Use the actual packaged desktop distribution, not only mocked unit tests.

Recommended test sequence:

1. Start with a clean DSH toolchain directory.
2. Select both KiCad and SolidCraft.
3. Start both installations concurrently.
4. Verify aria2 progress.
5. Verify SHA-256.
6. Verify native 7-Zip progress.
7. Cancel KiCad during download; verify SolidCraft continues.
8. Retry KiCad and let it complete.
9. Start another SolidCraft installation and cancel during extraction.
10. Verify the setup page immediately returns to an actionable state.
11. Close and reopen the setup window during another installation.
12. Verify final configuration and executable availability through the normal toolchain resolver.

Use the real bundled archives and binaries. Record the actual process exit codes and final job states.

## **13. Explicit non-goals**

Do not:

- Introduce Rust or Go installation helpers.
- Introduce a new background provisioning service.
- Build a custom segmented downloader.
- Implement filesystem watchers.
- Count extracted files.
- Validate every extracted executable or library.
- Build a custom extraction progress system.
- Add simulated progress.
- Rework the toolchain UI design.
- Rewrite the promotion/rollback implementation without a demonstrated bug.
- Change the existing manual installation workflow.
- Change the KiCad or SolidCraft integration architecture.

## **14. Definition of done**

**Simplified provisioning**

- aria2 replaces Node.js archive downloading.
- SHA-256 is the download integrity check.
- 7-Zip is the Windows extraction authority.
- No extracted-file inventory or validation.
- Only native download/extraction progress is displayed.
- Existing configuration and promotion behavior is preserved.\

  **Reliable cancellation**
- Host retains job ownership until actual termination.
- No child processes survive cancellation.
- No old-job/new-job cleanup race.
- UI waits for authoritative terminal state.
- Cancelled jobs do not leave the setup page stuck.
- Retry and partial-success workflows work.\

  **Real Windows E2E**
- Both real toolchains tested.
- Download and extraction cancellation tested.
- Close/reopen recovery tested.
- Packaged native executables verified.

**Final implementation direction:** Keep the existing architecture, replace the downloader, trust SHA-256 and 7-Zip's exit status, and fix cancellation as a proper asynchronous lifecycle.

One particularly important requirement: **never remove a job from the Host's running registry or the UI's watched registry before its actual operation has settled.** That is the central fix for the cancellation-related stuck state and the associated race condition.