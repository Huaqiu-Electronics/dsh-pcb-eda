import { useEffect, useRef, useState } from 'react'
import type { WorkspaceByteReadOptions } from '@deepseek-ai/dsh-api-workspace-files/types'
import { t, translateMessage } from './i18n'
import { useLocale } from './use-locale'
// This panel and the product's 3D document bodies draw the same files, so they
// mount them the same way: the document renderer owns the parsers, the unit
// conversion, the light rig and the disposal order. The panel keeps only what
// differs — which file the user picked and how it is reported.
//
// Which formats, and where that list comes from: exactly the suffixes the
// document registry claims, read from it rather than restated here — the mesh
// adapters (`MODEL_EXTENSIONS`) and the STEP reader beside them. A format
// becomes previewable in this panel the moment it becomes previewable in a
// document tab, and neither list can drift from the other.
//
// The SolidCraft hand-off is the one thing this panel does *not* derive from the
// renderer: what SolidCraft opens is the Host's verified list, because a format
// Three.js can draw is not thereby a format SolidCraft can open.
import { DocumentRenderError, MAX_DOCUMENT_BYTES } from '../../dsh-hardware-ui/src/client/document/mount'
import { MODEL_EXTENSIONS, mountModelDocument } from '../../dsh-hardware-ui/src/client/document/model'
import { MAX_STEP_BYTES, mountStepDocument } from '../../dsh-hardware-ui/src/client/document/step'
import { loadInstallations, messageOf, openArtifact } from '../../dsh-hardware-ui/src/client/transport'
import { OCCT_WASM_ROUTE } from '../../dsh-hardware-ui/src/shared/occt-asset'
import { styles } from './styles'
import { MECH_ORDER_EXTENSIONS, mechFileGate, type MechOrderCategory } from './mech-order/contract'

/**
 * Say what went wrong the way the rest of this panel speaks.
 *
 * The document renderer reports typed reasons with English text meant for a
 * developer; a person who dragged the wrong file into a workbench panel needs
 * the next step, not the parser's sentence. Anything unrecognised keeps its own
 * message rather than being replaced by a vague one.
 */
function previewFailure(error: unknown, step = false): string {
  if (!(error instanceof DocumentRenderError)) {
    return translateMessage(String((error as { message?: unknown } | undefined)?.message ?? error))
  }
  switch (error.reason) {
    case 'toolarge': return t('mech.theModelExceedsThe32')
    // The sentence names both halves now, because the panel accepts both: a
    // suffix in this list that still fails to parse is a broken file, not a
    // format this panel does not know.
    case 'parse': return step
      ? t('mech.thisFileCannotBeParsed2')
      : t('mech.thisFileCannotBeParsed')
    case 'empty': return t('mech.theFileContainsNoGeometry')
    // A failed STEP mount is almost always the reader, and saying "3D 预览不可用"
    // would send the user looking at the wrong thing.
    case 'render': return step
      ? t('mech.theStepReaderWasmCould')
      : t('mech.thisEnvironmentCannotCreateA')
    case 'timeout': return t('mech.previewTimedOutTryAgain')
    case 'missing-companion': return t('mech.missingFile', { file: error.message })
    default: return translateMessage(error.message)
  }
}

type Result<T> = {ok:true;value:T}|{ok:false;error:{code?:string;message?:string}}
interface Directory { entries:{name:string;type:string;size?:number}[]; truncated:boolean }
/** Domain-facing workspace-relative paths; the raw typed Remote is adapted in workspace-files.tsx. */
export interface WorkspaceModels {
  list(session:string,path:string,signal:AbortSignal):Promise<Result<Directory>>
  readBytes(session:string,path:string,options:WorkspaceByteReadOptions,signal?:AbortSignal):Promise<Result<{data:Uint8Array<ArrayBuffer>;eof:boolean}>>
}
export interface Model {name:string;path:string;size?:number;file?:File}
export interface Catalog {models:Model[];notice?:string;folder?:string;folders?:string[]}
type Source={folder?:string;local?:Catalog}
/**
 * Suffixes this panel previews: the document registry's mesh adapters plus the
 * STEP reader that sits beside them (`STEP_EXTENSIONS` in the document half).
 * STEP is deliberately not in `MODEL_EXTENSIONS` — it is not a mesh — so the two
 * lists are joined here, at the one place that needs both.
 */
