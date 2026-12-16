import { createPortal } from 'react-dom'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Manufacture, manufacturingTabs, type ManufacturingTab } from './Manufacture'
import { basename, filesOf, matches, partsOf, type Part } from './files'
import { loadArtifactSource, messageOf, openArtifact } from '../../dsh-hardware-ui/src/client/transport'
import type { HardwareProjectInfo } from '../../dsh-hardware-ui/src/client/model'
import { loadProjectContext, locateProject, projectContextWarnings, selectProject } from './context/transport'
import type { ProjectContextView } from './context/contract'
import { basenameOf } from './context/paths'
import { ProjectField } from './ProjectSwitcher'
import { EcadWorkspace } from './ecad/EcadWorkspace'
import { useProjectModel } from './ecad/useProjectModel'
import { canonicalPath } from './ecad/paths'
import type { SchematicFocus, SchematicFocusRequest } from './ecad/review-focus'
import type { PcbFocus, PcbFocusRequest } from './ecad/pcb-review-focus'
import { validRequest } from './navigation.mjs'
import { styles } from './styles'
import { t, translateMessage, type CopyKey } from './i18n'
import { useLocale } from './use-locale'

import { pages, type View } from './pages'
import type { DesignTool } from './ToolRail'
type Kind = 'pcb'|'schematic'
const MANUFACTURING_TAB_KEY: Record<ManufacturingTab, CopyKey> = {
  BOM: 'common.bom', Gerber: 'common.gerber', '坐标文件': 'common.placementFile',
}
const drawingNames = {pcb:'common.pcb', schematic:'workbench.schematic'} as const
export interface Nav {view:View; path?:string;project?:string;reference?:string;requestId?:string;designTool?:DesignTool;schematicFocus?:SchematicFocus;pcbFocus?:PcbFocus}
export interface Face {
  open:(session:string,kind:string,params?:Record<string,unknown>)=>void
  draft:(session:string,text:string)=>void
  sendReview?:(session:string,schematicPath:string)=>Promise<void>
  sendPcbReview?:(session:string,boardPath:string,projectPath:string)=>Promise<void>
}
export interface Selection { project?:string; board?:string; sheet?:string; reference?:string; kind?:Kind; reviewSwitchRequest?:string }
interface Props extends Face {
  view:View
  selectionFor:(session:string)=>Selection
  sessionId:string
  useSessions:(read:(s:{byId:Record<string,{cwd?:string}>})=>string|undefined)=>string|undefined
  useTabInfo:()=>{tab:{navigation:{params?:Nav;revision?:number}}}
}

export function Workbench(props:Props) {
  const cwd=props.useSessions(s=>s.byId[props.sessionId]?.cwd)
  const nav=props.useTabInfo().tab.navigation
  return <Workspace key={props.sessionId+(cwd??'')} cwd={cwd??''} session={props.sessionId} view={props.view} selection={props.selectionFor(props.sessionId)} nav={nav.params}
    open={props.open} draft={props.draft} sendReview={props.sendReview} sendPcbReview={props.sendPcbReview}/>
}

