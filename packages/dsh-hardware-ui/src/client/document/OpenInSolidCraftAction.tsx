/**
 * `Open in SolidCraft` — the contextual document action of §7.
 *
 * Registered on DSH's own `sidebar.right.tab.document.actions` list, which the
 * document owner renders in the preview header *once the file's Host path is
 * known* and renders not at all otherwise. That single fact is why this
 * component never invents, guesses or validates a path: the owner hands it an
 * absolute path or does not render it.
 *
 * The harness documents that path as "absolute in the file's execution
 * environment; native actions must verify a Host mapping", and the verification
 * lives on the Host: `/open` canonicalizes what it is given, refuses a path it
 * cannot see with `missing-artifact`, and only then spawns. A client-side
 * rewrite of the string would be a second, worse mapper.
 *
 * Three questions decide what it draws, and each is answered by evidence rather
 * than by assumption:
 *
 * 1. *Is this a file SolidCraft opens?* Answered by the Host (`inputFormats`,
 *    from `solidcraft-inputs.ts`), never by the previewer's own adapter list:
 *    §7.1 forbids inferring SolidCraft's support from Three.js's.
 * 2. *Can it be launched?* Answered by the Host's installation report. GUI and
 *    CLI are independent (§6.2), so a validated CLI never enables this button.
 * 3. *Did it launch?* Answered by the `/open` route, which resolves only after
 *    the child process actually spawned — the action reports what the Host
 *    confirmed, not that the click happened (§7.4).
 *
 * An unavailable action is drawn muted with the reason in its tooltip *and* in
 * the existing notice channel on click, which points at Settings → Hardware
 * Engineering: §7.5 asks for exactly that instead of a silent disappearance or
 * a second onboarding flow.
 *
 * The MDI tab is untouched: this hands a file to an external editor, it does
 * not navigate, close, save or replace the document being previewed.
 *
 * @module @huaqiu/dsh-hardware-ui/client/document/OpenInSolidCraftAction
 */

import { useEffect, useState, type ReactNode } from 'react'
import { C, R, buttonStyle } from '../theme.js'
import { DOCUMENT_COPY } from './copy.js'
import type { DocumentActionOwner } from './contract.js'
import { displayName } from './paths.js'
import { messageOf } from '../transport.js'
import type { InstallationsInfo } from '../model.js'

/** What the action needs from the Host half of the product. */
export interface SolidCraftActionInjected {
  /** Current installation report; read on mount and never cached across it. */
  installations: () => Promise<InstallationsInfo>
  /** Launch the configured portable GUI with this path; resolves after spawn. */
  open: (absolutePath: string) => Promise<void>
  /** The product's existing transient notice channel — no second toast system. */
  notify: (tone: 'ok' | 'warn' | 'error' | 'info', text: string) => void
}

/** Standard header-action props plus the Host face. */
export type SolidCraftActionProps = DocumentActionOwner & SolidCraftActionInjected

/**
 * What the action can do right now.
 *
 * `checking` and `unsupported` both render nothing: the first because a guess
 * would flash, the second because a button that can never work is noise the
 * document header does not need.
 */
type Gate =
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
function extensionOf(path: string): string {
  const name = displayName(path)
  const dot = name.lastIndexOf('.')
  return dot <= 0 ? '' : name.slice(dot).toLowerCase()
}

/**
 * Decide what the header should offer for one document.
 *
 * Exported because the decision is the part worth testing: it is a pure
 * function of the Host's report and the document's own suffix, and the rules
 * above (verified formats, independent GUI/CLI) live entirely here.
 * @param absolutePath - the document the header is showing, as the Host named it.
 * @param installed - the Host's installation report.
 * @returns the gate this document falls into.
 */
export function solidCraftGate(absolutePath: string, installed: InstallationsInfo): Gate {
  const solidcraft = installed.solidcraft
  const formats = solidcraft?.inputFormats
  // Without the Host's verified list there is nothing this action may claim, so
  // it offers nothing — the format list is capability evidence, not a default.
  if (solidcraft === undefined || formats === undefined) return { phase: 'unsupported' }
  const extension = extensionOf(absolutePath)
  if (extension === '' || !formats.some(format => format.toLowerCase() === extension)) {
    return { phase: 'unsupported' }
  }
  // A configured CLI proves nothing about the GUI (§6.2), so the two are read
  // separately and only the GUI enables a launch.
  if (solidcraft.configured !== true || solidcraft.guiAvailable !== true) {
    return {
      phase: 'unavailable',
      reason: solidcraft.configured !== true
        ? DOCUMENT_COPY.action.solidcraftNotConfigured
        : DOCUMENT_COPY.action.solidcraftNoGui,
    }
  }
  return { phase: 'supported' }
}

/**
 * Render the header action for the previewed document.
 * @param props - the document's absolute path and the Host face.
 * @returns the button, or null when this document has no SolidCraft hand-off.
 */
export function OpenInSolidCraftAction(props: SolidCraftActionProps): ReactNode {
  const { absolutePath, installations, open, notify } = props
  const [gate, setGate] = useState<Gate>({ phase: 'checking' })
  const [busy, setBusy] = useState(false)
  const [launched, setLaunched] = useState(false)
  const name = displayName(absolutePath)

  useEffect(() => {
    if (absolutePath === '') {
      setGate({ phase: 'unsupported' })
      return
    }
    let live = true
    setGate({ phase: 'checking' })
    void installations()
      .then((installed) => {
        if (live) setGate(solidCraftGate(absolutePath, installed))
      })
      .catch(() => {
        // Without a readable installation report the honest answer is "cannot
        // offer", not "available" — a launch would only fail later.
        if (live) setGate({ phase: 'unsupported' })
      })
    return () => { live = false }
  }, [absolutePath, installations])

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
        notify('ok', DOCUMENT_COPY.action.solidcraftLaunched(name))
      })
      .catch((error: unknown) => {
        // The Host's own sentence for a spawn failure keeps the OS reason
        // (`transport.request` maps `launch-failed`), and the frame around it
        // says which action failed, not which route did (§7.4).
        notify('error', DOCUMENT_COPY.action.solidcraftFailed(messageOf(error)))
      })
      .finally(() => { setBusy(false) })
  }

  const label = busy ? DOCUMENT_COPY.action.solidcraftOpening : DOCUMENT_COPY.action.solidcraft
  const title = gate.phase === 'unavailable'
    ? gate.reason
    : DOCUMENT_COPY.action.solidcraftTitle(name)

  return (
    <button
      type="button"
      // Not the `disabled` attribute: a disabled control does not raise the
      // tooltip that explains *why*, and that explanation is the point (§7.5).
      aria-disabled={gate.phase === 'unavailable' || busy}
      aria-busy={busy || undefined}
      title={title}
      onClick={launch}
      style={gate.phase === 'unavailable' ? MUTED : BUTTON}
      data-solidcraft-action={gate.phase === 'unavailable' ? 'unavailable' : 'ready'}
      data-solidcraft-launched={launched ? 'true' : undefined}
    >
      {label}
    </button>
  )
}
