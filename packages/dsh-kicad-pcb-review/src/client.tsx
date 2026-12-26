import { useEffect, useState } from 'react'
import { openFinding } from '../../dsh-kicad-schematic-review/src/client/index.js'
import { resultForTurn, type ReviewChat, type ReviewTurn } from '../../dsh-kicad-schematic-review/src/client/turn-review.js'
import type { ReviewLocation } from '../../dsh-kicad-schematic-review/src/review-result.js'
import { areas, states, PUBLISH_TOOL, type BoardLocation, type PcbReview } from './result.js'
import { loadReviewDetails, type ReviewFiles } from './review-details.js'

interface Client {
  effect(callback: () => () => void, label: string): void
  sidebarRight: { mounted?: { getSnapshot(): string | null }; openTab(kind: string, options: Record<string, unknown>): void }
  remote?: { workspaceFiles: ReviewFiles }
  slots: {
    inject(name: string, callback: () => () => void): () => void
    register(spec: { name: string; id: string; order: number }, component: unknown): () => void
  }
}
interface TurnProps {
  sessionId?: string
  turn?: ReviewTurn
  useChat?<T>(selector: (snapshot: ReviewChat) => T): T
}

export function pcbReviewForTurn(turn: ReviewTurn | undefined, chat: ReviewChat | undefined) {
  return resultForTurn<PcbReview>(turn, chat, PUBLISH_TOOL, 'last-publish')
}

export function locatePcbFinding(sidebar: Client['sidebarRight'], session: string | undefined,
  review: PcbReview, locations: readonly BoardLocation[]) {
  if (!session || sidebar.mounted?.getSnapshot() !== session || !locations.length) return false
  sidebar.openTab('huaqiu-engineering-workbench-review', {
    revealIfOpened: true,
    params: { view: 'review', project: review.projectPath, path: review.boardPath,
      requestId: globalThis.crypto.randomUUID(), pcbFocus: { revision: review.revision,
        points: locations.slice(0, 512).map(({ x, y, layer, uuid, reference, pad }) => ({ x, y, layer, uuid, reference, pad })),
        ...(review.projectPath ? { switchProject: true } : {}) } },
  })
  return true
}

const sourceLabel = { drc: '原生 DRC', unconnected: '未连接', parity: '原理图一致性', layout: '布局复核' }
const filters = ['all', 'layout', 'drc', 'unconnected', 'parity'] as const
const severityLabel = { error: '错误', warning: '警告', excluded: '已排除', high: '高优先级', medium: '中优先级', low: '低优先级' }
const cardStyle = `
.hq-pcb-review {margin-block:18px;border:2px solid var(--dsw-alias-border-l2,#c4cabb);border-radius:10px;overflow:hidden}
.hq-pcb-review header,.hq-pcb-review details,.hq-pcb-review footer {padding:10px 14px}
.hq-pcb-review header {background:var(--dsw-alias-bg-layer-2,#edf2ec)}
.hq-pcb-review h3,.hq-pcb-review p {margin:0 0 5px;overflow-wrap:anywhere}
.hq-pcb-review small {opacity:.85}
.hq-pcb-review details {border-top:1px solid var(--dsw-alias-border-l2,#c4cabb)}
.hq-pcb-review summary {cursor:pointer;overflow-wrap:anywhere}
.hq-pcb-review details[open] > summary {margin-bottom:8px}
.hq-pcb-review button {cursor:pointer;font:inherit;margin:4px 6px 0 0;padding:4px 8px;border-radius:5px;color:inherit;background:var(--dsw-alias-bg-layer-2,#edf2ec);border:1px solid var(--dsw-alias-border-l2,#b5c3b6)}
.hq-pcb-review button[aria-pressed=true] {font-weight:700;background:var(--dsw-alias-button-primary-dimmed,#d4ead9)}
`

