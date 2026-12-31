// @vitest-environment jsdom
import { act } from 'react'
import { expect, it, vi } from 'vitest'
import { apply, PANEL_ID, toolRequestId, resolveFeedbackContext } from '../src/client/index.js'

it('registers matching native panel and AI cards, and removes registrations on dispose', () => {
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => { fn(0); return 1 })
  const registered: Array<Record<string, unknown>> = []
  const removed = vi.fn()
  const dispose = apply({ slots: {
    inject: (_key, callback) => callback(),
    register: (options) => { registered.push(options); return removed },
  } })
  expect(registered.some(r => r.name === 'main')).toBe(false)
  expect(registered.some(r => r.name === 'sidebar.panellist')).toBe(false)
  expect(registered.filter((r) => r.name === 'tool.call.toolview').map((r) => r.key)).toEqual(['prepare_user_feedback', 'show_my_feedback'])
  dispose()
  expect(removed).toHaveBeenCalledTimes(2)
  expect(document.querySelector('style[data-huaqiu-feedback]')).toBeNull()
  vi.unstubAllGlobals()
})

it('only accepts structured request ids from settled tool results', () => {
  expect(toolRequestId({ content: [{ type: 'text', text: JSON.stringify({ requestId: 'a'.repeat(48) }) }] })).toBe('a'.repeat(48))
  expect(toolRequestId({ content: [{ type: 'text', text: JSON.stringify({ requestId: 'javascript:bad' }) }] })).toBeUndefined()
  expect(toolRequestId({ content: {} })).toBeUndefined()
})

it('opens a simple dialog from the account menu event and closes with Escape', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ authenticated: false })))
  let dispose!: () => void
  await act(async () => { dispose = apply({ slots: { inject: (_key, callback) => callback(), register: () => () => {} } }) })
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  await act(async () => { window.dispatchEvent(new Event('huaqiu:open-feedback')) })
  const dialog = document.querySelector('[role="dialog"]')!
  expect(dialog.textContent).toContain('帮助与反馈')
  expect(dialog.textContent).toContain('提交反馈')
  expect(dialog.textContent).toContain('反馈历史')
  expect(dialog.querySelector('[name="description"]')).toBeNull()
  expect(dialog.querySelector('[name="email"]')).not.toBeNull()
  expect(dialog.querySelector('[name="title"]')).toBeNull()
  await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  await act(async () => dispose())
  vi.unstubAllGlobals()
})

it.each([
  [false, '', 'hq_dsh', 'web'],
  [true, 'hq-eda', 'hq_dsh', 'hq-eda'],
  [true, 'kicad', 'hq_kicad_dsh', 'kicad'],
])('keeps feedback source and version environment aligned for hostMode=%s target=%s', async (hostMode, target, source, environment) => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ hostMode })))
  const get = ((name: string) => name === 'hostShell' ? 'web' : name === 'hqEdge' ? { context: { getTargetHost: () => target } } : undefined) as NonNullable<import('../src/client/index.js').ClientContext['get']>
  expect(await resolveFeedbackContext({ get })).toEqual({ source, environment })
  vi.unstubAllGlobals()
})
it('prioritizes Desktop shell over any EDA target for the version footer', async () => {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  const get = ((name: string) => name === 'hostShell' ? 'desktop' : { context: { getTargetHost: () => 'kicad' } }) as NonNullable<import('../src/client/index.js').ClientContext['get']>
  expect(await resolveFeedbackContext({ get })).toEqual({ source: 'hq_desktop_dsh', environment: 'desktop' })
  expect(fetcher).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
})

it('reveals feedback cards inside current Harness step groups through their disclosure callbacks', async () => {
  const frame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(fn => window.setTimeout(() => fn(0), 0))
  const fixture = document.createElement('div')
  fixture.innerHTML = `<div data-step-process hidden="until-found"><div data-step-process-body hidden="until-found"><div data-hq-feedback-card></div></div></div><div data-step-process hidden="until-found"><div data-step-process-body hidden="until-found">Other tool</div></div>`
  document.body.append(fixture)
  const feedbackGroup = fixture.firstElementChild as HTMLElement
  const feedbackBody = feedbackGroup.firstElementChild as HTMLElement
  const otherGroup = fixture.lastElementChild as HTMLElement
  const revealGroup = vi.fn(() => feedbackGroup.removeAttribute('hidden'))
  const revealBody = vi.fn(() => feedbackBody.removeAttribute('hidden'))
  feedbackGroup.addEventListener('beforematch', revealGroup)
  feedbackBody.addEventListener('beforematch', revealBody)
  let dispose!: () => void
  try {
    await act(async () => { dispose = apply({ slots: { inject: (_key, callback) => callback(), register: () => () => {} } }) })
    await vi.waitFor(() => {
      expect(revealGroup).toHaveBeenCalled()
      expect(revealBody).toHaveBeenCalled()
      expect(feedbackGroup.hasAttribute('hidden')).toBe(false)
      expect(feedbackBody.hasAttribute('hidden')).toBe(false)
    })
    expect(otherGroup.getAttribute('hidden')).toBe('until-found')
    // Harness can fold the completed turn again when the next input arrives.
    feedbackGroup.setAttribute('hidden', 'until-found')
    feedbackBody.setAttribute('hidden', 'until-found')
    await vi.waitFor(() => expect(feedbackBody.hasAttribute('hidden')).toBe(false))
    await act(async () => dispose())
    dispose = () => {}
    feedbackBody.setAttribute('hidden', 'until-found')
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(feedbackBody.hasAttribute('hidden')).toBe(true)
  } finally {
    await act(async () => dispose?.())
    fixture.remove()
    frame.mockRestore()
  }
})
