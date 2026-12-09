#!/usr/bin/env node
/**
 * Capture the three Huaqiu order-list responses for the Orders page fixtures.
 *
 * Development tooling only: nothing here ships in a plugin, and nothing here is
 * imported by one. The Orders page is a read-only viewer, so its regression
 * fixtures have to come from somewhere real — this script is that somewhere.
 *
 * What it does:
 *   1. Opens a persistent Chromium profile (`--profile`) on the Huaqiu sites.
 *      You log in by hand, with your own account, in that window. No credential
 *      is ever read, typed or stored by this script.
 *   2. Watches XHR/fetch traffic for the three list endpoints
 *      (`/Ucenter/PcbOrder/items`, `/pcba/app/demand/list`,
 *      `.../order/query/queryPageOrder`) and keeps the JSON body of each.
 *   3. Sanitises what it kept — no authorization header, no cookie, no query
 *      token, no invoice/delivery block, no private file URL, pseudonymised
 *      identifiers — and writes one fixture per service under `--out`.
 *   4. Saves a screenshot per page beside the fixtures (`--screenshots`), so a
 *      later review can compare the DSH rendering with the vendor's own.
 *
 * It performs no mutating action: it visits the order *lists* and reads. Do not
 * pay, cancel or submit anything while the window is open.
 *
 * Prerequisites (this repository does not depend on Playwright):
 *   pnpm add -D playwright
 *   pnpm exec playwright install chromium
 *
 * Usage:
 *   node scripts/huaqiu-order-discovery.mjs \
 *     --out packages/dsh-engineering-workbench/test/fixtures/huaqiu \
 *     --label captured
 *
 * Options:
 *   --out <dir>          fixture root (default: packages/dsh-engineering-workbench/test/fixtures/huaqiu)
 *   --profile <dir>      persistent browser profile (default: .discovery/huaqiu-profile)
 *   --screenshots <dir>  screenshot directory (default: .discovery/screenshots)
 *   --label <name>       fixture file name, without extension (default: captured)
 *   --timeout <ms>       per-page wait for its list response (default: 45000)
 *   --headless           run without a window (only useful for a profile that is already signed in)
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { discoverServices } from './huaqiu-order-discovery/services.mjs'

const REPO = resolve(import.meta.dirname, '..')

function option(name, fallback) {
  const index = process.argv.indexOf(`--${name}`)
  if (index === -1) return fallback
  const value = process.argv[index + 1]
  if (value === undefined || value.startsWith('--')) throw new Error(`--${name} needs a value`)
  return value
}

const out = resolve(REPO, option('out', 'packages/dsh-engineering-workbench/test/fixtures/huaqiu'))
const profile = resolve(REPO, option('profile', '.discovery/huaqiu-profile'))
const screenshots = resolve(REPO, option('screenshots', '.discovery/screenshots'))
const label = option('label', 'captured')
const timeout = Number(option('timeout', '45000'))
const headless = process.argv.includes('--headless')

async function loadPlaywright() {
  try {
    return await import('playwright')
  } catch {
    throw new Error(
      'playwright is not installed. Run `pnpm add -D playwright` and `pnpm exec playwright install chromium` first.',
    )
  }
}

const { chromium } = await loadPlaywright()
const services = discoverServices()

await mkdir(profile, { recursive: true })
await mkdir(screenshots, { recursive: true })

const context = await chromium.launchPersistentContext(profile, {
  headless,
  viewport: { width: 1440, height: 900 },
  locale: 'zh-CN',
})
const page = context.pages()[0] ?? await context.newPage()

/** Latest sanitised body per service, kept in memory until the run ends. */
const captured = new Map()
/** The wait currently armed for a service, if any. */
const pending = new Map()

context.on('response', response => {
  const url = response.url()
  for (const service of services) {
    if (!service.matches(url)) continue
    void response.json()
      .then(body => pending.get(service.id)?.resolve?.({ url, status: response.status(), body }))
      .catch(() => {})
  }
})

function waitFor(service) {
  return new Promise((resolveWait, rejectWait) => {
    const timer = setTimeout(() => {
      pending.delete(service.id)
      rejectWait(new Error(
        `${service.id}: no list response within ${String(timeout)} ms — sign in, then reload the order list`,
      ))
    }, timeout)
    pending.set(service.id, {
      resolve(value) {
        clearTimeout(timer)
        pending.delete(service.id)
        resolveWait(value)
      },
    })
  })
}

try {
  for (const service of services) {
    process.stdout.write(`\n── ${service.id}\n`)
    const waiting = waitFor(service)
    await page.goto(service.page, { waitUntil: 'domcontentloaded' })
    if (!headless) {
      process.stdout.write('   Sign in if the page asks. Waiting for the order list…\n')
    }
    const answer = await waiting
    captured.set(service.id, answer)
    process.stdout.write(`   captured ${service.path} (HTTP ${String(answer.status)})\n`)
    await page.waitForTimeout(1200)
    const file = join(screenshots, `${service.id}-${label}.png`)
    await page.screenshot({ path: file, fullPage: true })
    process.stdout.write(`   screenshot ${file}\n`)
  }
} catch (error) {
  // A missing capture is not a reason to throw away the ones already in hand:
  // report it, keep going to the sanitiser, and let the exit code say so.
  process.stdout.write(`\n${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
} finally {
  await context.close()
}

let refused = 0
for (const service of services) {
  const answer = captured.get(service.id)
  if (answer === undefined) continue
  let fixture
  try {
    fixture = service.sanitize(answer.body, {
      capturedAt: new Date().toISOString().slice(0, 10),
      endpoint: `${service.method} ${service.origin}${service.path}`,
      page: service.page,
    })
  } catch (error) {
    refused += 1
    process.stdout.write(`refused ${service.id}: ${error.message}\n`)
    continue
  }
  const directory = join(out, service.directory)
  await mkdir(directory, { recursive: true })
  const file = join(directory, `${label}.json`)
  await writeFile(file, `${JSON.stringify(fixture, null, 2)}\n`, 'utf8')
  process.stdout.write(`wrote ${file}\n`)
}

if (refused > 0) {
  process.exitCode = 1
  process.stdout.write(`\n${String(refused)} fixture(s) refused by the sanitiser — nothing was written for them.\n`)
}

process.stdout.write(`
Review every fixture before committing it. The sanitiser removes credentials,
personal blocks and private file URLs, but it cannot know what else in your
account is identifying — read the diff.
`)
