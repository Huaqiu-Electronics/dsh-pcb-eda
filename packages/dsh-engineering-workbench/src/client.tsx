import { useEffect, useRef, useState } from 'react'
import { Workbench, type Face, type Nav } from './Workbench'
import { installCaptionMenu, type MountedSession } from './caption-menu'
import { pages, views, type View } from './pages'
import { Mechanical, type WorkspaceModels } from './Mechanical'
import { Orders } from './Orders'
import { ToolRail, type RailReservation, type RailTool } from './ToolRail'
import type { Selection } from './Workbench'
import { requestsIn } from './navigation.mjs'
import { provideHost } from '@huaqiu/dsh-plugin-utils'
import { optionalClientHostOf } from '@huaqiu/dsh-plugin-utils/client'
import { t } from './i18n'
import { useLocale } from './use-locale'

/**
 * Live chip title. The tab registry captures `title(address)` into the layout
 * record when a tab first opens, so a zh_CN capture would keep showing 制造
 * after the host switched to English. A title seat re-renders from `<html lang>`.
 */
export function EngineeringTabTitle({ view }: { view: View }) {
  useLocale()
  return <>{t(pages[view].title)}</>
}

export const inject = ['slots','layout','sidebarRight','sidebarRightTabs','sessions','conversation','remote','remote.workspaceFiles']
const EMPTY:unknown[]=[]
const RAIL_OWNER='engineering-workbench'
const RAIL_SIZE=54
type UseNodes=(read:(s:{nodes?:unknown[]; legacy?:{nodes?:unknown[]}}|undefined)=>unknown[])=>unknown[]
interface HeaderProps {sessionId:string; useChat?:UseNodes; useSession?:UseNodes; open:Face['open']}
function ConversationNavigation({sessionId,useChat,useSession,open}:HeaderProps) {
  const chat=useChat?.(s=>s?.legacy?.nodes??EMPTY)??EMPTY
  const nodes=useSession?.(s=>s?.nodes??EMPTY)??EMPTY
  const [suggestion,setSuggestion]=useState<Nav>()
  const [error,setError]=useState('')
  const since=useRef(Date.now())
  const seen=useRef(new Set<string>())
  useEffect(()=>{
    // Old transcripts can arrive after mounting. Their host timestamps predate this view.
    const latest=requestsIn([...chat,...nodes]).filter(n=>n.issuedAt>=since.current&&!seen.current.has(n.requestId))
    for(const n of latest)seen.current.add(n.requestId)
    const last=latest.at(-1)
    if(last){
      if(last.action==='suggest')setSuggestion(last)
      else {setSuggestion(undefined);try{open(sessionId,pages[last.view as Nav["view"]].kind,last)}catch(e){setError(String(e))}}
    }
  },[chat,nodes,sessionId,open])
  if (!suggestion) return error ? <span role="status">{error}</span> : null
  return <button type="button" title={error || t('client.openTheSuggestedEngineeringPage')} onClick={() => {
    try { open(sessionId, pages[suggestion.view].kind, {...suggestion}); setSuggestion(undefined); setError('') }
    catch (e) { setError(String(e)) }
  }}>{t('client.viewOnTheRight')}</button>
}

