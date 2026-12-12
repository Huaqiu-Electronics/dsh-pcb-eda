import { useEffect, useMemo, useState } from 'react'
import { t, translateMessage } from './i18n'
import { useLocale } from './use-locale'
import { parseCsv } from './bom-csv'
import { basename } from './files'
import { manufacturingRequest } from './procurement'

function CoordinatesPreview({ text, filename }: {text:string;filename?:string}) {
  const records = useMemo(() => {
    const firstLine = text.split(/\r?\n/u, 1)[0] ?? ''
    const tabSeparated = /\.tsv$/i.test(filename ?? '') || (!/\.csv$/i.test(filename ?? '') && firstLine.includes('\t'))
    return parseCsv(text, tabSeparated ? '\t' : ',')
  }, [text, filename])
  const [header, ...rows] = records
  if (!header) return <p role="status">{t('fab.thePlacementFileHasNo')}</p>

  const delimited = !filename || /\.(csv|tsv)$/i.test(filename)
    || (header.length > 1 && rows.length > 0 && rows.every(row => row.length === header.length))
  if (!delimited) return <pre className="ew-coordinates" tabIndex={0}>{text}</pre>

  const width = rows.reduce((max, row) => Math.max(max, row.length), header.length)
  const columns = Array.from({ length: width }, (_, index) => {
    const label = header[index]?.trim() || t('fab.column') + String(index + 1)
    return { label, numeric: /^(?:pos[xy]|[xy]|rot(?:ation)?)$/iu.test(label) }
  })
  return <div className="ew-position-scroll" tabIndex={0} role="region" aria-label={t('fab.placementDataScrollable')}>
    <table className="ew-position-table" aria-label={t('fab.placementFileTable')}>
      <thead><tr>{columns.map(({ label, numeric }, index) => <th key={index} scope="col" data-numeric={numeric}>{label}</th>)}</tr></thead>
      <tbody>{rows.map((row, index) => <tr key={index}>
        {columns.map(({ numeric }, column) => <td key={column} data-numeric={numeric}>
          <span title={row[column]}>{row[column]}</span>
        </td>)}
      </tr>)}</tbody>
    </table>
  </div>
}

export function FabricationFiles({tab, board}: {tab:'Gerber'|'坐标文件';board:string}) {
  useLocale()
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
      if (!data.layers.length) setLayerError(t('fab.thisBoardHasNoExported'))
    }).catch(e => {if (!ctrl.signal.aborted) setLayerError(translateMessage(e instanceof Error ? e.message : String(e)))})
    return () => ctrl.abort()
  },[board,tab,file])
  useEffect(() => {
    const ctrl = new AbortController()
    setSvg('');setText('');setNote('')
    if (!board && !file) {setStatus(t('fab.selectABoardFileOr'));return}
    async function load() {
      if (file && file.size > 16*1024*1024) throw new Error(t('fab.thePreviewFileLimitIs'))
      if (tab === '坐标文件') {
        const value = file ? await file.text() : (await manufacturingRequest<{text:string}>('positions',{path:board},ctrl.signal)).text
        if (!ctrl.signal.aborted) {setText(value);setStatus(value.trim() ? '' : t('fab.thePlacementFileIsEmpty'))}
      } else {
        if (!file && !layer) return
        const data = file ? await manufacturingRequest<{svg:string;warnings:string[]}>('local-gerber',{text:await file.text()},ctrl.signal)
          : await manufacturingRequest<{svg:string;warnings:string[]}>('gerber',{path:board,layer},ctrl.signal)
        if (!ctrl.signal.aborted) {setSvg(data.svg);setNote(data.warnings.join(' · '));setStatus('')}
      }
    }
    setStatus(t(tab === 'Gerber' ? 'common.preparingGerberLayers' : 'common.readingThePlacementFile'))
    load().catch(e => {if (!ctrl.signal.aborted) setStatus(translateMessage(e instanceof Error ? e.message : String(e)))})
    return () => ctrl.abort()
  },[tab,board,layer,file])
  const gerber = tab === 'Gerber'
  const openLabel = t(gerber ? 'common.openGerberFile' : 'common.openPlacementFile')
  return <section className="ew-fab-file" aria-label={t(tab === 'Gerber' ? 'common.gerber' : 'common.placementFile') + t('workbench.preview')}>
    <header>
      {gerber && !file && layers.length > 0 && <label>{t('fab.layer')} <select value={layer} onChange={e=>setLayer(e.target.value)}>{layers.map(f=><option key={f.name}>{f.name}</option>)}</select></label>}
      {!gerber && !file && board && <strong>{basename(board).replace(/\.kicad_pcb$/i,'-positions.csv')}</strong>}
      <label className="ew-model-picker">{openLabel}<input type="file" aria-label={openLabel} accept={gerber?'.gbr,.ger,.gtl,.gbl,.gts,.gbs,.gto,.gbo,.gtp,.gbp,.gko,.gm1,.drl,.xln':'.csv,.pos,.txt,.tsv'} onChange={e=>{
        if(e.target.files?.[0])setFile(e.target.files[0])
        e.target.value=''
      }}/></label>
      {file && <><span>{file.name}</span><button onClick={()=>setFile(undefined)}>{t('fab.backToProjectFiles')}</button></>}
    </header>
    {(status || (!file && layerError)) && <p role="status">{(!file && layerError) || status}</p>}
    {svg && <div className="ew-gerber"><img alt={file?.name || layer} src={'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg)}/></div>}
    {note && <p role="status">{t('fab.layerParsingNote')}{note}</p>}
    {text.trim() && <CoordinatesPreview text={text} filename={file?.name} />}
  </section>
}
