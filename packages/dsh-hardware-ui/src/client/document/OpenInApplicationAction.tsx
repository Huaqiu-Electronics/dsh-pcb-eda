/**
 * `Open in KiCad` / `Open in SolidCraft` — one document action, two targets.
 *
 * Both actions are the same component with a different `application` in its
 * injected face, registered twice on DSH's own
 * `sidebar.right.tab.document.actions` list. That list is rendered by the
 * document owner in the preview header *once the file's Host path is known* and
 * not at all otherwise, which is why nothing here invents, guesses or validates
 * a path: the owner hands over an absolute path or does not render the slot.
 *
 * The split of responsibility is the point of §4 of the toolchain-aware
 * open-in-app task:
 *
 * 1. *Which application?* The Host answers with a verified format list per
 *    application (`inputFormats`). A suffix nobody claims renders nothing —
 *    the mapping is capability evidence, never a table of guesses.
 * 2. *Can it be launched?* The Host's installation report answers, and for
 *    KiCad it answers per document type: the action is offered only when the
 *    editor that owns this suffix resolved (`eeschema` / `pcbnew` / `kicad`),
 *    because that is the executable the launch will actually use. A validated
 *    `kicad-cli` never enables a document hand-off, and a GUI-only KiCad is
 *    still usable even though the toolchain verdict calls it unconfigured.
 * 3. *Did it launch?* The `/open` route resolves only after the child process
 *    actually spawned, so what is reported is the Host's confirmation rather
 *    than the click.
 *
 * An unavailable action is drawn muted with its reason in the tooltip *and* in
 * the existing notice channel on click, pointing at Settings → Hardware
 * Engineering instead of a second onboarding flow (§5).
 *
 * *SolidCraft leads for its own documents.* A `.step` or `.stl` document hands
 * off to the configured SolidCraft as the header's primary action: it is
 * registered ahead of the generic "open with the system default application"
 * control, so the Windows default app — or the absence of any association —
 * cannot push it out of the way. What decides availability is the Host's report
 * of the *configured* installation (its GUI executable, or a verified GUI half),
 * never an OS-level install record; a portable SolidCraft that was never run
 * through an installer is a configured installation like any other.
 *
 * The MDI tab is untouched: this hands a file to an external editor, it does
 * not navigate, close, save or replace the document being previewed. The
 * external process is detached by the Host, so closing the tab never terminates
 * it (§6).
 *
 * *Saving before launch* has nothing to call: DSH's workspace-files service
 * exposes read operations only, and a document tab carries no dirty flag, so
 * there is no unsaved buffer this action could flush — the bodies this product
 * registers are read-only renderers of what is already on disk. What remains
 * implementable is the other half of §6, and the Host does it: it canonicalizes
 * the path and re-checks that the file still exists immediately before spawning,
 * so a document deleted or replaced between the click and the launch is refused
 * instead of opened.
 *
 * @module @huaqiu/dsh-hardware-ui/client/document/OpenInApplicationAction
 */

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { C, R, buttonStyle } from '../theme.js'
import { DOCUMENT_COPY } from './copy.js'
import type { DocumentActionOwner } from './contract.js'
import { displayName } from './paths.js'
import { messageOf } from '../transport.js'
import type { InstallationsInfo, NativeApplication } from '../model.js'

/** The applications this action can hand a document to, in routing order. */
export const APPLICATIONS: readonly NativeApplication[] = Object.freeze(['kicad', 'solidcraft'])

/**
 * The product's own name, used as `{app}` in every sentence this action says.
 *
 * A proper noun is not translated, so it lives here rather than in the locale
 * dictionaries; what changes with the language is the sentence around it.
 * @param application - the target application.
 * @returns `KiCad` or `SolidCraft`.
 */
export function applicationName(application: NativeApplication): string {
  return application === 'kicad' ? 'KiCad' : 'SolidCraft'
}

/** What the action needs from the Host half of the product. */
export interface ApplicationActionInjected {
  /** The one application this registration speaks for. */
  application: NativeApplication
  /** Current installation report; read on mount and again when it changes. */
  installations: () => Promise<InstallationsInfo>
  /** Launch the configured GUI with this path; resolves after spawn. */
  open: (absolutePath: string) => Promise<void>
  /** The product's existing transient notice channel — no second toast system. */
  notify: (tone: 'ok' | 'warn' | 'error' | 'info', text: string) => void
  /**
   * Called when the Host's toolchain configuration changes while DSH is
   * running, so availability and the executable behind it are re-derived from
   * the new installation rather than a stale report (§5).
   */
  subscribe?: (listener: () => void) => () => void
}

/** Standard header-action props plus the Host face. */
export type ApplicationActionProps = DocumentActionOwner & ApplicationActionInjected

