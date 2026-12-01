// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { installCaptionMenu } from '../src/caption-menu'

function mountHost(orderEntry = '<button role="menuitem" data-order tabindex="-1">下单</button>') {
  const host = document.createElement('div')
  host.dataset.windowsMenu = ''
  const root = host.attachShadow({mode:'open'})
  root.innerHTML = '<div role="menubar"><button role="menuitem" aria-haspopup="menu">应用</button><button role="menuitem" aria-haspopup="menu" tabindex="-1">编辑</button>' + orderEntry + '</div>'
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
  expect(buttons.map(b=>b.textContent)).toEqual(['应用','编辑','设计','评审','制造','下单'])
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
  expect(activate.mock.calls).toEqual([['first','design'],['first','mechanical'],['second','review'],['second','manufacture']])
  buttons[1]!.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))
  expect(root.activeElement).toBe(buttons[2])
  buttons[5]!.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}))
  expect(root.activeElement).toBe(buttons[4])
  host.remove()
  const recreated = mountHost()
  await Promise.resolve()
  expect(root.querySelectorAll('button')).toHaveLength(3)
  expect(recreated.root.querySelectorAll('button')).toHaveLength(6)
  stop()
  expect(unsubscribe).toHaveBeenCalledTimes(1)
  expect(recreated.root.querySelectorAll('button')).toHaveLength(3)
  recreated.host.remove()
})

it('still mounts beside a caption that tags the order entry data-place-order', async () => {
  const stop = installCaptionMenu({getSnapshot:()=>'session',subscribe:()=>()=>{}},()=>{})
  const {host, root} = mountHost('<button role="menuitem" data-place-order tabindex="-1">下单</button>')
  await Promise.resolve()
  expect(Array.from(root.querySelectorAll('button')).map(b=>b.textContent))
    .toEqual(['应用','编辑','设计','评审','制造','下单'])
  stop(); host.remove()
})

it('mounts at the end of the bar when there is no order entry to anchor on', async () => {
  const stop = installCaptionMenu({getSnapshot:()=>'session',subscribe:()=>()=>{}},()=>{})
  const {host, root} = mountHost('')
  await Promise.resolve()
  expect(Array.from(root.querySelectorAll('button')).map(b=>b.textContent))
    .toEqual(['应用','编辑','设计','评审','制造'])
  stop(); host.remove()
})

it('labels the entries from html[lang] and follows a language flip', async () => {
  document.documentElement.lang = 'en'
  const stop = installCaptionMenu({getSnapshot:()=>'session',subscribe:()=>()=>{}},()=>{})
  const {host, root} = mountHost()
  await Promise.resolve()
  const labels = () => Array.from(root.querySelectorAll('button')).map(b=>b.textContent)
  expect(labels()).toEqual(['应用','编辑','Design','Review','Manufacture','下单'])
  expect(root.querySelectorAll('button')[2]!.title).toBe('Open Design')
  root.querySelectorAll<HTMLButtonElement>('button')[2]!.click()
  expect(Array.from(root.querySelectorAll('[role=menu] button')).map(b=>b.textContent))
    .toEqual(['Circuit Design','Mechanical Design'])
  document.documentElement.lang = 'zh-CN'
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(labels()).toEqual(['应用','编辑','设计','评审','制造','下单'])
  stop(); host.remove()
  document.documentElement.lang = ''
})
