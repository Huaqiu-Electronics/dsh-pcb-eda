import { useCallback, useEffect, useRef, useState } from 'react'
import { Manufacture, manufacturingTabs, type ManufacturingTab } from './Manufacture'
import { basename, defaultCircuitProject, filesOf, matches, partsOf, type Part } from './files'
import { loadProjects, messageOf, openArtifact } from '../../dsh-hardware-ui/src/client/transport'
import type { DiscoveryInfo,HardwareProjectInfo } from '../../dsh-hardware-ui/src/client/model'
import { EcadWorkspace } from './ecad/EcadWorkspace'
import { useProjectModel } from './ecad/useProjectModel'
import { validRequest } from './navigation.mjs'
import { styles } from './styles'
import { pcbSelectionLabel } from '../../dsh-hardware-ui/src/client/pcb-selection-binding'
import type { MountedPcbSelection, PcbSelectionBinding, PcbSelectionSnapshot } from '../../dsh-hardware-ui/src/client/pcb-selection-binding'

import { pages, type View } from './pages'
import type { DesignTool } from './ToolRail'
type Kind = 'pcb'|'schematic'
const drawingNames = {pcb:'PCB', schematic:'原理图'}
export interface Nav {view:View; path?:string;project?:string;reference?:string;requestId?:string;designTool?:DesignTool}
export interface Face {
  open:(session:string,kind:string,params?:Record<string,unknown>)=>void
  draft:(session:string,text:string)=>void
  getPcbSelection?: () => PcbSelectionBinding | undefined
}
export interface Selection { project?:string; board?:string; sheet?:string; reference?:string; kind?:Kind }
interface Props extends Face {
  view:View
  selectionFor:(session:string)=>Selection
  sessionId:string
  useSessions:(read:(s:{byId:Record<string,{cwd?:string}>})=>string|undefined)=>string|undefined
  useTabInfo:()=>{tab:{id?:string;visible?:boolean;navigation:{params?:Nav;revision?:number}}}
  isActiveTab?: (id: string) => boolean
}

export function Workbench(props:Props) {
  const cwd=props.useSessions(s=>s.byId[props.sessionId]?.cwd)
  const { tab } = props.useTabInfo()
  const active = tab.visible !== false && (tab.id === undefined || (props.isActiveTab?.(tab.id) ?? true))
  return <Workspace key={props.sessionId+(cwd??'')} cwd={cwd??''} session={props.sessionId} view={props.view} selection={props.selectionFor(props.sessionId)} nav={tab.navigation.params}
    open={props.open} draft={props.draft} getPcbSelection={props.getPcbSelection} active={active}/>
}

