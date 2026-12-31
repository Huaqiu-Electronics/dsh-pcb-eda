// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FeedbackWorkspace } from '../src/client/app.js'
import { MarkdownPreview } from '../src/client/markdown.js'
import { zh } from '../src/client/locales.js'

let host: HTMLDivElement, root: Root
beforeEach(() => { (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.append(host); root = createRoot(host) })
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals() })
const draft = { id: 'a'.repeat(48), kind: 'submit', title: 'PCB 白屏', description: '打开工程后白屏。', state: 'draft' }
function mockApi(authenticated = true) {
  return vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/state')) return Response.json({ authenticated, email: authenticated ? 'user@example.com' : undefined, baseUrl: 'https://feedback.eda.cn' })
    if (url.includes('/requests/') && !url.endsWith('/submit') && !url.endsWith('/cancel')) return Response.json(draft)
    if (url.endsWith('/submit') || url.endsWith('/posts')) return Response.json({ number: 42, url: 'https://feedback.eda.cn/posts/42/pcb', isApproved: false })
    if (url.endsWith('/auth/send')) return Response.json({ needsName: false })
    if (url.endsWith('/auth/verify')) return Response.json({ authenticated: true, email: 'user@example.com' })
    if (url.includes('/mine')) return Response.json({ posts: [{ number: 42, title: 'PCB 白屏', slug: 'pcb', status: 'completed', isApproved: true, response: { text: '已修复。' } }], limit: 30, hasMore: false })
    throw new Error(`Unexpected request: ${url} ${init?.method}`)
  })
}
async function click(text: string) {
  const button = [...host.querySelectorAll('button')].find((b) => b.textContent === text)
  expect(button).toBeTruthy()
  await act(async () => button!.click())
}
describe('feedback card', () => {
  it('previews a draft and submits only after a user click', async () => {
    const fetcher = mockApi(), onSubmitted = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    await act(async () => root.render(<FeedbackWorkspace copy={zh} requestId={draft.id} onSubmitted={onSubmitted} />))
    expect((host.querySelector('[name=description]') as HTMLTextAreaElement).value).toBe(draft.description)
    expect(fetcher.mock.calls.filter(([u]) => u.endsWith('/submit'))).toHaveLength(0)
    await click(zh.confirm)
    const submitted = fetcher.mock.calls.find(([u]) => u.endsWith('/submit'))!
    expect(JSON.parse(String(submitted[1]?.body))).toMatchObject({ confirmed: true, title: 'PCB 白屏' })
    expect(host.textContent).toContain('#42')
    expect(host.querySelector('.hqfb-list')).not.toBeNull()
    expect(host.querySelector('.hqfb-receipt')).toBeNull()
    await click(zh.create)
    expect((host.querySelector('[name=title]') as HTMLInputElement).value).toBe('')
    expect((host.querySelector('[name=description]') as HTMLTextAreaElement).value).toBe('')
    await fill('title', '新的反馈')
    await click(zh.confirm)
    expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/submit'))).toHaveLength(1)
    expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/posts'))).toHaveLength(1)
    expect(fetcher.mock.calls.filter(([url]) => url.includes('/mine'))).toHaveLength(2)
    expect(onSubmitted).toHaveBeenCalledWith(expect.objectContaining({ number: 42 }))
  })
  it('shows only login until verified, then restores the prepared draft', async () => {
    const fetcher = mockApi(false)
    vi.stubGlobal('fetch', fetcher)
    await act(async () => root.render(<FeedbackWorkspace copy={zh} requestId={draft.id} />))
    expect(host.querySelector('[name=email]')).not.toBeNull()
    expect(host.querySelector('[name=title]')).toBeNull()
    expect(host.querySelector('[name=description]')).toBeNull()
    await fill('email', 'user@example.com')
    await click(zh.send)
    await fill('verification-code', '123456')
    await click(zh.verify)
    expect(host.querySelector('[name=email]')).toBeNull()
    expect((host.querySelector('[name=title]') as HTMLInputElement).value).toBe(draft.title)
    expect((host.querySelector('[name=description]') as HTMLTextAreaElement).value).toBe(draft.description)
    expect(fetcher.mock.calls.some(([url]) => url.endsWith('/submit'))).toBe(false)
  })
  it('shows completed feedback and official replies in the list', async () => {
    vi.stubGlobal('fetch', mockApi())
    await act(async () => root.render(<FeedbackWorkspace copy={zh} initialMode="list" />))
    expect(host.textContent).toContain('PCB 白屏')
    expect(host.textContent).toContain(zh.completed)
    expect(host.textContent).toContain('已修复。')
  })
})

