import { useState, useSyncExternalStore } from 'react'
import { railLabel, t } from './i18n'
import { useLocale } from './use-locale'
import type { View } from './pages'
import type { MountedSession } from './caption-menu'

const tools = {
  schematic: {label:'workbench.schematic', path:'M2 7h6m8 0h6M8 4h8v6H8zM5 7v10h6m0-3v6m4-6v6m0-3h5V7'},
  pcb: {label:'common.pcb', path:'M3 3h18v18H3z M6 6h3v3H6z M15 15h3v3h-3z M9 8h3l4 4v3 M6 17h3l3-3'},
  '3d': {label:'common.threeD', path:'M12 2 22 7.5v9L12 22 2 16.5v-9z M2 7.5 12 13l10-5.5 M12 13v9 M7 5l10 5.5'},
  mechanical: {label:'mech.mechanicalPart', path:'M2 11 12 6l10 5-10 5z M2 11v5l10 5 10-5v-5 M12 16v5 M7 8.5V5l5-2.5L17 5v3.5 M7 5l5 2.5L17 5 M12 7.5V11'},
  review: {label:'common.review', path:'M13 21H4V3h11l4 4v4 M14 3v5h5 M7 11h6 M7 15h3 M13 16l3 3 6-7'},
  manufacture: {label:'common.manufacture', path:'M2 21V10l7-4v6l6-4v5h7v8z M17 12l1-9h3l1 10 M5 17h2m3 0h2m3 0h3'},
  orders: {label:'common.orders', path:'M4 4h11l5 5v11H4z M15 4v5h5 M8 13h8 M8 17h5 M8 9h3'},
  // Native HQDFM destination: only offered where the host can embed its window.
  dfm: {label:'common.dfm', path:'M12 3 4 6v6c0 4.5 3.4 7.6 8 9 4.6-1.4 8-4.5 8-9V6z M8.5 12l2.5 2.5 4.5-5'},
} as const
export type RailTool = keyof typeof tools
export type DesignTool = Exclude<RailTool,'review'|'manufacture'|'mechanical'|'orders'|'dfm'>
export function GuideIcon({ view, size = 22 }: { view: View; size?: number }) {
  const tool = view === 'design' ? 'schematic' : view === 'mechOrder' ? '3d' : view
  return <svg data-ew-guide={view} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"
    fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinejoin="round" strokeLinecap="round">
    <path d={tools[tool].path}/>
  </svg>
}

const designTools: RailTool[] = ['schematic','pcb','3d','mechanical']

// The host's mounted-session observable does not publish tab switches. Read
// the active dock or float, excluding retained tabs and background sessions.
const activeTab = [
  '[data-rightbar-col] [data-sidebar-right-session]:not([hidden])',
  '[data-dockkit-content]:not([aria-hidden="true"]):is([data-dockkit-pane-active],[data-dockkit-float-active])',
].join(' ')

function currentTool(): RailTool | undefined {
  const tab = document.querySelector(activeTab)
  if (!tab) return
  if (tab.querySelector('[data-hardware-dfm]')) return 'dfm'
  const view = tab.querySelector<HTMLElement>('.ew[data-view]')?.dataset.view
  const tool = view === 'design'
    ? tab.querySelector<HTMLElement>('[data-design-tool]')?.dataset.designTool
    : view ?? tab.querySelector<HTMLElement>('[data-hardware-destination]')?.dataset.hardwareDestination
  if (tool === 'mechOrder') return 'mechanical'
  if (tool === 'order') return 'orders'
  return tool && Object.hasOwn(tools, tool) ? tool as RailTool : undefined
}

function subscribeToTabChanges(notify: () => void) {
  const rightbar = document.querySelector('[data-rightbar-col]')
  if (!rightbar) return () => {}
  const observer = new MutationObserver(notify)
  observer.observe(rightbar, {
    subtree: true, childList: true,
    attributeFilter: ['hidden', 'aria-hidden', 'data-dockkit-pane-active', 'data-dockkit-float-active',
      'data-design-tool', 'data-hardware-destination'],
  })
  return () => observer.disconnect()
}

/** Live width of this plugin's right-side reservation, published by DSH. */
export interface RailReservation {
  getSnapshot(): number
  subscribe(listener: () => void): () => void
}

const noSubscribe = () => () => {}
const defaultWidth = () => 54

