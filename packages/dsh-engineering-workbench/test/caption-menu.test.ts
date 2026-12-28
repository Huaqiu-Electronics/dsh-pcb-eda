// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { installCaptionMenu } from '../src/caption-menu'

/** The shell's own caption: Application and Edit, and nothing else. */
function mountHost() {
  const host = document.createElement('div')
  host.dataset.windowsMenu = ''
  const root = host.attachShadow({mode:'open'})
  root.innerHTML = '<div role="menubar"><button role="menuitem" aria-haspopup="menu">应用</button><button role="menuitem" aria-haspopup="menu" tabindex="-1">编辑</button></div>'
  document.body.append(host)
  return {host, root}
}

it('mounts with the caption, follows the active session and removes its entries on unload', async () => {
  let session: string | undefined
  let refresh = () => {}
  const unsubscribe = vi.fn()
  const activate = vi.fn()
  const stop = installCaptionMenu({getSnapshot:()=>session,subscribe: fn => {refresh=fn; return unsubscribe}},activate)
  const {host, root} = mountHost()
  await Promise.resolve()
  const buttons = Array.from(root.querySelectorAll('button'))
  expect(buttons.map(b=>b.textContent)).toEqual(['应用','编辑','设计','评审','制造','订单'])
  expect(buttons[2]!.disabled).toBe(true)
  session='first';refresh()
  buttons[2]!.click()
  const popup=root.querySelector('[role=menu]')!
  const choices=Array.from(popup.querySelectorAll('button'))
  expect(choices.map(b=>b.textContent)).toEqual(['电路设计','结构设计'])
  choices[0]!.click()
  buttons[2]!.click()
  root.querySelector<HTMLButtonElement>('[role=menu] button:last-child')!.click()
  session='second';refresh()
  buttons[3]!.click()
  buttons[4]!.click()
  buttons[5]!.click()
  expect(activate.mock.calls).toEqual([['first','design'],['first','mechanical'],['second','review'],['second','manufacture'],['second','orders']])
  buttons[1]!.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))
  expect(root.activeElement).toBe(buttons[2])
  buttons[4]!.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}))
  expect(root.activeElement).toBe(buttons[3])
  host.remove()
  const recreated = mountHost()
  await Promise.resolve()
  expect(root.querySelectorAll('button')).toHaveLength(2)
  expect(recreated.root.querySelectorAll('button')).toHaveLength(6)
  stop()
  expect(unsubscribe).toHaveBeenCalledTimes(1)
  expect(recreated.root.querySelectorAll('button')).toHaveLength(2)
  recreated.host.remove()
})

it('appends its entries after the caption own buttons', async () => {
  const stop = installCaptionMenu({getSnapshot:()=>'session',subscribe:()=>()=>{}},()=>{})
  const {host, root} = mountHost()
  await Promise.resolve()
  const buttons = Array.from(root.querySelectorAll('button'))
  expect(buttons.map(b=>b.textContent)).toEqual(['应用','编辑','设计','评审','制造','订单'])
  stop(); host.remove()
})

it('places DFM before Fab when the host can embed the native DFM window', async () => {
  const activate = vi.fn()
  const stop = installCaptionMenu({getSnapshot:()=>'session',subscribe:()=>()=>{}}, activate, true)
  const {host, root} = mountHost()
  await Promise.resolve()
  const buttons = Array.from(root.querySelectorAll('button'))
  expect(buttons.map(b=>b.textContent)).toEqual(['应用','编辑','设计','评审','DFM','制造','订单'])
  buttons[4]!.click()
  expect(activate).toHaveBeenCalledWith('session','dfm')
  stop(); host.remove()
})

it('labels the entries from html[lang] and follows a language flip', async () => {
  document.documentElement.lang = 'en'
  const stop = installCaptionMenu({getSnapshot:()=>'session',subscribe:()=>()=>{}},()=>{})
  const {host, root} = mountHost()
  await Promise.resolve()
  const labels = () => Array.from(root.querySelectorAll('button')).map(b=>b.textContent)
  expect(labels()).toEqual(['应用','编辑','Design','Review','Manufacture','Orders'])
  expect(root.querySelectorAll('button')[2]!.title).toBe('Open Design')
  // The orders entry gets the same tooltip shape as the views it sits beside.
  expect(root.querySelectorAll('button')[5]!.title).toBe('Open Orders')
  root.querySelectorAll<HTMLButtonElement>('button')[2]!.click()
  expect(Array.from(root.querySelectorAll('[role=menu] button')).map(b=>b.textContent))
    .toEqual(['Circuit Design','Mech'])
  document.documentElement.lang = 'zh-CN'
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(labels()).toEqual(['应用','编辑','设计','评审','制造','订单'])
  stop(); host.remove()
  document.documentElement.lang = ''
})
