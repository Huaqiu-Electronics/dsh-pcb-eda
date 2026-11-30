import { pages, views, type View } from './pages'

export interface MountedSession {
  getSnapshot(): string | undefined
  subscribe(listener: () => void): () => void
}

/** The Windows caption is created by the desktop preload, sometimes after the plugins. */
export function installCaptionMenu(mounted: MountedSession, activate: (session: string, view: View) => void) {
  let bar: HTMLElement | undefined
  const buttons = views.map(view => {
    const button = document.createElement('button')
    button.type = 'button'
    button.setAttribute('role', 'menuitem')
    button.tabIndex = -1
    button.textContent = pages[view].title
    // Like Edit and Place Order, preserve the composer selection on pointer activation.
    button.onpointerdown = button.onmousedown = event => event.preventDefault()
    button.onclick = () => {
      const session = mounted.getSnapshot()
      if (session !== undefined) activate(session, view)
    }
    return button
  })
  const update = () => {
    const disabled = mounted.getSnapshot() === undefined
    for (const button of buttons) {
      button.disabled = disabled
      button.title = disabled ? '请先打开会话' : '打开' + button.textContent + '页面'
    }
  }
  // Preload keeps a private list for arrow navigation. Bridge the three added items
  // at its boundaries, leaving the native submenus and their own shortcuts intact.
  const move = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
    const items = Array.from(bar!.querySelectorAll<HTMLButtonElement>('button[role=menuitem]:enabled'))
    const index = items.indexOf(event.target as HTMLButtonElement)
    if (index < 0) return
    const next = items[(index + (event.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length]!
    if (!buttons.includes(items[index]!) && !buttons.includes(next)) return
    event.preventDefault()
    event.stopPropagation()
    for (const item of items) item.tabIndex = item === next ? 0 : -1
    next.focus()
  }
  const detach = () => {
    bar?.removeEventListener('keydown', move, true)
    if (bar && buttons.some(b => b.tabIndex === 0)) {
      const first = bar.querySelector<HTMLButtonElement>('button[aria-haspopup=menu]')
      if (first) first.tabIndex = 0
    }
    for (const button of buttons) { button.remove(); button.tabIndex = -1 }
    bar = undefined
  }
  const mount = () => {
    const root = document.querySelector('[data-windows-menu]')?.shadowRoot
    const next = root?.querySelector<HTMLElement>('[role=menubar]')
    if (next === bar) return
    detach()
    const anchor = next?.querySelector<HTMLButtonElement>('button[data-place-order]')
    if (!next || !anchor) return
    bar = next
    for (const button of buttons) next.insertBefore(button, anchor)
    next.addEventListener('keydown', move, true)
    update()
  }
  const observer = new MutationObserver(mount)
  observer.observe(document.body, {childList:true})
  const unsubscribe = mounted.subscribe(update)
  mount()
  return () => { observer.disconnect(); unsubscribe(); detach() }
}