it('renders only the selected page, preserving distinct title and content across tab switches', async () => {
  vi.stubGlobal('fetch', mockApi())
  await act(async () => root.render(<FeedbackWorkspace copy={zh} requestId={draft.id} />))
  expect((host.querySelector('[name=title]') as HTMLInputElement)?.value).toBe(draft.title)
  expect(host.querySelector('.hqfb-list')).toBeNull()
  await click(zh.mine)
  expect(host.querySelector('form')).toBeNull()
  expect(host.querySelector('[name=description]')).toBeNull()
  expect(host.querySelector('.hqfb-list')).not.toBeNull()
  await click(zh.create)
  expect(host.querySelector('.hqfb-list')).toBeNull()
  expect((host.querySelector('[name=title]') as HTMLInputElement).value).toBe(draft.title)
  expect((host.querySelector('[name=description]') as HTMLTextAreaElement).value).toBe(draft.description)
})
it('shows only login on either anonymous tab and loads history only after verification', async () => {
  const fetcher = mockApi(false)
  vi.stubGlobal('fetch', fetcher)
  await act(async () => root.render(<FeedbackWorkspace copy={zh} />))
  expect(host.querySelector('[name=email]')).not.toBeNull()
  expect(host.querySelector('form')).toBeNull()
  await click(zh.mine)
  await click(zh.create)
  await click(zh.mine)
  expect(host.querySelector('[name=email]')).not.toBeNull()
  expect(host.querySelector('.hqfb-list')).toBeNull()
  expect(fetcher.mock.calls.some(([url]) => url.includes('/mine'))).toBe(false)
  await fill('email', 'user@example.com')
  await click(zh.send)
  await fill('verification-code', '123456')
  await click(zh.verify)
  expect(host.querySelector('[name=email]')).toBeNull()
  expect(host.querySelector('.hqfb-list')).not.toBeNull()
  expect(fetcher.mock.calls.filter(([url]) => url.includes('/mine'))).toHaveLength(1)
})

it('refreshes on every history click, including the active tab, without affecting submit', async () => {
  const original = mockApi()
  let finish!: (response: Response) => void
  let firstHistory = true
  const fetcher = vi.fn((url: string, init?: RequestInit) => {
    if (url.includes('/mine') && firstHistory) { firstHistory = false; return new Promise<Response>(resolve => { finish = resolve }) }
    return original(url, init)
  })
  vi.stubGlobal('fetch', fetcher)
  await act(async () => root.render(<FeedbackWorkspace copy={zh} requestId={draft.id} />))
  await click(zh.mine)
  await click(zh.create)
  expect(host.querySelector('button[type="submit"]')?.textContent).toBe(zh.confirm)
  expect((host.querySelector('fieldset.hqfb-draft') as HTMLFieldSetElement).disabled).toBe(false)
  await act(async () => finish(Response.json({ posts: [], limit: 30, hasMore: false })))
  await click(zh.mine)
  await click(zh.create)
  await click(zh.mine)
  await click(zh.mine)
  expect(fetcher.mock.calls.filter(([url]) => url.includes('/mine'))).toHaveLength(4)
  expect([...host.querySelectorAll('button')].some(button => button.textContent === zh.refresh)).toBe(false)
})

