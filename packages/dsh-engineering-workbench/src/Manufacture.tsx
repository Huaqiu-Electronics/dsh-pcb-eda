import { useEffect,useState } from 'react'
import { loadBom,messageOf,type BomRecord } from '../../dsh-hardware-ui/src/client/transport'

export function Manufacture({path,cwd,session,reference,location,select,order,ask}:{
  path:string; cwd:string; session:string; reference:string; location?:string; select:(v:string)=>void; order:()=>void; ask:()=>void
}) {
  const [rows,setRows] = useState<readonly BomRecord[]>([])
  const [message,setMessage] = useState('')
  useEffect(()=>{
    const ctrl = new AbortController()
    setRows([]);setMessage('正在读取物料清单…')
    loadBom(path,{cwd,session,signal:ctrl.signal}).then(bom=>{
      if (!ctrl.signal.aborted) {setRows(bom.rows);setMessage(bom.rows.length?'':'该原理图没有物料记录。')}
    }).catch(e=>{if(!ctrl.signal.aborted)setMessage(messageOf(e))})
    return ()=>ctrl.abort()
  },[path,cwd,session])
  const part = rows.find(r=>r.references.some(ref=>ref.toUpperCase()===reference.toUpperCase()))
  return <section className="ew-manufacture"><header><strong>物料清单</strong><button onClick={order}>报价与下单 ↗</button></header>
    {message && <p role="status">{message}</p>}
    <div className="ew-table-wrap"><table><thead><tr><th>位号</th><th>值</th><th>数量</th><th>封装</th></tr></thead><tbody>
    {rows.map(r=><tr key={r.references.join(',')} data-selected={r===part}><td><button onClick={()=>select(r.references[0] || '')}>{r.references.join(', ')}</button></td><td>{r.value}</td><td>{r.quantity}</td><td>{r.footprint}</td></tr>)}
    </tbody></table></div>
    {part ? <footer><label>位号 <select aria-label="物料位号" value={reference} onChange={e=>select(e.target.value)}>{part.references.map(ref=><option key={ref}>{ref}</option>)}</select></label>
      <span>{part.value} · {part.footprint}</span><span>{location || '当前 PCB 未匹配到位置'}</span><button onClick={ask}>询问助手</button></footer>
      : reference && !message && <p>此清单未找到 {reference}</p>}
  </section>
}