interface WorkspaceProps extends Face {cwd:string;session:string;view:View;selection:Selection;nav?:Nav}
export function Workspace({cwd,session,view,selection,nav,open,draft,sendReview,sendPcbReview}:WorkspaceProps) {
  useLocale()
  const [context,setContext]=useState<ProjectContextView>()
  const [reload,setReload]=useState(0)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [request,setRequest]=useState<Nav>()
  const [lastNav,setLastNav]=useState('')
  const [reviewActions,setReviewActions]=useState<HTMLDivElement|null>(null)
  const [submission,setSubmission]=useState<{status:'sending';kind:Kind}|{status:'sent'}|{status:'failed';error:string}>()
  /**
   * Initial load, session restoration and Refresh are the same call.
   *
   * The panel asks; the Host answers from the session log and the workspace
   * default. Nothing here decides which project is current, so a restart, a
   * session switch and a workspace switch cannot disagree (§4).
   */
  useEffect(()=>{
    let live=true
    setError('')
    loadProjectContext(session,cwd).then(next=>{if(live)setContext(next)})
      .catch(e=>{if(live){setContext(undefined);setError(messageOf(e))}})
    return ()=>{live=false}
  },[cwd,session,reload])
  const projects=context?.projects??[]
  // Only a ready context names a project. `missing`/`moved` keep the remembered
  // path and are never replaced by another project, not even a same-named one.
  const active=context?.status==='ready'?(context.project ?? projects.find(p=>p.path===context.projectPath)):undefined
  const reviewRoot=(active?.rootSheet ?? active?.schematic)?.path
  const remembered=context?.rememberedPath??''
  const lost=context?.status==='missing'||context?.status==='moved'
  const warnings=projectContextWarnings(context)
  const navigation=nav?.view===view && nav.requestId && nav.requestId!==lastNav && validRequest(nav) ? nav : undefined
  const focus=navigation?.schematicFocus ?? navigation?.pcbFocus
  const reviewPath=focus ? navigation?.project : undefined
  const reviewFile=focus ? navigation?.path : undefined
  const autoSwitchId=focus?.switchProject ? navigation?.requestId : undefined
  const reviewProject=reviewPath && reviewFile && (!active || canonicalPath(active.path)!==canonicalPath(reviewPath))
    ? projects.find(project=>canonicalPath(project.path)===canonicalPath(reviewPath)
      && (navigation?.pcbFocus ? filesOf(project).boards : filesOf(project).sheets).some(file=>canonicalPath(file.path)===canonicalPath(reviewFile)))
    : undefined
  /**
   * Change the project through the Host, then reset what belonged to the old one.
   *
   * The order matters: the new context arrives before this panel drops the old
   * board, sheet and reference, and a failed write leaves the previous project
   * in place (§4.1, §4.2).
   */
  const change=useCallback(async(ask:()=>Promise<ProjectContextView>)=>{
    setBusy(true);setError('')
    try{
      const next=await ask()
      Object.assign(selection,{project:next.projectPath,board:undefined,sheet:undefined,reference:undefined,kind:undefined})
      // A pending rail tool (3D, schematic) survives the pick that satisfied it;
      // anything else targeted the previous project and must not be replayed.
      if(active || !request?.designTool)setRequest(undefined)
      setContext(next)
    }catch(e){setError(messageOf(e))}
    finally{setBusy(false)}
  },[selection,active,request])
  useEffect(()=>{
    if(busy || !autoSwitchId || !reviewProject || selection.reviewSwitchRequest===autoSwitchId)return
    // Consume the card click once for this session, even if the tab remounts.
    selection.reviewSwitchRequest=autoSwitchId
    void change(()=>selectProject(session,reviewProject.path,cwd))
  },[autoSwitchId,busy,change,cwd,reviewProject,selection,session])
  // A restored or switched binding still owns the transient cache: a board path
  // from the previous project must not travel with the new one (§4.2).
  useEffect(()=>{
    if(!active || selection.project===active.path)return
    Object.assign(selection,{project:active.path,board:undefined,sheet:undefined,reference:undefined,kind:undefined})
  },[active?.path,selection])
  useEffect(()=>{
    if(!active || !navigation?.requestId || busy || reviewProject)return
    // Only the latest tab request can resume after the Host confirms the project.
    if(navigation.project && !(focus
      ? canonicalPath(active.path)===canonicalPath(navigation.project) : matches(active.path,navigation.project))){
      if(!focus)setLastNav(navigation.requestId)
      setError(t('workbench.thatRequestBelongsToAnotherProject'));return
    }
    if(autoSwitchId)selection.reviewSwitchRequest=autoSwitchId
    setLastNav(navigation.requestId)
    if(navigation.path){
      const {boards,sheets}=filesOf(active)
      const candidates=[...boards,...sheets].filter(f=>focus
        ? canonicalPath(f.path)===canonicalPath(navigation.path!) : matches(f.path,navigation.path!))
      if(candidates.length!==1){
        setError(t(candidates.length?'common.multipleProjectsMatchSpecifyThe':'common.theSpecifiedFileOrProject'));return
      }
    }
    setError('');setRequest(navigation)
  },[active,autoSwitchId,busy,focus,navigation,reviewProject,selection])
  const switchingReview=autoSwitchId && (busy || selection.reviewSwitchRequest!==autoSwitchId)
  const status=context?.status
  const notice=active===undefined?bodyText(status,!!context,error,remembered):undefined
  const canSubmit = !busy && !reviewProject && submission?.status !== 'sending'
  async function startReview(kind:Kind, send: () => Promise<void>) {
    if (!canSubmit) return
    setSubmission({status:'sending',kind})
    try {
      await send()
      setSubmission({status:'sent'})
    } catch (error) {
      setSubmission({status:'failed', error:translateMessage(messageOf(error))})
    }
  }
  return <section className="ew" aria-label={t(pages[view].title)} data-view={view} data-state={status??''}><style>{styles}</style><header className="ew-head">
    {lost ? <span data-state={status} title={remembered}>{basenameOf(remembered)||t('workbench.currentProject')}</span>
      : <ProjectField projects={projects} current={active ? `${active.name} · ${active.path}` : t('workbench.filterProjects')} busy={busy}
        onPick={path=>{void change(()=>selectProject(session,path,cwd))}}
        onRefresh={()=>setReload(n=>n+1)}/>}
    {lost && <button disabled={busy} onClick={()=>{void change(()=>locateProject(session,cwd))}}>{t('workbench.locateProject')}</button>}
    {lost && <button onClick={()=>setReload(n=>n+1)}>{t('orders.refresh')}</button>}
    {view==='review' && (sendReview || sendPcbReview) && <div className="ew-review-actions" ref={setReviewActions}>
      {sendReview && <button type="button" className="ew-review-launch" disabled={!canSubmit || !reviewRoot}
        title={reviewRoot ?? t('workbench.reviewNeedsSchematic')}
        onClick={()=>{if(reviewRoot)void startReview('schematic',()=>sendReview(session,reviewRoot))}}>
        {t(submission?.status==='sending' && submission.kind==='schematic'?'workbench.sendingReviewRequest':'workbench.startSchematicReview')}
      </button>}
      {!active && sendPcbReview && <button type="button" className="ew-review-launch" disabled>{t('workbench.startPcbReview')}</button>}
    </div>}
  </header>
    {submission?.status==='sent' && <p className="ew-review-feedback" role="status">{t('workbench.reviewRequestSent')}</p>}
    {submission?.status==='failed' && <p className="ew-review-feedback" role="alert">{t('workbench.reviewRequestFailed',{error:submission.error})}</p>}
    {reviewProject && <div className="ew-review-switch">
      {switchingReview ? <p role="status">{t('workbench.switchingProjectAndLocating',{project:reviewProject.name})}</p> : <>
        <p role="status">{t('workbench.reviewTargetInAnotherProject')}</p>
        <button type="button" title={reviewProject.path} disabled={busy}
          onClick={()=>{void change(()=>selectProject(session,reviewProject.path,cwd))}}>
          {t('workbench.switchProjectAndLocate',{project:reviewProject.name})}
        </button>
      </>}
    </div>}
    {error && <p role="alert">{error}</p>}
    {warnings.map(warning=><p role="status" key={warning}>{warning}</p>)}
    {active ? <Project view={view} selection={selection} key={active.path} project={active} cwd={context?.cwd||cwd} session={session} request={request} open={open} draft={draft}
      reviewActions={reviewActions} sendingPcb={submission?.status==='sending' && submission.kind==='pcb'}
      launchPcbReview={sendPcbReview && (path=>{void startReview('pcb',()=>sendPcbReview(session,path,active.path))})} canSubmit={canSubmit}/> :
      notice!==undefined && <p role="status">{notice}</p>}
  </section>
}

