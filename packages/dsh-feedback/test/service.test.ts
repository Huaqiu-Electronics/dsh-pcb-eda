import { describe, expect, it, vi } from 'vitest'
import { FeedbackService, type FeedbackConfig } from '../src/service.js'

function setup(config: Partial<FeedbackConfig> = {}) {
  const calls: Array<{ path: string; init: RequestInit }> = []
  let failSubmit = false
  let expired = false
  const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(url)).pathname + new URL(String(url)).search
    calls.push({ path, init: init ?? {} })
    if (path === '/_api/signin') return Response.json({ userExists: false, signUpAllowed: true })
    if (path === '/_api/signin/newuser' || path === '/_api/signin/resend') return Response.json({})
    if (path === '/_api/signin/verify') return Response.json({}, { headers: { 'set-cookie': 'auth=upstream-secret; Path=/; HttpOnly; SameSite=Lax' } })
    if (path === '/_api/notifications/unread/total') return Response.json({}, { status: expired ? 401 : 200 })
    if (path.startsWith('/api/v1/posts?')) return Response.json([{ number: 7, title: 'My issue', slug: 'my-issue', status: 'completed', isApproved: true, response: null }])
    if (path === '/api/v1/tags') return Response.json([{ id: 12, sourceCode: 'hq_dsh' }, { id: 13, sourceCode: 'hq_kicad_dsh' }, { id: 14, sourceCode: 'hq_desktop_dsh' }])
    if (path === '/api/v1/posts') {
      if (failSubmit) throw new TypeError('network disconnected')
      return Response.json({ number: 7, title: 'PCB issue', slug: 'pcb-issue', isApproved: false })
    }
    return Response.json({}, { status: 404 })
  }) as typeof fetch
  const service = new FeedbackService({ ...config, fetchImpl: fetcher })
  return { service, calls, fetcher, failNext: () => { failSubmit = true }, expire: () => { expired = true } }
}

describe('independent feedback identity', () => {
  it('supports new-user email verification without exposing the upstream cookie', async () => {
    const { service, calls } = setup()
    const client = service.createClient()
    await expect(service.sendCode(client, 'user@example.com')).resolves.toEqual({ needsName: true })
    await service.sendCode(client, 'user@example.com', 'Engineer')
    await service.verify(client, 'user@example.com', '123456')
    expect(calls[1]?.path).toBe('/_api/signin/newuser')
    expect(JSON.stringify(await service.state(client))).not.toContain('upstream-secret')
    expect((await service.state(client)).authenticated).toBe(true)
    await service.myPosts(client)
    const list = calls.find((c) => c.path.startsWith('/api/v1/posts?'))!
    expect(list.path).toContain('myposts=true')
    expect(list.path).toContain('view=all')
    expect(new Headers(list.init.headers).get('cookie')).toBe('auth=upstream-secret')
  })

  it('never uses one browser identity for another browser', async () => {
    const { service, calls } = setup()
    const a = service.createClient(), b = service.createClient()
    await service.verify(a, 'a@example.com', '123456')
    const count = calls.length
    await expect(service.myPosts(b)).rejects.toMatchObject({ status: 401 })
    expect(calls).toHaveLength(count)
    const request = service.prepare('反馈标题', '说明', 'submit')
    service.request(a, request.id)
    expect(() => service.request(b, request.id)).toThrow()
  })

  it('clears expired authentication and validates email before sending anything', async () => {
    const { service, fetcher, expire } = setup()
    const client = service.createClient()
    await expect(service.sendCode(client, 'invalid')).rejects.toMatchObject({ status: 400 })
    expect(fetcher).not.toHaveBeenCalled()
    await service.verify(client, 'user@example.com', '123456')
    expire()
    expect((await service.state(client)).authenticated).toBe(false)
    await expect(service.myPosts(client)).rejects.toMatchObject({ status: 401 })
  })

  it('retains a new user nickname when a verification code is resent', async () => {
    const { service, calls } = setup()
    const client = service.createClient()
    await service.sendCode(client, 'new@example.com', 'Engineer')
    await service.resend(client, 'new@example.com', 'Engineer')
    expect(calls.map((call) => call.path)).toEqual(['/_api/signin/newuser', '/_api/signin/newuser'])
    expect(JSON.parse(String(calls[1]?.init.body))).toEqual({ email: 'new@example.com', name: 'Engineer' })
  })

  it('does not fetch a public list when the upstream auth cookie has expired', async () => {
    const { service, calls, expire } = setup()
    const client = service.createClient()
    await service.verify(client, 'user@example.com', '123456')
    expire()
    await expect(service.myPosts(client)).rejects.toMatchObject({ status: 401 })
    expect(calls.some((call) => call.path.startsWith('/api/v1/posts?'))).toBe(false)
  })
})