it('never flashes the form or loads history before authentication is resolved', async () => {
  let finish!: (response: Response) => void
  const fetcher = vi.fn(() => new Promise<Response>(resolve => { finish = resolve }))
  vi.stubGlobal('fetch', fetcher)
  await act(async () => root.render(<FeedbackWorkspace copy={zh} />))
  expect(host.querySelector('[name=title]')).toBeNull()
  expect(host.textContent).not.toContain(zh.loading)
  await click(zh.mine)
  await act(async () => finish(Response.json({ authenticated: false })))
  expect(host.querySelector('[name=email]')).not.toBeNull()
  expect(host.textContent).not.toContain(zh.loading)
  await click(zh.create)
  await click(zh.mine)
  expect(fetcher.mock.calls).toHaveLength(1)
})

it('blocks malformed email before sending a verification request', async () => {
  const fetcher = mockApi(false)
  vi.stubGlobal('fetch', fetcher)
  await act(async () => root.render(<FeedbackWorkspace copy={zh} initialMode="list" />))
  const input = host.querySelector('[name=email]') as HTMLInputElement
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  await act(async () => { setValue.call(input, 'invalid@'); input.dispatchEvent(new Event('input', { bubbles: true })) })
  expect(host.textContent).not.toContain('请输入正确的邮箱')
  await click(zh.send)
  expect(host.textContent).toContain('请输入正确的邮箱')
  expect(input.getAttribute('aria-invalid')).toBe('true')
  expect(fetcher.mock.calls.some(([url]) => url.endsWith('/auth/send'))).toBe(false)
  await act(async () => { setValue.call(input, 'user@example.com'); input.dispatchEvent(new Event('input', { bubbles: true })) })
  expect(host.textContent).not.toContain('请输入正确的邮箱')
  await click(zh.send)
  expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/auth/send'))).toHaveLength(1)
})

async function fill(name: string, value: string) {
  const input = host.querySelector(`[name=${name}]`) as HTMLInputElement | HTMLTextAreaElement
  const prototype = input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  await act(async () => { Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })) })
}
it('explains a missing title on click and allows submission with empty content', async () => {
  const original = mockApi()
  const fetcher = vi.fn((url: string, init?: RequestInit) => url.endsWith('/requests') ? Promise.resolve(Response.json(draft)) : original(url, init))
  vi.stubGlobal('fetch', fetcher)
  await act(async () => root.render(<FeedbackWorkspace copy={zh} />))
  await click(zh.confirm)
  expect(host.textContent).toContain('请填写反馈标题')
  expect(fetcher.mock.calls.some(([url]) => url.endsWith('/posts'))).toBe(false)
  await fill('title', 'Only a title')
  await click(zh.confirm)
  expect(JSON.parse(String(fetcher.mock.calls.find(([url]) => url.endsWith('/posts'))![1]?.body))).toMatchObject({ title: 'Only a title', description: '' })
})
it('previews markdown safely and submits selected images as Fider attachments', async () => {
  const fetcher = mockApi()
  vi.stubGlobal('fetch', fetcher)
  await act(async () => root.render(<FeedbackWorkspace copy={zh} requestId={draft.id} />))
  await fill('description', '**重点**\n\n<script>alert(1)</script>')
  const upload = host.querySelector('input[type=file]') as HTMLInputElement
  expect(upload).not.toBeNull()
  const png = new File([new Uint8Array([137,80,78,71])], 'screen.png', { type: 'image/png' })
  await act(async () => { Object.defineProperty(upload, 'files', { configurable: true, value: [png] }); upload.dispatchEvent(new Event('change', { bubbles: true })); await new Promise(resolve => setTimeout(resolve, 30)) })
  await click('预览')
  expect(host.querySelector('.hqfb-markdown strong')?.textContent).toBe('重点')
  expect(host.querySelector('script')).toBeNull()
  expect(host.querySelector('.hqfb-images img')).not.toBeNull()
  await click(zh.confirm)
  const body = JSON.parse(String(fetcher.mock.calls.find(([url]) => url.endsWith('/submit'))![1]?.body))
  expect(body.description).toContain('**重点**')
  expect(body.attachments).toEqual([expect.objectContaining({ fileName: 'screen.png', contentType: 'image/png', content: 'iVBORw==' })])
})

