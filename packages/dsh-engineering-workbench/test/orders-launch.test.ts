/**
 * Starting the OS browser.
 *
 * The command table is the part worth pinning: the URL must reach the platform as
 * one `argv` element (never through a shell), and each platform must get the
 * command its users expect. The spawn itself is exercised with a stand-in so a
 * test run never opens a browser window.
 *
 * @module
 */

import { spawn } from 'node:child_process'
import { expect, it, vi } from 'vitest'
import { browserCommand, launchInBrowser } from '../src/orders/launch'

const URL_ONE = 'https://www.hqpcb.com/mycenter/order/pcb/list?token=a%26b%3Dc'

it('names the platform command that opens a URL in the default browser', () => {
  expect(browserCommand(URL_ONE, 'win32'))
    .toEqual({ command: 'rundll32', args: ['url.dll,FileProtocolHandler', URL_ONE] })
  expect(browserCommand(URL_ONE, 'darwin')).toEqual({ command: 'open', args: [URL_ONE] })
  expect(browserCommand(URL_ONE, 'linux')).toEqual({ command: 'xdg-open', args: [URL_ONE] })
})

/** A `spawn` stand-in that reports what the platform would have reported. */
function standIn(outcome: 'spawn' | 'error'): typeof spawn {
  return vi.fn(() => {
    const listeners = new Map<string, (...args: unknown[]) => void>()
    const child = {
      once(event: string, listener: (...args: unknown[]) => void) {
        listeners.set(event, listener)
        return child
      },
      unref: vi.fn(),
    }
    queueMicrotask(() => {
      if (outcome === 'spawn') listeners.get('spawn')?.()
      else listeners.get('error')?.(new Error('spawn ENOENT'))
    })
    return child
  }) as unknown as typeof spawn
}

it('starts the browser detached, without a shell and without waiting for it', async () => {
  const start = standIn('spawn')
  const result = await launchInBrowser(URL_ONE, start)

  expect(result.launched).toBe(true)
  expect(result.command).toBe(browserCommand(URL_ONE).command)
  const [command, args, options] = (start as unknown as ReturnType<typeof vi.fn>).mock.calls[0]!
  expect(command).toBe(result.command)
  // One argument per element: a query string cannot become a command.
  expect(args).toEqual([...browserCommand(URL_ONE).args])
  expect(options).toMatchObject({ detached: true, stdio: 'ignore', windowsHide: true })
  const child = (start as unknown as ReturnType<typeof vi.fn>).mock.results[0]!.value
  expect(child.unref).toHaveBeenCalled()
})

it('reports a command that does not exist instead of failing silently', async () => {
  await expect(launchInBrowser(URL_ONE, standIn('error'))).rejects.toThrow(/ENOENT/u)
})
