import { useMemo, useRef, useState, type ReactNode } from 'react'
import type { BomRecord } from '../../dsh-hardware-ui/src/client/transport'
import { basket, bestOffer, originalMpn, rowKey, type Candidate, type MatchTable } from './procurement'

const columns = [
  ['value', '名称 / 值', 140, '器件信息'],
  ['refs', '位号', 132, '器件信息'],
  ['qty', '数量/板', 72, '器件信息'],
  ['footprint', '封装', 146, '器件信息'],
  ['original', '原厂型号', 152, '器件信息'],
  ['status', '匹配状态', 104, '采购方案'],
  ['mpn', '采购型号', 168, '采购方案'],
  ['maker', '制造商', 120, '采购方案'],
  ['vendor', '供应商', 120, '采购方案'],
  ['sku', '供应商料号', 140, '采购方案'],
  ['stock', '库存', 78, '采购方案'],
  ['moq', '起订量', 78, '采购方案'],
  ['unit', '单价', 92, '采购方案'],
  ['batch', '同型号合购', 140, '采购方案'],
] as const
type Id = typeof columns[number][0]
type Column = typeof columns[number]
type Layout = { id:Id; width:number }[]
const byId = new Map<Id,Column>(columns.map(c=>[c[0],c]))
const defaults = ():Layout => columns.map(([id,,width])=>({id,width}))
const storeKey = '@huaqiu/dsh-engineering-workbench/bom-columns-v1'
const min = 64, max = 720
const clamp = (width:number) => Math.max(min, Math.min(max,Math.round(width)))

function readLayout():Layout {
  try {
    const saved:unknown = JSON.parse(localStorage.getItem(storeKey) || 'null')
    if (!Array.isArray(saved)) return defaults()
    const layout:Layout = []
    for (const item of saved) {
      if (!byId.has(item?.id) || !Number.isFinite(item.width) || layout.some(c=>c.id===item.id)) continue
      layout.push({id:item.id,width:clamp(item.width)})
    }
    return [...layout,...defaults().filter(c=>!layout.some(item=>item.id===c.id))]
  } catch { return defaults() }
}

