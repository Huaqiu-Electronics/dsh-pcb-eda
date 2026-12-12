import { useCallback, useEffect, useRef, useState } from 'react'
import { Manufacture, manufacturingTabs, type ManufacturingTab } from './Manufacture'
import { basename, defaultCircuitProject, filesOf, matches, partsOf, type Part } from './files'
import { loadProjects, messageOf, openArtifact } from '../../dsh-hardware-ui/src/client/transport'
import type { DiscoveryInfo,HardwareProjectInfo } from '../../dsh-hardware-ui/src/client/model'
import { EcadWorkspace } from './ecad/EcadWorkspace'
import { useProjectModel } from './ecad/useProjectModel'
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
export interface Nav {view:View; path?:string;project?:string;reference?:string;requestId?:string;designTool?:DesignTool}
export interface Face {
  open:(session:string,kind:string,params?:Record<string,unknown>)=>void
  draft:(session:string,text:string)=>void
}
export interface Selection { project?:string; board?:string; sheet?:string; reference?:string; kind?:Kind }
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
    open={props.open} draft={props.draft}/>
}

interface WorkspaceProps extends Face {cwd:string;session:string;view:View;selection:Selection;nav?:Nav}
export function Workspace({cwd,session,view,selection,nav,open,draft}:WorkspaceProps) {
  useLocale()
  const [data,setData]=useState<DiscoveryInfo>()
  const [reload,setReload]=useState(0)
  const [error,setError]=useState('')
  const [projectPath,setProjectPath]=useState(selection.project??'')
  const [request,setRequest]=useState<Nav>()
  const lastNav=useRef('')
  useEffect(()=>{
    let live=true
    setError('')
    loadProjects(cwd,undefined,session).then(result=>{
      if(!live)return
      if(view==='design' && !result.selected){
        const preferred=defaultCircuitProject(result.projects??[],result.cwd||cwd)
        if(preferred){
          if(!selection.project)selection.project=preferred.path
          setData({...result,selected:preferred})
          return
        }
      }
      setData(result)
    }).catch(e=>{if(live){setData(undefined);setError(messageOf(e))}})
    return ()=>{live=false}
  },[cwd,session,reload,view,selection])
  const projects=data?.projects??[]
  const active=projects.find(p=>p.path===projectPath) ?? data?.selected ?? (projects.length===1?projects[0]:undefined)
  useEffect(()=>{
    if(!data || !nav || nav.view!==view || !validRequest(nav) || !nav.requestId || lastNav.current===nav.requestId)return
    lastNav.current=nav.requestId
    let candidates=data.projects??[]
    if(nav.project) candidates=candidates.filter(p=>matches(p.path,nav.project!))
    if(nav.path) candidates=candidates.filter(p=>{
      const files=filesOf(p)
      return [...files.boards,...files.sheets].some(f=>matches(f.path,nav.path!))
    })
    if(nav.path || nav.project){
      if(candidates.length!==1){
        setError(t(candidates.length?'common.multipleProjectsMatchSpecifyThe':'common.theSpecifiedFileOrProject'));return
      }
      setProjectPath(candidates[0]!.path)
    }
    setError('');setRequest(nav)
  },[data,nav,view])
  return <section className="ew" aria-label={t(pages[view].title)} data-view={view}><style>{styles}</style><header className="ew-head">
    {projects.length>1 ? <select aria-label={t('workbench.currentProject')} value={active?.path??''} onChange={e=>{if(active || !request?.designTool)setRequest(undefined);setError('');setProjectPath(e.target.value);Object.assign(selection,{project:e.target.value,board:undefined,sheet:undefined,reference:undefined,kind:undefined})}}>
      <option value="" disabled>{t('workbench.selectAProject')}</option>{projects.map(p=><option key={p.path} value={p.path}>{p.name} · {p.path}</option>)}</select> :
      <span title={active?.path}>{active?.name??basename(cwd)}</span>}
    <button onClick={()=>setReload(n=>n+1)}>{t('orders.refresh')}</button></header>
    {error && <p role="alert">{error}</p>}
    {active ? <Project view={view} selection={selection} key={active.path} project={active} cwd={data?.cwd||cwd} session={session} request={request} open={open} draft={draft}/> :
      <p role="status">{!data&&!error?t('workbench.lookingForKicadProjects'):projects.length?t('workbench.selectAProjectToView'):t('workbench.noKicadProjectIsAvailable')}</p>}
  </section>
}

function Project({project,cwd,session,view,selection,request,open,draft}:Omit<WorkspaceProps,'nav'>&{project:HardwareProjectInfo;request?:Nav}) {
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
    if(request.reference){next.reference=request.reference.trim().toUpperCase();setReference(next.reference)}
    Object.assign(selection,next)
  },[request,boards,sheets])
  const showPcb=!!board && !closed.pcb && (view!=='design'||kind==='pcb') && (view!=='manufacture'||manufacturingTab==='BOM')
  const showSch=!!sheet && !closed.schematic && (view==='review'||(view==='design'&&kind==='schematic'))
  const hasPreview=showPcb||showSch
  useEffect(()=>{setVisited(prev=>({...prev,pcb:prev.pcb||showPcb,schematic:prev.schematic||showSch}))},[showPcb,showSch])
  const selected=parts.find(p=>p.ref.toUpperCase()===reference.toUpperCase())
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
  return <>{view==='design' && <div className="ew-tools">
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
          <EcadWorkspace key={file.path} model={ecadModel} loading={ecad.loading} error={ecad.error} kind={type} path={file.path}/>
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
      {reference&&!selected&&<small>{t('workbench.thisReferenceWasNotFound')}</small>}
      {view==='review' && <label><input type="checkbox" disabled={!board||!sheet||!reference} checked={records.includes(recordKey)} onChange={e=>setRecords(prev=>e.target.checked?[...prev,recordKey]:prev.filter(k=>k!==recordKey))}/> {t('workbench.currentFilePair')}{reference || t('workbench.selectedReference')} {t('workbench.reviewed')}</label>}
    </section>}</div></>
}