const diffLabels = { savedOnly:'仅保存版', refilledOnly:'仅重铺后', both:'两次均有' }
const ruleLabels: Record<string,string> = {
  clearance:'间距违规', lib_footprint_issues:'封装库访问问题', lib_footprint_mismatch:'封装与库不一致',
  silk_overlap:'丝印重叠', silk_over_copper:'丝印覆盖露铜', silk_edge_clearance:'丝印与板边间距',
  missing_footprint:'缺少封装', extra_footprint:'额外封装', net_conflict:'网络不一致', unconnected_items:'未连接',
}
function ReviewSummary({review}: {review:PcbReview}) {
  const {environment:env,comparison:d,fabrication:fab,coverage} = review
  if (!env) return null
  return <>
    {d && <p>保存版 {d.saved} · 重铺后 {d.refilled} · 仅保存版 {d.resolved} · 仅重铺后 {d.added}</p>}
    {review.comparisonError && <p>重铺对照未完成。{review.comparisonError}</p>}
    <details><summary>工程环境与制造输出 · KiCad {env.version || '版本未知'} · 库提示 {env.libraries.length} · 字体提示 {env.fonts.length}</summary>
      <p>同名工程 {env.project?'有':'无'} · 原理图 {env.schematic?'有':'无'} · 自定义规则文件 {env.rules?'有':'无'} · 叠层 {env.stackup?'有':'未提供'} · 工程封装库表 {env.projectLibraryTable?'有':'无'}</p>
      {review.parityError && <p>{review.parityError}</p>}
      {env.libraries.length>0 && <p>需核对的库 {env.libraries.join('、')}</p>}
      {env.fonts.map(line=><p key={line}>{line}</p>)}
      <p>{fab ? '临时导出 Gerber '+fab.layers.length+' 层 · 钻孔文件 '+fab.drillFiles+' 份 · '+(fab.issues.join('、') || '文件结构初检完成') : '制造输出未检查'}</p>
    </details>
    {coverage && <details><summary>评审范围 · 已通过 {coverage.filter(c=>c.status==='passed').length} · 未执行 {coverage.filter(c=>c.status==='missing').length} · 共 {coverage.length} 项</summary>
      {coverage.map(c=><p key={c.area}><b>{areas[c.area]}</b> · {states[c.status]}　{c.evidence}</p>)}
    </details>}
  </>
}