interface WorkspaceProps extends Face {cwd:string;session:string;view:View;selection:Selection;nav?:Nav;active?:boolean}
export function Workspace({cwd,session,view,selection,nav,open,draft,getPcbSelection,active:tabActive}:WorkspaceProps) {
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
      if (!live) {
        return
      }
      if(view==='design' && !result.selected){
        const preferred=defaultCircuitProject(result.projects??[],result.cwd||cwd)
        if(preferred){
          if (!selection.project) {
            selection.project = preferred.path
          }
          setData({...result,selected:preferred})
          return
        }
      }
      setData(result)
    }).catch((error: unknown) => {
      if (live) {
        setData(undefined)
        setError(messageOf(error))
      }
    })
    return () => {
      live = false
    }
  },[cwd,session,reload,view,selection])
  const projects=data?.projects??[]
  const active=projects.find(p=>p.path===projectPath) ?? data?.selected ?? (projects.length===1?projects[0]:undefined)
  useEffect(()=>{
    if (!data || !nav || nav.view !== view || !validRequest(nav) || !nav.requestId || lastNav.current === nav.requestId) {
      return
    }
    lastNav.current=nav.requestId
    let candidates=data.projects??[]
    const { project, path } = nav
    if (project) {
      candidates = candidates.filter((candidate) => matches(candidate.path, project))
    }
    if (path) {
      candidates = candidates.filter((candidate) => {
        const files = filesOf(candidate)
        return [...files.boards, ...files.sheets].some((file) => matches(file.path, path))
      })
    }
    if(nav.path || nav.project){
      if(candidates.length!==1){
        setError(candidates.length ? '多个工程匹配，请指定完整路径。' : '当前工作区未找到指定文件或工程。')
        return
      }
      setProjectPath(candidates[0]!.path)
    }
    setError('')
    setRequest(nav)
  },[data,nav,view])
  return <section className="ew" aria-label={pages[view].title} data-view={view}><style>{styles}</style><header className="ew-head">
    {projects.length > 1 ? <select aria-label="当前工程" value={active?.path ?? ''} onChange={(event) => {
      if (active || !request?.designTool) {
        setRequest(undefined)
      }
      const nextPath = event.target.value
      setError('')
      setProjectPath(nextPath)
      Object.assign(selection, {
        project: nextPath,
        board: undefined,
        sheet: undefined,
        reference: undefined,
        kind: undefined,
      })
    }}>
      <option value="" disabled>选择工程</option>{projects.map(p=><option key={p.path} value={p.path}>{p.name} · {p.path}</option>)}</select> :
      <span title={active?.path}>{active?.name??basename(cwd)}</span>}
    <button onClick={()=>setReload(n=>n+1)}>刷新</button></header>
    {error && <p role="alert">{error}</p>}
    {active ? <Project view={view} selection={selection} key={active.path} project={active} cwd={data?.cwd||cwd} session={session} request={request} open={open} draft={draft} getPcbSelection={getPcbSelection} active={tabActive}/> :
      <p role="status">{!data&&!error?'正在查找 KiCad 工程…':projects.length?'请选择要查看的工程。':'当前工作区没有可用的 KiCad 工程。'}</p>}
  </section>
}

