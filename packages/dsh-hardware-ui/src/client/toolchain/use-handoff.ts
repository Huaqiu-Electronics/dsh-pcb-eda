/**
 * Answering the installer's handoff, once, from whichever window owns it.
 *
 * `docs/tasks/more-robust-way.md` §3 gives the request its meaning: it is a
 * request, not installation state. `docs/tasks/dedicated-window.md` §5 then adds
 * the constraint this hook exists for — **one provisioning owner**. The installer
 * may open the setup window while the workspace window is already running, and
 * both can see the same pending file. The Host deletes the file atomically, so
 * exactly one `accept` wins; the loser must start nothing, or two renderers would
 * drive two download sequences for one selection.
 *
 * So the answer is: persist the disposition, ask the Host to consume the request,
 * and only then start the tools the Host says are still missing. A lost race
 * reports `accepted === false` and leaves the request to the winner.
 *
 * The race still needs a *preference*. On the desktop shell the dedicated window
 * is the presentation the installer meant to open, while the workspace step is
 * the safety net for the case where that window never appears (a failed launch,
 * a build without it) — see {@link WIZARD_HANDOFF_GRACE_MS}. Both remain
 * answerers; only their timing differs.
 *
 * @module @huaqiu/dsh-hardware-ui/client/toolchain/use-handoff
 */
import { useEffect, useRef, useState } from 'react'
import type { HardwareInstallationConfig } from '../model.js'
import { pendingSetupRequest, type ToolchainController, type ToolchainId, type ToolchainStatus } from '../toolchain.js'

/** What a setup surface knows about the installer's request. */
export interface HandoffAnswer {
  /**
   * Components the request named, kept after it is consumed.
   *
   * A surface paints its rows from this, not from the live status: once the file
   * is gone there is nothing left to read them from, and a page that silently
   * grew back to every tool would report "partial" about a tool the installer
   * never asked for. Empty when there was no request at all.
   */
  readonly requested: readonly ToolchainId[]
}

/**
 * How long the workspace step waits before answering a handoff itself.
 *
 * The installer's intent is the dedicated window, and a cold start mounts the
 * workspace step *before* that window finishes loading — so without this the
 * modal would always win the race and the dedicated window would only ever
 * observe a run it did not start. Waiting a beat lets the intended presentation
 * take the request; when it never arrives (a failed launch, a shell without the
 * window), the step answers and the request is not stranded.
 *
 * Nothing is lost by the delay: the request is still on disk, the accept is
 * atomic, and the loser installs nothing.
 */
export const WIZARD_HANDOFF_GRACE_MS = 1_200

/**
 * Consume the installer's handoff and start what is missing.
 *
 * Runs again for a *new* request (a second installer run while this window stays
 * open) but never twice for the same one, so a re-render or a status poll cannot
 * restart a download the user cancelled.
 *
 * The outcome is reported through `onAnswered`, not through render state: the
 * accept arrives after the surface has already painted, and what has to happen
 * next is a callback — closing a modal, or nothing at all.
 * @param params - controller, current status, and the surface's persistence hook.
 * @returns the request's components, for the surface's own rows and headline.
 */
export function useHandoffAnswer(params: {
  readonly controller: ToolchainController | undefined
  readonly status: ToolchainStatus | undefined
  /** Persists the onboarding disposition; the dialog passes none. */
  readonly persist?: (patch: Partial<HardwareInstallationConfig>) => Promise<void>
  /** Called once per request with the accept outcome. */
  readonly onAnswered?: (accepted: boolean) => void
  /** False on a surface that must not answer (e.g. the dedicated window is closed). */
  readonly enabled?: boolean
  /**
   * Wait this long before answering, so a preferred surface can take the request
   * first ({@link WIZARD_HANDOFF_GRACE_MS}). The dedicated window passes nothing.
   */
  readonly delayMs?: number
}): HandoffAnswer {
  const { controller, status, enabled = true, delayMs = 0 } = params
  const request = pendingSetupRequest(status)
  // A new file has a new time; the same file re-read from a poll does not.
  const signature = request === undefined
    ? ''
    : `${request.requestedAt ?? ''}|${(request.components ?? []).join(',')}|${(request.remaining ?? []).join(',')}`
  const [remembered, setRemembered] = useState<readonly ToolchainId[]>([])
  const handled = useRef('')
  const callbacks = useRef({ persist: params.persist, onAnswered: params.onAnswered })
  callbacks.current = { persist: params.persist, onAnswered: params.onAnswered }

  // Remember the names even before anything is consumed: the header shows what
  // the installer asked for, and it must keep saying so afterwards.
  useEffect(() => {
    if (request === undefined) return
    const components = request.components ?? []
    setRemembered(previous => (previous.length === components.length
      && previous.every((id, index) => id === components[index])
      ? previous
      : components))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature])

  useEffect(() => {
    if (!enabled || controller === undefined || request === undefined || signature === '') return
    if (handled.current === signature) return
    const answer = async (): Promise<void> => {
      // A second timer for the same request must not accept twice: the first one
      // that fires owns the answer, and the file is gone after it.
      if (handled.current === signature) return
      handled.current = signature
      const remaining = request.remaining ?? []
      await callbacks.current.persist?.({ toolchainSetup: 'complete' })
      const accepted = await controller.acceptSetupRequest()
      callbacks.current.onAnswered?.(accepted)
      // Another window consumed it: it is already starting these, and a second
      // start would be a second run of the same component.
      if (!accepted) return
      for (const tool of remaining) await controller.install(tool)
    }
    if (delayMs <= 0) {
      void answer()
      return
    }
    const timer = setTimeout(() => { void answer() }, delayMs)
    return () => { clearTimeout(timer) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, enabled, controller, delayMs])

  return {
    requested: request?.components === undefined || request.components.length === 0 ? remembered : request.components,
  }
}
