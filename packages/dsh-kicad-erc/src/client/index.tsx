import { useState } from 'react'
import type { ReviewFinding, ReviewLocation, ReviewResult } from '../review-result.js'
import { reviewStyles } from './review-styles.js'
import { reviewForTurn, type ReviewChat, type ReviewTurn } from './turn-review.js'

interface Sidebar {
  mounted?: { getSnapshot(): string | null }
  openTab(kind: string, options: Record<string, unknown>): void
}

interface Client {
  effect(callback: () => () => void, label: string): void
  sidebarRight: Sidebar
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

const severityLabel = { high: '高优先级', medium: '中优先级', low: '低优先级' }
const statusLabel = { confirmed: '已确认', unverified: '待核实' }
const filters = ['all', 'confirmed', 'unverified'] as const
type Filter = typeof filters[number]

const label = (target: { reference: string; pin?: string }) =>
  target.pin === undefined ? target.reference : `${target.reference}.${target.pin}`
const locationKey = (target: ReviewLocation) => JSON.stringify([target.sheetPath, target.uuid, target.pin])

export function openFinding(sidebar: Sidebar | undefined, sessionId: string | undefined, project: string, target: ReviewLocation) {
  if (!sessionId || sidebar?.mounted?.getSnapshot() !== sessionId) return false
  sidebar.openTab('huaqiu-engineering-workbench', {
    revealIfOpened: true,
    params: {
      view: 'design', designTool: 'schematic', project, path: target.path,
      reference: target.reference, requestId: globalThis.crypto.randomUUID(),
      schematicFocus: {
        sheetPath: target.sheetPath, uuid: target.uuid, revision: target.revision,
        ...(target.pin === undefined ? {} : { pin: target.pin }),
      },
    },
  })
  return true
}

export function ReviewCard({ review, onLocate }: { review: ReviewResult; onLocate: (target: ReviewLocation) => boolean }) {
  const [filter, setFilter] = useState<Filter>('all')
  const [expanded, setExpanded] = useState<number | undefined>(0)
  const [selected, setSelected] = useState<{ index: number; target: string }>()
  const [failure, setFailure] = useState<{ index: number; message: string }>()
  const filename = review.schematicPath.split(/[\\/]/).pop()
  const confirmed = review.findings.filter(finding => finding.status === 'confirmed').length
  const counts = { all: review.findings.length, confirmed, unverified: review.findings.length - confirmed }

  function locate(index: number, target: ReviewLocation) {
    try {
      if (!onLocate(target)) {
        setFailure({ index, message: '请打开这条检查结果所属会话的电路设计栏，然后重试。' })
        return
      }
      setSelected({ index, target: locationKey(target) })
      setFailure(undefined)
    } catch {
      setFailure({ index, message: '无法打开右侧原理图。请检查电路设计栏后重试。' })
    }
  }

  function toggleFinding(index: number, finding: ReviewFinding) {
    setExpanded(index)
    const first = review.projectPath ? finding.locations[0] : undefined
    if (first) locate(index, first)
  }

  return <section className="hq-erc-review" aria-label="原理图检查结果">
    <style>{reviewStyles}</style>
    <header className="erc-header">
      <div>
        <h3>原理图检查结果</h3>
        <p title={review.schematicPath}>{filename}</p>
      </div>
      <span className="erc-total">{counts.all} 项</span>
    </header>
    {counts.all === 0 ? <p className="erc-empty">本次检查未发现需报告的问题。</p> : <>
      <div className="erc-filters" role="group" aria-label="按检查状态筛选">
        {filters.map(option => <button key={option} type="button" aria-pressed={filter === option}
          onClick={() => setFilter(option)}>
          {option === 'all' ? '全部' : statusLabel[option]} <span>{counts[option]}</span>
        </button>)}
      </div>
      {counts[filter] === 0 ? <p className="erc-empty">此状态下没有检查项。</p> : <ul className="erc-findings">
        {review.findings.map((finding, index) => {
          if (filter !== 'all' && finding.status !== filter) return null
          const locations = review.projectPath ? finding.locations : []
          const isExpanded = expanded === index
          const isSelected = selected?.index === index
          const unresolved = finding.targets.filter(target => !locations.some(location =>
            location.reference === target.reference && location.pin === target.pin))
          return <li key={index} className="erc-finding" data-selected={isSelected}>
            <div className="erc-row">
              <button type="button" className="erc-finding-button" aria-pressed={locations.length > 0 ? isSelected : undefined} onClick={() => toggleFinding(index, finding)}>
                <span className="erc-row-labels">
                  <span className="erc-severity" data-level={finding.severity}>{severityLabel[finding.severity]}</span>
                  <span className="erc-status" data-status={finding.status}>{statusLabel[finding.status]}</span>
                </span>
                <span className="erc-finding-title">{finding.title}</span>
                {locations.length > 0 && <span className="erc-locate-label">定位 <span aria-hidden="true">↗</span></span>}
              </button>
              <button type="button" className="erc-details-toggle" aria-expanded={isExpanded}
                aria-label={isExpanded ? `收起详情：${finding.title}` : `展开详情：${finding.title}`}
                onClick={() => setExpanded(isExpanded ? undefined : index)}>
                <span aria-hidden="true" />
              </button>
            </div>
            {isExpanded && <div className="erc-details">
              {finding.evidence && <p><strong>依据</strong> {finding.evidence}</p>}
              {finding.recommendation && <p><strong>建议</strong> {finding.recommendation}</p>}
              {locations.length > 0 && <div className="erc-targets" role="group" aria-label="原理图定位">
                {locations.map(target => {
                  const key = locationKey(target)
                  return <button key={key} type="button" aria-label={`定位 ${label(target)}`}
                    aria-pressed={isSelected && selected.target === key} onClick={() => locate(index, target)}>
                    {label(target)} <span aria-hidden="true">↗</span>
                  </button>
                })}
              </div>}
              {unresolved.length > 0 && <p className="erc-unresolved">
                {review.projectPath ? '位置未确认' : '缺少对应的 KiCad 工程'} · {unresolved.map(label).join('、')}
              </p>}
              {failure?.index === index && <p className="erc-feedback" role="status">{failure.message}</p>}
            </div>}
          </li>
        })}
      </ul>}
    </>}
  </section>
}

export const inject = ['slots', 'sidebarRight']

export function apply(ctx: Client) {
  function TurnCard(props: TurnProps) {
    const review = props.useChat?.(chat => reviewForTurn(props.turn, chat))
    if (!review) return null
    return <ReviewCard key={review.artifact} review={review} onLocate={target => review.projectPath !== undefined
      && openFinding(ctx.sidebarRight, props.sessionId, review.projectPath, target)} />
  }
  ctx.effect(() => ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
    name: 'conversation.chat.turnTail', id: 'huaqiu-kicad-review', order: 90,
  }, TurnCard)), 'KiCad schematic review card')
}