describe('human-confirmed submission', () => {
  it('requires confirmation and creates a post once across retries', async () => {
    const { service, calls } = setup()
    const client = service.createClient()
    await service.verify(client, 'user@example.com', '123456')
    const draft = service.prepare('PCB issue', 'Steps to reproduce', 'submit')
    await expect(service.submit(client, draft.id, { title: draft.title, description: draft.description, confirmed: false })).rejects.toMatchObject({ status: 400 })
    const input = { title: draft.title, description: draft.description, source: 'hq_dsh', confirmed: true }
    const [a, b] = await Promise.all([service.submit(client, draft.id, input), service.submit(client, draft.id, input)])
    expect(a).toEqual(b)
    expect(a.number).toBe(7)
    expect(a.isApproved).toBe(false)
    expect(a.url).toBe('https://feedback.eda.cn/posts/7/pcb-issue')
    expect(calls.filter((c) => c.path === '/api/v1/posts')).toHaveLength(1)
    const body = JSON.parse(String(calls.find((c) => c.path === '/api/v1/posts')!.init.body))
    expect(body.productSource).toBe('tag')
    expect(body.productSourceTagID).toBe(12)
    expect(body.productSourceOther).toBeUndefined()

  })

  it.each([
    ['network', 502, '反馈服务连接失败，请检查网络。'],
    ['server', 502, '反馈服务暂时不可用。'],
    ['invalid', 502, '反馈服务未返回有效编号。'],
    ['tags', 502, '反馈服务暂时不可用。'],
  ])('reports %s failures and allows the same draft to be retried', async (failure, status, message) => {
    const { service, calls, fetcher } = setup()
    const client = service.createClient()
    await service.verify(client, 'user@example.com', '123456')
    const draft = service.prepare('PCB issue', 'Description', 'submit')
    const original = vi.mocked(fetcher).getMockImplementation()!
    let failed = false
    vi.mocked(fetcher).mockImplementation(async (url, init) => {
      const target = failure === 'tags' ? '/api/v1/tags' : '/api/v1/posts'
      if (!failed && new URL(String(url)).pathname === target) {
        failed = true
        if (failure === 'network') throw new TypeError('network disconnected')
        return Response.json({}, { status: failure === 'invalid' ? 200 : 500 })
      }
      return original(url, init)
    })
    const input = { title: draft.title, description: draft.description, source: 'hq_dsh', confirmed: true }
    await expect(service.submit(client, draft.id, input)).rejects.toMatchObject({ status, message })
    expect(service.request(client, draft.id)).toMatchObject({ state: 'draft', title: draft.title, description: draft.description })
    // Failure does not retry automatically; the next explicit submission succeeds.
    expect(calls.filter((c) => c.path === '/api/v1/posts')).toHaveLength(0)
    await expect(service.submit(client, draft.id, input)).resolves.toMatchObject({ number: 7 })
    expect(service.request(client, draft.id).state).toBe('submitted')
    expect(calls.filter((c) => c.path === '/api/v1/posts')).toHaveLength(1)
  })

  it('rejects oversized titles, non-image attachments, and cancelled drafts', async () => {
    const { service } = setup()
    const client = service.createClient()
    await service.verify(client, 'user@example.com', '123456')
    const draft = service.prepare('PCB issue', 'Description', 'submit')
    const input = { title: '中'.repeat(34), description: 'Description', source: 'hq_dsh', confirmed: true }
    await expect(service.submit(client, draft.id, input)).rejects.toMatchObject({ status: 400 })
    await expect(service.submit(client, draft.id, { ...input, title: 'Title', attachments: [{ fileName: 'secret.log', contentType: 'text/plain', content: 'YQ==' }] })).rejects.toMatchObject({ status: 400 })
    service.cancel(client, draft.id)
    await expect(service.submit(client, draft.id, { ...input, title: 'Title' })).rejects.toMatchObject({ status: 409 })
  })
})

