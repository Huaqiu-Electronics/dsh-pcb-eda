/**
 * The setup surface owns its window, so the document must not paint a workspace.
 *
 * The installer's handoff loads the *same* frontend at
 * `?hardware-toolchain-setup=1` (`./setup-window.tsx` decides what to draw from
 * that flag), which means the shell around the slot is still there: the frame,
 * the sidebars, the menus, and every other plugin's overlay. The surface used to
 * be a card floating in the middle of all that — a dialog in an otherwise empty
 * workspace, with the frame's background behind it and the caption strip above
 * it, which is not what a setup window is.
 *
 * So this module states the invariant the surface relies on: in the setup
 * document, the only thing rendered is the surface. The shell root is hidden
 * (not merely covered), and the surface portals itself into `<body>` so it
 * survives the rule. Anything that would have painted behind it — the frame, the
 * workspace onboarding modal, another plugin's toast layer — stops painting.
 *
 * `--dsw-specific-sidebar-fill` is pinned to the dialog's own panel colour on
 * purpose: the Desktop preload measures that token to colour the native Windows
 * caption overlay, so the 40px strip the window controls sit in blends into the
 * surface instead of drawing a band above it.
 *
 * @module @huaqiu/dsh-hardware-ui/client/toolchain/setup-document
 */
import { createElement, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { ToolchainController } from '../toolchain.js'
import { ToolchainSetupWindow } from './setup-window.js'

/** Marks the document (and the injected stylesheet) as the setup surface's. */
export const SETUP_DOCUMENT_ATTRIBUTE = 'hardwareSetupDocument'

/**
 * The attribute selector, told once so the stylesheet and the tests agree.
 *
 * `body > :not([data-hardware-setup-window])` is deliberately about *children of
 * the body*: the surface is one of them, and everything else — `#root`, the
 * shell's menu host, any portal the framework appends — is not.
 */
const STYLE = `html[data-hardware-setup-document] {
  background: var(--dsw-alias-bg-base, #161618);
}
html[data-hardware-setup-document] body {
  margin: 0;
  overflow: hidden;
  background: var(--dsw-alias-bg-base, #161618);
}
html[data-hardware-setup-document] body > :not([data-hardware-setup-window]) {
  display: none;
}
`

/** The token the Desktop preload measures for the native caption overlay. */
const SIDEBAR_FILL = '--dsw-specific-sidebar-fill'

/** The dialog's own panel colour, which the caption strip has to match. */
const CAPTION_FILL = 'var(--dsw-alias-bg-layer-1, #1d1d20)'

/**
 * Make the setup document render nothing but the surface.
 *
 * Called from the plugin's `apply` when the document carries the setup flag,
 * which the shell guarantees happens before the shell's first render: the client
 * applies its plugins, then mounts the frame. Idempotent, and reversible — the
 * returned disposer restores the document for a hot reload of the plugin.
 * @returns teardown for the attribute, the stylesheet and the caption colour.
 */
export function applySetupDocument(): () => void {
  if (typeof document === 'undefined') return () => {}
  const root = document.documentElement
  root.dataset[SETUP_DOCUMENT_ATTRIBUTE] = ''
  let style = document.querySelector<HTMLStyleElement>(`style[data-${kebab(SETUP_DOCUMENT_ATTRIBUTE)}]`)
  if (style === null) {
    style = document.createElement('style')
    style.dataset[SETUP_DOCUMENT_ATTRIBUTE] = ''
    document.head.append(style)
  }
  if (style.textContent !== STYLE) style.textContent = STYLE
  // The shell publishes the palette as *inline* custom properties on `<body>`, so
  // neither a stylesheet rule nor a declaration on `<html>` can reach the surface:
  // the closer element wins and the caption strip kept the sidebar's fill, drawing
  // a band above the dialog. Pinning the token where the palette lives, with
  // `!important`, is the one thing a later inline write cannot overwrite.
  const scope = document.body ?? root
  const previous = scope.style.getPropertyValue(SIDEBAR_FILL)
  const priority = scope.style.getPropertyPriority(SIDEBAR_FILL)
  scope.style.setProperty(SIDEBAR_FILL, CAPTION_FILL, 'important')
  return () => {
    style.remove()
    if (priority !== '') scope.style.setProperty(SIDEBAR_FILL, previous, priority)
    else if (previous !== '') scope.style.setProperty(SIDEBAR_FILL, previous)
    else scope.style.removeProperty(SIDEBAR_FILL)
    delete root.dataset[SETUP_DOCUMENT_ATTRIBUTE]
  }
}

/** `hardwareSetupDocument` -> `hardware-setup-document`, the data-attribute form. */
function kebab(name: string): string {
  return name.replace(/[A-Z]/gu, letter => `-${letter.toLowerCase()}`)
}

/**
 * The surface as the setup document renders it.
 *
 * A portal to `<body>` is what makes {@link applySetupDocument}'s rule possible:
 * the registry mounts `shell.overlay` *inside* the shell root, which the setup
 * document hides. The component itself stays a plain surface
 * (`./setup-window.js`) so it can be rendered into any container in a test.
 * @param props - the document's controller, forwarded unchanged.
 * @returns the surface, mounted on the document body.
 */
export function SetupSurface(props: { readonly controller: ToolchainController }): ReactNode {
  if (typeof document === 'undefined') return createElement(ToolchainSetupWindow, props)
  return createPortal(createElement(ToolchainSetupWindow, props), document.body)
}
