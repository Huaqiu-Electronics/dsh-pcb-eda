import { useEffect, useRef, useState, type ReactElement } from 'react'
import type { FeedbackPost, FeedbackRequest, ImageAttachment, Receipt } from '../service.js'
import type { FeedbackEnvironment } from '../versions.js'
import { EmailInput } from './email-input.js'
import { MarkdownEditor, MarkdownPreview } from './markdown.js'
import type { Copy } from './locales.js'

function LoadingSpinner({ standalone = false }: { standalone?: boolean }): ReactElement {
  return <svg className="hqfb-spinner" style={standalone ? { marginRight: 0 } : undefined} viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeDasharray="42 57" />
  </svg>
}

const PREFIX = '/api/v1/huaqiu/feedback'
class ApiError extends Error { constructor(public status: number, message: string) { super(message) } }
let transportHandle: string | undefined
function browserTransport(): string {
  if (transportHandle) return transportHandle
  try { const stored = sessionStorage.getItem('hq_feedback_transport'); if (stored && /^[a-f0-9]{64}$/.test(stored)) transportHandle = stored } catch { /* In-memory fallback. */ }
  if (!transportHandle) {
    transportHandle = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('')
    try { sessionStorage.setItem('hq_feedback_transport', transportHandle) } catch { /* In-memory fallback. */ }
  }
  return transportHandle
}
let stateFlight: Promise<unknown> | undefined
async function api<T>(path: string, body?: unknown): Promise<T> {
  if (path === '/state') {
    // Multiple conversation cards may mount together before the first local
    // session cookie exists. Share their bootstrap request.
    stateFlight ??= request<T>(path, body).finally(() => { stateFlight = undefined })
    return stateFlight as Promise<T>
  }
  return request<T>(path, body)
}
async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(PREFIX + path, {
    method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin',
    headers: { 'x-huaqiu-feedback': '1', 'x-huaqiu-feedback-client': browserTransport(), 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const data = await response.json()
  if (!response.ok) throw new ApiError(response.status, typeof data.error === 'string' ? data.error : 'Request failed')
  return data as T
}
interface AuthState { authenticated: boolean; email?: string; baseUrl?: string }
export interface WorkspaceProps {
  resolveContext?: () => Promise<{ source: 'hq_dsh' | 'hq_desktop_dsh' | 'hq_kicad_dsh'; environment: FeedbackEnvironment }>; copy: Copy; requestId?: string; initialMode?: 'submit' | 'list'; onSubmitted?: (receipt: Receipt) => void
}

export function FeedbackWorkspace({ copy: t, requestId, initialMode = 'submit', onSubmitted, resolveContext }: WorkspaceProps): ReactElement {
  const [auth, setAuth] = useState<AuthState | null>(null)
  const [mode, setMode] = useState(initialMode)
  const [draft, setDraft] = useState<FeedbackRequest | null>(null)
  const [title, setTitle] = useState(''), [description, setDescription] = useState('')
  const [email, setEmail] = useState(''), [code, setCode] = useState('')
  const [emailTouched, setEmailTouched] = useState(false)
  const emailValid = email.trim().length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  const emailInvalid = emailTouched && !emailValid
  const name = email.trim().split('@')[0] ?? ''
  const [needsName, setNeedsName] = useState(false), [sent, setSent] = useState(false)
  const [cooldown, setCooldown] = useState(0)
  const [sendingCode, setSendingCode] = useState(false)
  const [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false), busyRef = useRef(false)
  const [imageBusy, setImageBusy] = useState(false)
  const [images, setImages] = useState<ImageAttachment[]>([])
  const [posts, setPosts] = useState<FeedbackPost[] | null>(null)
  const [historyLoading, setHistoryLoading] = useState(false), historyFlight = useRef(false)
  const [historyRefresh, setHistoryRefresh] = useState(0)
  const [historyError, setHistoryError] = useState('')
  const [hasMore, setHasMore] = useState(false), [limit, setLimit] = useState(30)
  const [loaded, setLoaded] = useState(false)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    let active = true
    setLoaded(false)
    // Establish the HttpOnly browser handle before requesting a draft; two
    // concurrent first requests could otherwise receive different handles.
    void (async () => {
      const state = await api<AuthState>('/state')
      const value = requestId ? await api<FeedbackRequest>(`/requests/${requestId}`) : null
      return [state, value] as const
    })().then(([state, value]) => {
      if (!active) return
      setAuth(state)
      if (value) { setDraft(value); setTitle(value.title); setDescription(value.description); setMode(value.kind) }
    }).catch((err: unknown) => { if (active) setError(err instanceof Error ? err.message : t.error) })
      .finally(() => { if (active) setLoaded(true) })
    return () => { active = false; mounted.current = false }
  }, [requestId])

  useEffect(() => {
    if (!cooldown) return
    const timer = setTimeout(() => setCooldown((value) => Math.max(0, value - 1)), 1000)
    return () => clearTimeout(timer)
  }, [cooldown])

  async function run(action: () => Promise<void>): Promise<void> {
    if (busyRef.current) return
    busyRef.current = true; setBusy(true); setError(''); setNotice('')
    try { await action() }
    catch (err) {
      if (!mounted.current) return
      if (err instanceof ApiError && err.status === 401) { setAuth({ authenticated: false }); setPosts(null); setCode(''); setSent(false) }
      setError(err instanceof Error ? err.message : t.error)
    } finally { busyRef.current = false; if (mounted.current) setBusy(false) }
  }
  const loadPosts = async (count: number) => {
    if (!auth?.authenticated || historyFlight.current) return
    historyFlight.current = true; setHistoryLoading(true); setHistoryError('')
    try {
      const result = await api<{ posts: FeedbackPost[]; hasMore: boolean; limit: number }>(`/mine?limit=${count}`)
      if (mounted.current) { setPosts(result.posts); setHasMore(result.hasMore); setLimit(result.limit) }
    } catch (error) {
      if (!mounted.current) return
      if (error instanceof ApiError && error.status === 401) { setAuth({ authenticated: false }); setPosts(null); }
      setHistoryError(error instanceof Error ? error.message : t.error)
    } finally { historyFlight.current = false; if (mounted.current) setHistoryLoading(false) }
  }
  useEffect(() => {
    if (mode === 'list' && auth?.authenticated) void loadPosts(30)
  }, [mode, auth?.authenticated, historyRefresh])

  const sendCode = () => run(async () => {
    setEmailTouched(true)
    if (!emailValid) return
    setSendingCode(true)
    try {
      if (sent) await api('/auth/resend', { email, ...(needsName ? { name } : {}) })
      else {
        const result = await api<{ needsName: boolean }>('/auth/send', { email, ...(needsName ? { name } : {}) })
        if (result.needsName) {
          await api('/auth/send', { email, name })
          setNeedsName(true)
        }
      }
      setSent(true); setCooldown(60); setNotice('')
    } finally { if (mounted.current) setSendingCode(false) }
  })
  const verify = () => run(async () => {
    try { const result = await api<AuthState>('/auth/verify', { email, code }); setAuth((old) => ({ ...old, ...result })); setNotice('') }
    finally { setCode('') }
  })
  const submit = () => run(async () => {
    if (!title.trim()) throw new Error(t.titleRequired)
    if (new TextEncoder().encode(title.trim()).length > 100) throw new Error(t.titleTooLong)
    if (imageBusy) throw new Error(t.imageProcessing)
    if (!auth?.authenticated) { setNotice(t.needLogin); return }
    const context = resolveContext ? await resolveContext() : { source: 'hq_dsh', environment: 'web' }
    const result = await api<Receipt>(draft?.id ? `/requests/${draft.id}/submit` : '/posts', { title, description, confirmed: true, ...context, attachments: images })
    setDraft(null); setTitle(''); setDescription(''); setImages([]); setPosts(null)
    setMode('list'); setHistoryRefresh(value => value + 1)
    onSubmitted?.(result)
  })
  const switchMode = (next: 'submit' | 'list') => { setMode(next); setError(''); setNotice(''); if (next === 'list') setHistoryRefresh(value => value + 1) }
  const locked = busy || imageBusy
  const byteCount = new TextEncoder().encode(title.trim()).length
  const status = (post: FeedbackPost) => !post.isApproved ? t.pending : t[post.status as keyof Copy] ?? post.status

  return <section className="hqfb" data-dsh-plugin="dsh-feedback" data-dsh-part="feedback-workspace">

    <nav className="hqfb-tabs" role="tablist" aria-label={t.entry}>
      {draft?.kind !== 'list' && <button type="button" role="tab" aria-selected={mode === 'submit'} aria-pressed={mode === 'submit'} onClick={() => switchMode('submit')}>{t.create}</button>}
      <button type="button" role="tab" aria-selected={mode === 'list'} aria-pressed={mode === 'list'} onClick={() => switchMode('list')}>{t.mine}</button>

    </nav>
    <div className="hqfb-body">
    {requestId && !loaded ? <p role="status">{t.cardLoading}</p> : <>
      {error && <div role="alert" className="hqfb-error">{error}</div>}
      {notice && <p role="status" className="hqfb-notice">{notice}</p>}
      {loaded && !auth && <button onClick={() => void run(async () => setAuth(await api<AuthState>('/state')))}>{t.retry}</button>}
      {auth?.authenticated === false && <fieldset disabled={busy || !auth} className="hqfb-login">
        <legend>{t.independent}</legend>
        <EmailInput label={t.email} placeholder={t.emailPlaceholder} invalid={emailInvalid} value={email} onChange={value => { setEmail(value); setEmailTouched(false); setSent(false); setCode(''); setNotice(''); setNeedsName(false); }} />
        {emailInvalid && <p className="hqfb-error" role="alert">{t.invalidEmail}</p>}
        <label className="hqfb-code-field"><span>{t.code}</span><div className="hqfb-code-row">
          <input name="verification-code" placeholder={t.codePlaceholder} autoComplete="one-time-code" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
          <button type="button" disabled={busy || (sent && cooldown > 0)} aria-busy={sendingCode} aria-label={sent ? t.resend : t.send} onClick={() => void sendCode()}>{sendingCode ? <LoadingSpinner standalone /> : <>{sent ? t.resend : t.send}{sent && cooldown > 0 ? ` (${cooldown}s)` : ''}</>}</button>
        </div></label>
        <div className="hqfb-actions">
          <button className="hqfb-primary" type="button" disabled={!sent || code.length !== 6} onClick={() => void verify()}>{t.verify}</button>
        </div>
      </fieldset>}
      {auth?.authenticated && mode === 'submit' && <div className="hqfb-submit-page" role="tabpanel" aria-label={t.create}>
            {draft?.kind !== 'list' && <form noValidate onSubmit={(e) => { e.preventDefault(); void submit() }}>
              <fieldset disabled={locked} className="hqfb-draft">
                <label className="hqfb-title-field"><span>{t.title}</span><input name="title" placeholder={t.titlePlaceholder} value={title} aria-invalid={byteCount > 100} onChange={event => setTitle(event.target.value)} /><small className={byteCount > 100 ? 'hqfb-error' : ''}>{byteCount}/100</small></label>
                <div className="hqfb-content-field"><span>{t.description} <small className="hqfb-notice">{t.optional}</small></span><MarkdownEditor copy={t} value={description} onChange={setDescription} images={images} onImagesChange={setImages} onBusyChange={setImageBusy} /></div>
                <p className="hqfb-privacy-note">{t.privacyNotice} <a href="https://www.eda.cn/doc/privacyAgreement.html" target="_blank" rel="noopener noreferrer">{t.privacyPolicy}</a></p>
                <div className="hqfb-actions"><button className="hqfb-primary" type="submit" disabled={busy || imageBusy} aria-busy={busy}>{busy ? <><LoadingSpinner />{t.submitting}</> : t.confirm}</button></div>
              </fieldset>
            </form>}
      </div>}
      {auth?.authenticated && mode === 'list' && <div className="hqfb-list" role="tabpanel" aria-label={t.mine}>
        {historyError && <p role="alert" className="hqfb-error">{historyError}</p>}
        {auth?.authenticated && <>{historyLoading && <p role="status">{t.loading}</p>}
          {posts?.length === 0 && <p>{t.empty}</p>}
          {posts?.map((post) => <article key={post.number}><div className="hqfb-post-head"><h3>#{post.number} {post.title}</h3><span className="hqfb-status">{status(post)}</span></div>
            {post.response?.text && <div className="hqfb-response"><strong>{t.response}</strong><p>{post.response.text}</p></div>}
            <details><summary>{t.detail}</summary><MarkdownPreview text={post.description ?? ''} baseUrl={auth?.baseUrl} />{post.createdAt && <time dateTime={post.createdAt}>{post.createdAt.slice(0, 10)}</time>}</details>
          </article>)}
          {hasMore && <button disabled={historyLoading} onClick={() => void loadPosts(limit + 30)}>{t.more}</button>}
        </>}
      </div>}
    </>}
    </div>
  </section>
}
