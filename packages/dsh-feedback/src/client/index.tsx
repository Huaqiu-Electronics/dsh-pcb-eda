import { createRoot } from 'react-dom/client'
import { useEffect, useState, type ReactElement } from 'react'
import { detectHostLocale, observeHostLocale } from '@huaqiu/dsh-sidebar-entry'
import { keepFeedbackCardsVisible } from './visibility.js'
import { FeedbackWorkspace } from './app.js'
import { en, zh } from './locales.js'
import { STYLE_TEXT } from './styles.js'
import type { FeedbackEnvironment } from '../versions.js'
import type { Receipt } from '../service.js'

export const inject = ['slots'] as const
export const PANEL_ID = 'huaqiu-feedback'
export interface ClientContext {
  slots?: { inject(key: string, callback: () => () => void): () => void; register(options: Record<string, unknown>, component: unknown): unknown }
  get?<T = unknown>(name: string): T | undefined
}
function useCopy() {
  const [language, setLanguage] = useState(detectHostLocale)
  useEffect(() => observeHostLocale(setLanguage), [])
  return language === 'en' ? en : zh
}
export function FeedbackIcon({ size = 16 }: { size?: number }): ReactElement {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6 4V6a2 2 0 0 1 2-2Z"/><path d="M7 8h10M7 12h7"/></svg>
}
export function toolRequestId(block: unknown): string | undefined {
  const content = (block as { content?: unknown[] } | undefined)?.content
  for (const item of Array.isArray(content) ? content : []) {
    const text = (item as { type?: string; text?: string })
    if (text?.type !== 'text' || typeof text.text !== 'string') continue
    try { const value = JSON.parse(text.text) as { requestId?: unknown }; if (typeof value.requestId === 'string' && /^[a-f0-9]{48}$/.test(value.requestId)) return value.requestId } catch { /* Tool still running. */ }
  }
  return undefined
}
export async function resolveFeedbackContext(ctx: ClientContext): Promise<{ source: 'hq_dsh' | 'hq_desktop_dsh' | 'hq_kicad_dsh'; environment: FeedbackEnvironment }> {
  if (ctx.get?.('hostShell') === 'desktop') return { source: 'hq_desktop_dsh', environment: 'desktop' }
  const response = await fetch('/api/v1/huaqiu/auth/config', { credentials: 'same-origin' })
  if (!response.ok) throw new Error('无法获取运行环境，请稍后重试。')
  const config = await response.json() as { hostMode?: boolean }
  if (!config.hostMode) return { source: 'hq_dsh', environment: 'web' }
  const edge = ctx.get?.<{ context?: { getTargetHost(): string } }>('hqEdge')
  const target = edge?.context?.getTargetHost()
  if (target === 'hq-eda') return { source: 'hq_dsh', environment: 'hq-eda' }
  if (target === 'kicad') return { source: 'hq_kicad_dsh', environment: 'kicad' }
  throw new Error('宿主环境尚未就绪，请稍后重试。')
}

export function apply(ctx: ClientContext): () => void {
  if (typeof document === 'undefined' || !ctx.slots) return () => {}
  const style = document.createElement('style'); style.textContent = STYLE_TEXT; style.dataset.huaqiuFeedback = ''; document.head.append(style)
  const slots = ctx.slots
  const resolveContext = () => resolveFeedbackContext(ctx)
  const container = document.createElement('div'); document.body.append(container)
  const root = createRoot(container)
  const Dialog = () => {
    const copy = useCopy()
    const [open, setOpen] = useState(false)
    useEffect(() => {
      const show = () => setOpen(true)
      const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
      window.addEventListener('huaqiu:open-feedback', show)
      window.addEventListener('keydown', key)
      return () => { window.removeEventListener('huaqiu:open-feedback', show); window.removeEventListener('keydown', key) }
    }, [])
    useEffect(() => {
      if (!open) return
      const previous = document.activeElement as HTMLElement | null
      const dialog = container.querySelector<HTMLElement>('[role="dialog"]')
      dialog?.focus()
      const trap = (event: KeyboardEvent) => {
        if (event.key !== 'Tab' || !dialog) return
        const items = [...dialog.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), a[href]')].filter(el => !el.closest('[hidden]'))
        const first = items[0], last = items.at(-1)
        if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) { event.preventDefault(); last?.focus() }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
      }
      document.addEventListener('keydown', trap)
      return () => { document.removeEventListener('keydown', trap); previous?.focus() }
    }, [open])
    return open ? <div className="hqfb-overlay" onClick={event => { if (event.target === event.currentTarget) setOpen(false) }}><div className="hqfb-dialog" role="dialog" aria-modal="true" aria-label={copy.entry} tabIndex={-1}><header><span>{copy.entry}</span><button aria-label="Close" onClick={() => setOpen(false)}>×</button></header><FeedbackWorkspace copy={copy} resolveContext={resolveContext} /></div></div> : null
  }
  root.render(<Dialog />)
  const Card = (props: { block?: unknown; sessionId?: string }) => {
    const copy = useCopy(), requestId = toolRequestId(props.block)
    const notify = (receipt: Receipt) => {
      if (!props.sessionId) return
      const sessions = ctx.get?.<{ binding(id: string): { session?: { prompt(content: Array<{ type: 'text'; text: string }>, mode: 'queue'): Promise<unknown> } } | undefined }>('sessions')
      const session = sessions?.binding(props.sessionId)?.session
      // Only the receipt enters the conversation. Credentials never do.
      void session?.prompt([{ type: 'text', text: `反馈已通过交互卡片确认并提交成功，编号 #${receipt.number}。${receipt.isApproved ? '' : '当前待审核。'}` }], 'queue').catch(() => {})
    }
    return <div className="hqfb-card" data-hq-feedback-card="">{requestId ? <FeedbackWorkspace copy={copy} requestId={requestId} onSubmitted={notify} resolveContext={resolveContext} /> : <p>{copy.cardLoading}</p>}</div>
  }
  const disposers = [
    ...['prepare_user_feedback', 'show_my_feedback'].map((key) => slots.inject('tool.call.toolview', () => slots.register({ name: 'tool.call.toolview', key }, Card) as () => void)),
    keepFeedbackCardsVisible(),
  ]
  return () => { for (const dispose of disposers.reverse()) { try { dispose() } catch { /* Already disposed. */ } }; root.unmount(); container.remove(); style.remove() }
}