function Project({project,cwd,session,view,selection,request,open,draft,getPcbSelection,active}:Omit<WorkspaceProps,'nav'>&{project:HardwareProjectInfo;request?:Nav}) {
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
  const [mountedPcb, setMountedPcb] = useState<{ key: string; selection: MountedPcbSelection }>()
  const [currentSelection, setCurrentSelection] = useState<{ source: MountedPcbSelection; snapshot: PcbSelectionSnapshot }>()
  const [asking, setAsking] = useState(false)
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
  const ecad = useProjectModel(project, session, cwd)
  const ecadModel = ecad.model
  useEffect(() => {
    if (ecadModel === undefined) {
      return
    }
    const boardModel = ecadModel.pcbs.get(boardPath) ?? [...ecadModel.pcbs.values()][0]
    rememberParts(boardModel ? partsOf(boardModel.footprints ?? []) : [])
  }, [ecadModel, boardPath, rememberParts])
  const rememberSelection = useCallback((selection: MountedPcbSelection | undefined) => {
    if (selection === undefined) {
      setMountedPcb((current) => current?.key === boardKey ? undefined : current)
    } else {
      setMountedPcb({ key: boardKey, selection })
    }
  }, [boardKey])
  useEffect(()=>{
    if (!request?.requestId || seen.current === request.requestId) {
      return
    }
    seen.current=request.requestId
    const next = {project:project.path,board:boardPath,sheet:sheetPath,reference,kind}
    setAwaiting3d(false)
    if(request.path){
      const targets=[...boards,...sheets].filter(f=>matches(f.path,request.path!))
      if (targets.length !== 1) {
        setMessage('文件路径不唯一或已移除，请手动选择。')
        return
      }
      const target=targets[0]!
      const targetKind = boards.includes(target) ? 'pcb' : 'schematic'
      setClosed(prev=>({...prev,[targetKind]:false}))
      if (targetKind === 'pcb') {
        if (target.path !== boardPath) {
          setReference('')
          next.reference = ''
        }
        setBoard(target.path)
        setKind('pcb')
        next.board = target.path
        next.kind = 'pcb'
      } else {
        setSheet(target.path)
        setKind('schematic')
        next.sheet = target.path
        next.kind = 'schematic'
      }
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
        setMessage('请选择要在 3D 中查看的板文件。')
      } else if(!(drawing==='pcb'?boards:sheets).length){
        setMessage(drawing==='pcb'?'当前工程没有板文件。':'当前工程没有原理图文件。')
      }
    }
    if (request.reference) {
      next.reference = request.reference.trim().toUpperCase()
      setReference(next.reference)
    }
    Object.assign(selection,next)
  },[request,boards,sheets])
  const showPcb=!!board && !closed.pcb && (view!=='design'||kind==='pcb') && (view!=='manufacture'||manufacturingTab==='BOM')
  const showSch=!!sheet && !closed.schematic && (view==='review'||(view==='design'&&kind==='schematic'))
  const hasPreview=showPcb||showSch
  const pcbSelection = showPcb && mountedPcb?.key === boardKey ? mountedPcb.selection : undefined
  const selectedItems = currentSelection !== undefined && currentSelection.source === pcbSelection ? currentSelection.snapshot.items : []
  useEffect(() => {
    if (pcbSelection === undefined) {
      return
    }
    return pcbSelection.subscribe((snapshot) => setCurrentSelection({ source: pcbSelection, snapshot }))
  }, [pcbSelection])
  useEffect(()=>{setVisited(prev=>({...prev,pcb:prev.pcb||showPcb,schematic:prev.schematic||showSch}))},[showPcb,showSch])
  const selected=parts.find(p=>p.ref.toUpperCase()===reference.toUpperCase())
  const inspectPath=(kind==='pcb'?board:sheet)?.path
  const ask = async () => {
    const snapshot = view === 'review' ? pcbSelection?.getSnapshot() : undefined
    const selectedReferences = snapshot?.items
      .filter((item) => item.kind === 'pcb-footprint')
      .map((item) => item.reference)
      .filter(Boolean)
      .join('、')
    const hasSelection = snapshot !== undefined && snapshot.items.length > 0
    const designPath = hasSelection ? boardPath : inspectPath || project.path
    const targetPath = view === 'manufacture' ? sheetPath : designPath
    const references = hasSelection ? selectedReferences : reference
    const prompt = '请结合当前工程回答：' + project.name + '\n文件：' + targetPath + (references ? '\n位号：' + references : '') + '\n'
    setAsking(true)
    try {
      if (hasSelection) {
        const binding = getPcbSelection?.()
        if (
          binding === undefined ||
          snapshot.scope.sessionId !== session ||
          typeof binding.appendSelectionDraft !== 'function'
        ) {
          throw new Error('无法附加 PCB 选区，请重试。')
        }
        await binding.appendSelectionDraft(session, prompt, snapshot)
      } else {
        draft(session, prompt)
      }
      setMessage('已加入左侧对话草稿。')
    } catch (error) {
      setMessage(messageOf(error))
    } finally {
      setAsking(false)
    }
  }
  function nativeOpen(){
    if (!inspectPath) {
      return
    }
    openArtifact({ application: 'kicad', artifactPath: inspectPath, projectPath: project.path, kind, session })
      .catch((error: unknown) => setMessage(messageOf(error)))
  }
  function remember(updates:Partial<Selection>) {
    Object.assign(selection,{project:project.path,board:boardPath,sheet:sheetPath,kind,reference},updates)
  }
  function chooseReference(value: string) {
    setReference(value)
    remember({ reference: value })
  }
  function chooseKind(value:Kind) {
    setAwaiting3d(false)
    setMessage('')
    setKind(value)
    remember({ kind: value })
    setClosed(prev=>({...prev,[value]:false}))
  }
  const selectFile=(type:Kind,path:string)=>{
    setClosed(prev=>({...prev,[type]:false}))
    if (type === 'pcb') {
      setBoard(path)
      setReference('')
    } else {
      setSheet(path)
    }
    setKind(type)
    setMessage('')
    remember(type === 'pcb' ? { board: path, reference: '', kind: type } : { sheet: path, kind: type })
    if(type==='pcb' && awaiting3d){
      setAwaiting3d(false)
      open(session,'hardware-engineering',{destination:'3d',path,projectPath:project.path})
    }
  }
  const order=()=>{
    if (!board) {
      setMessage('请先选择要下单的板文件。')
      return
    }
    open(session,'hardware-engineering',{destination:'order',path:board.path,projectPath:project.path,schematicPath:project.rootSheet?.path||project.schematic?.path})
  }
  const recordKeyOf = (ref: string) => [boardPath, board?.revision, sheetPath, sheet?.revision, ref.trim().toUpperCase()].join(' · ')
  const recordKey = recordKeyOf(reference)
  const reviewSelection = view === 'review' ? pcbSelection : undefined
  const referenceQuery = reference.trim().toUpperCase()
  const chosenItem = referenceQuery
    ? reviewSelection?.listItems().find((item) => item.kind === 'pcb-footprint' && item.reference.toUpperCase() === referenceQuery)
    : undefined
  const reviewKeys = selectedItems
    .filter((item) => item.kind === 'pcb-footprint')
    .filter((item) => item.reference)
    .map((item) => recordKeyOf(item.reference))
  return <>{view==='design' && <div className="ew-tools">
      <button aria-pressed={kind==='schematic'} onClick={()=>chooseKind('schematic')}>原理图</button>
      <button aria-pressed={kind==='pcb'} onClick={()=>chooseKind('pcb')}>PCB</button>
      <button disabled={!board} onClick={()=>open(session,'hardware-engineering',{destination:'3d',path:boardPath,projectPath:project.path})}>板级 3D ↗</button>
      <button disabled={!inspectPath} onClick={nativeOpen}>在 KiCad 中打开 ↗</button></div>}
    {view==='manufacture' && <nav className="ew-tools" aria-label="制造文件">{manufacturingTabs.map(tab=>
      <button key={tab} aria-pressed={tab===manufacturingTab} onClick={()=>setManufacturingTab(tab)}>{tab}</button>)}</nav>}
    <div className="ew-files">{(['schematic','pcb'] as Kind[]).filter(type=>(view!=='design'||kind===type) && (view!=='manufacture'||manufacturingTab==='BOM'||type==='pcb')).map(type=>{
      const files=type==='pcb'?boards:sheets
      const file=type==='pcb'?board:sheet
      const action=closed[type]?'打开':'关闭'
      return <div className="ew-file-control" key={type}><label>{type==='pcb'?'板文件':'原理图'} <select value={file?.path||''} onChange={e=>selectFile(type,e.target.value)}>
        <option value="" disabled>选择文件</option>{files.map(f=><option key={f.path} value={f.path}>{basename(f.path)}</option>)}</select></label>
        {file && (view!=='manufacture'||(type==='pcb' && manufacturingTab==='BOM')) && <button type="button" className="ew-preview-toggle"
          aria-label={action+drawingNames[type]+'预览'} title={action+drawingNames[type]+'预览'}
          onClick={()=>setClosed(prev=>({...prev,[type]:!prev[type]}))}>{action}预览</button>}
      </div>
    })}</div>
    {message&&<p role="status">{message}</p>}
    <div className="ew-content" data-preview={hasPreview}><div className="ew-main" data-manufacture={view==='manufacture'} hidden={!hasPreview&&view!=='manufacture'}>
    <div className="ew-drawings" hidden={!hasPreview} data-review={showPcb&&showSch}>
      {(['schematic','pcb'] as Kind[]).map(type=>{
        const visible=type==='pcb'?showPcb:showSch
        const file=type==='pcb'?board:sheet
        if (!file || closed[type] || (!visible && !visited[type])) {
          return null
        }
        return <section className="ew-pane" hidden={!visible} key={type}>
          {view==='review'&&<small>{type==='pcb'?'PCB':'原理图'}</small>}
          <EcadWorkspace
            key={file.path}
            model={ecadModel}
            loading={ecad.loading}
            error={ecad.error}
            kind={type}
            path={file.path}
            sessionId={session}
            getPcbSelection={getPcbSelection}
            onPcbSelection={type === 'pcb' ? rememberSelection : undefined}
            active={active === true && visible}
          />
        </section>
      })}</div>
    {view==='manufacture' && <Manufacture key={JSON.stringify([sheet?.path,sheet?.revision,boardKey])} tab={manufacturingTab}
      path={sheet?.path || ''} board={board?.path || ''} boardKey={boardKey} cwd={cwd} session={session} reference={reference} location={selected?.location} select={chooseReference} ask={ask} order={order}/>}
    </div>
    {view!=='manufacture' && <section className="ew-inspect"><header><strong>{view==='review'?'评审记录':'对象属性'}</strong>
      <input list={'ew-refs-'+view+'-'+session} aria-label="位号" placeholder="输入位号，如 J1" value={reference} onChange={e=>chooseReference(e.target.value)}/>
      <datalist id={'ew-refs-'+view+'-'+session}>{parts.map((p,i)=><option key={i} value={p.ref}/>)}</datalist>
      {reviewSelection && <button type="button" disabled={chosenItem===undefined} onClick={() => {
        if (chosenItem === undefined) {
          return
        }
        reviewSelection.activate()
        reviewSelection.commit({ mode: 'add', items: [chosenItem] })
        chooseReference('')
      }}>加入选区</button>}
      <button disabled={asking} onClick={() => {
        void ask()
      }}>询问助手</button></header>
      {reviewSelection && <div className="ew-details" aria-label="PCB 选区">
        {selectedItems.length===0 && <small>未选择 PCB 对象</small>}
        {selectedItems.map((item) => {
          const label = pcbSelectionLabel(item)
          const reviewed = item.kind === 'pcb-footprint'
            && Boolean(item.reference)
            && records.includes(recordKeyOf(item.reference))
          return (
            <button
              type="button"
              key={item.kind + ':' + item.id}
              aria-label={'移除 ' + label}
              title={item.kind === 'pcb-footprint' ? item.value : undefined}
              onClick={() => {
                reviewSelection.activate()
                reviewSelection.commit({ mode: 'remove', items: [{ kind: item.kind, id: item.id }] })
              }}
            >
              {label}{reviewed && ' · 已复核'} ×
            </button>
          )
        })}
        <button type="button" disabled={!board || !sheet || reviewKeys.length===0 || reviewKeys.every((key)=>records.includes(key))}
          onClick={() => setRecords((previous) => [...new Set([...previous, ...reviewKeys])])}>将所选标记为已复核</button>
      </div>}
      {selected && <div className="ew-details"><b>{selected.ref}</b> {selected.value} · {selected.footprint}
        {selected.location&&<p>{selected.location}</p>}
        <details><summary>焊盘与网络（{selected.pins.length}）</summary>{selected.pins.map((p,i)=><span key={i}>{p.number}　{p.net}</span>)}</details></div>}
      {reference&&!selected&&<small>当前已读 PCB 中未找到此位号。</small>}
      {view==='review' && !reviewSelection && <label><input type="checkbox" disabled={!board||!sheet||!reference} checked={records.includes(recordKey)} onChange={e=>setRecords(prev=>e.target.checked?[...prev,recordKey]:prev.filter(k=>k!==recordKey))}/> 当前文件对 · {reference || '选定位号'} 已复核</label>}
    </section>}</div></>
}