interface LayoutFace {
  reserve?: (reservation: { owner: string; edge: 'left' | 'right' | 'top' | 'bottom'; size: number }) => () => void
  reservations?: { getSnapshot(): readonly { owner: string; edge: string; size: number }[]; subscribe(fn: () => void): () => void }
}
interface SessionBinding {
  sessionId?: string
  session?: {
    prompt(content: { type: 'text'; text: string }[], mode: 'queue'): Promise<
      { ok: true } | { ok: false; error: { message: string } }
    >
  }
}
interface Client {
  effect:(fn:()=>void|(()=>void),label:string)=>void
  /** Older hosts may provide layout without the reservation API. */
  layout?:LayoutFace
  slots:{inject:(name:string,cb:()=>()=>void)=>()=>void;register:(spec:Record<string,unknown>,body:unknown)=>()=>void}
  sidebarRightTabs:{register:(def:Record<string,unknown>)=>()=>void}
  sidebarRight:{mounted:MountedSession;openTab:(kind:string,opts:Record<string,unknown>)=>void}
  remote?:{workspaceFiles:WorkspaceModels}
  get:(name:string)=>unknown
  provide:(name:string,value:unknown)=>void
  sessions:{binding:(id:string)=>SessionBinding|undefined}
  conversation:{input:{requestDraftInitialization:(binding:unknown,options:Record<string,string>)=>string}}
}
export function apply(ctx:Client) {
  const open:Face['open']=(session,kind,params)=>{
    if(ctx.sidebarRight.mounted.getSnapshot()!==session)throw new Error(t('client.openThatSessionFirst'))
    ctx.sidebarRight.openTab(kind,{params,revealIfOpened:true})
  }
  const draft:Face['draft']=(session,text)=>{
    const result=ctx.conversation.input.requestDraftInitialization(ctx.sessions.binding(session),{prompt:text,whenDraftExists:'append'})
    if(result!=='applied')throw new Error(t('client.theInputIsNotAvailable'))
  }
  async function submitReview(sessionId: string, text: string) {
    if (ctx.sidebarRight.mounted.getSnapshot() !== sessionId) throw new Error(t('client.openThatSessionFirst'))
    const session = ctx.sessions.binding(sessionId)?.session
    if (!session?.prompt) throw new Error(t('client.theInputIsNotAvailable'))
    const result = await session.prompt([{ type: 'text', text }], 'queue')
    if (!result.ok) throw new Error(result.error.message)
  }
  const sendReview: Face['sendReview'] = (session, path) => submitReview(session, t('workbench.schematicReviewPrompt', { path }))
  const sendPcbReview: Face['sendPcbReview'] = (session, path, project) => submitReview(session, t('workbench.pcbReviewPrompt', { path, project }))
  /**
   * Runtime cache of what each Session is currently *viewing* — board, sheet,
   * reference, design mode — so switching tabs and pages does not reset it.
   *
   * It is deliberately not the source of truth for the project (§8.1): the
   * project binding lives in the Session log and the workspace preference, and
   * the Host resolves it on every mount. This map is keyed by the Session
   * binding object, which a restart replaces, so a restored Session starts
   * empty and the Host's binding is what fills it — never a stale path.
   */
  const selections = new WeakMap<object, Selection>()
  function selectionFor(session: string) {
    const binding = ctx.sessions.binding(session)
    if (!binding) return {}
    let selection = selections.get(binding)
    if (!selection) { selection = {}; selections.set(binding, selection) }
    return selection
  }
  /**
   * Open a page for a rail tool.
   *
   * The cached project and file ride along as a *hint* for which tab content to
   * show; the page re-resolves the project with the Host before it renders
   * anything, and refuses a hint that names another project (§7).
   */
  function activateTool(session:string,tool:RailTool) {
    const selected=selectionFor(session)
    const view=tool==='review'||tool==='manufacture'||tool==='mechanical'||tool==='orders'?tool:'design'
    const path=tool==='schematic'?selected.sheet:tool==='mechanical'||tool==='orders'?undefined:selected.board
    open(session,pages[view].kind,{view,project:selected.project,path,
      designTool:view==='design'?tool:undefined,requestId:crypto.randomUUID()})
  }
  let railReservation: RailReservation | undefined
  const layout = ctx.layout
  if (typeof layout?.reserve === 'function') {
    const reserve = layout.reserve.bind(layout)
    ctx.effect(() => reserve({ owner: RAIL_OWNER, edge: 'right', size: RAIL_SIZE }), 'engineering rail reservation')

    const reservations = layout.reservations
    if (typeof reservations?.getSnapshot === 'function' && typeof reservations.subscribe === 'function') {
      railReservation = {
        getSnapshot: () => reservations.getSnapshot()
          .find((entry) => entry.owner === RAIL_OWNER && entry.edge === 'right')?.size ?? RAIL_SIZE,
        subscribe: (listener) => reservations.subscribe(listener),
      }
    }
  }
  ctx.effect(()=>ctx.slots.inject('shell.overlay',()=>ctx.slots.register({
    name:'shell.overlay',id:'engineering-tool-rail',order:60,
    inject:()=>({mounted:ctx.sidebarRight.mounted,activate:activateTool,reservation:railReservation}),
  },ToolRail)), 'engineering tool rail')
  for (const [index, view] of views.entries()) {
    const {id, kind, title} = pages[view]
    ctx.effect(() => ctx.sidebarRightTabs.register({
      id, kind, keepMounted: true, title: () => t(pages[view].title),
      guide: [{id:'open', order:15+index, title:() => t(pages[view].title), icon:() => <span aria-hidden="true">▤</span>}],
    }), 'engineering tab: ' + view)
    // The chip title is captured at open time by the registry. Register a live
    // title seat so a language switch relabels tabs that were already open.
    ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
      name:'sidebar.right.pane.tab.title', key:id, inject:() => ({view}),
    }, EngineeringTabTitle)), 'engineering tab title: ' + view)
    // The structural panel and the order list are pages of their own: neither
    // reads a KiCad project, so neither is wrapped in the project workbench.
    const body = view==='mechanical'?Mechanical:view==='orders'?Orders:Workbench
    ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
      name:'sidebar.right.pane.tab', key:id,
      inject:() => view==='mechanical'?{files:ctx.remote?.workspaceFiles}:view==='orders'?{}:{
        open,draft,view,selectionFor,...(view==='review'?{sendReview,sendPcbReview}:{})
      },
    }, body)), 'engineering page: ' + view)
  }
  // The Windows caption is a desktop-shell surface: in a browser the installer
  // would watch for a menubar that can never appear. The shell fact says which
  // one we are, and publishing it lets later rows read `ctx.host`.
  const host = optionalClientHostOf(ctx)
  if (host !== undefined) provideHost(ctx, host)
  if (host?.shell !== 'web') {
    ctx.effect(() => installCaptionMenu(ctx.sidebarRight.mounted, (session, view) => {
      open(session, pages[view].kind)
    }), 'engineering caption menu')
  }
  ctx.effect(()=>ctx.slots.inject('conversation.session.header.actions',()=>ctx.slots.register({
    name:'conversation.session.header.actions',id:'engineering-workbench-launch',order:60,inject:()=>({open}),
  },(p:HeaderProps)=><ConversationNavigation key={p.sessionId} {...p}/>)), 'engineering workbench launcher')
}
