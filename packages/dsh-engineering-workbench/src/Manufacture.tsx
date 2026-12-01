import { useEffect, useMemo, useState } from 'react'
import { type BomRecord } from '../../dsh-hardware-ui/src/client/transport'
import { BomGrid } from './BomGrid'
import { FabricationFiles } from './FabricationFiles'
import { restoreMatches, snapshotLines, type SavedBom } from './bom-snapshot'
import { bomCsv, downloadBom } from './bom-export'
import { basket,manufacturingRequest,matchRow,readManufacturingBom,rowKey,searchTerm,type Candidate,type MatchTable } from './procurement'

export const manufacturingTabs = ['BOM','Gerber','坐标文件'] as const
export type ManufacturingTab = typeof manufacturingTabs[number]
interface Props {
  tab:ManufacturingTab; path:string; board:string; boardKey?:string; cwd:string; session:string; reference:string; location?:string
  select:(v:string)=>void; order:()=>void; ask:()=>void
}
const money = (n:number, digits=2) => '¥'+n.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:digits})

export function Manufacture({tab,path,board,boardKey=board,cwd,session,reference,location,select,order,ask}:Props) {
  const [rows,setRows] = useState<readonly BomRecord[]>([])
  const [loading,setLoading]=useState(!!path)
  const [message,setMessage] = useState('')
  const [quantity,setQuantity] = useState(5)
  const [run,setRun] = useState(0)
  const [matches,setMatches] = useState<MatchTable>({})
  const [busy,setBusy] = useState(false)
  const [builtIn,setBuiltIn] = useState(false)
  const [quotes,setQuotes] = useState({pcb:'待查询',smt:'待查询'})
  const [queriedAt,setQueriedAt]=useState('')
  const [saved,setSaved]=useState<Pick<SavedBom,'version'|'savedAt'>>()
  const [saving,setSaving]=useState(false)
  const [dirty,setDirty]=useState(false)
  const [saveError,setSaveError]=useState('')
  useEffect(()=>{
    if (!path) {setMessage('请选择原理图以生成 BOM。');return}
    const ctrl = new AbortController()
    setLoading(true)
    setMessage('正在从原理图生成 BOM…')
    readManufacturingBom(path,cwd,session,ctrl.signal).then(bom=>{
      if (ctrl.signal.aborted)return
      setRows(bom.rows);setBuiltIn(bom.builtIn)
      let message=bom.warning || (bom.rows.length?'':'该原理图没有物料记录。')
      if(bom.saved){
        const previous=bom.saved
        const restored=restoreMatches(bom.rows,previous)
        setSaved({version:previous.version,savedAt:previous.savedAt});setMatches(restored.matches)
        setQuantity(previous.quantity);setQueriedAt(previous.queriedAt)
        if(previous.boardKey===boardKey)setQuotes(previous.quotes)
        if(restored.changed){
          message=[message,'原理图物料已变更，仅恢复了未变更行的采购结果。'].filter(Boolean).join(' ')
          setDirty(true)
        }
      }
      setMessage(message)
    }).catch(e=>{if(!ctrl.signal.aborted)setMessage(String(e.message))}).finally(()=>{if(!ctrl.signal.aborted)setLoading(false)})
    return ()=>ctrl.abort()
  },[path,cwd,session,boardKey])

  useEffect(()=>{
    if (!run) return
    const ctrl = new AbortController()
    setQuotes({pcb:board?'查询中…':'请选择板文件',smt:board?'查询中…':'请选择板文件'})
    if (board) for (const kind of ['pcb','smt'] as const) {
      manufacturingRequest<{total:number}>(kind,{path:board,quantity},ctrl.signal).then(q=>{
        if (!ctrl.signal.aborted) setQuotes(prev=>({...prev,[kind]:money(q.total)}))
      }).catch(e=>{ if (!ctrl.signal.aborted) setQuotes(prev=>({...prev,[kind]:'未报价 · '+e.message})) })
    }
    return ()=>ctrl.abort()
  },[run,quantity,board])

  useEffect(()=>{
    if (!run || !rows.length || builtIn) return
    const ctrl = new AbortController()
    const groups = new Map<string,BomRecord[]>()
    for (const row of rows.filter(r=>!r.dnp)) {
      const query=searchTerm(row)
      groups.set(query,[...(groups.get(query) || []),row])
    }
    const jobs = [...groups]
    async function worker() {
      while (!ctrl.signal.aborted && jobs.length) {
        const [query,group] = jobs.shift()!
        let candidates:Candidate[] = [], error=''
        try {
          if (query) ({candidates}=await manufacturingRequest<{candidates:Candidate[]}>('parts',{query},ctrl.signal))
        } catch(e) {error=e instanceof Error ? e.message : String(e)}
        if (ctrl.signal.aborted) return
        setMatches(prev=>{
          const next={...prev}
          for (const row of group) {
            const key=rowKey(row), match=matchRow(row,candidates)
            const chosen=prev[key]?.selected
            const retained=candidates.find(p=>p.mpn===chosen?.mpn && p.manufacturerId===chosen?.manufacturerId)
            next[key]={...match,selected:retained || match.selected,error}
          }
          return next
        })
      }
    }
    setBusy(true)
    Promise.all([worker(),worker()]).then(()=>{if(!ctrl.signal.aborted)setBusy(false)})
    return ()=>ctrl.abort()
  },[run,rows,builtIn])

  const summary=useMemo(()=>basket(rows,matches,quantity),[rows,matches,quantity])
  const part = rows.find(r=>r.references.some(ref=>ref.toUpperCase()===reference.toUpperCase()))
  const total=summary.covered ? money(summary.total)+(summary.covered<summary.lines?'（部分）':'') : queriedAt?'暂无已报价项':'待查询'
  const querying=busy || quotes.pcb==='查询中…' || quotes.smt==='查询中…'
  async function save(){
    setSaving(true);setSaveError('')
    try{
      const result=await manufacturingRequest<Pick<SavedBom,'version'|'savedAt'>>('save-bom',{path,version:saved?.version??null,
        snapshot:{schema:1,boardKey,quantity,queriedAt,quotes,lines:snapshotLines(rows,matches)}},new AbortController().signal)
      setSaved(result);setDirty(false)
    }catch(e){setSaveError('保存失败。'+(e instanceof Error?e.message:String(e)))}
    finally{setSaving(false)}
  }
  return <section className="ew-manufacture" data-manufacturing-tab={tab}>
    <header className="ew-pricing"><label>批量 <input aria-label="生产批量" type="number" min="1" max="100000" value={quantity} onChange={e=>{
      const n=e.target.valueAsNumber
      if(Number.isSafeInteger(n) && n>=1 && n<=100000 && n!==quantity){
        setQuantity(n);setDirty(true)
        if(!run)setQuotes({pcb:'待查询',smt:'待查询'})
      }
    }} disabled={saving || loading}/> 块</label><button onClick={()=>{setRun(n=>n+1);setQueriedAt(new Date().toISOString());setDirty(true)}} disabled={loading || querying || saving || builtIn || !rows.length && !board}>{busy?'正在匹配器件…':'查询华秋价格'}</button>
      <button disabled={!board} onClick={order}>报价与下单 ↗</button></header>
    {builtIn && <p role="status">已用内置接口读取原理图 BOM。请从系统托盘退出华秋 DSH 后重新打开，以启用制造报价。</p>}
    <dl className="ew-prices" aria-label="本批次报价">
      <div><dt>BOM 采购</dt><dd>{total}</dd>{queriedAt && summary.lines>0 && <small>{summary.covered}/{summary.lines} 行有价</small>}</div>
      <div><dt>PCB 裸板</dt><dd>{quotes.pcb}</dd></div><div><dt>SMT 贴装</dt><dd>{quotes.smt}</dd></div>
    </dl>
    {tab!=='BOM' ? <FabricationFiles key={tab+board} tab={tab} board={board}/> : <>
      {message && <p role="status">{message}</p>}
      <div className="ew-files">
        <button onClick={save} disabled={!rows.length || querying || saving || builtIn}>{saving?'保存中…':'保存 BOM'}</button>
        <button disabled={!rows.length || querying} onClick={()=>downloadBom(path,bomCsv(rows,matches,quantity,queriedAt))}>导出 CSV</button>
        <span role="status">{saveError || (dirty?'有未保存的更改':saved?'已保存 · '+new Date(saved.savedAt).toLocaleString('zh-CN'):'')}</span>
      </div>
      <BomGrid rows={rows} matches={matches} quantity={quantity} reference={reference} busy={busy} summary={summary}
        select={select} saving={saving} choose={(key,selected)=>{setDirty(true);setMatches(prev=>({...prev,[key]:{...prev[key]!,selected}}))}}/>
      {part && <footer><label>位号 <select aria-label="物料位号" value={reference} onChange={e=>select(e.target.value)}>{part.references.map(ref=><option key={ref}>{ref}</option>)}</select></label>
        <span>{location || '当前 PCB 未匹配到位置'}</span><button onClick={ask}>询问助手</button></footer>}
    </>}
  </section>
}