/**
 * What the panel says when no project is active.
 *
 * Each status names its own cause; only `unavailable` blames the environment,
 * and only `missing`/`moved` mention the path that was kept. `undefined` means
 * the failure is already on screen as an alert.
 */
function bodyText(status:ProjectContextView['status']|undefined,loaded:boolean,error:string,remembered:string){
  if(!loaded) return error === '' ? t('workbench.lookingForKicadProjects') : undefined
  switch(status){
    case 'missing': return t('workbench.theProjectIsNoLongerInThisWorkspace')
    case 'moved': return t('workbench.theProjectHasMovedOrBeenRenamed')
    case 'ambiguous': return t('workbench.selectAProjectToView')
    case 'unavailable': return t('workbench.theProjectListCouldNotBeRead')
    case 'none': return t('workbench.noKicadProjectIsAvailable')
    default: return remembered === '' ? t('workbench.selectAProjectToView') : t('workbench.theProjectIsNoLongerInThisWorkspace')
  }
}

function Project({project,cwd,session,view,selection,request,open,draft,reviewActions,sendingPcb,launchPcbReview,canSubmit}:Omit<WorkspaceProps,'nav'>&{
  project:HardwareProjectInfo;request?:Nav;reviewActions:HTMLDivElement|null;sendingPcb:boolean;launchPcbReview?:(path:string)=>void;canSubmit:boolean
}) {
  useLocale()
  const {boards,sheets}=filesOf(project)
  const seed = selection.project === project.path ? selection : {}
  const preferSchematic = (view === 'design' && sheets.length > 0) || boards.length === 0
  const [kind,setKind]=useState<Kind>(seed.kind ?? (preferSchematic ? 'schematic' : 'pcb'))
  const [awaiting3d,setAwaiting3d]=useState(false)
  const [manufacturingTab,setManufacturingTab]=useState<ManufacturingTab>('BOM')
  const [boardPath,setBoard]=useState(boards.find(f=>f.path===seed.board)?.path || project.defaultBoard || (boards.length===1?boards[0]!.path:''))
  const [sheetPath,setSheet]=useState(sheets.find(f=>f.path===seed.sheet)?.path || project.rootSheet?.path || project.schematic?.path || sheets[0]?.path || '')
  const [reference,setReference]=useState(seed.reference??'')
  const [parsedBoard,setParsedBoard]=useState<{key:string;parts:Part[]}>()
  const [message,setMessage]=useState('')
  const [reviewFocus,setReviewFocus]=useState<SchematicFocusRequest>()
  const [pcbFocus,setPcbFocus]=useState<PcbFocusRequest>()
  const [visited,setVisited]=useState<Partial<Record<Kind,boolean>>>({})
  const [closed,setClosed]=useState({pcb:false, schematic:false})
  const [records,setRecords]=useState<string[]>([])
  const seen=useRef('')
  const board=boards.find(f=>f.path===boardPath)
  const sheet=sheets.find(f=>f.path===sheetPath)
  const boardKey=boardPath+'@'+(board?.revision??'')
  const parts=parsedBoard?.key===boardKey?parsedBoard.parts:[]
  const rememberParts=useCallback((parts:Part[])=>setParsedBoard({key:boardKey,parts}),[boardKey])
  // 整个工程读一次模型，双 pane 共用一份（同一份工程解析两遍没有意义）。
  // 位号表也从这里出，替代原来每个 Drawing 各自 parse 一遍的做法。
  const ecad=useProjectModel(project,session,cwd)
  const ecadModel=ecad.model
  useEffect(()=>{
    if(!ecadModel) return
    const board=ecadModel.pcbs.get(boardPath) ?? [...ecadModel.pcbs.values()][0]
    rememberParts(board ? partsOf(board.footprints ?? []) : [])
  },[ecadModel,boardPath,rememberParts])
  useEffect(()=>{
    if(!request?.requestId || seen.current===request.requestId)return
    seen.current=request.requestId
    const next = {project:project.path,board:boardPath,sheet:sheetPath,reference,kind}
    setAwaiting3d(false)
    if(request.path){
      const targets=[...boards,...sheets].filter(f=>request.schematicFocus || request.pcbFocus
        ? canonicalPath(f.path)===canonicalPath(request.path!) : matches(f.path,request.path!))
      if(targets.length!==1){setMessage(t('workbench.theFilePathIsAmbiguous'));return}
      const target=targets[0]!
      const targetKind = boards.includes(target) ? 'pcb' : 'schematic'
      setClosed(prev=>({...prev,[targetKind]:false}))
      if(boards.includes(target)){
        if(target.path!==boardPath){setReference('');next.reference=''}
        setBoard(target.path);setKind('pcb')
        next.board=target.path;next.kind='pcb'
      }
      else{setSheet(target.path);setKind('schematic');next.sheet=target.path;next.kind='schematic'}
    }
    setMessage('')
    if(view==='design' && request.designTool) {
      const tool=request.designTool
      const drawing=tool==='3d'?'pcb':tool
      next.kind=drawing
      setKind(drawing)
      setClosed(prev=>({...prev,[drawing]:false}))
      if(tool==='3d' && boards.some(b=>b.path===next.board)){
        open(session,'hardware-engineering',{destination:'3d',path:next.board,projectPath:project.path})
      } else if(tool==='3d' && boards.length){
        setAwaiting3d(true)
        setMessage(t('workbench.selectTheBoardFileTo'))
      } else if(!(drawing==='pcb'?boards:sheets).length){
        setMessage(t(drawing==='pcb'?'common.thisProjectHasNoBoard':'common.thisProjectHasNoSchematic'))
      }
    }
    if(request.reference){next.reference=request.reference.trim().toUpperCase();setReference(next.reference)}
    Object.assign(selection,next)
  },[request,boards,sheets])
  useEffect(() => {
    const focus = request?.schematicFocus ?? request?.pcbFocus
    const file = request?.pcbFocus ? board : sheet
    const requestId = request?.requestId
    if (!focus || !requestId || !file || !request.path || canonicalPath(file.path) !== canonicalPath(request.path)) return
    const controller = new AbortController()
    void loadArtifactSource(file.path, { session, cwd, expectedRevision: focus.revision, signal: controller.signal }).then(source => {
      if (controller.signal.aborted) return
      if (source.revision !== focus.revision) {
        const revisionMessage = 'points' in focus ? 'workbench.pcbRevisionUnavailable' : 'workbench.reviewRevisionUnavailable'
        setMessage(t(revisionMessage))
        return
      }
      if ('points' in focus) setPcbFocus({ ...focus, requestId })
      else setReviewFocus({ ...focus, requestId })
    }, error => {
      if (!controller.signal.aborted) setMessage(translateMessage(messageOf(error)))
    })
    return () => controller.abort()
  }, [board, cwd, request, session, sheet])
  const showPcb=!!board && !closed.pcb && (view!=='design'||kind==='pcb') && (view!=='manufacture'||manufacturingTab==='BOM')
  const showSch=!!sheet && !closed.schematic && (view==='review'||(view==='design'&&kind==='schematic'))
  const hasPreview=showPcb||showSch
  useEffect(()=>{setVisited(prev=>({...prev,pcb:prev.pcb||showPcb,schematic:prev.schematic||showSch}))},[showPcb,showSch])
  const selected=parts.find(p=>p.ref.toUpperCase()===reference.toUpperCase())
  const reviewingSchematicTarget = kind === 'schematic' && request?.schematicFocus
    && reference === request.reference?.trim().toUpperCase()
  const inspectPath=(kind==='pcb'?board:sheet)?.path
  const ask=()=>{
    try{draft(session,t('workbench.answerWithTheCurrentProject')+project.name+'\n'+t('workbench.file')+(view==='manufacture'?sheetPath:inspectPath||project.path)+(reference?'\n'+t('workbench.ref')+reference:'')+'\n');setMessage(t('workbench.addedToTheConversationDraft'))}
    catch(e){setMessage(translateMessage(messageOf(e)))}
  }
  function nativeOpen(){
    if(inspectPath)openArtifact({application:'kicad',artifactPath:inspectPath,projectPath:project.path,kind,session}).catch(e=>setMessage(translateMessage(messageOf(e))))
  }
  function remember(updates:Partial<Selection>) {
    Object.assign(selection,{project:project.path,board:boardPath,sheet:sheetPath,kind,reference},updates)
  }
  function chooseReference(value:string) { setReference(value); remember({reference:value}) }
  function chooseKind(value:Kind) {
    setAwaiting3d(false);setMessage('')
    setKind(value); remember({kind:value})
    setClosed(prev=>({...prev,[value]:false}))
  }
  const selectFile=(type:Kind,path:string)=>{
    setClosed(prev=>({...prev,[type]:false}))
    if(type==='pcb'){setBoard(path);setReference('')}else setSheet(path)
    setKind(type);setMessage('');remember(type==='pcb'?{board:path,reference:'',kind:type}:{sheet:path,kind:type})
    if(type==='pcb' && awaiting3d){
      setAwaiting3d(false)
      open(session,'hardware-engineering',{destination:'3d',path,projectPath:project.path})
    }
  }
  const order=()=>{
    if(!board){setMessage(t('workbench.selectABoardFileTo'));return}
    open(session,'hardware-engineering',{destination:'order',path:board.path,projectPath:project.path,schematicPath:project.rootSheet?.path||project.schematic?.path})
  }
  const recordKey=[boardPath,board?.revision,sheetPath,sheet?.revision,reference.trim().toUpperCase()].join(' · ')
  return <>
    {view==='review' && reviewActions && launchPcbReview && createPortal(
      <button type="button" className="ew-review-launch ew-pcb-review-launch"
        disabled={!board || !canSubmit} title={board?.path ?? t('common.thisProjectHasNoBoard')}
        onClick={()=>{if(board)launchPcbReview(board.path)}}>
        {t(sendingPcb?'workbench.sendingReviewRequest':'workbench.startPcbReview')}
      </button>, reviewActions)}
    {view==='design' && <div className="ew-tools">
      <button aria-pressed={kind==='schematic'} onClick={()=>chooseKind('schematic')}>{t('workbench.schematic')}</button>
      <button aria-pressed={kind==='pcb'} onClick={()=>chooseKind('pcb')}>PCB</button>
      <button disabled={!board} onClick={()=>open(session,'hardware-engineering',{destination:'3d',path:boardPath,projectPath:project.path})}>{t('rail.board3d')} ↗</button>
      <button disabled={!inspectPath} onClick={nativeOpen}>{t('workbench.openInKicad')} ↗</button></div>}
    {view==='manufacture' && <nav className="ew-tools" aria-label={t('workbench.manufacturingFiles')}>{manufacturingTabs.map(tab=>
      <button key={tab} aria-pressed={tab===manufacturingTab} onClick={()=>setManufacturingTab(tab)}>{t(MANUFACTURING_TAB_KEY[tab])}</button>)}</nav>}
    <div className="ew-files">{(['schematic','pcb'] as Kind[]).filter(type=>(view!=='design'||kind===type) && (view!=='manufacture'||manufacturingTab==='BOM'||type==='pcb')).map(type=>{
      const files=type==='pcb'?boards:sheets
      const file=type==='pcb'?board:sheet
      const action=t(closed[type]?'common.open':'bom.close')
      return <div className="ew-file-control" key={type}><label>{t(type==='pcb'?'common.boardFile':'workbench.schematic')} <select value={file?.path||''} onChange={e=>selectFile(type,e.target.value)}>
        <option value="" disabled>{t('workbench.selectAFile')}</option>{files.map(f=><option key={f.path} value={f.path}>{basename(f.path)}</option>)}</select></label>
        {file && (view!=='manufacture'||(type==='pcb' && manufacturingTab==='BOM')) && <button type="button" className="ew-preview-toggle"
          aria-label={action+t(drawingNames[type])+t('workbench.preview')} title={action+t(drawingNames[type])+t('workbench.preview')}
          onClick={()=>setClosed(prev=>({...prev,[type]:!prev[type]}))}>{action}{t('workbench.preview')}</button>}
      </div>
    })}</div>
    {message&&<p role="status">{message}</p>}
    <div className="ew-content" data-preview={hasPreview}><div className="ew-main" data-manufacture={view==='manufacture'} hidden={!hasPreview&&view!=='manufacture'}>
    <div className="ew-drawings" hidden={!hasPreview} data-review={showPcb&&showSch}>
      {(['schematic','pcb'] as Kind[]).map(type=>{
        const visible=type==='pcb'?showPcb:showSch
        const file=type==='pcb'?board:sheet
        if (!file || closed[type] || (!visible && !visited[type])) return null
        return <section className="ew-pane" hidden={!visible} key={type}>
          {view==='review'&&<small>{t(type==='pcb'?'common.pcb':'workbench.schematic')}</small>}
          <EcadWorkspace key={file.path} model={ecadModel} loading={ecad.loading} error={ecad.error} kind={type} path={file.path}
            {...(type==='schematic' && visible && reviewFocus && reviewFocus.requestId===request?.requestId && request.path
              && canonicalPath(file.path)===canonicalPath(request.path) ? { reviewFocus } : {})}
            {...(type==='pcb' && visible && pcbFocus && pcbFocus.requestId===request?.requestId && request.path
              && canonicalPath(file.path)===canonicalPath(request.path) ? { pcbFocus } : {})}/>
        </section>
      })}</div>
    {view==='manufacture' && <Manufacture key={JSON.stringify([sheet?.path,sheet?.revision,boardKey])} tab={manufacturingTab}
      path={sheet?.path || ''} board={board?.path || ''} boardKey={boardKey} cwd={cwd} session={session} reference={reference} location={selected?.location} select={chooseReference} ask={ask} order={order}/>}
    </div>
    {view!=='manufacture' && <section className="ew-inspect"><header><strong>{t(view==='review'?'common.reviewNotes':'common.objectProperties')}</strong>
      <input list={'ew-refs-'+view+'-'+session} aria-label={t('bom.ref')} placeholder={t('workbench.enterAReferenceEG')} value={reference} onChange={e=>chooseReference(e.target.value)}/>
      <datalist id={'ew-refs-'+view+'-'+session}>{parts.map((p,i)=><option key={i} value={p.ref}/>)}</datalist>
      <button onClick={ask}>{t('mfg.askAssistant')}</button></header>
      {selected && <div className="ew-details"><b>{selected.ref}</b> {selected.value} · {selected.footprint}
        {selected.location&&<p>{selected.location}</p>}
        <details><summary>{t('workbench.padsAndNets')}{selected.pins.length}）</summary>{selected.pins.map((p,i)=><span key={i}>{p.number}　{p.net}</span>)}</details></div>}
      {reference&&!selected&&!reviewingSchematicTarget&&<small>{t('workbench.thisReferenceWasNotFound')}</small>}
      {view==='review' && <label><input type="checkbox" disabled={!board||!sheet||!reference} checked={records.includes(recordKey)} onChange={e=>setRecords(prev=>e.target.checked?[...prev,recordKey]:prev.filter(k=>k!==recordKey))}/> {t('workbench.currentFilePair')}{reference || t('workbench.selectedReference')} {t('workbench.reviewed')}</label>}
    </section>}</div></>
}
