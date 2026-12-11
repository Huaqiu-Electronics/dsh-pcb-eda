/**
 * The dedicated toolchain setup window the installer hands off to.
 *
 * `docs/tasks/dedicated-window.md` separates *capabilities* from *presentation*:
 * this file is the second presentation. It reuses the controller, the setup model
 * (`./setup.js`) and the tool row (`../toolchain-view.js`) that the workspace
 * wizard and Settings already use, and adds only what a window of its own needs:
 * a full-page surface, no navigation, and two ways out — **Open DSH** or
 * **Close**.
 *
 * Three rules from §5 shape it:
 *   - **Closing is not cancelling.** The window has no close handler that touches
 *     a job; only the explicit `Cancel installation` button does.
 *   - **Partial success is terminal.** One tool installed and one failed is a
 *     finished run with a retry, never a blocking failure.
 *   - **One owner.** The handoff is consumed here via `useHandoffAnswer`, which
 *     starts nothing when another window won the race.
 *
 * The window is opened by the Desktop shell at `?hardware-toolchain-setup=1`
 * (`isSetupWindow`), which is also what the client plugin keys its registration
 * on — the same frontend, the same Host, no second runtime.
 *
 * @module @huaqiu/dsh-hardware-ui/client/toolchain/setup-window
 */
import { createElement, type CSSProperties, type ReactNode } from 'react'
import { HUAQIU_LOGO_SRC } from '../brand.js'
import { COPY } from '../copy.js'
import { buttonStyle, C, disabled, MUTED, R } from '../theme.js'
import { TOOLCHAIN_ICONS, ToolSetupRow, useToolchain } from '../toolchain-view.js'
import { jobRunning, type ToolchainController } from '../toolchain.js'
import { installableTools, setupOutcome, setupRows, type SetupOutcome } from './setup.js'
import { useHandoffAnswer } from './use-handoff.js'

/** Query flag the Desktop shell appends to the setup window's URL. */
export const SETUP_WINDOW_PARAM = 'hardware-toolchain-setup'

/**
 * Is this document the dedicated setup window?
 *
 * The shell loads the normal frontend with this flag; the workspace window never
 * carries it. Reading it once at apply time is enough — a window does not change
 * what it is.
 * @param search - `window.location.search` of the current document.
 * @returns true in the setup window.
 */
export function isSetupWindow(search: string): boolean {
  return new URLSearchParams(search).get(SETUP_WINDOW_PARAM) === '1'
}

/** What the shell's preload offers this window, when it is the desktop build. */
interface SetupWindowBridge {
  close?: () => void | Promise<void>
  openWorkspace?: () => void | Promise<void>
}

/** The preload surface, absent on a Host without the desktop shell. */
function bridge(): SetupWindowBridge | undefined {
  if (typeof window === 'undefined') return undefined
  return (window as { readonly dshDesktop?: { readonly toolchainSetup?: SetupWindowBridge } }).dshDesktop?.toolchainSetup
}

const PAGE: CSSProperties = {
  position: 'fixed', inset: 0, zIndex: 2600, display: 'flex', alignItems: 'center',
  justifyContent: 'center', padding: 20, background: C.base, pointerEvents: 'auto',
}

const HEADER: CSSProperties = {
  display: 'flex', alignItems: 'flex-start', gap: 12,
  padding: '18px 20px 14px', borderBottom: `1px solid ${C.borderSoft}`,
  background: `linear-gradient(90deg, rgba(225,37,27,0.12) 0%, rgba(225,37,27,0.04) 55%, rgba(225,37,27,0) 100%), ${C.panel}`,
  borderRadius: `${R.lg}px ${R.lg}px 0 0`,
}

const FOOTER: CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap',
  padding: '12px 20px', borderTop: `1px solid ${C.borderSoft}`, background: C.base,
  borderRadius: `0 0 ${R.lg}px ${R.lg}px`,
}

/** One line icon, same drawing rules as the rest of the product. */
function Glyph(props: { readonly path: string; readonly size?: number; readonly color?: string }): ReactNode {
  return createElement(
    'svg',
    { viewBox: '0 0 24 24', width: props.size ?? 16, height: props.size ?? 16, 'aria-hidden': true,
      style: { flex: '0 0 auto', color: props.color ?? 'inherit' } },
    createElement('path', {
      d: props.path, fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
    }),
  )
}

/** Headline for the finished run: complete, partial and nothing-installed differ. */
function outcomeCopy(outcome: SetupOutcome): { readonly title: string; readonly lead: string } | undefined {
  switch (outcome) {
    case 'complete': return { title: COPY.setup.doneTitle, lead: COPY.setup.doneLead }
    case 'partial': return { title: COPY.setup.partialTitle, lead: COPY.setup.partialLead }
    case 'failed': return { title: COPY.setup.failedTitle, lead: COPY.setup.partialLead }
    default: return undefined
  }
}

/**
 * The setup window's content.
 *
 * Rows follow the request: the installer named components, so those are the ones
 * this page talks about. A request that named nothing (or none pending, e.g. the
 * window reopened later) falls back to both tools, which is also what a
 * `--hardware-toolchain-setup` launch without a file would show.
 * @param props - the shared controller and the shell's two exits.
 * @returns the full-page surface.
 */