/**
 * What the action can do right now.
 *
 * `checking` and `unsupported` both render nothing: the first because a guess
 * would flash, the second because a button that can never work — or that this
 * application cannot serve — is noise the document header does not need.
 */
export type Gate =
  | { readonly phase: 'checking' }
  | { readonly phase: 'supported' }
  | { readonly phase: 'unsupported' }
  | { readonly phase: 'unavailable'; readonly reason: string }

const BUTTON: React.CSSProperties = {
  ...buttonStyle('quiet', { padding: '2px 8px', fontSize: 11, borderRadius: R.pill }),
  whiteSpace: 'nowrap',
}
const MUTED: React.CSSProperties = { ...BUTTON, color: C.text3, cursor: 'not-allowed' }

/** Lower-case extension including the dot, or `''` for a name with none. */
export function extensionOf(path: string): string {
  const name = displayName(path)
  const dot = name.lastIndexOf('.')
  return dot <= 0 ? '' : name.slice(dot).toLowerCase()
}

/**
 * Which KiCad editor owns a document suffix.
 *
 * Kept next to the gate because it is the evidence the gate needs: KiCad is one
 * application with three editors, and the launch resolves a different
 * executable per suffix. A suffix the Host lists but this map does not know is
 * withheld rather than guessed — the failure mode is a missing button, never a
 * document opened by the wrong editor.
 */
const KICAD_EDITORS: Readonly<Record<string, 'schematicEditor' | 'pcbEditor' | 'projectManager'>> = Object.freeze({
  '.kicad_sch': 'schematicEditor',
  '.kicad_pcb': 'pcbEditor',
  '.kicad_pro': 'projectManager',
})

/** The configuration facts either gate reads, for one application. */
type Formats = readonly string[] | undefined

/** Does a Host format list claim this suffix? Case-insensitive both ways. */
function claims(formats: Formats, extension: string): boolean {
  return extension !== '' && formats !== undefined
    && formats.some(format => format.toLowerCase() === extension)
}

/**
 * Decide what the header should offer this document for one application.
 *
 * Exported because the decision is the part worth testing: it is a pure function
 * of the Host's report and the document's own suffix, and every rule above
 * (verified formats, per-format editors, independent GUI/CLI) lives here.
 * @param application - the application this registration speaks for.
 * @param absolutePath - the document the header is showing, as the Host named it.
 * @param installed - the Host's installation report.
 * @returns the gate this document falls into.
 */
export function applicationGate(
  application: NativeApplication,
  absolutePath: string,
  installed: InstallationsInfo,
): Gate {
  const extension = extensionOf(absolutePath)
  const name = applicationName(application)

  if (application === 'solidcraft') {
    const solidcraft = installed.solidcraft
    // Without the Host's verified list there is nothing this action may claim,
    // so it offers nothing — the list is capability evidence, not a default.
    if (solidcraft === undefined || !claims(solidcraft.inputFormats, extension)) {
      return { phase: 'unsupported' }
    }
    // The configured GUI executable is the evidence that counts. It names the
    // exact file the launch spawns, and it is the only proof a *portable*
    // SolidCraft can give: such a build has no installer record — no registry
    // key, no Start-menu entry, no `%LOCALAPPDATA%\Programs` folder — and no
    // Windows file association, so a gate that asked the OS would hide the
    // action for an installation the user configured themselves.
    if (solidcraft.executable !== undefined) return { phase: 'supported' }
    // A configured CLI proves nothing about the GUI (§6.2 of the 3D/SolidCraft
    // task), so the two are read separately and only the GUI enables a launch.
    if (solidcraft.configured === true && solidcraft.guiAvailable === true) return { phase: 'supported' }
    if (solidcraft.configured !== true) {
      return { phase: 'unavailable', reason: DOCUMENT_COPY.action.notConfigured(name) }
    }
    return { phase: 'unavailable', reason: DOCUMENT_COPY.action.noGui(name) }
  }

  const kicad = installed.kicad
  if (kicad === undefined || !claims(kicad.inputFormats, extension)) return { phase: 'unsupported' }
  // The editor for *this* suffix is the evidence. `configured` is the
  // toolchain's CLI-anchored verdict, so it cannot decide a document hand-off:
  // a GUI-only install has editors and no verdict, and a CLI-only one has the
  // reverse. Ask about the executable the launch will actually use.
  const field = KICAD_EDITORS[extension]
  if (field === undefined) {
    // The Host lists a suffix this action has no editor route for. Withholding
    // it is the only safe answer: offering it would open the wrong window.
    return { phase: 'unavailable', reason: DOCUMENT_COPY.action.noEditor(name, extension) }
  }
  if (kicad[field] !== undefined) return { phase: 'supported' }
  if (kicad.guiAvailable !== true && kicad.configured !== true) {
    return { phase: 'unavailable', reason: DOCUMENT_COPY.action.notConfigured(name) }
  }
  return { phase: 'unavailable', reason: DOCUMENT_COPY.action.noEditor(name, extension) }
}

