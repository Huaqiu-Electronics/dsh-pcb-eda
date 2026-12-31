import { useCallback, useEffect, useRef, useState } from 'react'
import { Manufacture, manufacturingTabs, type ManufacturingTab } from './Manufacture'
import type { WorkspaceModels } from './Mechanical'
import { basename, filesOf, matches, partsOf, type Part } from './files'
import { messageOf, openArtifact } from '../../dsh-hardware-ui/src/client/transport'
import type { HardwareProjectInfo } from '../../dsh-hardware-ui/src/client/model'
import { browseProject, loadProjectContext, projectContextWarnings, selectProject } from './context/transport'
import type { ProjectContextView } from './context/contract'
import { ProjectField } from './ProjectSwitcher'
import type { SchematicFocus } from './ecad/review-focus'
import type { PcbFocus } from './ecad/pcb-review-focus'
import { EcadWorkspace } from './ecad/EcadWorkspace'
import { focusComponent, useReviewProbe, type CanvasControl } from './ecad/useReviewProbe'
import { useProjectModel } from './ecad/useProjectModel'
import { validRequest } from './navigation.mjs'
import { styles } from './styles'
import { t, translateMessage, type CopyKey } from './i18n'
import { useLocale } from './use-locale'

import { pages, type View } from './pages'
import type { DesignTool } from './ToolRail'
type Kind = 'pcb'|'schematic'
const MANUFACTURING_TAB_KEY: Record<ManufacturingTab, CopyKey> = {
  order:'studio.place', BOM: 'common.bom', Gerber: 'common.gerber', '坐标文件': 'common.placementFile',
}
const drawingNames = {pcb:'common.pcb', schematic:'workbench.schematic'} as const
export interface Nav {fabTab?:ManufacturingTab;schematicFocus?:SchematicFocus;pcbFocus?:PcbFocus;view:View; path?:string;project?:string;reference?:string;requestId?:string;designTool?:DesignTool}
export interface Face {
  recordDraft?:(session:string,category:'pcb'|'pcba',title:string,id?:string)=>void
  open3dCncOrderTab?:(session:string,mode:'3d-print'|'cnc',models:{path:string;name:string}[],preset:string)=>void
  open:(session:string,kind:string,params?:Record<string,unknown>)=>void
}
export interface Selection { observe?:(listener:(ref:string)=>void)=>()=>void; publish?:(ref:string)=>void; project?:string; board?:string; sheet?:string; reference?:string; kind?:Kind }
interface Props extends Face {
  useSession?:(read:(state:{nodes?:unknown[]})=>unknown[]|undefined)=>unknown[]|undefined
  view:View
  selectionFor:(session:string)=>Selection
  sessionId:string
  files?:WorkspaceModels
  useSessions:(read:(s:{byId:Record<string,{cwd?:string}>})=>string|undefined)=>string|undefined
  useTabInfo:()=>{tab:{navigation:{params?:Nav;revision?:number}}}
}

export function Workbench(props:Props) {
  const cwd=props.useSessions(s=>s.byId[props.sessionId]?.cwd)
  const nav=props.useTabInfo().tab.navigation
  return <Workspace key={props.sessionId+(cwd??'')} cwd={cwd??''} session={props.sessionId} view={props.view} selection={props.selectionFor(props.sessionId)} nav={nav.params}
    open={props.open} files={props.files} recordDraft={props.recordDraft} open3dCncOrderTab={props.open3dCncOrderTab}/>
}