it.each([['hq_dsh', 12], ['hq_kicad_dsh', 13], ['hq_desktop_dsh', 14]])('maps %s to its configured Fider tag', async (source, tagId) => {
  const { service, calls } = setup()
  const client = service.createClient()
  await service.verify(client, 'user@example.com', '123456')
  const draft = service.prepare('Issue', 'Description', 'submit')
  await service.submit(client, draft.id, { title: draft.title, description: draft.description, confirmed: true, source: String(source) })
  expect(JSON.parse(String(calls.find(c => c.path === '/api/v1/posts')!.init.body))).toMatchObject({ productSource: 'tag', productSourceTagID: tagId })
})
it('rejects other without creating a post', async () => {
  const { service, calls } = setup()
  const client = service.createClient()
  await service.verify(client, 'user@example.com', '123456')
  const draft = service.prepare('Issue', 'Description', 'submit')
  await expect(service.submit(client, draft.id, { title: draft.title, description: draft.description, confirmed: true, source: 'other' })).rejects.toMatchObject({ status: 400 })
  expect(calls.some(c => c.path === '/api/v1/posts')).toBe(false)
})

it('does not truncate or reject content using an invented 50000-character limit', async () => {
  const { service, calls } = setup()
  const client = service.createClient()
  await service.verify(client, 'user@example.com', '123456')
  const description = 'a'.repeat(50001)
  const draft = service.prepare('Long description', description, 'submit')
  expect(draft.description).toBe(description)
  await service.submit(client, draft.id, { title: draft.title, description, source: 'hq_dsh', confirmed: true })
  expect(JSON.parse(String(calls.find(c => c.path === '/api/v1/posts')!.init.body)).description).toBe(description)
})
it('accepts title-only feedback, matching Fider validation', async () => {
  const { service, calls } = setup()
  const client = service.createClient()
  await service.verify(client, 'user@example.com', '123456')
  const draft = service.prepare('Title only', '', 'submit')
  await service.submit(client, draft.id, { title: draft.title, description: '', source: 'hq_dsh', confirmed: true })
  expect(JSON.parse(String(calls.find(c => c.path === '/api/v1/posts')!.init.body))).toMatchObject({ description: '', attachments: [] })
})

it('appends actual versions once on submit, preserving the editable draft and idempotent receipt', async () => {
  const versions = vi.fn(async () => ({ dshVersion: '0.2.2', pluginSetVersion: '0.9.6', clientVersion: '9.0.5' }))
  const { service, calls } = setup({ resolveVersions: versions })
  const client = service.createClient()
  await service.verify(client, 'user@example.com', '123456')
  const draft = service.prepare('Issue', '**My content**', 'submit')
  const input = { title: draft.title, description: draft.description, source: 'hq_kicad_dsh', environment: 'kicad' as const, confirmed: true }
  await Promise.all([service.submit(client, draft.id, input), service.submit(client, draft.id, input)])
  const body = JSON.parse(String(calls.find(c => c.path === '/api/v1/posts')!.init.body))
  expect(body.description).toBe('**My content**\n\nDSH版本：0.2.2\n插件集版本：0.9.6\nKiCad版本：9.0.5')
  expect(service.request(client, draft.id).description).toBe(draft.description)
  expect(versions).toHaveBeenCalledOnce()
  expect(calls.filter(c => c.path === '/api/v1/posts')).toHaveLength(1)
})
