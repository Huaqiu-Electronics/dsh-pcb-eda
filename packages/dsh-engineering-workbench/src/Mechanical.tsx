import { useEffect, useRef, useState } from 'react'
// This panel and the `.stl`/`.obj` document body draw the same file, so they
// mount it the same way: the product's own model document renderer owns the
// parsers, the unit conversion, the light rig and the disposal order. The panel
// keeps only what differs — which file the user picked and how it is reported.
import { DocumentRenderError, MAX_DOCUMENT_BYTES } from '../../dsh-hardware-ui/src/client/document/mount'
import { mountModelDocument } from '../../dsh-hardware-ui/src/client/document/model'
import { styles } from './styles'

/**
 * Say what went wrong the way the rest of this panel speaks.
 *
 * The document renderer reports typed reasons with English text meant for a
 * developer; a person who dragged the wrong file into a workbench panel needs
 * the next step, not the parser's sentence. Anything unrecognised keeps its own
 * message rather than being replaced by a vague one.
 */
function previewFailure(error: unknown): string {
  if (!(error instanceof DocumentRenderError)) {
    return String((error as { message?: unknown } | undefined)?.message ?? error)
  }
  switch (error.reason) {
    case 'toolarge': return '模型超过 32 MiB 预览上限。'
    case 'parse': return '这个文件无法解析为 STL 或 OBJ 模型。'
    case 'empty': return '文件里没有可预览的几何体。'
    case 'render': return '当前环境无法创建 3D 预览。'
    case 'timeout': return '预览超时，请重试。'
    case 'missing-companion': return `缺少文件 ${error.message}。`
    default: return error.message
  }
}

type Result<T> = {ok:true;value:T}|{ok:false;error:{code?:string;message?:string}}
interface Directory { entries:{name:string;type:string;size?:number}[]; truncated:boolean }
export interface WorkspaceModels {
  list(session:string,path:string,signal:AbortSignal):Promise<Result<Directory>>
  readBytes(session:string,path:string,options:Record<string,never>,signal:AbortSignal):Promise<Result<{data:Uint8Array<ArrayBuffer>;eof:boolean}>>
}
interface Model {name:string;path:string;size?:number;file?:File}
interface Catalog {models:Model[];notice?:string;folder?:string;folders?:string[]}
type Source={folder?:string;local?:Catalog}
const supported=(name:string)=>/\.(stl|obj)$/i.test(name)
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
        throw new Error(result.error.code==='workspace-file/not-found'?'找不到该文件夹，请切换目录。':result.error.message || '无法读取文件夹。')
      }
      incomplete ||= result.value.truncated
      for(const entry of result.value.entries){
        const child=path==='.'?entry.name:path.replace(/[/\\]+$/,'')+'/'+entry.name
        if(entry.type==='directory'){
          if(!folder && ['.git','node_modules'].includes(entry.name))continue
          const startsGroup=!group && /^(mechanical|mechnical)$/i.test(entry.name)
          if(startsGroup)named.add(child)
          pending.push({path:child,prefix:startsGroup?'':prefix+entry.name+'/',group:startsGroup?child:group})
        }else if(entry.type==='file' && supported(entry.name)){
          const key=group??path
          const models=groups.get(key)??[]
          models.push({name:group?prefix+entry.name:entry.name,path:child,size:entry.size})
          groups.set(key,models)
        }
      }
    }))
  }
  const priority=(dir:string)=>named.has(dir)?0:groups.get(dir)?.some(m=>/\.stl$/i.test(m.name))?1:2
  const folders=Array.from(new Set([...groups.keys(),...named])).sort((a,b)=>
    Number(!groups.has(a))-Number(!groups.has(b)) || priority(a)-priority(b) ||
    a.split('/').length-b.split('/').length || a.localeCompare(b,undefined,{numeric:true}))
  const resolved=folder??folders[0]
  return {folder:resolved,folders,models:sortModels(groups.get(resolved??'')??[]),
    notice:incomplete?'部分目录未能完整列出，可直接切换到对应子目录。':undefined}
}

function ModelPreview({model,files,session}:{model:Model;files?:WorkspaceModels;session:string}){
  const host=useRef<HTMLDivElement>(null)
  const [status,setStatus]=useState('正在读取模型…')
  useEffect(()=>{
    const controller=new AbortController()
    const {signal}=controller
    let preview:{dispose():void}|undefined
    async function load(){
      if((model.size??0)>MAX_DOCUMENT_BYTES)throw new Error('模型超过 32 MiB。')
      let buffer:ArrayBuffer
      if(model.file) buffer=await model.file.arrayBuffer()
      else{
        if(!files)throw new Error('当前会话无法读取模型。')
        const result=await files.readBytes(session,model.path,{},signal)
        if(!result.ok)throw new Error(result.error.message||'无法读取文件。')
        const {data,eof}=result.value
        if(!eof || data.byteLength>MAX_DOCUMENT_BYTES)throw new Error('模型超过预览上限或文件不完整。')
        buffer=data.slice().buffer
      }
      signal.throwIfAborted()
      // `path` decides which importer reads the bytes; a file picked in the
      // browser has no Host path, so its name stands in for one.
      const mounted=await mountModelDocument({
        bytes:new Uint8Array(buffer), path:model.path || model.name, container:host.current!, signal,
      })
      if(signal.aborted){mounted.dispose();return}
      preview=mounted
      setStatus('')
    }
    setStatus('正在读取模型…')
    load().catch(e=>{if(!signal.aborted)setStatus('无法预览模型。'+previewFailure(e))})
    return ()=>{controller.abort();preview?.dispose()}
  },[model,files,session])
  return <div className="ew-stage"><div className="ew-surface" ref={host}/>
    {status && <div className="ew-message" role="status">{status}</div>}</div>
}

