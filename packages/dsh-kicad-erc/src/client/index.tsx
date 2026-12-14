import { useState } from 'react'
import type { ReviewLocation, ReviewResult } from '../review-result.js'
import { reviewForTurn, type ReviewChat, type ReviewTurn } from './turn-review.js'

interface Sidebar {
  mounted?: { getSnapshot(): string | null }
  openTab(kind: string, options: Record<string, unknown>): void
}

interface Client {
  effect(callback: () => () => void, label: string): void
  get?(name: string): unknown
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

const severityLabel = { high: '高', medium: '中', low: '低' }
const label = (target: { reference: string; pin?: string }) =>
  target.pin === undefined ? target.reference : `${target.reference}.${target.pin}`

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

function ReviewCard({ review, onLocate }: { review: ReviewResult; onLocate: (target: ReviewLocation) => boolean }) {
  const [message, setMessage] = useState('')
  const project = review.schematicPath.split(/[\\/]/).pop()
  const confirmed = review.findings.filter(finding => finding.status === 'confirmed').length
  function locate(target: ReviewLocation) {
    try {
      setMessage(onLocate(target) ? '' : '当前会话无法打开电路设计栏。')
    } catch {
      setMessage('无法打开原理图，请检查右栏是否可用。')
    }
  }
  return <section className="hq-erc-review" aria-label="原理图检查结果">
    <style>{`
      .hq-erc-review{margin:12px 0;border:1px solid var(--dsw-alias-border-l2,#94a3a866);border-radius:12px;overflow:hidden}
      .hq-erc-review header,.hq-erc-review li,.hq-erc-review>p{padding:10px 14px;margin:0}
      .hq-erc-review header,.hq-erc-review li:not(:last-child){border-bottom:1px solid var(--dsw-alias-border-l2,#94a3a866)}
      .hq-erc-review header small{display:block;margin-top:3px;opacity:.8;overflow-wrap:anywhere}
      .hq-erc-review ul{list-style:none;margin:0;padding:0}
      .hq-erc-review li p{margin:4px 0;overflow-wrap:anywhere}
      .hq-erc-review .erc-actions{display:flex;flex-wrap:wrap;gap:6px;margin-top:7px}
      .hq-erc-review button{padding:3px 8px;border:1px solid var(--dsw-alias-border-l2,#94a3a866);border-radius:6px;color:inherit;background:transparent;cursor:pointer}
      .hq-erc-review .erc-title{border:0;padding:0;font:inherit;font-weight:600;text-align:left}
      .hq-erc-review button:hover{text-decoration:underline}
      .hq-erc-review .erc-level{margin-right:8px;font-size:.84em}
    `}</style>
    <header>
      <strong>原理图检查结果</strong>
      <small>{project} · {confirmed} 项已确认 · {review.findings.length - confirmed} 项待核实</small>
    </header>
    {review.findings.length === 0 ? <p>本次检查未发现需报告的问题。</p> : <ul>
      {review.findings.map((finding, index) => {
        const locations = review.projectPath ? finding.locations : []
        const first = locations[0]
        return <li key={index}>
          <div><span className="erc-level">{severityLabel[finding.severity]} · {finding.status === 'confirmed' ? '已确认' : '待核实'}</span>
            {first ? <button className="erc-title" type="button" onClick={() => locate(first)}>{finding.title}</button> : <strong>{finding.title}</strong>}
          </div>
          {finding.evidence && <p>{finding.evidence}</p>}
          {finding.recommendation && <p>{finding.recommendation}</p>}
          {(finding.targets.length > 0 || locations.length > 0) && <div className="erc-actions">
            {locations.map((target, i) => <button key={i} type="button" onClick={() => locate(target)}>定位 {label(target)}</button>)}
            {finding.targets.filter(target => !locations.some(location => location.reference === target.reference && location.pin === target.pin))
              .map((target, i) => <small key={i}>{label(target)} · {review.projectPath ? '位置未确认' : '缺少同名 KiCad 工程'}</small>)}
          </div>}
        </li>
      })}
    </ul>}
    {message && <p role="status">{message}</p>}
  </section>
}

export const inject = ['slots']

export function apply(ctx: Client) {
  function TurnCard(props: TurnProps) {
    const review = props.useChat?.(chat => reviewForTurn(props.turn, chat))
    if (!review) return null
    return <ReviewCard key={review.artifact} review={review} onLocate={target => review.projectPath !== undefined
      && openFinding(ctx.get?.('sidebarRight') as Sidebar | undefined, props.sessionId, review.projectPath, target)} />
  }
  ctx.effect(() => ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
    name: 'conversation.chat.turnTail', id: 'huaqiu-kicad-review', order: 90,
  }, TurnCard)), 'KiCad schematic review card')
}
