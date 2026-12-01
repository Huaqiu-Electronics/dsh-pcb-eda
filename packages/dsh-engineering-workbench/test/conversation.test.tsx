// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { apply } from '../src/client'
import { pages } from '../src/pages'
import { TOOL } from '../src/navigation.mjs'
import { apply as registerTool } from '../src/tool.mjs'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

it('routes new tool results to their active session and leaves suggestions for the user to open', async () => {
  let tool: any
  registerTool({effect: (fn: Function) => fn(), tools:{register: (t: unknown) => {tool=t}}})
  let Header: any, headerProps: any
  let active = 'editor'
  const openTab = vi.fn()
  apply({
    effect: fn => {fn()},
    // No host services in this fake: the plugin falls back to installing its
    // caption observer, which is a no-op without a desktop caption.
    get: () => undefined,
    provide: () => {},
    slots: {
      inject: (_key, fn) => fn(),
      register: (spec, component) => {
        if (spec.name === 'conversation.session.header.actions') {
          Header = component
          headerProps = (spec.inject as Function)()
        }
        return () => {}
      },
    },
    sidebarRightTabs: {register: () => () => {}},
    sidebarRight: {mounted:{getSnapshot: () => active, subscribe: () => () => {}}, openTab},
    sessions: {binding: id => ({sessionId:id})},
    conversation: {input:{requestDraftInitialization: () => 'applied'}},
  })
  const clock = vi.spyOn(Date,'now').mockReturnValue(1000)
  async function result(action: string) {
    const args = {view:'review', action, reference:'J1', path:'control.kicad_pcb'}
    const value = await tool.execute(args)
    return {kind:'tool-result',call:{name:TOOL},content:tool.output.render(args,value)}
  }
  const history = await result('open')
  clock.mockReturnValue(1010)
  function header(id: string, nodes: unknown[]) {
    return <Header {...headerProps} sessionId={id} useSession={(read: Function)=>read({nodes})}/>
  }
  const app = render(header(active, []))
  expect(app.queryByRole('button')).toBeNull()
  app.rerender(header(active, [history, {kind:'assistant',text:'普通问答'}]))
  expect(openTab).not.toHaveBeenCalled()
  clock.mockReturnValue(1020)
  const suggestion = await result('suggest')
  app.rerender(header(active, [history,suggestion]))
  expect(openTab).not.toHaveBeenCalled()
  fireEvent.click(app.getByRole('button',{name:'在右侧查看'}))
  expect(openTab).toHaveBeenCalledWith(pages.review.kind,{params:expect.objectContaining({reference:'J1',view:'review'}),revealIfOpened:true})
  const nav = await result('open')
  app.rerender(header(active,[history,suggestion,nav]))
  app.rerender(header(active,[history,suggestion,nav,nav]))
  expect(openTab).toHaveBeenCalledTimes(2)
  active='other-session'
  app.rerender(header('editor',[await result('open')]))
  expect(openTab).toHaveBeenCalledTimes(2)
  clock.mockReturnValue(1040)
  app.rerender(header(active,[nav]))
  expect(openTab).toHaveBeenCalledTimes(2)
})