/** The application that claims a document, and what it can do with it. */
export interface DocumentRoute {
  readonly application: NativeApplication
  readonly gate: Gate
}

/**
 * Route one document to the application that verifiably opens it.
 *
 * The two Host lists are disjoint today (a KiCad project file is not a SolidCraft
 * input), so the first match is the only match; if they ever overlapped, the
 * first entry of {@link APPLICATIONS} wins deterministically rather than the
 * document offering two different editors for one suffix.
 * @param absolutePath - the previewed document.
 * @param installed - the Host's installation report.
 * @returns the claiming application and its gate, or undefined for no route.
 */
export function routeDocument(absolutePath: string, installed: InstallationsInfo): DocumentRoute | undefined {
  for (const application of APPLICATIONS) {
    const gate = applicationGate(application, absolutePath, installed)
    if (gate.phase !== 'unsupported') return { application, gate }
  }
  return undefined
}

/**
 * Render the header action for the previewed document.
 * @param props - the document's absolute path, the target application, and the Host face.
 * @returns the button, or null when this document has no hand-off to that application.
 */
export function OpenInApplicationAction(props: ApplicationActionProps): ReactNode {
  const { absolutePath, application, installations, open, notify, subscribe } = props
  const [gate, setGate] = useState<Gate>({ phase: 'checking' })
  const [busy, setBusy] = useState(false)
  const [launched, setLaunched] = useState(false)
  const name = displayName(absolutePath)
  /** The path the current gate was computed for; a new document re-checks. */
  const gatedFor = useRef<string | undefined>(undefined)
  const app = applicationName(application)

  useEffect(() => {
    let live = true
    const read = (): void => {
      void installations()
        .then((installed) => {
          if (live) setGate(applicationGate(application, absolutePath, installed))
        })
        .catch(() => {
          // Without a readable installation report the honest answer is "cannot
          // offer", not "available" — a launch would only fail later.
          if (live) setGate({ phase: 'unsupported' })
        })
    }
    // A different document is a different question; the same document is not,
    // so a configuration change re-reads without blanking the header first.
    if (gatedFor.current !== absolutePath) {
      gatedFor.current = absolutePath
      setGate({ phase: 'checking' })
    }
    read()
    // The Host's configuration is live: a settings write re-reads the report
    // here instead of needing a DSH restart (§5).
    const stop = subscribe?.(read)
    return () => {
      live = false
      stop?.()
    }
  }, [absolutePath, application, installations, subscribe])

  if (gate.phase === 'checking' || gate.phase === 'unsupported') return null

  const launch = (): void => {
    if (gate.phase === 'unavailable') {
      notify('warn', gate.reason)
      return
    }
    if (busy) return
    setBusy(true)
    setLaunched(false)
    void open(absolutePath)
      .then(() => {
        setLaunched(true)
        notify('ok', DOCUMENT_COPY.action.launched(app, name))
      })
      .catch((error: unknown) => {
        // The Host's own sentence for a spawn failure keeps the OS reason
        // (`transport.request` maps `launch-failed`), and the frame around it
        // says which action failed, not which route did.
        notify('error', DOCUMENT_COPY.action.failed(app, messageOf(error)))
      })
      .finally(() => { setBusy(false) })
  }

  const label = busy ? DOCUMENT_COPY.action.opening(app) : DOCUMENT_COPY.action.open(app)
  const title = gate.phase === 'unavailable'
    ? gate.reason
    : DOCUMENT_COPY.action.title(app, name)

  return (
    <button
      type="button"
      // Not the `disabled` attribute: a disabled control does not raise the
      // tooltip that explains *why*, and that explanation is the point (§5).
      aria-disabled={gate.phase === 'unavailable' || busy}
      aria-busy={busy || undefined}
      title={title}
      onClick={launch}
      style={gate.phase === 'unavailable' ? MUTED : BUTTON}
      data-open-in={application}
      data-open-in-state={gate.phase === 'unavailable' ? 'unavailable' : 'ready'}
      data-open-in-launched={launched ? 'true' : undefined}
      // The leading action of this document's header: SolidCraft owns the
      // `.step` / `.stl` hand-off, ahead of the system-default opening control.
      data-open-in-primary={application === 'solidcraft' ? '' : undefined}
    >
      {label}
    </button>
  )
}