it('initially shows email, code and send in two rows, with sign-in disabled before a code is sent', async () => {
  vi.stubGlobal('fetch', mockApi(false))
  await act(async () => root.render(<FeedbackWorkspace copy={zh} />))
  expect(host.querySelector('[name=email]')).not.toBeNull()
  const code = host.querySelector('[name=verification-code]')
  expect(code).not.toBeNull()
  expect(code?.closest('.hqfb-code-row')?.textContent).toContain(zh.send)
  expect([...host.querySelectorAll('button')].find(button => button.textContent === zh.verify)?.disabled).toBe(true)
  expect(host.textContent).not.toContain(zh.changeEmail)
})

it('automatically uses the email prefix for a new user without asking for a nickname', async () => {
  const original = mockApi(false)
  const fetcher = vi.fn((url: string, init?: RequestInit) => {
    if (url.endsWith('/auth/send')) return Promise.resolve(Response.json({ needsName: !JSON.parse(String(init?.body)).name }))
    return original(url, init)
  })
  vi.stubGlobal('fetch', fetcher)
  await act(async () => root.render(<FeedbackWorkspace copy={zh} />))
  await fill('email', 'engineer.test@example.com')
  await click(zh.send)
  expect(host.querySelector('[name=nickname]')).toBeNull()
  expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/auth/send')).map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
    { email: 'engineer.test@example.com' }, { email: 'engineer.test@example.com', name: 'engineer.test' },
  ])
  expect(host.textContent).not.toContain(zh.sent)
  await fill('verification-code', '123456')
  await click(zh.verify)
  expect(host.querySelector('[name=title]')).not.toBeNull()
})

it('does not flash the login form while an authenticated session is being checked', async () => {
  let finish!: (response: Response) => void
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => { finish = resolve })))
  await act(async () => root.render(<FeedbackWorkspace copy={zh} />))
  const flashedLogin = host.querySelector('[name=email]') !== null
  const flashedForm = host.querySelector('[name=title]') !== null
  await act(async () => finish(Response.json({ authenticated: true, email: 'user@example.com' })))
  expect(flashedLogin).toBe(false)
  expect(flashedForm).toBe(false)
  expect(host.querySelector('[name=email]')).toBeNull()
  expect(host.querySelector('[name=title]')).not.toBeNull()
  expect(host.textContent).not.toContain(zh.loading)
})

it('submits manual feedback directly with loading and no draft or cancel workflow', async () => {
  const original = mockApi()
  let finish!: (response: Response) => void
  const fetcher = vi.fn((url: string, init?: RequestInit) => url.endsWith('/posts') ? new Promise<Response>(resolve => { finish = resolve }) : original(url, init))
  vi.stubGlobal('fetch', fetcher)
  await act(async () => root.render(<FeedbackWorkspace copy={zh} />))
  await fill('title', 'Manual feedback')
  await click(zh.confirm)
  const button = host.querySelector('button[type=submit]') as HTMLButtonElement
  const submitting = button.textContent
  const disabled = button.disabled
  await act(async () => button.click())
  await act(async () => finish(Response.json({ number: 42, isApproved: false, url: 'https://feedback.eda.cn/posts/42/test' })))
  expect(submitting).toBe('提交中…')
  expect(disabled).toBe(true)
  expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/posts'))).toHaveLength(1)
  expect(fetcher.mock.calls.some(([url]) => url.includes('/requests'))).toBe(false)
  expect(host.textContent).not.toContain(zh.cancel)
})