function ReviewCard({ review, sidebar, files, session }: {
  review: PcbReview; sidebar: Client['sidebarRight']; files?: ReviewFiles; session?: string
}) {
  const [expandedGroups,setExpandedGroups] = useState<Set<string>>(()=>new Set())
  const [limit, setLimit] = useState(20)
  const [details, setDetails] = useState<PcbReview['findings']>()
  const [readFailed, setReadFailed] = useState(false)
  const [source, setSource] = useState<'all' | PcbReview['findings'][number]['source']>('all')
  const [selected, setSelected] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!session || !files) return
    const controller = new AbortController()
    void loadReviewDetails(review, files, session, controller.signal).then(findings => {
      if (!controller.signal.aborted) setDetails(findings)
    }, () => { if (!controller.signal.aborted) setReadFailed(true) })
    return () => controller.abort()
  }, [files, review.artifact, session])
  function show(key: string, locations: BoardLocation[], symbol?: ReviewLocation) {
    const sent = symbol && review.projectPath
      ? openFinding(sidebar, session, review.projectPath, symbol)
      : locatePcbFinding(sidebar, session, review, locations)
    setFailed(!sent)
    if (sent) setSelected(key)
  }
  const summary = review.nativeCount === undefined ? `${review.findings.length} 项` :
    `布局 ${review.findings.filter(item => item.source === 'layout').length} 项 · ${review.comparison?'原生两版合并':'原生检查'} ${review.nativeCount} 项`
  const findings = details ?? review.findings
  const shown = findings.map((finding, index) => ({ finding, index })).filter(({ finding }) => source === 'all' || source === finding.source)
  const buckets = new Map<string, typeof shown>()
  for (const item of shown) {
    const f = item.finding
    const key = review.environment && f.rule ? [f.source,f.rule,f.severity,f.comparison].join('/') : String(item.index)
    if (!buckets.has(key)) buckets.set(key,[])
    buckets.get(key)!.push(item)
  }
  const groups = [...buckets.values()].flatMap(group=>group.length<4 && group[0]?.finding.severity==='error'
    ? group.map(item=>[item]) : [group])
  function renderFinding({finding,index}:typeof shown[number]) {
    const schematic = review.projectPath ? finding.schematicLocations ?? [] : []
    return <details key={index}>
      <summary onClick={event => {
        if (event.currentTarget.parentElement?.hasAttribute('open')) return
        if (finding.routes?.[0]) {
          show(index+':route:0:0', finding.routes[0].locations)
        } else if (finding.locations.length) {
          show(`${index}:${finding.locations.length > 1 ? 'all' : '0'}`, finding.locations)
        } else if (schematic[0]) {
          show(`${index}:${schematic[0].uuid}`, [], schematic[0])
        }
      }}><b>{finding.title}</b> · <small>{sourceLabel[finding.source]} · {severityLabel[finding.severity]}{finding.status === 'unverified' ? ' · 待核实' : finding.status === 'risk' ? ' · 设计风险' : finding.source==='layout' ? ' · 已确认' : ''}{finding.comparison && ' · '+diffLabels[finding.comparison]}</small></summary>
      {finding.evidence && <p>依据 {finding.evidence}</p>}
      {finding.recommendation && <p>建议 {finding.recommendation}</p>}
      {finding.routes?.map((route,i)=><div key={i}>
        <b>{route.net}　{route.from} → {route.to}</b> · {route.lengthMm?.toFixed(2)} mm
        {([route.locations,route.narrow]).map((points,kind)=>Array.from({length:Math.ceil(points.length/512)},(_,chunk)=>{
          const key = index+(kind?':narrow:':':route:')+i+':'+chunk
          return <button type="button" aria-pressed={selected===key} key={key}
            onClick={()=>show(key,points.slice(chunk*512,(chunk+1)*512))}>
            {kind?'最窄 '+route.minWidth+' mm':points.length>512?'路径':'完整路径'}{points.length>512 && ' 第'+(chunk+1)+'段'}
          </button>
        }))}
      </div>)}
      {finding.locations.length > 1 && <button type="button" aria-pressed={selected === `${index}:all`}
        onClick={() => show(`${index}:all`, finding.locations)}>定位全部位置</button>}
      {finding.locations.map((point, pointIndex) => {
        const key = `${index}:${pointIndex}`
        const label = point.label.replace(/\s+/g, ' ').slice(0, 90)
        return <button type="button" key={pointIndex} aria-pressed={selected === key}
          title={`${point.layer ?? ''} (${point.x.toFixed(3)}, ${point.y.toFixed(3)}) mm`}
          onClick={() => show(key, [point])}>{label}{finding.locations.some(p=>p!==point && p.label===point.label) && ' · '+(point.layer ?? '')+' ('+point.x.toFixed(2)+', '+point.y.toFixed(2)+')'}</button>
      })}
      {schematic.map(symbol => {
        const key = `${index}:${symbol.uuid}`
        return <button key={key} type="button" aria-pressed={selected === key}
          onClick={() => show(key, [], symbol)}>原理图 {symbol.reference}</button>
      })}
      {!finding.routes?.length && !finding.locations.length && !schematic.length && <small>{details || readFailed || !files ? '该条目没有可确认的定位对象。' : '正在读取定位信息…'}</small>}
    </details>
  }
  return <section className="hq-pcb-review" aria-label="PCB 检查结果"><style>{cardStyle}</style>
    <header><h3>PCB 检查结果</h3>
      <p>{review.boardPath.split(/[\\/]/).pop()} · {summary}</p>
      {review.drcError && <p role="status">原生 DRC 未完成。{review.drcError}</p>}
      {review.parityChecked && <small>已执行原理图一致性检查</small>}
      <ReviewSummary review={review} />
      <div>{filters.map(value => {
        if (value !== 'all' && !findings.some(item => item.source === value)) return null
        return <button key={value} type="button" aria-pressed={source === value} onClick={() => { setSource(value); setLimit(20) }}>
          {value === 'all' ? '全部' : sourceLabel[value]}</button>
      })}</div>
    </header>
    {groups.slice(0,limit).map(group=>{
      const first = group[0]!
      if (group.length===1) return renderFinding(first)
      const f = first.finding
      const key = [f.source,f.rule,f.severity,f.comparison].join('/')
      return <details key={key} onToggle={event=>{
        if (event.currentTarget===event.target && event.currentTarget.open && !expandedGroups.has(key)) {
          setExpandedGroups(previous=>new Set(previous).add(key))
        }
      }}><summary><b>{ruleLabels[f.rule!] ?? f.rule}</b> · {group.length} 项 · {severityLabel[f.severity]} {f.comparison && diffLabels[f.comparison]}</summary>
        {expandedGroups.has(key) && group.map(renderFinding)}
      </details>
    })}
    <footer>
      {groups.length > limit && <button type="button" onClick={() => setLimit(value => value + 20)}>显示更多结果（{limit}/{groups.length}）</button>}
      {review.nativeCount !== undefined && findings.filter(item => item.source !== 'layout').length < review.nativeCount
        && <p>{readFailed || !files ? '完整明细加载失败，可打开检查报告查看。' : '正在加载完整检查结果…'}</p>}
      {failed && <p role="status">无法发送定位请求，请确认当前会话已打开。</p>}
    </footer>
  </section>
}

export const inject = ['slots', 'sidebarRight', 'remote', 'remote.workspaceFiles']

export function apply(ctx: Client) {
  function TurnCard(props: TurnProps) {
    const review = props.useChat?.(chat => pcbReviewForTurn(props.turn, chat))
    if (!review) return null
    return <ReviewCard key={review.artifact} review={review} session={props.sessionId} files={ctx.remote?.workspaceFiles} sidebar={ctx.sidebarRight} />
  }
  ctx.effect(() => ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
    name: 'conversation.chat.turnTail', id: 'huaqiu-kicad-pcb-review', order: 91,
  }, TurnCard)), 'KiCad PCB review card')
}
