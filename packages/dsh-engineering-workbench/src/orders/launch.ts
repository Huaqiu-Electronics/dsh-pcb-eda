/**
 * Hand one URL to the OS default browser.
 *
 * The Orders page's `在华秋查看` button cannot be a link: a redirect or a new
 * window from inside the app lands in the app's own webview, which the user reads
 * as "nothing happened" — the browser they are looking at stays where it was. So
 * the click is answered by a host route, and this module is the one place in this
 * plugin that starts an external program.
 *
 * The URL is never a payload value: the caller passes the handoff address it
 * built from the fixed page table and re-checked against the allow-list, so the
 * argument can only ever be `https://www.hqpcb.com/…`. It still goes in as a
 * single `argv` element (no shell), so a query string cannot become a command.
 *
 * @module
 */

import { spawn } from 'node:child_process'

/** What the browser was started with; the panel reports the command back. */
export interface LaunchResult {
  readonly launched: true
  readonly command: string
}

/** The platform's "open this URL in the default browser" invocation. */
export function browserCommand(
  url: string,
  platform: NodeJS.Platform = process.platform,
): { readonly command: string; readonly args: readonly string[] } {
  if (platform === 'win32') return { command: 'rundll32', args: ['url.dll,FileProtocolHandler', url] }
  if (platform === 'darwin') return { command: 'open', args: [url] }
  return { command: 'xdg-open', args: [url] }
}

/**
 * Start the browser and answer as soon as the process exists.
 *
 * `spawn`'s `error` event is the only way to learn that the command is missing (a
 * container without `xdg-open`), so it is awaited before answering: a silent
 * no-op is the one outcome the caller cannot recover from. `detached` + `unref`
 * let the browser outlive this process, and `stdio: 'ignore'` keeps its output
 * out of the host's log.
 *
 * @param url - an absolute, already allow-listed URL.
 * @param start - the spawn implementation; a test supplies one that never runs.
 */
export async function launchInBrowser(
  url: string,
  start: typeof spawn = spawn,
): Promise<LaunchResult> {
  const spec = browserCommand(url)
  const child = start(spec.command, [...spec.args], {
    detached: true, stdio: 'ignore', windowsHide: true,
  })
  await new Promise<void>((resolve, reject) => {
    child.once('error', reject)
    child.once('spawn', () => { resolve() })
  })
  child.unref()
  return { launched: true, command: spec.command }
}