const PREVIEW_EXTENSIONS: readonly string[] = Object.freeze([...MODEL_EXTENSIONS, 'step', 'stp'])
/** Suffixes the STEP reader owns; this decides which mount runs, not just whether one runs. */
const STEP_EXTENSIONS: ReadonlySet<string> = new Set(['step', 'stp'])

/** Final suffix of a path or file name, lower case and without the dot; `''` when there is none. */
function extensionOf(path: string): string {
  // A path may carry a query or a fragment when it came from an address; neither
  // is part of the file name.
  const clean = path.split(/[?#]/u)[0] ?? path
  const dot = clean.lastIndexOf('.')
  return dot === -1 ? '' : clean.slice(dot + 1).toLowerCase()
}

/** Does the 3D document renderer draw this file? */
export const previewable = (name: string): boolean => PREVIEW_EXTENSIONS.includes(extensionOf(name))

/** Does the STEP reader, rather than a mesh adapter, own this file? */
export const stepLike = (name: string): boolean => STEP_EXTENSIONS.has(extensionOf(name))

/** What the Host reports about the configured SolidCraft. */
export interface SolidcraftCapability {
  /** Suffixes from the Host's verified list, in the form the Host reports them (`.step`). */
  readonly formats: readonly string[]
  /** A GUI executable resolved, so a launch has something to start. */
  readonly launchable: boolean
}

/**
 * May this panel offer SolidCraft for one model?
 *
 * Three questions, in the order a user would hit them: is the file even in the
 * workspace (a folder picked in the browser has no Host path to launch), is
 * there a SolidCraft to launch, and does that SolidCraft open this suffix. The
 * last one reads the Host's verified list — never this panel's renderer, which
 * would promise a hand-off Three.js can do and SolidCraft cannot. With no
 * report yet the click still goes through and the Host answers, which is the
 * same deal the KiCad hand-off makes.
 * @param model - the selected model.
 * @param capability - the Host's report, or undefined when none has arrived.
 * @returns `{ok:true}`, or the sentence explaining why the button is disabled.
 */
export function solidcraftGate(
  model: Model,
  capability: SolidcraftCapability | undefined,
): {ok:true} | {ok:false;reason:string} {
  if (model.file !== undefined) {
    return {ok:false,reason:t('mech.aModelInALocal')}
  }
  if (capability === undefined) return {ok:true}
  if (!capability.launchable) {
    return {ok:false,reason:t('mech.noLaunchableSolidcraftIsConfigured')}
  }
  const extension = extensionOf(model.path)
  if (capability.formats.some(format => format.replace(/^\./u,'').toLowerCase() === extension)) return {ok:true}
  return {
    ok:false,
    reason:t('mech.solidcraftCannotOpenDirectlyExport', {
      file: extension === '' ? t('mech.thatFile') : `.${extension} ` + t('mech.file'),
      formats: capability.formats.join(' / '),
    }),
  }
}

const sortModels=(models:Model[])=>models.sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true}))

