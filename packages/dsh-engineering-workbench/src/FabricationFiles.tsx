import { useEffect, useState } from 'react'
import { basename } from './files'
import { manufacturingRequest } from './procurement'

export function FabricationFiles({tab, board}: {tab:'Gerber'|'坐标文件';board:string}) {
  const [layers,setLayers] = useState<{name:string;bytes:number}[]>([])
  const [layer,setLayer] = useState('')
  const [svg,setSvg] = useState('')
  const [note,setNote] = useState('')
  const [file,setFile] = useState<File>()
  const [text,setText] = useState('')
  const [status,setStatus] = useState('')
  const [layerError,setLayerError] = useState('')
  useEffect(() => {
    if (tab !== 'Gerber' || !board || file) return
    const ctrl = new AbortController()
    setLayerError('')
    manufacturingRequest<{layers:typeof layers}>('layers',{path:board},ctrl.signal).then(data => {
      if (ctrl.signal.aborted) return
      setLayers(data.layers)
      setLayer(data.layers.find(f => /F[._-]Cu|\.gtl$/i.test(f.name))?.name || data.layers[0]?.name || '')
      if (!data.layers.length) setLayerError('此板没有导出的 Gerber 图层。')
    }).catch(e => {if (!ctrl.signal.aborted) setLayerError(String(e.message))})
    return () => ctrl.abort()
  },[board,tab,file])
  useEffect(() => {
    const ctrl = new AbortController()
    setSvg('');setText('');setNote('')
    if (!board && !file) {setStatus('选择板文件或打开本机文件。');return}
    async function load() {
      if (file && file.size > 16*1024*1024) throw new Error('单个预览文件上限为 16 MiB。')
      if (tab === '坐标文件') {
        const value = file ? await file.text() : (await manufacturingRequest<{text:string}>('positions',{path:board},ctrl.signal)).text
        if (!ctrl.signal.aborted) {setText(value);setStatus(value ? '' : '坐标文件为空。')}
      } else {
        if (!file && !layer) return
        const data = file ? await manufacturingRequest<{svg:string;warnings:string[]}>('local-gerber',{text:await file.text()},ctrl.signal)
          : await manufacturingRequest<{svg:string;warnings:string[]}>('gerber',{path:board,layer},ctrl.signal)
        if (!ctrl.signal.aborted) {setSvg(data.svg);setNote(data.warnings.join(' · '));setStatus('')}
      }
    }
    setStatus(tab === 'Gerber' ? '正在准备 Gerber 图层…' : '正在读取坐标文件…')
    load().catch(e => {if (!ctrl.signal.aborted) setStatus(String(e.message))})
    return () => ctrl.abort()
  },[tab,board,layer,file])
  const gerber = tab === 'Gerber'
  return <section className="ew-fab-file" aria-label={tab+'预览'}>
    <header>
      {gerber && !file && layers.length > 0 && <label>图层 <select value={layer} onChange={e=>setLayer(e.target.value)}>{layers.map(f=><option key={f.name}>{f.name}</option>)}</select></label>}
      {!gerber && !file && board && <strong>{basename(board).replace(/\.kicad_pcb$/i,'-positions.csv')}</strong>}
      <label className="ew-model-picker">打开{gerber?'Gerber':'坐标'}文件<input type="file" aria-label={'打开'+tab+'文件'} accept={gerber?'.gbr,.ger,.gtl,.gbl,.gts,.gbs,.gto,.gbo,.gtp,.gbp,.gko,.gm1,.drl,.xln':'.csv,.pos,.txt,.tsv'} onChange={e=>{
        if(e.target.files?.[0])setFile(e.target.files[0])
        e.target.value=''
      }}/></label>
      {file && <><span>{file.name}</span><button onClick={()=>setFile(undefined)}>返回工程文件</button></>}
    </header>
    {(status || (!file && layerError)) && <p role="status">{(!file && layerError) || status}</p>}
    {svg && <div className="ew-gerber"><img alt={file?.name || layer} src={'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg)}/></div>}
    {note && <p role="status">图层解析提示　{note}</p>}
    {text && <pre className="ew-coordinates" tabIndex={0}>{text}</pre>}
  </section>
}