export function ToolchainSetupWindow(props: {
  readonly controller: ToolchainController
  /** Close this window. Never cancels anything. */
  readonly onClose?: () => void
  /** Reveal the normal workspace. */
  readonly onOpenWorkspace?: () => void
}): ReactNode {
  const { controller } = props
  const snapshot = useToolchain(controller)
  const handoff = useHandoffAnswer({ controller, status: snapshot.status })
  // The rows are the request's components, remembered across the accept: after
  // the file is consumed there is nothing left to read them from, and a page that
  // silently grew back to both tools would report "partial" about a tool the
  // installer never asked for. No request at all (reopened later) shows both.
  const components = handoff.requested
  const rows = setupRows(snapshot).filter(row => components.length === 0 || components.includes(row.id))
  const outcome = setupOutcome(rows)
  const running = rows.some(row => row.state === 'running')
  const heading = outcomeCopy(outcome)

  const close = (): void => { (bridge()?.close ?? props.onClose)?.() }
  const openWorkspace = (): void => { (bridge()?.openWorkspace ?? props.onOpenWorkspace)?.() }

  const cancelAll = (): void => {
    // Only the runs this page is showing: a job another surface started for a
    // tool the installer did not name is not this window's to stop.
    for (const row of rows) {
      const job = snapshot.jobs[row.id]
      if (job !== undefined && jobRunning(job)) void controller.cancel(job.id)
    }
  }

  const retryAll = (): void => {
    for (const tool of installableTools(rows)) void controller.install(tool)
  }

  // Footer: one primary action, and an exit that never cancels. While a run is in
  // flight the only honest primary is to stop it; once it ends, the page's reason
  // to exist is gone, so *Open DSH* leads and *Close* stays available.
  const actions = running
    ? [
        createElement('button', { key: 'cancel', type: 'button', style: buttonStyle('secondary'), onClick: cancelAll },
          COPY.setup.cancel),
      ]
    : [
        ...(outcome === 'partial' || outcome === 'failed'
          ? [createElement('button', { key: 'retry', type: 'button', style: buttonStyle('secondary'), onClick: retryAll },
              COPY.setup.retry)]
          : []),
        createElement('button', { key: 'close', type: 'button', style: buttonStyle('quiet'), onClick: close }, COPY.setup.close),
        createElement('button', {
          key: 'open',
          type: 'button',
          style: { ...buttonStyle('primary', { padding: '8px 16px', fontSize: 12, fontWeight: 600 }), ...disabled(false) },
          onClick: openWorkspace,
        }, COPY.setup.openDsh),
      ]

  return createElement(
    'div',
    { style: PAGE, 'data-hardware-setup-window': true },
    createElement(
      'div',
      {
        style: {
          display: 'flex', flexDirection: 'column', width: 640, maxWidth: '100%', maxHeight: '92vh',
          background: C.panel, border: `1px solid ${C.border}`, borderRadius: R.lg,
          boxShadow: `0 24px 64px ${C.shadow}`, overflow: 'hidden',
        },
      },
      // Header: the product mark, the window's one job, and a close that only closes.
      createElement(
        'div',
        { style: HEADER },
        createElement('img', {
          src: HUAQIU_LOGO_SRC, alt: '', 'aria-hidden': true, width: 40, height: 40,
          style: { width: 40, height: 40, flex: '0 0 auto', display: 'block' },
        }),
        createElement(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0, flex: 1 } },
          createElement(
            'div',
            { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
            createElement('h1', { style: { margin: 0, fontSize: 15, fontWeight: 600, color: C.text } },
              heading?.title ?? COPY.setup.title),
            createElement('span', {
              style: {
                fontSize: 10, fontWeight: 500, letterSpacing: '0.06em', textTransform: 'uppercase',
                padding: '2px 8px', borderRadius: 999, color: C.accent,
                background: 'rgba(198,58,62,0.20)', border: '1px solid rgba(198,58,62,0.35)',
              },
            }, COPY.setup.badge),
          ),
          createElement('p', { style: { ...MUTED, margin: 0, lineHeight: 1.5 } },
            heading?.lead ?? (handoff.requested.length === 0
              ? COPY.setup.lead
              : COPY.wizard.requestLead(handoff.requested
                .map(id => (id === 'kicad' ? COPY.wizard.kicadTitle : COPY.wizard.solidcraftTitle))
                .join(' · ')))),
        ),
        createElement('button', {
          type: 'button',
          title: COPY.setup.close,
          'aria-label': COPY.setup.close,
          onClick: close,
          style: { ...buttonStyle('quiet', { padding: 6 }), flex: '0 0 auto' },
        }, createElement(Glyph, { path: TOOLCHAIN_ICONS.close })),
      ),

      // Body: one row per requested tool, in the order the installer listed them.
      createElement(
        'div',
        { style: { display: 'flex', flexDirection: 'column', gap: 10, padding: 18, overflowY: 'auto' } },
        ...(rows.length === 0
          ? [createElement('p', { key: 'waiting', style: { ...MUTED, margin: 0 } }, COPY.toolchain.checking)]
          : rows.map(row => createElement(ToolSetupRow, { key: row.id, row, controller }))),
      ),

      // Footer: the run's actions, and the promise that closing is harmless.
      createElement(
        'div',
        { style: FOOTER },
        createElement(
          'div',
          { style: { display: 'flex', alignItems: 'center', gap: 8, ...MUTED, minWidth: 0, flex: 1 } },
          createElement(Glyph, { path: TOOLCHAIN_ICONS.info, color: C.text3 }),
          createElement('span', { style: { minWidth: 0 } }, running ? COPY.setup.footNote : COPY.setup.closeHint),
        ),
        createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 10, flex: '0 0 auto' } }, ...actions),
      ),
    ),
  )
}