export async function scan(files:WorkspaceModels,session:string,folder:string|undefined,signal:AbortSignal):Promise<Catalog>{
  const groups=new Map<string,Model[]>()
  const named=new Set<string>()
  const pending=[{path:folder??'.',prefix:'',group:folder}]
  let incomplete=false
  while(pending.length){
    signal.throwIfAborted()
    await Promise.all(pending.splice(-4).map(async ({path,prefix,group})=>{
      const result=await files.list(session,path,signal)
      if(!result.ok){
        if(path!==(folder??'.')){incomplete=true;return}
        throw new Error(result.error.code==='workspace-file/not-found'?t('mech.thatFolderWasNotFound'):result.error.message ? translateMessage(result.error.message) : t('common.theFolderCouldNotBe'))
      }
      incomplete ||= result.value.truncated
      for(const entry of result.value.entries){
        const child=path==='.'?entry.name:path.replace(/[/\\]+$/,'')+'/'+entry.name
        if(entry.type==='directory'){
          if(!folder && ['.git','node_modules'].includes(entry.name))continue
          const startsGroup=!group && /^(mechanical|mechnical)$/i.test(entry.name)
          if(startsGroup)named.add(child)
          pending.push({path:child,prefix:startsGroup?'':prefix+entry.name+'/',group:startsGroup?child:group})
        }else if(entry.type==='file' && previewable(entry.name)){
          const key=group??path
          const models=groups.get(key)??[]
          models.push({name:group?prefix+entry.name:entry.name,path:child,size:entry.size})
          groups.set(key,models)
        }
      }
    }))
  }
  // A directory holding a solid model is likelier to be the one the user means
  // than a directory of whatever else the renderer can draw.
  const priority=(dir:string)=>named.has(dir)?0:groups.get(dir)?.some(m=>['stl','step','stp'].includes(extensionOf(m.name)))?1:2
  const folders=Array.from(new Set([...groups.keys(),...named])).sort((a,b)=>
    Number(!groups.has(a))-Number(!groups.has(b)) || priority(a)-priority(b) ||
    a.split('/').length-b.split('/').length || a.localeCompare(b,undefined,{numeric:true}))
  const resolved=folder??folders[0]
  return {folder:resolved,folders,models:sortModels(groups.get(resolved??'')??[]),
    notice:incomplete?t('mech.someFoldersCouldNotBe'):undefined}
}

function ModelPreview({model,files,session}:{model:Model;files?:WorkspaceModels;session:string}){
  const host=useRef<HTMLDivElement>(null)
  const [status,setStatus]=useState(t('mech.readingTheModel'))
  useEffect(()=>{
    const controller=new AbortController()
    const {signal}=controller
    let preview:{dispose():void}|undefined
    async function load(){
      // Which reader takes these bytes is decided by the suffix, and each reader
      // states its own ceiling: STEP tessellates through OCCT, meshes go through
      // the adapter table. Both are 32 MiB today, and neither constant is
      // restated here so a change to one cannot leave the other behind.
      const step=stepLike(model.path||model.name)
      const limit=step?MAX_STEP_BYTES:MAX_DOCUMENT_BYTES
      if((model.size??0)>limit)throw new Error(t('mech.theModelExceeds32Mib'))
      let buffer:ArrayBuffer
      if(model.file) buffer=await model.file.arrayBuffer()
      else{
        if(!files)throw new Error(t('mech.theModelCannotBeRead'))
        const result=await files.readBytes(session,model.path,{},signal)
        if(!result.ok)throw new Error(result.error.message ? translateMessage(result.error.message) : t('common.theFileCouldNotBe'))
        const {data,eof}=result.value
        if(!eof || data.byteLength>limit)throw new Error(t('mech.theModelExceedsThePreview'))
        buffer=data.slice().buffer
      }
      signal.throwIfAborted()
      // `path` decides which importer reads the bytes; a file picked in the
      // browser has no Host path, so its name stands in for one.
      const bytes=new Uint8Array(buffer)
      // A `.gltf` may keep its buffers in `.bin` files and a `.obj` its colours
      // in a `.mtl`: both are read through the same workspace access the document
      // tab uses, so a model of this kind renders here instead of failing on a
      // companion it was never allowed to fetch. A browser-picked folder has no
      // workspace behind it, so it gets no reader rather than a broken one.
      const readCompanion=files===undefined || model.file!==undefined ? undefined : async (relative:string,lifetime:AbortSignal)=>{
        const result=await files.readBytes(session,relative,{},lifetime)
        return result.ok?result.value.data:undefined
      }
      const mounted=step
        ? await mountStepDocument({bytes,container:host.current!,signal,wasmUrl:OCCT_WASM_ROUTE})
        : await mountModelDocument({
          bytes,path:model.path||model.name,container:host.current!,signal,
          ...(readCompanion===undefined?{}:{readCompanion}),
        })
      if(signal.aborted){mounted.dispose();return}
      preview=mounted
      setStatus('')
    }
    setStatus(t(stepLike(model.path||model.name)?'common.parsingStepSolids':'mech.readingTheModel'))
    load().catch(e=>{if(!signal.aborted)setStatus(t('mech.theModelCannotBePreviewed')+previewFailure(e,stepLike(model.path||model.name)))})
    return ()=>{controller.abort();preview?.dispose()}
  },[model,files,session])
  return <div className="ew-stage"><div className="ew-surface" ref={host}/>
    {status && <div className="ew-message" role="status">{status}</div>}</div>
}