const money = (n:number, digits=2) => '¥'+n.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:digits})
interface Props {
  rows:readonly BomRecord[]; matches:MatchTable; reference:string; quantity:number; busy:boolean; saving?:boolean
  summary:ReturnType<typeof basket>; select:(ref:string)=>void; choose:(key:string,part?:Candidate)=>void
}
export function BomGrid({rows,matches,reference,quantity,busy,saving,summary,select,choose}:Props) {
  const [layout,setLayout] = useState(readLayout)
  const [query,setQuery] = useState('')
  const [drop,setDrop] = useState<Id>()
  const dragged = useRef<Id>()
  const resizing = useRef<{id:Id;x:number;width:number;pointer:number}>()
  function save(next:Layout) {
    setLayout(next)
    try {localStorage.setItem(storeKey,JSON.stringify(next))} catch { /* The current layout still works without storage. */ }
  }
  function sized(id:Id, width:number) {return layout.map(c=>c.id===id ? {...c,width:clamp(width)} : c)}
  function move(id:Id, target:Id) {
    const from=layout.findIndex(c=>c.id===id), to=layout.findIndex(c=>c.id===target)
    if (from<0 || to<0 || from===to) return
    const next=[...layout]
    next.splice(to,0,...next.splice(from,1))
    save(next)
  }
  const groups:{label:string;count:number;first:Id}[]=[]
  for (const col of layout) {
    const label=byId.get(col.id)![3]
    const last=groups.at(-1)
    if(last?.label===label) last.count++
    else groups.push({label,count:1,first:col.id})
  }
  const visible=useMemo(()=>{
    const term=query.trim().toLowerCase()
    if (!term) return rows
    return rows.filter(r=>[r.value,rowKey(r),r.footprint,originalMpn(r),...(matches[rowKey(r)]?.candidates??[]).map(p=>p.mpn)]
      .some(s=>s.toLowerCase().includes(term)))
  },[query,rows,matches])
  return <div className="ew-bom-grid">
    <div className="ew-bom-bar"><strong>物料清单</strong><span>{query.trim()?visible.length+' / ':''}{rows.length} 项</span>
      <input type="search" value={query} aria-label="筛选 BOM" placeholder="查找位号、型号或封装" onChange={e=>setQuery(e.target.value)}/>
      <button type="button" onClick={()=>save(defaults())} title="恢复默认列宽和顺序">重置列</button>
    </div>
    <div className="ew-bom-scroll" tabIndex={0} aria-label="物料清单，可横向滚动">
    <table className="ew-bom-table" aria-label="BOM 明细" style={{width:layout.reduce((n,c)=>n+c.width,0)}}>
      <colgroup>{layout.map(c=><col key={c.id} style={{width:c.width}}/>)}</colgroup>
      <thead><tr className="ew-bom-groups">{groups.map(g=><th key={g.first} colSpan={g.count} data-group={g.label}>{g.label}</th>)}</tr>
      <tr>{layout.map(({id,width},index)=>{
        const label=byId.get(id)![1]
        const from=layout.findIndex(c=>c.id===dragged.current)
        const edge=drop===id && from>=0 && from!==index ? (from<index?'after':'before') : undefined
        return <th scope="col" key={id} data-col={id} data-drop={edge}
          onDragOver={e=>{if(dragged.current){e.preventDefault();e.dataTransfer.dropEffect='move';setDrop(id)}}}
          onDrop={e=>{e.preventDefault();if(dragged.current)move(dragged.current,id);dragged.current=undefined;setDrop(undefined)}}>
          <span className="ew-bom-heading" draggable tabIndex={0} title={label+' · 拖动换序，Alt + 左右键移动'}
            onDragStart={e=>{dragged.current=id;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',label)}}
            onDragEnd={()=>{dragged.current=undefined;setDrop(undefined)}}
            onKeyDown={e=>{
              if (!e.altKey || !['ArrowLeft','ArrowRight'].includes(e.key)) return
              e.preventDefault()
              const target=layout[index+(e.key==='ArrowLeft'?-1:1)]
              if(target)move(id,target.id)
            }}>{label}</span>
          <span className="ew-bom-resize" role="separator" tabIndex={0} aria-orientation="vertical" aria-label={label+'列宽'}
            aria-valuemin={min} aria-valuemax={max} aria-valuenow={width} title="拖动调整列宽，双击恢复默认宽度"
            onPointerDown={e=>{
              if(e.button!==0)return
              e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId)
              resizing.current={id,x:e.clientX,width,pointer:e.pointerId}
            }}
            onPointerMove={e=>{
              const start=resizing.current
              if(start?.id===id && start.pointer===e.pointerId)setLayout(sized(id,start.width+e.clientX-start.x))
            }}
            onPointerUp={e=>{
              const start=resizing.current
              if(start?.id===id && start.pointer===e.pointerId)save(sized(id,start.width+e.clientX-start.x))
              resizing.current=undefined
            }}
            onLostPointerCapture={()=>{if(resizing.current?.id===id){setLayout(sized(id,resizing.current.width));resizing.current=undefined}}}
            onDoubleClick={()=>save(sized(id,byId.get(id)![2]))}
            onKeyDown={e=>{
              if (!['ArrowLeft','ArrowRight'].includes(e.key)) return
              e.preventDefault();save(sized(id,width+(e.key==='ArrowLeft'?-8:8)))
            }}/>
        </th>
      })}</tr></thead>
      <tbody>{visible.map(row=>{
        const key=rowKey(row), match=matches[key], chosen=match?.selected
        const options=(match?.candidates??[]).map(p=>({p,price:bestOffer(p,row.quantity*quantity)}))
        const pending=!chosen ? options.find(o=>o.price) : undefined
        const candidate=chosen??pending?.p, price=summary.priceFor(chosen)??pending?.price
        const status=row.dnp?'不装配':match?.error?'查询失败':chosen?(price?'已匹配':'未报价'):options.length?'待确认':match?'无匹配':busy?'匹配中':'待查询'
        const cells:Record<Id,ReactNode>={
          value:row.value,refs:<button className="ew-bom-ref" title={key} onClick={()=>select(row.references[0] || '')}>{key}</button>,
          qty:row.quantity,footprint:row.footprint,original:originalMpn(row),
          status:<span className="ew-bom-status" title={match?.error || (chosen && !price?'库存不足或缺少人民币阶梯价':status)} data-state={status}>{status}</span>,
          mpn:!row.dnp && options.length>0 && <select disabled={saving} aria-label={key+' 采购型号'} title={[candidate?.mpn,candidate?.package,candidate?.huaqiuPn].filter(Boolean).join(' · ')}
            value={chosen ? options.findIndex(o=>o.p===chosen) : ''} onChange={e=>choose(key,e.target.value===''?undefined:options[Number(e.target.value)]?.p)}>
            <option value="">{pending?'候选 · '+pending.p.mpn:'确认候选型号'}</option>
            {options.map(({p,price},i)=><option key={i} value={i}>{p.mpn} · {p.manufacturer} · {p.package || '封装未提供'} · {price?money(price.unit,6):'无足量人民币报价'}</option>)}</select>,
          maker:candidate?.manufacturer,vendor:price?.offer.vendor,sku:price?.offer.sku,stock:price?.offer.stock,
          moq:price && (price.offer.moq||1),unit:price && money(price.unit,6),
          batch:chosen && price && (price.count+' 件 · '+money(price.cost)),
        }
        return <tr key={key} data-selected={row.references.some(ref=>ref.toUpperCase()===reference.toUpperCase())}
          onClick={e=>{if(!(e.target as HTMLElement).closest('button,select'))select(row.references[0] || '')}}>
          {layout.map(({id})=>{
            const content=cells[id]
            return <td key={id} data-col={id} title={typeof content==='string'?content:undefined}>{content!=null && content!==false && content!=='' ? content : <span className="ew-bom-empty">—</span>}</td>
          })}
        </tr>
      })}</tbody>
    </table>
    {rows.length>0 && !visible.length && <p role="status">没有匹配的物料。</p>}
    </div>
  </div>
}
