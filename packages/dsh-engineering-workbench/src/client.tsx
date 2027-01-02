import { useEffect, useRef, useState } from 'react'
import { Workbench, type Face, type Nav } from './Workbench'
import { installCaptionMenu, type MountedSession } from './caption-menu'
import { pages, views, type View } from './pages'
import { Mechanical } from './Mechanical'
import { withWorkspaceModels, workspaceModelsFor, type WorkspaceFilesWire } from './workspace-files'
import { Orders } from './Orders'
import { MechOrder } from './MechOrder'
import type { HuaqiuOrder } from './orders/contract'
import type { MechOrderCategory } from './mech-order/contract'
import { Dfm } from './Dfm'
import { DfmCheckBody } from './DfmCheckBody'
import {
  DFM_CHECK_TAB_KIND, extraDfmCheckTabIds, findDfmCheckTabId,
} from '../../dsh-hardware-ui/src/client/document/contract'
import { GuideIcon, ToolRail, type RailReservation, type RailTool } from './ToolRail'
import type { Selection } from './Workbench'
import { requestsIn } from './navigation.mjs'
import { dfmChecksIn } from './dfm-check-navigation.mjs'
import { installProjectDocumentViews, type ProbeRemote, type ProjectDocumentContext } from './document'
import { DOCUMENT_ACTION_SLOT } from '../../dsh-hardware-ui/src/client/document/contract'
import { EcadThemeAction } from '../../dsh-hardware-ui/src/client/document/EcadThemeAction'
import { provideHost } from '@huaqiu/dsh-plugin-utils'
import { optionalClientHostOf } from '@huaqiu/dsh-plugin-utils/client'
import { currentLocale, subscribeLocale, t } from './i18n'
import { useLocale } from './use-locale'
import { bindCopyLocale } from '../../dsh-hardware-ui/src/client/copy'

/**
 * Live chip title. The tab registry captures `title(address)` into the layout
 * record when a tab first opens, so a zh_CN capture would keep showing 制造
 * after the host switched to English. A title seat re-renders from `<html lang>`.
 */
export function EngineeringTabTitle({ view }: { view: View }) {
  useLocale()
  return <>{t(pages[view].title)}</>
}

function basenameOf(path: string): string {
  const index = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return index < 0 ? path : path.slice(index + 1)
}

/** Live chip title for a per-board DFM check tab opened from a document header. */
export function DfmCheckTitle({ useTabInfo }: {
  useTabInfo: () => { tab: { navigation: { params?: unknown } } }
}) {
  useLocale()
  const { tab } = useTabInfo()
  const params = tab.navigation.params as { readonly path?: string } | undefined
  const name = typeof params?.path === 'string' ? basenameOf(params.path) : ''
  return <>{name === '' ? t('dfm.checkTabTitle') : t('dfm.checkTabLabel', { name })}</>
}

const MechanicalBody = withWorkspaceModels(Mechanical)
const MechOrderBody = withWorkspaceModels(MechOrder)
const WorkbenchBody = withWorkspaceModels(Workbench)

export const inject = ['slots','layout','sidebarRight','sidebarRightTabs','sessions','remote','remote.workspaceFiles']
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

interface DfmCheckNavProps {
  sessionId:string; useChat?:UseNodes; useSession?:UseNodes
  onDfmCheck:(sessionId:string,check:{inputPath:string;source:string;requestId:string;issuedAt:number;dataset?:{datasetId:string;directory:string}})=>void
}
/** Opens the Gerber behind a successful `hardware_dfm_check` in the embedded DFM tab. */
function ConversationDfmCheckNavigation({sessionId,useChat,useSession,onDfmCheck}:DfmCheckNavProps) {
  const chat=useChat?.(s=>s?.legacy?.nodes??EMPTY)??EMPTY
  const nodes=useSession?.(s=>s?.nodes??EMPTY)??EMPTY
  const since=useRef(Date.now())
  const seen=useRef(new Set<string>())
  useEffect(()=>{
    const checks=dfmChecksIn([...chat,...nodes]).filter(c=>c.issuedAt>=since.current&&!seen.current.has(c.requestId))
    for(const c of checks)seen.current.add(c.requestId)
    const last=checks.at(-1)
    if(last)onDfmCheck(sessionId,last)
  },[chat,nodes,sessionId,onDfmCheck])
  return null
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
  sidebarRight:{
    mounted:MountedSession
    openTab:(kind:string,opts:Record<string,unknown>)=>void
    close?:(tabId:string)=>void
    openTabs?:{getSnapshot():readonly{sessionId:string;tabId:string;kind:string}[]}
  }
  remote?:{workspaceFiles:WorkspaceFilesWire}
  get:(name:string)=>unknown
  provide:(name:string,value:unknown)=>void
  /** Nested injection; older hosts may lack it, then the seat is installed directly. */
  inject?:(dependencies:readonly string[],callback:(scope:Client)=>void)=>void
  sessions:{binding:(id:string)=>object & { session?: { executionWorkingDirectory(): string | undefined; projections: { faceOf(key: string): { getSnapshot(): unknown } } } }}
}

