import { useEffect, useRef, useState } from 'react'
import { Workbench, type Face, type Nav } from './Workbench'
import { installCaptionMenu, type MountedSession } from './caption-menu'
import { pages, views } from './pages'
import { Mechanical, type WorkspaceModels } from './Mechanical'
import { Orders } from './Orders'
import { ToolRail, type RailReservation, type RailTool } from './ToolRail'
import type { Selection } from './Workbench'
import { requestsIn } from './navigation.mjs'
import { provideHost } from '@huaqiu/dsh-plugin-utils'
import { optionalClientHostOf } from '@huaqiu/dsh-plugin-utils/client'
import { findPcbSelectionBinding } from '../../dsh-hardware-ui/src/client/pcb-selection-binding'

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
  return <button type="button" title={error || '打开建议的工程页面'} onClick={() => {
    try { open(sessionId, pages[suggestion.view].kind, {...suggestion}); setSuggestion(undefined); setError('') }
    catch (e) { setError(String(e)) }
  }}>在右侧查看</button>
}

interface LayoutFace {
  reserve?: (reservation: { owner: string; edge: 'left' | 'right' | 'top' | 'bottom'; size: number }) => () => void
  reservations?: { getSnapshot(): readonly { owner: string; edge: string; size: number }[]; subscribe(fn: () => void): () => void }
}
interface Client {
  effect:(fn:()=>void|(()=>void),label:string)=>void
  /** Older hosts may provide layout without the reservation API. */
  layout?:LayoutFace
  slots:{inject:(name:string,cb:()=>()=>void)=>()=>void;register:(spec:Record<string,unknown>,body:unknown)=>()=>void}
  sidebarRightTabs:{register:(def:Record<string,unknown>)=>()=>void}
  sidebarRight:{mounted:MountedSession;active?:()=>{id:string}|undefined;openTab:(kind:string,opts:Record<string,unknown>)=>void}
  remote?:{workspaceFiles:WorkspaceModels}
  get:(name:string)=>unknown
  provide:(name:string,value:unknown)=>void
  sessions:{binding:(id:string)=>object}
  conversation:{input:{requestDraftInitialization:(binding:unknown,options:Record<string,string>)=>string}}
}
export function apply(ctx:Client) {
  const open:Face['open']=(session,kind,params)=>{
    if(ctx.sidebarRight.mounted.getSnapshot()!==session)throw new Error('请先打开该会话。')
    ctx.sidebarRight.openTab(kind,{params,revealIfOpened:true})
  }
  const draft:Face['draft']=(session,text)=>{
    const result=ctx.conversation.input.requestDraftInitialization(ctx.sessions.binding(session),{prompt:text,whenDraftExists:'append'})
    if(result!=='applied')throw new Error('输入框暂时不可用，请稍后重试。')
  }
  const getPcbSelection = () => findPcbSelectionBinding((name) => ctx.get(name))
  const isActiveTab = (id: string) => ctx.sidebarRight.active === undefined || ctx.sidebarRight.active()?.id === id
  const selections = new WeakMap<object, Selection>()
  function selectionFor(session: string) {
    const binding = ctx.sessions.binding(session)
    let selection = selections.get(binding)
    if (!selection) {
      selection = {}
      selections.set(binding, selection)
    }
    return selection
  }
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
      id, kind, keepMounted: true, title: () => title,
      guide: [{id:'open', order:15+index, title:() => title, icon:() => <span aria-hidden="true">▤</span>}],
    }), 'engineering tab: ' + view)
    // The structural panel and the order list are pages of their own: neither
    // reads a KiCad project, so neither is wrapped in the project workbench.
    const body = view==='mechanical'?Mechanical:view==='orders'?Orders:Workbench
    ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
      name: 'sidebar.right.pane.tab',
      key: id,
      inject: () => {
        if (view === 'mechanical') {
          return { files: ctx.remote?.workspaceFiles }
        }
        if (view === 'orders') {
          return {}
        }
        return { open, draft, view, selectionFor, getPcbSelection, isActiveTab }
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
