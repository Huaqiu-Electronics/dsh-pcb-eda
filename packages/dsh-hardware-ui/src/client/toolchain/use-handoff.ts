/**
 * Answering the installer's handoff, once, from whichever window owns it.
 *
 * `docs/tasks/more-robust-way.md` §3 gives the request its meaning: it is a
 * request, not installation state. The answer is therefore: persist the
 * disposition, ask the Host to consume the request, and only then start the tools
 * the Host says are still missing.
 *
 * The accept is atomic on the Host (`rmSync` of the file, exactly one winner), and
 * that is what keeps **one provisioning owner**. It stopped being a coordination
 * problem between two renderers when the shell became one window, but it is still
 * why two surfaces can share this hook safely: a surface that did not win starts
 * nothing.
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
}): HandoffAnswer {
  const { controller, status } = params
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
    if (controller === undefined || request === undefined || signature === '') return
    if (handled.current === signature) return
    const answer = async (): Promise<void> => {
      // A second evaluation for the same request must not accept twice: the first
      // one that ran owns the answer, and the file is gone after it.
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
    void answer()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, controller])

  return {
    requested: request?.components === undefined || request.components.length === 0 ? remembered : request.components,
  }
}