it('suggests common email suffixes and filters the typed domain without changing user input', async () => {
  vi.stubGlobal('fetch', mockApi(false))
  await act(async () => root.render(<FeedbackWorkspace copy={zh} />))
  await fill('email', 'tester')
  const input = host.querySelector('[name=email]') as HTMLInputElement
  const listId = input.getAttribute('aria-controls')
  expect(listId).toBeTruthy()
  const options = () => [...host.querySelectorAll('[role=option]')].map(option => option.textContent)
  expect(options()).toContain('tester@qq.com')
  expect(options()).toContain('tester@163.com')
  expect(options()).toContain('tester@126.com')
  expect(input.value).toBe('tester')
  await fill('email', 'tester@q')
  expect(options()).toEqual(['tester@qq.com'])
  expect(host.textContent).not.toContain(zh.invalidEmail)
  await fill('email', 'tester@my-company.cn')
  expect(options()).toEqual([])
  expect(input.value).toBe('tester@my-company.cn')
})

it('renders version metadata as ordinary text without a horizontal rule', async () => {
  await act(async () => root.render(<MarkdownPreview text={'My content\n\nDSH版本：0.2.2\n插件集版本：0.9.6\n桌面端版本：1.0.0'} />))
  expect(host.textContent).toContain('插件集版本：0.9.6')
  expect(host.querySelector('.hqfb-version-info')).toBeNull()
  expect(host.querySelector('hr')).toBeNull()
})

it('keeps a failed AI draft editable and allows another explicit submit', async () => {
  const api = mockApi(), onSubmitted = vi.fn()
  let attempts = 0
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/submit') && ++attempts === 1) return Response.json({ error: '反馈服务暂时不可用。' }, { status: 502 })
    return api(url, init)
  }))
  await act(async () => root.render(<FeedbackWorkspace copy={zh} requestId={draft.id} onSubmitted={onSubmitted} />))
  await click(zh.confirm)
  expect(host.textContent).toContain('反馈服务暂时不可用。')
  expect((host.querySelector('[name=title]') as HTMLInputElement).value).toBe(draft.title)
  expect((host.querySelector('[name=description]') as HTMLTextAreaElement).value).toBe(draft.description)
  expect((host.querySelector('button[type=submit]') as HTMLButtonElement).disabled).toBe(false)
  expect(onSubmitted).not.toHaveBeenCalled()
  expect(attempts).toBe(1)
  await click(zh.confirm)
  expect(attempts).toBe(2)
  expect(onSubmitted).toHaveBeenCalledOnce()
  expect(host.querySelector('.hqfb-list')).not.toBeNull()
})

it('keeps email suggestion rows mounted while typing and supports keyboard selection', async () => {
  vi.stubGlobal('fetch', mockApi(false))
  await act(async () => root.render(<FeedbackWorkspace copy={zh} />))
  const input = host.querySelector('[name=email]') as HTMLInputElement
  await act(async () => input.focus())
  await fill('email', 'u')
  const list = host.querySelector('[role=listbox]')!
  const first = list?.querySelector('[role=option]')
  expect(first?.textContent).toBe('u@qq.com')
  await fill('email', 'user')
  expect(host.querySelector('[role=listbox]')).toBe(list)
  expect(list.querySelector('[role=option]')).toBe(first)
  expect(first?.textContent).toBe('user@qq.com')
  expect(host.querySelector('datalist')).toBeNull()
  await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })))
  expect(input.getAttribute('aria-activedescendant')).toBe(first?.id)
  await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  expect(input.value).toBe('user@qq.com')
  expect(input.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(input)
})

