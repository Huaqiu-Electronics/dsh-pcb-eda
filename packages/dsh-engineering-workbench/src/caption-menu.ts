import type { View } from './pages'
import { captionCopyFor } from './caption-copy'

export interface MountedSession {
  getSnapshot(): string | undefined
  subscribe(listener: () => void): () => void
}

// The account's order list is a caption entry of its own: it is not a design
// tool and, unlike the other views, it reads no project, so it sits at the end
// of the bar next to 制造 and opens straight into the orders page.
// DFM check precedes Fab: the user runs design-for-manufacturing checks before
// handing the board to fabrication. It is offered only where the host can embed
// the native DFM window, matching the rail and the page registry.
type CaptionEntry = Extract<View, 'design' | 'review' | 'dfm' | 'manufacture' | 'orders'>
const entries = (nativeEmbedding: boolean): readonly CaptionEntry[] => nativeEmbedding
  ? ['design', 'review', 'dfm', 'manufacture', 'orders']
  : ['design', 'review', 'manufacture', 'orders']

/** The Windows caption is created by the desktop preload, sometimes after the plugins. */
export function installCaptionMenu(
  mounted: MountedSession,
  activate: (session: string, view: View) => void,
  nativeEmbedding = false,
) {
  const views = entries(nativeEmbedding)
  let bar: HTMLElement | undefined
  let menu: HTMLElement | undefined
  function closeMenu(restoreFocus=false) {
    if (!menu) return
    const popup=menu
    menu=undefined
    popup.remove()
    buttons[0]!.setAttribute('aria-expanded','false')
    if(restoreFocus)buttons[0]!.focus()
  }
  function showMenu(focusLast=false) {
    const trigger=buttons[0]!
    if (!bar || trigger.disabled) return
    closeMenu()
    const copy=captionCopyFor(document.documentElement.lang)
    const popup=document.createElement('div')
    popup.id='engineering-design-menu'
    popup.setAttribute('role','menu')
    popup.setAttribute('aria-label',copy('design'))
    const rect=trigger.getBoundingClientRect()
    Object.assign(popup.style,{position:'fixed',top:rect.bottom+'px',left:rect.left+'px',minWidth:'124px',
      display:'grid',padding:'4px',border:'1px solid var(--dsw-alias-border-l2)',borderRadius:'6px',
      background:'var(--dsw-alias-bg-layer-1)',boxShadow:'0 4px 14px #0002'})
    for(const view of ['design','mechanical'] as const){
      const item=document.createElement('button')
      item.type='button'
      item.tabIndex=-1
      item.setAttribute('role','menuitem')
      item.textContent=copy(view==='design'?'circuitDesign':'mechanicalDesign')
      item.style.textAlign='start'
      item.onclick=()=>{
        closeMenu(true)
        const session=mounted.getSnapshot()
        if(session!==undefined)activate(session,view)
      }
      popup.append(item)
    }
    popup.onkeydown=e=>{
      const items=Array.from(popup.querySelectorAll('button'))
      if(e.key==='Escape'){closeMenu(true)}
      else if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){
        const index=items.indexOf(e.target as HTMLButtonElement)
        items[e.key==='Home'?0:e.key==='End'?1:1-index]?.focus()
      }else return
      e.preventDefault();e.stopPropagation()
    }
    popup.addEventListener('focusout',e=>{if(!popup.contains(e.relatedTarget as Node|null))closeMenu()})
    bar.after(popup)
    menu=popup
    trigger.setAttribute('aria-expanded','true')
    popup.querySelector<HTMLButtonElement>(focusLast?'button:last-child':'button')?.focus()
  }
  const buttons = views.map(view => {
    const button = document.createElement('button')
    button.type = 'button'
    button.setAttribute('role', 'menuitem')
    button.dataset.engineeringView = view
    button.tabIndex = -1
    button.textContent = captionCopyFor(document.documentElement.lang)(view)
    if(view==='design'){
      button.setAttribute('aria-haspopup','menu')
      button.setAttribute('aria-controls','engineering-design-menu')
      button.setAttribute('aria-expanded','false')
      button.onkeydown=e=>{
        if(e.key==='ArrowDown'||e.key==='ArrowUp'){
          e.preventDefault();e.stopPropagation();showMenu(e.key==='ArrowUp')
        }
      }
    }
    // Like the official Application and Edit entries, preserve the composer selection on pointer activation.
    button.onpointerdown = button.onmousedown = event => event.preventDefault()
    button.onclick = () => {
      if(view==='design'){if(menu)closeMenu(true);else showMenu();return}
      closeMenu()
      const session = mounted.getSnapshot()
      if (session !== undefined) activate(session, view)
    }
    return button
  })
  const update = () => {
    closeMenu()
    const copy = captionCopyFor(document.documentElement.lang)
    const disabled = mounted.getSnapshot() === undefined
    buttons.forEach((button, index) => {
      const label = copy(views[index]!)
      button.disabled = disabled
      button.textContent = label
      button.title = disabled ? copy('needSession') : copy('openPage', { title: label })
    })
  }
  // Preload keeps a private list for arrow navigation. Bridge the added items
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
    closeMenu()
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
    if (!next) return
    bar = next
    // The bar is the only thing this menu shares with the shell: the shell keeps
    // Application and Edit, and the product's views are appended after them. No
    // particular entry has to stay put for the menu to survive, so a renamed or
    // removed neighbour cannot silence it.
    for (const button of buttons) next.append(button)
    next.addEventListener('keydown', move, true)
    update()
  }
  const observer = new MutationObserver(mount)
  // The desktop keeps its UI language on `html[lang]`, so follow the same seat:
  // a language flip relabels the entries and closes an open design popup.
  const localeObserver = new MutationObserver(update)
  localeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] })
  const dismiss=(e:PointerEvent)=>{
    if(menu && !e.composedPath().includes(menu) && !e.composedPath().includes(buttons[0]!))closeMenu()
  }
  document.addEventListener('pointerdown',dismiss,true)
  observer.observe(document.body, {childList:true})
  const unsubscribe = mounted.subscribe(update)
  mount()
  return () => { document.removeEventListener('pointerdown',dismiss,true);observer.disconnect(); localeObserver.disconnect(); unsubscribe(); detach() }
}
