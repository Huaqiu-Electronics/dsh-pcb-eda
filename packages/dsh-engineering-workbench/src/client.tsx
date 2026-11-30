import { useEffect, useRef, useState } from 'react'
import { Workbench, type Face, type Nav } from './Workbench'
import { installCaptionMenu, type MountedSession } from './caption-menu'
import { pages, views } from './pages'
import type { Selection } from './Workbench'
import { requestsIn } from './navigation.mjs'

export const inject = ['slots','sidebarRight','sidebarRightTabs','sessions','conversation']
const EMPTY:unknown[]=[]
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

interface Client {
  effect:(fn:()=>void|(()=>void),label:string)=>void
  slots:{inject:(name:string,cb:()=>()=>void)=>()=>void;register:(spec:Record<string,unknown>,body:unknown)=>()=>void}
  sidebarRightTabs:{register:(def:Record<string,unknown>)=>()=>void}
  sidebarRight:{mounted:MountedSession;openTab:(kind:string,opts:Record<string,unknown>)=>void}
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
  const selections = new WeakMap<object, Selection>()
  function selectionFor(session: string) {
    const binding = ctx.sessions.binding(session)
    let selection = selections.get(binding)
    if (!selection) { selection = {}; selections.set(binding, selection) }
    return selection
  }
  for (const [index, view] of views.entries()) {
    const {id, kind, title} = pages[view]
    ctx.effect(() => ctx.sidebarRightTabs.register({
      id, kind, keepMounted: true, title: () => title,
      guide: [{id:'open', order:15+index, title:() => title, icon:() => <span aria-hidden="true">▤</span>}],
    }), 'engineering tab: ' + view)
    ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
      name:'sidebar.right.pane.tab', key:id, inject:() => ({open, draft, view, selectionFor}),
    }, Workbench)), 'engineering page: ' + view)
  }
  ctx.effect(() => installCaptionMenu(ctx.sidebarRight.mounted, (session, view) => {
    open(session, pages[view].kind)
  }), 'engineering caption menu')
  ctx.effect(()=>ctx.slots.inject('conversation.session.header.actions',()=>ctx.slots.register({
    name:'conversation.session.header.actions',id:'engineering-workbench-launch',order:60,inject:()=>({open}),
  },(p:HeaderProps)=><ConversationNavigation key={p.sessionId} {...p}/>)), 'engineering workbench launcher')
}