it('filters email domains, accepts pointer selection, and dismisses suggestions on Escape or blur', async () => {
  vi.stubGlobal('fetch', mockApi(false))
  await act(async () => root.render(<FeedbackWorkspace copy={zh} />))
  const input = host.querySelector('[name=email]') as HTMLInputElement
  await act(async () => input.focus())
  await fill('email', 'user@q')
  const choices = host.querySelectorAll<HTMLElement>('[role=option]')
  expect([...choices].map(option => option.textContent)).toEqual(['user@qq.com'])
  await act(async () => choices[0]!.click())
  expect(input.value).toBe('user@qq.com')
  expect(host.querySelector('[role=listbox]')).toBeNull()
  await fill('email', 'user@1')
  expect(host.querySelector('[role=listbox]')).not.toBeNull()
  await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  expect(host.querySelector('[role=listbox]')).toBeNull()
  await fill('email', 'user@16')
  await act(async () => input.blur())
  expect(host.querySelector('[role=listbox]')).toBeNull()
})

it.each([true, false])('shows only a spinner while sending and restores the button after success=%s', async success => {
  const original = mockApi(false)
  let finish!: (response: Response) => void
  const fetcher = vi.fn((url: string, init?: RequestInit) => url.endsWith('/auth/send')
    ? new Promise<Response>(resolve => { finish = resolve }) : original(url, init))
  vi.stubGlobal('fetch', fetcher)
  await act(async () => root.render(<FeedbackWorkspace copy={zh} />))
  await fill('email', 'user@example.com')
  await click(zh.send)
  const button = host.querySelector('.hqfb-code-row button') as HTMLButtonElement
  expect(button.querySelector('.hqfb-spinner')).not.toBeNull()
  expect(button.textContent).toBe('')
  expect(button.getAttribute('aria-label')).toBe(zh.send)
  expect(button.getAttribute('aria-busy')).toBe('true')
  expect(button.disabled).toBe(true)
  await act(async () => button.click())
  expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/auth/send'))).toHaveLength(1)
  await act(async () => finish(success ? Response.json({ needsName: false }) : Response.json({ error: '发送失败' }, { status: 502 })))
  expect(button.querySelector('.hqfb-spinner')).toBeNull()
  expect(button.getAttribute('aria-busy')).toBe('false')
  if (success) {
    expect(button.textContent).toContain('60s')
    expect(button.disabled).toBe(true)
  } else {
    expect(button.textContent).toBe(zh.send)
    expect(button.disabled).toBe(false)
    expect(host.textContent).toContain('发送失败')
  }
})

const historyImage = 'https://feedback.eda.cn/static/images/attachments/RM7Sd89dByvjhLswqOVBtf126rui9ztOVfAWx96fZi42lqT4GoxnODEQ7AcB80Vv-sample-symbol.png'
it.each([historyImage, `[截图](${historyImage})`, `![截图](${historyImage})`, '![](fider-image:attachments/sample.png)', '![](/static/images/attachments/sample.png)'])('renders history attachment %s as a viewable image', async text => {
  await act(async () => root.render(<MarkdownPreview text={text} baseUrl="https://feedback.eda.cn" />))
  const img = host.querySelector('img')!
  expect(img).not.toBeNull()
  expect(img.src).toMatch(/^https:\/\/feedback\.eda\.cn\/static\/images\/attachments\//)
  expect(img.closest('a')?.href).toBe(img.src)
})
it.each(['![](fider-image:../../secret.png)', '![](javascript:alert)', '![](data:image/png;base64,abc)', '`https://example.com/code.png`', '```\nhttps://example.com/code.png\n```'])('does not turn unsafe or code content into an image: %s', async text => {
  await act(async () => root.render(<MarkdownPreview text={text} />))
  expect(host.querySelector('img')).toBeNull()
})
it('shows a persistent hint that images can be pasted in the feedback editor', async () => {
  vi.stubGlobal('fetch', mockApi())
  await act(async () => root.render(<FeedbackWorkspace copy={zh} />))
  expect(host.querySelector('.hqfb-markdown-hint')?.textContent).toContain('粘贴')
})
