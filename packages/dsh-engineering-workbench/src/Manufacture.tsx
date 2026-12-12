import { useEffect, useMemo, useState } from 'react'
import { intlLocale, t, translateMessage } from './i18n'
import { useLocale } from './use-locale'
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
const money = (n:number, digits=2) => '¥'+n.toLocaleString(intlLocale(),{minimumFractionDigits:2,maximumFractionDigits:digits})

export function Manufacture({tab,path,board,boardKey=board,cwd,session,reference,location,select,order,ask}:Props) {
  useLocale()
  const QUERYING = t('mfg.querying'), UNQUOTED = t('mfg.notSearched'), NO_BOARD = t('mfg.selectABoardFile')
  const [lines,setLines] = useState<readonly BomLine[]>()
  const rows = useMemo(() => lines ?? [], [lines])
  const [loading,setLoading]=useState(!!path)
  const [message,setMessage] = useState('')
  const [quantity,setQuantity] = useState(5)
  const [quoteRows,setQuoteRows] = useState<readonly {row:BomLine;query:string}[]>()
  const [matches,setMatches] = useState<MatchTable>({})
  const [busy,setBusy] = useState(false)
  const [builtIn,setBuiltIn] = useState(false)
  const [quotes,setQuotes] = useState({pcb:UNQUOTED,smt:UNQUOTED})
  const [queriedAt,setQueriedAt]=useState('')
  const [saved,setSaved]=useState<Pick<SavedBom,'version'|'savedAt'>>()
  const [saving,setSaving]=useState(false)
  const [dirty,setDirty]=useState(false)
  const [saveError,setSaveError]=useState('')
  useEffect(()=>{
    if (!path) {setMessage(t('mfg.selectASchematicToGenerate'));return}
    const ctrl = new AbortController()
    setLoading(true)
    setMessage(t('mfg.generatingTheBomFromThe'))
    readManufacturingBom(path,cwd,session,ctrl.signal).then(bom=>{
      if (ctrl.signal.aborted)return
      const loaded=bom.saved ? restoreRows(bom.rows,bom.saved) : bom.rows
      setLines(loaded)
      setBuiltIn(bom.builtIn)
      let message=bom.warning || (bom.rows.length?'':t('mfg.thisSchematicHasNoMaterial'))
      if(bom.saved){
        const previous=bom.saved
        const restored=restoreMatches(loaded,previous)
        setSaved({version:previous.version,savedAt:previous.savedAt});setMatches(restored.matches)
        setQuantity(previous.quantity);setQueriedAt(previous.queriedAt)
        if(previous.boardKey===boardKey)setQuotes(previous.quotes)
        if(restored.changed){
          message=[message,t('mfg.schematicMaterialsChangedOnlyProcurement')].filter(Boolean).join(' ')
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
    setQuotes({pcb:board?QUERYING:NO_BOARD,smt:board?QUERYING:NO_BOARD})
    if (board) for (const kind of ['pcb','smt'] as const) {
      manufacturingRequest<{total:number}>(kind,{path:board,quantity},ctrl.signal).then(q=>{
        if (!ctrl.signal.aborted) setQuotes(prev=>({...prev,[kind]:money(q.total)}))
      }).catch(e=>{ if (!ctrl.signal.aborted) setQuotes(prev=>({...prev,[kind]:t('mfg.unquoted')+translateMessage(e instanceof Error ? e.message : String(e))})) })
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
  const total=summary.covered ? money(summary.total)+(summary.covered<summary.lines?t('mfg.partial'):'') : queriedAt?t('mfg.noQuotedItemsYet'):UNQUOTED
  const querying=busy || quotes.pcb===QUERYING || quotes.smt===QUERYING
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
    }catch(e){setSaveError(t('mfg.savingFailed')+(e instanceof Error?translateMessage(e.message):String(e)))}
    finally{setSaving(false)}
  }
  return <section className="ew-manufacture" data-manufacturing-tab={tab}>
    <header className="ew-pricing"><label>{t('mfg.assemblies')} <input type="number" min="1" max="100000" value={quantity} onChange={e=>{
      const n=e.target.valueAsNumber
      if(Number.isSafeInteger(n) && n>=1 && n<=100000 && n!==quantity){
        setQuantity(n);setDirty(true)
        if(!quoteRows)setQuotes({pcb:UNQUOTED,smt:UNQUOTED})
      }
    }} disabled={saving || loading}/> {t('mfg.sets')}</label><button onClick={quote} disabled={loading || querying || saving || builtIn || !rows.length && !board}>{busy?t('mfg.matchingParts'):t('mfg.queryHuaqiuPrices')}</button>
      <button disabled={!board} onClick={order}>{t('mfg.quoteAndOrder')}</button></header>
    {builtIn && <p role="status">{t('mfg.theSchematicBomWasRead')}</p>}
    <dl className="ew-prices" aria-label={t('mfg.quotesForThisBatch')}>
      <div><dt>{t('mfg.bomPurchase')}</dt><dd>{total}</dd>{queriedAt && summary.lines>0 && <small>{summary.covered}/{summary.lines} {t('mfg.linesPriced')}</small>}</div>
      <div><dt>{t('mfg.barePcb')}</dt><dd>{quotes.pcb}</dd></div><div><dt>{t('mfg.smtAssembly')}</dt><dd>{quotes.smt}</dd></div>
    </dl>
    {tab!=='BOM' ? <FabricationFiles key={tab+board} tab={tab} board={board}/> : <>
      {message && (message!==t('mfg.thisSchematicHasNoMaterial') || !rows.length) && <p role="status">{message}</p>}
      <div className="ew-files">
        <button onClick={save} disabled={!rows.length || querying || saving || builtIn}>{saving?t('mfg.saving'):t('mfg.saveBom')}</button>
        <button disabled={!rows.length || querying} onClick={()=>downloadBom(path,bomCsv(rows,matches,quantity,queriedAt))}>{t('mfg.exportCsv')}</button>
        <span role="status">{saveError || (dirty?t('mfg.unsavedChanges'):saved?t('mfg.saved')+new Date(saved.savedAt).toLocaleString(intlLocale()):'')}</span>
      </div>
      <BomGrid rows={rows} matches={matches} quantity={quantity} reference={reference} busy={busy} summary={summary}
        select={select} editable={editable} add={editable ? add : undefined} choose={choose} edit={edit} nominate={nominate}/>
      {part && <footer><label>{t('bom.ref')} <select aria-label={t('mfg.partReference')} value={reference} onChange={e=>select(e.target.value)}>{boardReferences(part).map(ref=><option key={ref}>{ref}</option>)}</select></label>
        <span>{location || t('mfg.noPositionMatchedOnThe')}</span><button onClick={ask}>{t('mfg.askAssistant')}</button></footer>}
    </>}
  </section>
}
