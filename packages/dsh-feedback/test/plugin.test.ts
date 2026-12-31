import { describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { apply, inject } from '../src/index.js'

describe('Host lifecycle', () => {
  it('mounts routes and both tools, then disposes every registration', () => {
    const stopRoute = vi.fn(), stopTool = vi.fn()
    const routes: Array<Record<string, unknown>> = [], tools: Array<{ name: string }> = []
    const dispose = apply({
      webServer: { register: (route: Record<string, unknown>) => { routes.push(route); return stopRoute } },
      tools: { register: (tool: { name: string }) => { tools.push(tool); return stopTool } },
    } as unknown as Context)
    expect(inject).toEqual(['webServer', 'tools'])
    expect(routes[0]).toMatchObject({ kind: 'prefix', path: '/api/v1/huaqiu/feedback' })
    expect(tools.map((tool) => tool.name)).toEqual(['prepare_user_feedback', 'show_my_feedback'])
    dispose()
    expect(stopRoute).toHaveBeenCalledOnce()
    expect(stopTool).toHaveBeenCalledTimes(2)
  })
  it('refuses insecure remote origins before registering anything', () => {
    const register = vi.fn()
    expect(() => apply({ webServer: { register }, tools: { register } } as unknown as Context, { baseUrl: 'http://feedback.example.com' })).toThrow('HTTPS')
    expect(register).not.toHaveBeenCalled()
  })
})
