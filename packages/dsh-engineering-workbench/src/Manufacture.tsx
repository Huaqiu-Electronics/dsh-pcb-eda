import { useEffect, useMemo, useState } from 'react'
import { BomGrid } from './BomGrid'
import { FabricationFiles } from './FabricationFiles'
import { restoreMatches, restoreRows, snapshotLines, type SavedBom } from './bom-snapshot'
import { bomCsv, downloadBom } from './bom-export'
import { boardReferences, manufacturerOf, originalMpn, rowKey, type BomLine } from './bom-rows'
import { basket,identity,manufacturingRequest,matchRow,readManufacturingBom,searchTerm,type Candidate,type MatchTable } from './procurement'

export const manufacturingTabs = ['BOM','Gerber','坐标文件'] as const
export type ManufacturingTab = typeof manufacturingTabs[number]
interface Props {
  tab:ManufacturingTab; path:string; board:string; boardKey?:string; cwd:string; session:string; reference:string; location?:string
  select:(v:string)=>void; order:()=>void; ask:()=>void
}
const money = (n:number, digits=2) => '¥'+n.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:digits})

export function Manufacture({tab,path,board,boardKey=board,cwd,session,reference,location,select,order,ask}:Props) {
  const [lines,setLines] = useState<readonly BomLine[]>()
  const rows = useMemo(() => lines ?? [], [lines])
  const [loading,setLoading]=useState(!!path)
  const [message,setMessage] = useState('')
  const [quantity,setQuantity] = useState(5)
  const [quoteRows,setQuoteRows] = useState<readonly {row:BomLine;query:string}[]>()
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
      const loaded=bom.saved ? restoreRows(bom.rows,bom.saved) : bom.rows
      setLines(loaded)
      setBuiltIn(bom.builtIn)
      let message=bom.warning || (bom.rows.length?'':'该原理图没有物料记录。')
      if(bom.saved){
        const previous=bom.saved
        const restored=restoreMatches(loaded,previous)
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
    if (!quoteRows) return
    const ctrl = new AbortController()
    setQuotes({pcb:board?'查询中…':'请选择板文件',smt:board?'查询中…':'请选择板文件'})
    if (board) for (const kind of ['pcb','smt'] as const) {
      manufacturingRequest<{total:number}>(kind,{path:board,quantity},ctrl.signal).then(q=>{
        if (!ctrl.signal.aborted) setQuotes(prev=>({...prev,[kind]:money(q.total)}))
      }).catch(e=>{ if (!ctrl.signal.aborted) setQuotes(prev=>({...prev,[kind]:'未报价 · '+e.message})) })
    }
    return ()=>ctrl.abort()
  },[quoteRows,quantity,board])

  useEffect(()=>{
    if (!quoteRows?.length || builtIn) return
    const ctrl = new AbortController()
    const groups = new Map<string,BomLine[]>()
    for (const {row,query} of quoteRows) {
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
            const current=prev[key]
            const preferred=current?.selected ?? current?.pending
            if (!preferred) {
              next[key]={...match,error}
              continue
            }
            const refreshed=candidates.find(part=>identity(part)===identity(preferred))
            const retained=refreshed ?? {...preferred,offers:[]}
            next[key]={candidates:refreshed?candidates:[retained,...candidates],error,
              selected:current?.selected?retained:undefined,pending:current?.pending?retained:undefined}
          }
          return next
        })
      }
    }
    setBusy(true)
    Promise.all([worker(),worker()]).then(()=>{if(!ctrl.signal.aborted)setBusy(false)})
    return ()=>ctrl.abort()
  },[quoteRows,builtIn])

  const summary=useMemo(()=>basket(rows,matches,quantity),[rows,matches,quantity])
  const part = rows.find(r=>!r.manual && boardReferences(r).some(ref=>ref.toUpperCase()===reference.toUpperCase()))
  const total=summary.covered ? money(summary.total)+(summary.covered<summary.lines?'（部分）':'') : queriedAt?'暂无已报价项':'待查询'
  const querying=busy || quotes.pcb==='查询中…' || quotes.smt==='查询中…'
  const editable=!!lines && !loading && !querying && !saving && !builtIn

  function quote() {
    setQuoteRows(rows.filter(row=>!row.dnp).map(row=>{
      const match=matches[rowKey(row)]
      return {row,query:(match?.selected ?? match?.pending)?.mpn ?? searchTerm(row)}
    }))
    setQueriedAt(new Date().toISOString())
    setDirty(true)
  }

  function add(row:BomLine) {
    setLines(previous=>[...(previous??[]),row])
    setDirty(true)
  }

  function edit(row:BomLine, update:BomLine) {
    const next=row.manual ? update : {...update,source:row.source??row}
    const previousKey=rowKey(row)
    const nextKey=rowKey(next)
    const materialChanged=row.value!==next.value || row.footprint!==next.footprint
      || originalMpn(row)!==originalMpn(next) || manufacturerOf(row)!==manufacturerOf(next)
    setLines(previous=>previous?.map(line=>line===row?next:line))
    if (materialChanged || previousKey!==nextKey) setMatches(previous=>{
      const match=previous[previousKey]
      const changed={...previous}
      delete changed[previousKey]
      if (!materialChanged && match) changed[nextKey]=match
      return changed
    })
    setDirty(true)
  }

  function nominate(key:string,part:Candidate,candidates:Candidate[]) {
    setMatches(previous=>({...previous,[key]:{candidates,pending:part}}))
    setQueriedAt(new Date().toISOString())
    setDirty(true)
  }

  function choose(key:string,part:Candidate) {
    setMatches(previous=>({...previous,[key]:{candidates:previous[key]?.candidates??[part],selected:part}}))
    setDirty(true)
  }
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
    <header className="ew-pricing"><label>生产套数 <input type="number" min="1" max="100000" value={quantity} onChange={e=>{
      const n=e.target.valueAsNumber
      if(Number.isSafeInteger(n) && n>=1 && n<=100000 && n!==quantity){
        setQuantity(n);setDirty(true)
        if(!quoteRows)setQuotes({pcb:'待查询',smt:'待查询'})
      }
    }} disabled={saving || loading}/> 套</label><button onClick={quote} disabled={loading || querying || saving || builtIn || !rows.length && !board}>{busy?'正在匹配器件…':'查询华秋价格'}</button>
      <button disabled={!board} onClick={order}>报价与下单 ↗</button></header>
    {builtIn && <p role="status">已用内置接口读取原理图 BOM。请从系统托盘退出华秋 DSH 后重新打开，以启用制造报价。</p>}
    <dl className="ew-prices" aria-label="本批次报价">
      <div><dt>BOM 采购</dt><dd>{total}</dd>{queriedAt && summary.lines>0 && <small>{summary.covered}/{summary.lines} 行有价</small>}</div>
      <div><dt>PCB 裸板</dt><dd>{quotes.pcb}</dd></div><div><dt>SMT 贴装</dt><dd>{quotes.smt}</dd></div>
    </dl>
    {tab!=='BOM' ? <FabricationFiles key={tab+board} tab={tab} board={board}/> : <>
      {message && (message!=='该原理图没有物料记录。' || !rows.length) && <p role="status">{message}</p>}
      <div className="ew-files">
        <button onClick={save} disabled={!rows.length || querying || saving || builtIn}>{saving?'保存中…':'保存 BOM'}</button>
        <button disabled={!rows.length || querying} onClick={()=>downloadBom(path,bomCsv(rows,matches,quantity,queriedAt))}>导出 CSV</button>
        <span role="status">{saveError || (dirty?'有未保存的更改':saved?'已保存 · '+new Date(saved.savedAt).toLocaleString('zh-CN'):'')}</span>
      </div>
      <BomGrid rows={rows} matches={matches} quantity={quantity} reference={reference} busy={busy} summary={summary}
        select={select} editable={editable} add={editable ? add : undefined} choose={choose} edit={edit} nominate={nominate}/>
      {part && <footer><label>位号 <select aria-label="物料位号" value={reference} onChange={e=>select(e.target.value)}>{boardReferences(part).map(ref=><option key={ref}>{ref}</option>)}</select></label>
        <span>{location || '当前 PCB 未匹配到位置'}</span><button onClick={ask}>询问助手</button></footer>}
    </>}
  </section>
}