interface WorkspaceProps extends Face {cwd:string;session:string;view:View;selection:Selection;nav?:Nav;files?:WorkspaceModels}
export function Workspace({cwd,session,view,selection,nav,open,files,recordDraft,open3dCncOrderTab}:WorkspaceProps) {
  useLocale()
  const [context,setContext]=useState<ProjectContextView>()
  const [reload,setReload]=useState(0)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [request,setRequest]=useState<Nav>()
  const lastNav=useRef('')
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
  // Only a ready context names a project. A remembered project that vanished
  // (`missing`/`moved`) is not a special case: the panel falls back to the
  // ordinary picker over the discovered projects, or reports that none exists.
  const active=context?.status==='ready'?(context.project ?? projects.find(p=>p.path===context.projectPath)):undefined
  const warnings=projectContextWarnings(context)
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
  // A restored or switched binding still owns the transient cache: a board path
  // from the previous project must not travel with the new one (§4.2).
  useEffect(()=>{
    if(!active || selection.project===active.path)return
    Object.assign(selection,{project:active.path,board:undefined,sheet:undefined,reference:undefined,kind:undefined})
  },[active?.path,selection])
  useEffect(()=>{
    if(!active || !nav || nav.view!==view || !validRequest(nav) || !nav.requestId || lastNav.current===nav.requestId)return
    // A request naming another project cannot switch it: only the selector does
    // that (§7). Until a project is ready the request stays pending, so a user
    // selection right after it still lands.
    if(nav.project && !matches(active.path,nav.project)){lastNav.current=nav.requestId;setError(t('workbench.thatRequestBelongsToAnotherProject'));return}
    lastNav.current=nav.requestId
    if(nav.path){
      const {boards,sheets}=filesOf(active)
      const candidates=[...boards,...sheets].filter(f=>matches(f.path,nav.path!))
      if(candidates.length!==1){
        setError(t(candidates.length?'common.multipleProjectsMatchSpecifyThe':'common.theSpecifiedFileOrProject'));return
      }
    }
    setError('');setRequest(nav)
  },[active,nav,view])
  const status=context?.status
  const notice=active===undefined?bodyText(status,!!context,error,projects.length>0):undefined
  return <section className="ew" aria-label={t(pages[view].title)} data-view={view} data-state={status??''}
    data-design-tool={view==='design' && !active ? nav?.designTool : undefined}><style>{styles}</style><header className="ew-head">
    <ProjectField projects={projects} current={active ? `${active.name} · ${active.path}` : t('workbench.filterProjects')} busy={busy}
      onPick={path=>{void change(()=>selectProject(session,path,cwd))}}
      onRefresh={()=>setReload(n=>n+1)}
      onBrowse={()=>{void change(()=>browseProject(session,cwd))}}/></header>
    {error && <p role="alert">{error}</p>}
    {warnings.map(warning=><p role="status" key={warning}>{warning}</p>)}
    {active ? <Project view={view} selection={selection} key={active.path+reload} project={active} cwd={context?.cwd||cwd} session={session} request={request} open={open} files={files} recordDraft={recordDraft} open3dCncOrderTab={open3dCncOrderTab}/> :
      notice!==undefined && <p role="status">{notice}</p>}
  </section>
}

/**
 * What the panel says when no project is active.
 *
 * A non-ready context (including a remembered project that went missing or
 * moved) falls back to the ordinary picker: available projects are offered for
 * selection, and a workspace with none says so. `undefined` means the failure
 * is already on screen as an alert.
 */
function bodyText(status:ProjectContextView['status']|undefined,loaded:boolean,error:string,hasProjects:boolean){
  if(!loaded) return error === '' ? t('workbench.lookingForKicadProjects') : undefined
  if(status==='unavailable') return t('workbench.theProjectListCouldNotBeRead')
  return hasProjects ? t('workbench.selectAProjectToView') : t('workbench.noKicadProjectIsAvailable')
}