const railStyles = `
/* The frame leaves the strip via ctx.layout.reserve; this surface only draws. */
.ew-rail{position:fixed;inset:var(--dsh-windows-titlebar-height,0px) 0 0 auto;box-sizing:border-box;width:54px;overflow-y:auto;scrollbar-width:thin;display:flex;flex-direction:column;align-items:stretch;gap:3px;padding:8px 3px 6px;background:var(--dsw-alias-bg-base,#20332b);color:var(--dsw-alias-label-primary,#edf4ed);border-inline-start:1px solid var(--dsw-alias-border-l2,#587062);font:500 11px/1.15 system-ui,sans-serif;pointer-events:auto}
.ew-rail button{appearance:none;position:relative;box-sizing:border-box;width:100%;display:grid;place-content:center;justify-items:center;gap:3px;padding:2px 0;white-space:nowrap;min-height:44px;border:1px solid transparent;border-radius:4px;background:transparent;color:inherit;font:inherit;cursor:pointer}
.ew-rail button:hover,.ew-rail button:focus-visible{background:var(--dsw-alias-interactive-bg-hover,rgba(123,155,137,.2));border-color:var(--dsw-alias-border-l3,currentColor)}
.ew-rail button:focus-visible{outline:2px solid currentColor;outline-offset:-2px}
/* The checked item takes the host's business-blue pair: soft blue on light, the
   dark navy step of the same palette in dark mode, with the matching blue ink. */
.ew-rail button[aria-current="page"]{background:var(--dsw-alias-state-business-tertiary,#EBF3FC);color:var(--dsw-alias-state-business-primary,#1E60B5);font-weight:600}
.ew-rail svg{width:21px;height:21px;fill:none;stroke:currentColor;stroke-width:1.55;stroke-linejoin:round;stroke-linecap:round}
.ew-rail .ew-branch{min-height:25px;display:flex;align-items:center;justify-content:center;gap:3px}
.ew-branch svg{width:9px;height:9px}.ew-branch[aria-expanded=false] svg{transform:rotate(-90deg)}
.ew-tree{border-inline-start:1px solid var(--dsw-alias-border-l2,#587062);margin:0 0 4px 2px;padding-inline-start:3px}
.ew-tree button::before{content:"";position:absolute;width:4px;border-top:1px solid var(--dsw-alias-border-l2,#587062);top:50%;left:-4px}
.ew-tree[hidden]{display:none}
`

export function ToolRail({mounted,activate,reservation,nativeEmbedding}:{
  mounted:MountedSession
  activate:(session:string,tool:RailTool)=>void
  reservation?:RailReservation
  nativeEmbedding?: boolean
}) {
  useLocale()
  const session=useSyncExternalStore(fn=>mounted.subscribe(fn),()=>mounted.getSnapshot())
  const current=useSyncExternalStore(subscribeToTabChanges,currentTool)
  const width=useSyncExternalStore(reservation?.subscribe??noSubscribe,reservation?.getSnapshot??defaultWidth)
  const [expanded,setExpanded]=useState(true)
  if(session===undefined)return null
  const branchCurrent = !expanded && current !== undefined && designTools.includes(current)
  function button(tool:RailTool) {
    const {label,path}=tools[tool]
    const full=tool==='3d'?t('rail.board3d'):t(label)
    return <button type="button" key={tool} data-rail-tool={tool} title={full} aria-label={full}
      aria-current={tool===current && !branchCurrent?'page':undefined} onClick={()=>activate(session!,tool)}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d={path}/></svg>{railLabel(label)}</button>
  }
  return <nav className="ew-rail" style={{width}} aria-label={t('rail.engineeringToolbar')}><style>{railStyles}</style>
    <button className="ew-branch" type="button" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}
      aria-current={branchCurrent?'page':undefined}
      aria-label={t('rail.design')} title={t('rail.design')}>
      <svg viewBox="0 0 10 10" aria-hidden="true"><path d="m1 3 4 4 4-4"/></svg>{railLabel('rail.design')}</button>
    <div className="ew-tree" role="group" aria-label={t('rail.designTools')} hidden={!expanded}>{designTools.map(button)}</div>
    {button('review')}{nativeEmbedding === true && button('dfm')}{button('manufacture')}{button('orders')}
  </nav>
}