export function Mechanical({files,sessionId}:{files?:WorkspaceModels;sessionId:string}){
  return <ModelBrowser key={sessionId} files={files} session={sessionId}/>
}
function ModelBrowser({files,session}:{files?:WorkspaceModels;session:string}){
  const [source,setSource]=useState<Source>({})
  const [draft,setDraft]=useState<string>()
  const [folders,setFolders]=useState<string[]>([])
  const [loaded,setLoaded]=useState<{source:Source;catalog:Catalog}>()
  const [selected,setSelected]=useState('')
  const picker=useRef<HTMLInputElement | null>(null)
  const catalog=source.local??(loaded?.source===source?loaded.catalog:undefined)
  const input=draft??source.folder??catalog?.folder??''
  const currentFolder=source.folder??catalog?.folder??''
  const model=catalog?.models.find(item=>item.name===selected)??catalog?.models[0]
  useEffect(()=>{
    if(source.local)return
    const controller=new AbortController()
    const list=files?scan(files,session,source.folder,controller.signal):Promise.reject(new Error('工作区目录不可用，请使用「浏览文件夹」。'))
    list.then(catalog=>{if(!controller.signal.aborted){
      if(!source.folder)setFolders(catalog.folders??[])
      setLoaded({source,catalog})
    }})
      .catch(e=>{if(!controller.signal.aborted)setLoaded({source,catalog:{models:[],notice:String(e.message||e)}})})
    return ()=>controller.abort()
  },[source,files,session])
  return <section className="ew" aria-label="结构设计" data-view="mechanical"><style>{styles}</style>
    <form className="ew-files ew-model-folder" onSubmit={e=>{e.preventDefault();if(input.trim())setSource({folder:input.trim()})}}>
      {folders.length>1 && <label>已定位目录 <select value={!source.local && folders.includes(currentFolder)?currentFolder:''} onChange={e=>{
        setDraft(undefined);setSelected('');setSource({folder:e.target.value})
      }}><option value="" disabled>选择目录</option>{folders.map(dir=><option key={dir} value={dir}>{dir}</option>)}</select></label>}
      <label>文件夹 <input value={input} title={input} onChange={e=>setDraft(e.target.value)} placeholder="工作区模型目录"/></label>
      <button type="submit" disabled={!input.trim()}>打开目录</button>
      <button type="button" onClick={()=>{setSource({});setSelected('');setDraft(undefined)}}>自动定位</button>
      <button type="button" onClick={()=>picker.current?.click()}>浏览文件夹</button>
      <input type="file" hidden multiple ref={el=>{picker.current=el;el?.setAttribute('webkitdirectory','')}} aria-label="选择本机文件夹" onChange={e=>{
        const entries=Array.from(e.target.files??[])
        e.target.value=''
        if(!entries.length)return
        const folder=entries[0]!.webkitRelativePath.split('/')[0]!
        const models=entries.filter(f=>supported(f.name)).map(file=>({file,path:file.webkitRelativePath,name:file.webkitRelativePath.slice(folder.length+1),size:file.size}))
        setDraft(undefined);setSource({folder,local:{models:sortModels(models)}});setSelected('')
      }}/>
    </form>
    <div className="ew-files"><label>结构件 <select value={model?.name??''} disabled={!model} onChange={e=>setSelected(e.target.value)}>
      {!model && <option value="">选择模型</option>}{catalog?.models.map(m=><option key={m.name} value={m.name}>{m.name}</option>)}</select></label>
      {model && <span>拖动旋转，滚轮缩放</span>}</div>
    {catalog?.notice && <p role="status">{catalog.notice}</p>}
    <section className="ew-pane ew-model" aria-label="结构件预览">
      {model ? <ModelPreview model={model} files={files} session={session}/> :
        <div className="ew-stage"><div className="ew-message" role="status">{!catalog?'正在查找结构件…':catalog.notice?'请选择其他模型目录。':source.folder?'此文件夹及其子目录中没有 STL 或 OBJ 模型。':'当前工作区中没有找到 STL 或 OBJ 模型。'}</div></div>}
    </section>
  </section>
}