function Project({project,cwd,session,view,selection,request,open,files,recordDraft,open3dCncOrderTab}:Omit<WorkspaceProps,'nav'>&{project:HardwareProjectInfo;request?:Nav}) {
  useLocale()
  const {boards,sheets}=filesOf(project)
  const seed = selection.project === project.path ? selection : {}
  const preferSchematic = (view === 'design' && sheets.length > 0) || boards.length === 0
  const [kind,setKind]=useState<Kind>(seed.kind ?? (preferSchematic ? 'schematic' : 'pcb'))
  const [awaiting3d,setAwaiting3d]=useState(false)
  const [manufacturingTab,setManufacturingTab]=useState<ManufacturingTab>('BOM')
  const [orderStatus,setOrderStatus]=useState<{text:string;tone:string}>({text:'',tone:'idle'})
  const updateOrderStatus=useCallback((text:string,tone='idle')=>setOrderStatus(previous=>previous.text===text && previous.tone===tone ? previous : {text,tone}),[])
  const [filterRef,setFilterRef]=useState('')
  const [stacked,setStacked]=useState(false)
  const [boardPath,setBoard]=useState(boards.find(f=>f.path===seed.board)?.path || project.defaultBoard || (boards.length===1?boards[0]!.path:''))
  const [sheetPath,setSheet]=useState(sheets.find(f=>f.path===seed.sheet)?.path || project.rootSheet?.path || project.schematic?.path || sheets[0]?.path || '')
  const [reference,setReference]=useState(seed.reference??'')
  const [parsedBoard,setParsedBoard]=useState<{key:string;parts:Part[]}>()
  const [message,setMessage]=useState('')
  const [visited,setVisited]=useState<Partial<Record<Kind,boolean>>>({})
  const [closed,setClosed]=useState({pcb:false, schematic:false})
  const [focus,setFocus]=useState<Nav>()
  const seen=useRef('')
  const board=boards.find(f=>f.path===boardPath)
  const sheet=sheets.find(f=>f.path===sheetPath)
  // Changing either review file must dispose both viewers, even without a probe.
  const reviewPairKey = view === 'review' ? JSON.stringify([sheetPath, boardPath]) : undefined
  const boardKey=boardPath+'@'+(board?.revision??'')
  const parts=parsedBoard?.key===boardKey?parsedBoard.parts:[]
  const rememberParts=useCallback((parts:Part[])=>setParsedBoard({key:boardKey,parts}),[boardKey])
  // 整个工程读一次模型，双 pane 共用一份（同一份工程解析两遍没有意义）。
  // 位号表也从这里出，替代原来每个 Drawing 各自 parse 一遍的做法。
  const ecad=useProjectModel(project,session,cwd)
  const ecadModel=ecad.model
  const { drawings, hierarchy, crossProbe, pending, controls, picked, synced } = useReviewProbe(ecadModel, view === 'review', sheetPath, boardPath,true)
  useEffect(()=>{
    if(picked!==undefined)chooseReference(picked)
  },[picked])
  useEffect(()=>{
    if(!reference || !controls)return
    const source=kind==='schematic'?controls.schematic:controls.pcb
    const target=kind==='schematic'?controls.pcb:controls.schematic
    if(source)focusComponent(source,reference)
    else focusComponent(target,reference)
  },[controls,reference,kind])
  useEffect(()=>{
    if(!selection.observe)return
    return selection.observe(ref=>setReference(ref))
  },[selection])
  useEffect(()=>{
    if(!ecadModel) return
    const board=ecadModel.pcbs.get(boardPath) ?? [...ecadModel.pcbs.values()][0]
    rememberParts(board ? partsOf(board.footprints ?? []) : [])
  },[view,ecadModel,boardPath,rememberParts])
  useEffect(()=>{
    if(!request?.requestId || seen.current===request.requestId)return
    seen.current=request.requestId
    const next = {project:project.path,board:boardPath,sheet:sheetPath,reference,kind}
    setFocus(view==='review' && (request.schematicFocus || request.pcbFocus) ? request : undefined)
    setAwaiting3d(false)
    if(request.path){
      const targets=[...boards,...sheets].filter(f=>matches(f.path,request.path!))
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
    if(view==='manufacture' && request.fabTab){
      setManufacturingTab(request.fabTab)
      if(request.fabTab==='BOM'){
        setFilterRef(request.reference??'')
        setClosed(previous=>({...previous,pcb:false}))
      }
    }
    if(request.reference){next.reference=request.reference.trim().toUpperCase();setReference(next.reference)}
    Object.assign(selection,next)
  },[request,boards,sheets])
  const showPcb=!!board && !closed.pcb && (view!=='design'||kind==='pcb') && (view!=='manufacture'||manufacturingTab==='BOM')
  const showSch=!!sheet && !closed.schematic && (view==='review'||(view==='design'&&kind==='schematic'))
  const hasPreview=showPcb||showSch
  useEffect(()=>{setVisited(prev=>({...prev,pcb:prev.pcb||showPcb,schematic:prev.schematic||showSch}))},[showPcb,showSch])
  const selected=parts.find(p=>p.ref.toUpperCase()===reference.toUpperCase())
  const inspectPath=(kind==='pcb'?board:sheet)?.path
  function nativeOpen(){
    if(inspectPath)openArtifact({application:'kicad',artifactPath:inspectPath,projectPath:project.path,kind,session}).catch(e=>setMessage(translateMessage(messageOf(e))))
  }
  function remember(updates:Partial<Selection>) {
    Object.assign(selection,{project:project.path,board:boardPath,sheet:sheetPath,kind,reference},updates)
  }
  function chooseReference(value:string) {
    setReference(value)
    remember({reference:value})
    selection.publish?.(value)
  }
  function chooseKind(value:Kind) {
    setAwaiting3d(false);setMessage('')
    setKind(value); remember({kind:value})
    setClosed(prev=>({...prev,[value]:false}))
  }
  const selectFile=(type:Kind,path:string)=>{
    setFocus(undefined)
    setClosed(prev=>({...prev,[type]:false}))
    if(type==='pcb'){setBoard(path);setReference('')}else setSheet(path)
    setKind(type);setMessage('');remember(type==='pcb'?{board:path,reference:'',kind:type}:{sheet:path,kind:type})
    if(type==='pcb' && awaiting3d){
      setAwaiting3d(false)
      open(session,'hardware-engineering',{destination:'3d',path,projectPath:project.path})
    }
  }
  function navigate(target:'review'|'manufacture',fabTab?:ManufacturingTab){
    remember({})
    open(session,pages[target].kind,{view:target,project:project.path,path:boardPath||undefined,
      reference:fabTab==='BOM'||target==='review'?reference||undefined:undefined,fabTab,requestId:crypto.randomUUID()})
  }
  const review=view==='review'
  return <>{view==='design' && <div className="ew-tools" data-design-tool={awaiting3d?'3d':kind}>
      <button aria-pressed={kind==='schematic'} onClick={()=>chooseKind('schematic')}>{t('workbench.schematic')}</button>
      <button aria-pressed={kind==='pcb'} onClick={()=>chooseKind('pcb')}>PCB</button>
      <button disabled={!board} onClick={()=>open(session,'hardware-engineering',{destination:'3d',path:boardPath,projectPath:project.path})}>{t('rail.board3d')} ↗</button>
      <button disabled={!inspectPath} onClick={nativeOpen}>{t('workbench.openInKicad')} ↗</button>
      <button className="ew-link" onClick={()=>navigate('review')}>{t('studio.reviewLink')}</button></div>}
    {view==='manufacture' && <nav className="ew-tools" aria-label={t('workbench.manufacturingFiles')}>{manufacturingTabs.map(tab=>
      <button key={tab} aria-pressed={tab===manufacturingTab} onClick={()=>setManufacturingTab(tab)}>{t(MANUFACTURING_TAB_KEY[tab])}{tab==='order' && <span className="ew-count" aria-hidden="true">{manufacturingTabs.length}</span>}</button>)}
      {orderStatus.text && <span className="ew-status" data-tone={orderStatus.tone} role="status">{orderStatus.text}</span>}</nav>}
    {review && <div className="ew-tools">
      <button aria-pressed={!stacked} onClick={()=>setStacked(false)}>{t('studio.split')}</button>
      <button aria-pressed={stacked} onClick={()=>setStacked(true)}>{t('studio.stack')}</button>
      {synced && <span className="ew-chip">{t('studio.sync')}</span>}
      <button className="ew-link" onClick={()=>navigate('manufacture','order')}>{t('studio.go')}</button>
    </div>}
    {manufacturingTab!=='order' && <div className="ew-files">{(['schematic','pcb'] as Kind[]).filter(type=>(view!=='design'||kind===type) && (view!=='manufacture'||manufacturingTab==='BOM'||type==='pcb')).map(type=>{
      const files=type==='pcb'?boards:sheets
      const file=type==='pcb'?board:sheet
      const action=t(closed[type]?'common.open':'bom.close')
      const preview=review?t(type==='pcb'?(closed[type]?'studio.showPcb':'studio.hidePcb'):(closed[type]?'studio.showSch':'studio.hideSch')):action+t('workbench.preview')
      return <div className="ew-file-control" key={type}><label>{t(type==='pcb'?'common.boardFile':'workbench.schematic')} <select value={file?.path||''} onChange={e=>selectFile(type,e.target.value)}>
        <option value="" disabled>{t('workbench.selectAFile')}</option>{files.map(f=><option key={f.path} value={f.path}>{basename(f.path)}</option>)}</select></label>
        {file && (view!=='manufacture'||(type==='pcb' && manufacturingTab==='BOM')) && <button type="button" className="ew-preview-toggle"
          aria-label={review?preview:action+t(drawingNames[type])+t('workbench.preview')} title={preview}
          onClick={()=>setClosed(prev=>({...prev,[type]:!prev[type]}))}>{preview}</button>}
      </div>
    })}
    {view==='design' && controls?.[kind] && <Zoom key={kind+boardKey+sheetPath} control={controls[kind]!}/>}
    {view==='design' && kind==='pcb' && <button className="ew-link" onClick={()=>navigate('manufacture','order')}>{t('studio.place')} →</button>}
    </div>}
    {message&&<p role="status">{message}</p>}
    {review && !hasPreview && <div className="ew-empty">{(['schematic','pcb'] as const).map(type=>
      <button key={type} onClick={()=>setClosed(previous=>({...previous,[type]:false}))}>{t(type==='pcb'?'studio.showPcb':'studio.showSch')}</button>)}</div>}
    <div className="ew-content" data-preview={hasPreview}><div className="ew-main" data-manufacture={view==='manufacture'} hidden={!hasPreview&&view!=='manufacture'}>
    <div ref={drawings} className="ew-drawings" hidden={!hasPreview} data-review={showPcb&&showSch} data-stacked={stacked}>
      {(['schematic','pcb'] as Kind[]).map(type=>{
        const visible=type==='pcb'?showPcb:showSch
        const file=type==='pcb'?board:sheet
        if (pending || !file || closed[type] || (!visible && !visited[type])) {
          return null
        }
        return <section className="ew-pane" hidden={!visible} key={type}>
          {view==='review'&&<small>{t(type==='pcb'?'common.pcb':'workbench.schematic')}</small>}
          {type==='pcb' && controls?.pcb && <SelectionFilter control={controls.pcb}/>}
          <EcadWorkspace key={reviewPairKey ?? file.path} model={ecadModel} loading={ecad.loading} error={ecad.error}
            focus={focus?.path && matches(file.path,focus.path) ? focus : undefined}
            dismissFocus={()=>setFocus(undefined)}
            hierarchy={hierarchy} crossProbe={crossProbe} kind={type} path={file.path}/>
        </section>
      })}</div>
    {view==='manufacture' && <Manufacture key={JSON.stringify([sheet?.path,sheet?.revision,boardKey])} tab={manufacturingTab}
      path={sheet?.path || ''} board={board?.path || ''} boardKey={boardKey} cwd={cwd} session={session} reference={reference} location={selected?.location} select={chooseReference}
      openMech={()=>open(session,pages.mechanical.kind,{view:'mechanical'})}
      navigate={setManufacturingTab} onStatus={updateOrderStatus} filterRef={filterRef}
      recordDraft={recordDraft} openOrder={(mode,models,preset)=>open3dCncOrderTab?.(session,mode,models,preset)}
      files={files} projectName={project.name}/>}
    </div></div>
    </>
}

function Zoom({control}:{control:CanvasControl}){
  const [level,setLevel]=useState(100)
  const initial=useRef<number>()
  function zoom(value:number){
    const viewer=control.viewer
    if(value===100){
      viewer.zoom_fit_top_item()
      initial.current=viewer.viewport.camera.zoom
    }else{
      initial.current??=viewer.viewport.camera.zoom
      viewer.viewport.camera.zoom=initial.current*value/100
      viewer.draw()
    }
    setLevel(value)
  }
  return <div className="ew-zoom">
    <button disabled={level<=60} onClick={()=>zoom(level-10)}>−</button>
    <span>{level}%</span>
    <button disabled={level>=200} onClick={()=>zoom(level+10)}>+</button>
    <button onClick={()=>zoom(100)}>{t('studio.fit')}</button>
  </div>
}

function SelectionFilter({control}:{control:CanvasControl}){
  const groups=[
    {label:t('studio.components'),kinds:['pcb-footprint','pcb-pad']},
    {label:t('studio.tracks'),kinds:['pcb-track','pcb-via']},
    {label:t('studio.silk'),kinds:['pcb-text','pcb-graphic']},
  ]
  const [enabled,setEnabled]=useState([true,true,true])
  function toggle(index:number){
    const next=enabled.map((active,i)=>i===index?!active:active)
    setEnabled(next)
    control.setClickSelectionKinds(groups.flatMap((group,i)=>next[i]?group.kinds:[]))
  }
  return <details className="ew-selection">
    <summary>选择过滤器</summary>
    {groups.map((group,index)=><label key={group.label}>
      <input type="checkbox" checked={enabled[index]} onChange={()=>toggle(index)}/>{group.label}
    </label>)}
  </details>
}