export interface MechanicalProps {
  files?: WorkspaceModels
  sessionId: string
  /** Opens the 3D printing / CNC configurator tab for the selected model. */
  openOrder?: (session: string, mode: MechOrderCategory, model: { path: string; name: string; file?: File }) => void
}
export function Mechanical({files,sessionId,openOrder}:MechanicalProps){
  useLocale()
  return <ModelBrowser key={sessionId} files={files} session={sessionId} openOrder={openOrder}/>
}
function orderGateOf(model: { path: string; name: string; file?: File }, mode: MechOrderCategory): { ok: true } | { ok: false; reason: string } {
  if (model.file !== undefined) return { ok: false, reason: t('mechOrder.workspaceModelRequired') }
  const gate = mechFileGate(mode, model.path || model.name)
  if (gate.ok) return { ok: true }
  return {
    ok: false,
    reason: gate.reason === 'cncRequiresStep'
      ? t('mechOrder.cncNeedsStepFile')
      : t('mechOrder.unsupportedFile', { formats: MECH_ORDER_EXTENSIONS[mode].map(ext => `.${ext}`).join(' / ') }),
  }
}
function ModelBrowser({files,session,openOrder}:{files?:WorkspaceModels;session:string;openOrder?:MechanicalProps['openOrder']}){
  const [source,setSource]=useState<Source>({})
  const [draft,setDraft]=useState<string>()
  const [folders,setFolders]=useState<string[]>([])
  const [loaded,setLoaded]=useState<{source:Source;catalog:Catalog}>()
  const [selected,setSelected]=useState('')
  const [message,setMessage]=useState('')
  const [solidcraft,setSolidcraft]=useState<SolidcraftCapability>()
  const picker=useRef<HTMLInputElement | null>(null)
  const catalog=source.local??(loaded?.source===source?loaded.catalog:undefined)
  const input=draft??source.folder??catalog?.folder??''
  const currentFolder=source.folder??catalog?.folder??''
  const model=catalog?.models.find(item=>item.name===selected)??catalog?.models[0]
  const gate=model===undefined?undefined:solidcraftGate(model,solidcraft)
  useEffect(()=>{
    // The Host's report is capability evidence, not a setting: read it once per
    // mount, and stay silent when the route is unavailable — no report means the
    // click still goes through and the Host answers, which is the KiCad deal.
    let live=true
    loadInstallations().then(info=>{
      const found=info.solidcraft
      if(!live || found?.inputFormats?.length===undefined)return
      setSolidcraft({
        formats:found.inputFormats,
        launchable:found.guiAvailable===true && found.executable!==undefined,
      })
    }).catch(()=>{})
    return ()=>{live=false}
  },[])
  useEffect(()=>{
    if(source.local)return
    const controller=new AbortController()
    const list=files?scan(files,session,source.folder,controller.signal):Promise.reject(new Error(t('mech.theWorkspaceFolderIsUnavailable')))
    list.then(catalog=>{if(!controller.signal.aborted){
      if(!source.folder)setFolders(catalog.folders??[])
      setLoaded({source,catalog})
    }})
      .catch(e=>{if(!controller.signal.aborted)setLoaded({source,catalog:{models:[],notice:String(e.message||e)}})})
    return ()=>controller.abort()
  },[source,files,session])
  // Same hand-off the design view makes for a schematic or a board: one POST to
  // the Host, which resolves the configured executable and argv itself. A model
  // picked through the browser is refused by the gate, because a `File` is not a
  // path the Host could launch.
  function openInSolidcraft(){
    if(!model || model.file)return
    setMessage('')
    openArtifact({application:'solidcraft',artifactPath:model.path,kind:'mechanical-3d',session})
      .then(()=>setMessage(t('mech.openedInSolidcraft')))
      .catch(e=>setMessage(messageOf(e)))
  }
  return <section className="ew" aria-label={t('mech.mechanicalDesign')} data-view="mechanical"><style>{styles}</style>
    <form className="ew-files ew-model-folder" onSubmit={e=>{e.preventDefault();if(input.trim())setSource({folder:input.trim()})}}>
      {folders.length>1 && <label>{t('mech.detectedFolder')} <select value={!source.local && folders.includes(currentFolder)?currentFolder:''} onChange={e=>{
        setDraft(undefined);setSelected('');setSource({folder:e.target.value})
      }}><option value="" disabled>{t('mech.selectAFolder')}</option>{folders.map(dir=><option key={dir} value={dir}>{dir}</option>)}</select></label>}
      <button type="submit" disabled={!input.trim()}>{t('mech.openFolder')}</button>
      <button type="button" onClick={()=>{setSource({});setSelected('');setDraft(undefined)}}>{t('mech.autoDetect')}</button>
      <button type="button" onClick={()=>picker.current?.click()}>{t('mech.browseFolder')}</button>
      {catalog && <span className="ew-chip">{catalog.models.length} {t('studio.cadFiles')}</span>}
      <input type="file" hidden multiple ref={el=>{picker.current=el;el?.setAttribute('webkitdirectory','')}} aria-label={t('mech.selectALocalFolder')} onChange={e=>{
        const entries=Array.from(e.target.files??[])
        e.target.value=''
        if(!entries.length)return
        const folder=entries[0]!.webkitRelativePath.split('/')[0]!
        const models=entries.filter(f=>previewable(f.name)).map(file=>({file,path:file.webkitRelativePath,name:file.webkitRelativePath.slice(folder.length+1),size:file.size}))
        setDraft(undefined);setSource({folder,local:{models:sortModels(models)}});setSelected('')
      }}/>
    </form>
    {/* The hand-off sits with the file it acts on, and it keeps working on a
        model whose preview failed — a `.step` this panel cannot tessellate is
        still a file SolidCraft opens. */}
    <div className="ew-files"><label>{t('mech.mechanicalPart')} <select value={model?.name??''} disabled={!model} onChange={e=>setSelected(e.target.value)}>
      {!model && <option value="">{t('mech.selectAModel')}</option>}{catalog?.models.map(m=><option key={m.name} value={m.name}>{m.name}</option>)}</select></label>
      {model && gate && <button type="button" disabled={!gate.ok}
        title={gate.ok?t('mech.openTheCurrentModelWith'):gate.reason} onClick={openInSolidcraft}>{t('mech.openInSolidcraft')} ↗</button>}
      {model && openOrder && (() => {
        const gate3d=orderGateOf(model,'3d-print')
        const gateCnc=orderGateOf(model,'cnc')
        return <>
          <button type="button" className="ew-mech-order-cta ew-primary" data-kind="3d-print" disabled={!gate3d.ok} title={gate3d.ok?t('mechOrder.place3dOrder'):gate3d.reason}
            onClick={()=>{if(gate3d.ok)openOrder(session,'3d-print',model)}}>{t('mechOrder.place3dOrder')}</button>
          <button type="button" className="ew-mech-order-cta ew-primary" data-kind="cnc" disabled={!gateCnc.ok} title={gateCnc.ok?t('mechOrder.placeCncOrder'):gateCnc.reason}
            onClick={()=>{if(gateCnc.ok)openOrder(session,'cnc',model)}}>{t('mechOrder.placeCncOrder')}</button>
        </>
      })()}
</div>
    {catalog?.notice && <p role="status">{catalog.notice}</p>}
    {message && <p role="status">{message}</p>}
    <section className="ew-pane ew-model" aria-label={t('mech.mechanicalModelPreview')}>
      {model ? <ModelPreview model={model} files={files} session={session}/> :
        <div className="ew-stage"><div className="ew-message" role="status">{!catalog?t('mech.lookingForMechanicalModels'):catalog.notice?t('mech.selectAnotherModelFolder'):source.folder?t('mech.noPreviewable3dModelWas2'):t('mech.noPreviewable3dModelWas')}</div></div>}
    </section>
  </section>
}