export function apply(ctx:Client) {
  // The client composition's host facts. `optionalClientHostOf(ctx)` publishes
  // them so later rows (the hardware settings section) read the same facts.
  const host = optionalClientHostOf(ctx)
  if (host !== undefined) provideHost(ctx, host)
  // The viewport chrome embedded by the Mech page compiles its own copy of the
  // hardware-ui locale facade; bind it to `<html lang>` so its toolbar and hint
  // speak the host's language instead of the zh source dictionary.
  ctx.effect(() => bindCopyLocale(currentLocale, subscribeLocale), 'engineering viewport copy locale')
  // Native window embedding is the one fact that decides whether the DFM
  // destination exists at all: without it no DFM tab type is registered.
  const nativeEmbedding = host?.capabilities.nativeEmbedding === true

  const open:Face['open']=(session,kind,params)=>{
    if(ctx.sidebarRight.mounted.getSnapshot()!==session)throw new Error(t('client.openThatSessionFirst'))
    ctx.sidebarRight.openTab(kind,{params,revealIfOpened:true})
  }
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
  const drafts = new WeakMap<object,HuaqiuOrder[]>()
  const draftListeners=new Set<()=>void>()
  function subscribeDrafts(listener:()=>void){
    draftListeners.add(listener)
    return ()=>draftListeners.delete(listener)
  }
  function recordDraft(session:string,category:HuaqiuOrder['category'],title:string,id?:string,description?:string){
    const binding=ctx.sessions.binding(session)
    const key=id||crypto.randomUUID()
    const draft:HuaqiuOrder={id:key,title,category,description,createdAt:new Date().toISOString(),
      status:{raw:99,label:''},source:{provider:category,originalId:key},details:{}}
    drafts.set(binding,[draft,...(drafts.get(binding)??[]).filter(item=>item.id!==key)])
    draftListeners.forEach(listener=>listener())
  }
  function open3dCncOrderTab(session:string,mode:MechOrderCategory,models:{path:string;name:string}[]=[],preset?:string,reorderName?:string){
    open(session,pages.mechOrder.kind,{session,mode,models,preset,reorderName,requestId:crypto.randomUUID()})
  }
  function reorder(order?:HuaqiuOrder){
    const session=ctx.sidebarRight.mounted.getSnapshot()
    if(!session)return
    if(order?.category==='3d-print'||order?.category==='cnc'){
      const preset=(order.description??String(order.details.materialName??'')).match(/6061|7075|SUS304|PA12|9660|PLA|ABS-M30/i)?.[0]?.toUpperCase()
      const process=preset==='6061'||preset==='7075'?'AL'+preset:preset==='PA12'?'SLS':preset==='9660'?'SLA':preset==='SUS304'?preset:preset?'FDM':undefined
      open3dCncOrderTab(session,order.category,[],process,order.title)
      return
    }
    open(session,pages.manufacture.kind,{view:'manufacture',fabTab:'order',requestId:crypto.randomUUID()})
  }
  const selections = new WeakMap<object, Selection>()
  function selectionFor(session: string) {
    const binding = ctx.sessions.binding(session)
    let selection = selections.get(binding)
    if (!selection) {
      const listeners=new Set<(reference:string)=>void>()
      selection={
        observe(listener){listeners.add(listener);return ()=>listeners.delete(listener)},
        publish(reference){listeners.forEach(listener=>listener(reference))},
      }
      selections.set(binding, selection)
    }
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
    const view=tool==='dfm'?tool:tool==='review'||tool==='manufacture'||tool==='mechanical'||tool==='orders'?tool:'design'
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
    inject:()=>({mounted:ctx.sidebarRight.mounted,activate:activateTool,reservation:railReservation,nativeEmbedding}),
  },ToolRail)), 'engineering tool rail')
  for (const [index, view] of views.entries()) {
    // The DFM destination exists only where a native window can be embedded;
    // on every other host neither the tab type nor its rail button is registered.
    if (view === 'dfm' && !nativeEmbedding) continue
    const {id, kind, title} = pages[view]
    ctx.effect(() => ctx.sidebarRightTabs.register({
      id, kind, keepMounted: true, title: () => t(pages[view].title),
      guide: [{id:'open', order:15+index, title:() => t(pages[view].title), icon:({size}: {size?:number}) => <GuideIcon view={view} size={size}/>}],
    }), 'engineering tab: ' + view)
    // The chip title is captured at open time by the registry. Register a live
    // title seat so a language switch relabels tabs that were already open.
    ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
      name:'sidebar.right.pane.tab.title', key:id, inject:() => ({view}),
    }, EngineeringTabTitle)), 'engineering tab title: ' + view)
    // The structural panel and the order list are pages of their own: neither
    // reads a KiCad project, so neither is wrapped in the project workbench.
    // The DFM page is the embedded native HQDFM window and resolves its own board.
    const body = view==='dfm'?Dfm:view==='mechanical'?MechanicalBody:view==='orders'?Orders:view==='mechOrder'?MechOrderBody:WorkbenchBody
    ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
      name:'sidebar.right.pane.tab', key:id,
      inject:() => view==='dfm'?{selectionFor}
        :view==='mechanical'?{workspaceFiles:ctx.remote?.workspaceFiles,openOrder:(session:string,mode:MechOrderCategory,model:{path:string;name:string})=>open3dCncOrderTab(session,mode,[model])}
        :view==='mechOrder'?{workspaceFiles:ctx.remote?.workspaceFiles,recordDraft}
        :view==='orders'?{reorder,subscribeDrafts,getDrafts:(session:string)=>drafts.get(ctx.sessions.binding(session))}:{open,view,selectionFor,recordDraft,open3dCncOrderTab,workspaceFiles:ctx.remote?.workspaceFiles},
    }, body)), 'engineering page: ' + view)
  }
  // Every `DFM 检查` click on a `.kicad_pcb` document and every successful
  // headless `hardware_dfm_check` navigates this one tab to the newly exported
  // Gerber dataset. Without `multiple` the tab address is stable per Session,
  // so `tabDomain.navigate` updates params and bumps revision in place; the
  // body then adopts the new dataset, releases the previous one and calls
  // `bridge.openGerber` on the same HQDFM HWND. `keepMounted` keeps switching
  // tabs from stopping/restarting HQDFM (which costs 15s+ and can hit the
  // host's `ready` timeout).
  if (nativeEmbedding) {
    ctx.effect(() => ctx.sidebarRightTabs.register({
      id: DFM_CHECK_TAB_KIND,
      kind: DFM_CHECK_TAB_KIND,
      keepMounted: true,
      title: () => t('dfm.checkTabTitle'),
    }), 'engineering tab: dfm-check')
    ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
      name: 'sidebar.right.pane.tab.title',
      key: DFM_CHECK_TAB_KIND,
      inject: () => ({}),
    }, DfmCheckTitle)), 'engineering tab title: dfm-check')
    ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
      name: 'sidebar.right.pane.tab',
      key: DFM_CHECK_TAB_KIND,
      inject: () => ({ selectionFor }),
    }, DfmCheckBody)), 'engineering page: dfm-check')
    // A successful headless `hardware_dfm_check` hands back the original board /
    // Gerber artifact. Open it in the same single DFM check tab shared with the
    // document-header button, so repeated checks from either entry point never
    // pile up tabs competing for the one native HQDFM HWND.
    const openTabsOf = ctx.sidebarRight.openTabs?.getSnapshot.bind(ctx.sidebarRight.openTabs)
    const tabsOf = (): readonly { sessionId: string; tabId: string; kind: string }[] => openTabsOf?.() ?? []
    const openDfmCheck = (sessionId: string, check: { inputPath: string; source: string; requestId: string; issuedAt: number; dataset?: { datasetId: string; directory: string } }) => {
      if (ctx.sidebarRight.mounted.getSnapshot() !== sessionId) return
      const inventory = tabsOf()
      const replaceTab = findDfmCheckTabId(inventory, sessionId)
      for (const extra of extraDfmCheckTabIds(inventory, sessionId)) ctx.sidebarRight.close?.(extra)
      ctx.sidebarRight.openTab(DFM_CHECK_TAB_KIND, {
        params: {
          path: check.inputPath,
          source: check.source,
          fromAgent: true,
          navigationRevision: check.requestId,
          ...(check.dataset === undefined ? {} : { datasetId: check.dataset.datasetId, gerberDirectory: check.dataset.directory }),
        },
        revealIfOpened: true,
        ...(replaceTab === undefined ? {} : { replaceTab }),
      })
    }
    ctx.effect(() => ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
      name: 'conversation.session.header.actions',
      id: 'engineering-workbench-dfm-check-navigation',
      order: 61,
      inject: () => ({ onDfmCheck: openDfmCheck }),
    }, (p: DfmCheckNavProps) => <ConversationDfmCheckNavigation key={p.sessionId} {...p} />)), 'engineering dfm-check navigation')
  }
  // The Windows caption is a desktop-shell surface: in a browser the installer
  // would watch for a menubar that can never appear. The shell fact says which
  // one we are, and publishing it lets later rows read `ctx.host`.
  if (host?.shell !== 'web') {
    ctx.effect(() => installCaptionMenu(ctx.sidebarRight.mounted, (session, view) => {
      open(session, pages[view].kind)
    }, nativeEmbedding), 'engineering caption menu')
  }
  ctx.effect(()=>ctx.slots.inject('conversation.session.header.actions',()=>ctx.slots.register({
    name:'conversation.session.header.actions',id:'engineering-workbench-launch',order:60,inject:()=>({open}),
  },(p:HeaderProps)=><ConversationNavigation key={p.sessionId} {...p}/>)), 'engineering workbench launcher')
  /**
   * `.kicad_sch` / `.kicad_pcb` 的文档预览。
   *
   * 文件浏览器的每一次点击都落在一个 `text` tab 上，能改的只有"这个后缀由谁画"，
   * 而这两个后缀要的是一个工程，不是一个文件——所以由本包注册，hardware-ui 让出。
   * 嵌套注入是为了让没有文档预览服务的宿主只少这两种预览，不丢整个工作台。
   */
  const installDocuments=(scope:Client)=>{
    // The project child-sheet probe crosses the same RC.2 boundary as model reads.
    const wire = scope.remote?.workspaceFiles
    const probe: ProbeRemote | undefined = wire === undefined ? undefined : {
      readBytes: (sessionId, path, options, signal) => {
        const session = scope.sessions.binding(sessionId)?.session
        const host = session?.projections.faceOf('workingDirectoryHost').getSnapshot() as { id?: string } | null | undefined
        return workspaceModelsFor(wire, { sessionId, cwd: session?.executionWorkingDirectory(), hostId: host?.id }).readBytes(sessionId, path, options, signal)
      },
    }
    installProjectDocumentViews(scope as unknown as ProjectDocumentContext, probe)
    // 文档头部的画布浅色/深色切换，紧挨「用 KiCad 打开」；只在 KiCad 文档上显示。
    ctx.effect(()=>ctx.slots.inject(DOCUMENT_ACTION_SLOT,()=>ctx.slots.register({
      name:DOCUMENT_ACTION_SLOT,id:'ecad-canvas-theme',order:80,
      inject:()=>({}),
    },EcadThemeAction)),'engineering ecad canvas theme action')
  }
  if(ctx.inject!==undefined)ctx.inject(['documentPreviews'],installDocuments)
  else installDocuments(ctx)
}
