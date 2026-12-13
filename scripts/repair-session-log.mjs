#!/usr/bin/env node
/**
 * Repair Session logs damaged by a non-ignorable business event.
 *
 * A harness build refuses to interpret a Session whose log holds an event type
 * outside its own vocabulary unless the record is stamped `ignorable: true`
 * ("unknown to this harness and not marked ignorable"). The engineering
 * workbench once wrote `engineering/project-selected` that way; the published
 * desktop harness never learned that type, so every Session that recorded a
 * project choice became unopenable — "历史加载失败".
 *
 * The plugin no longer writes such events (see
 * `packages/dsh-engineering-workbench/src/context/binding.ts`). This script fixes
 * the logs that already exist: it stamps the offending records `ignorable: true`
 * so any build — one that knows the type and one that does not — reads the log
 * again. Nothing else in the file changes: order, sequence numbers and payloads
 * are preserved, and compression is kept, because a root configured for one
 * encoding refuses artifacts of the other.
 *
 * Usage:
 *   node scripts/repair-session-log.mjs <file-or-dir>... [--dry-run] [--types <prefix>]
 *
 *   --dry-run   report what would change, write nothing
 *   --types     comma-separated type prefixes to make ignorable
 *               (default: engineering/)
 *
 * A directory is walked for `*.jsonl` and `*.jsonl.zstd`. Each changed file keeps
 * a one-time `<file>.bak` copy next to it.
 *
 * @module
 */

import { spawnSync } from 'node:child_process'
import { readdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** Records of these prefixes are the ones this script is allowed to neutralize. */
export const DEFAULT_TYPE_PREFIXES = ['engineering/']

const LOG_SUFFIXES = ['.jsonl.zstd', '.jsonl']

/**
 * Whether one path is a Session log this script understands.
 * @param {string} path - file name.
 * @returns {boolean} true for `*.jsonl` and `*.jsonl.zstd`.
 */
export function isSessionLogPath(path) {
  return LOG_SUFFIXES.some(suffix => path.endsWith(suffix))
}

/**
 * The `zstd` binary to run, or `undefined` when this machine has none.
 *
 * Node's own `node:zlib` zstd support decodes **only the first frame** of a
 * concatenated artifact, and a session log is a concatenation of frames (one per
 * write batch). Decoding with it would silently keep the header and drop the
 * conversation, so this script shells out to the real tool and refuses to touch a
 * compressed log without it — a loud refusal is recoverable, a truncated log is
 * not.
 * @returns {string | undefined} the binary name or absolute path.
 */
export function zstdBinary() {
  const candidate = process.env.DSH_ZSTD ?? 'zstd'
  const probe = spawnSync(candidate, ['--version'], { stdio: 'ignore' })
  return probe.status === 0 ? candidate : undefined
}

/**
 * Decode one stored log.
 * @param {Buffer} bytes - file content.
 * @param {boolean} compressed - whether the file is a zstd artifact.
 * @returns {string} the JSONL text.
 * @throws when a compressed log needs the zstd tool and this machine lacks it.
 */
export function decodeLog(bytes, compressed) {
  if (!compressed) return bytes.toString('utf8')
  const binary = zstdBinary()
  if (binary === undefined) {
    throw new Error('reading a .zstd session log needs the zstd command line tool (or DSH_ZSTD=<path>)')
  }
  const result = spawnSync(binary, ['-dc'], { input: bytes, maxBuffer: 1 << 30 })
  if (result.status !== 0) {
    const stderr = result.stderr === null ? '' : result.stderr.toString('utf8').trim()
    throw new Error(`zstd could not decode the log: ${stderr === '' ? `exit ${String(result.status)}` : stderr}`)
  }
  return result.stdout.toString('utf8')
}

/**
 * Encode one stored log back into the encoding it came from.
 *
 * A compressed artifact is not simply "the text, compressed": the reader takes
 * the first Zstandard frame to be *exactly* the header line and requires it to
 * end in one newline ("first frame is not exactly one header line"). So the
 * header keeps a frame of its own and the remaining records follow as a second
 * frame — still frame-by-frame readable, whatever the writer's original packing
 * was.
 *
 * @param {string} text - JSONL text.
 * @param {boolean} compressed - whether the file was a zstd artifact.
 * @returns {Buffer} file content.
 */
export function encodeLog(text, compressed) {
  if (!compressed) return Buffer.from(text, 'utf8')
  const binary = zstdBinary()
  if (binary === undefined) {
    throw new Error('writing a .zstd session log needs the zstd command line tool (or DSH_ZSTD=<path>)')
  }
  const compress = (chunk) => {
    const result = spawnSync(binary, ['-c', '-q'], { input: Buffer.from(chunk, 'utf8'), maxBuffer: 1 << 30 })
    if (result.status !== 0) throw new Error('zstd could not encode the repaired log')
    return result.stdout
  }
  const firstNewline = text.indexOf('\n')
  if (firstNewline === -1) return compress(text)
  const header = text.slice(0, firstNewline + 1)
  const rest = text.slice(firstNewline + 1)
  return Buffer.concat([compress(header), ...rest.length === 0 ? [] : [compress(rest)]])
}

/**
 * Stamp every matching record `ignorable: true`.
 *
 * Only the envelope changes. A line that is not a JSON object, or whose `type`
 * is outside the configured prefixes, is returned untouched — byte for byte,
 * including lines this script does not understand.
 *
 * @param {string} text - the whole JSONL artifact.
 * @param {{ prefixes?: readonly string[] }} [options] - type prefixes to neutralize.
 * @returns {{ text: string, changed: string[], lines: number }} the rewritten text.
 */
export function repairLogText(text, options = {}) {
  const prefixes = options.prefixes ?? DEFAULT_TYPE_PREFIXES
  const endsWithNewline = text.endsWith('\n')
  const rows = (endsWithNewline ? text.slice(0, -1) : text).split('\n')
  const changed = []
  const repaired = rows.map((row) => {
    if (row.trim() === '') return row
    let parsed
    try {
      parsed = JSON.parse(row)
    } catch {
      return row
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return row
    const { type, ignorable } = parsed
    if (typeof type !== 'string') return row
    if (!prefixes.some(prefix => type.startsWith(prefix))) return row
    if (ignorable === true) return row
    changed.push(type)
    return JSON.stringify({ ...parsed, ignorable: true })
  })
  return {
    text: repaired.join('\n') + (endsWithNewline ? '\n' : ''),
    changed,
    lines: rows.length,
  }
}

/**
 * Rewrite one file in place, keeping a one-time backup.
 * @param {string} path - log path.
 * @param {{ dryRun?: boolean, prefixes?: readonly string[] }} [options] - behaviour.
 * @returns {Promise<{ path: string, changed: string[], bytes: number }>} what happened.
 */
export async function repairLogFile(path, options = {}) {
  const compressed = path.endsWith('.zstd')
  const bytes = await readFile(path)
  const before = decodeLog(bytes, compressed)
  const { text, changed } = repairLogText(before, options)
  if (options.dryRun === true || changed.length === 0) {
    return { path, changed, bytes: bytes.length }
  }
  const backup = `${path}.bak`
  const backupMissing = await stat(backup).then(() => false, () => true)
  // One backup per file: a second run must not overwrite the pristine artifact.
  if (backupMissing) await rename(path, backup)
  const encoded = encodeLog(text, compressed)
  await writeFile(path, encoded)
  return { path, changed, bytes: encoded.length }
}

/**
 * Walk a directory for Session logs.
 * @param {string} root - directory to walk.
 * @returns {Promise<string[]>} log paths, sorted.
 */
async function collect(root) {
  const found = []
  const entries = await readdir(root, { withFileTypes: true })
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    const path = join(root, entry.name)
    if (entry.isDirectory()) found.push(...await collect(path))
    else if (entry.isFile() && isSessionLogPath(entry.name)) found.push(path)
  }
  return found
}

/**
 * CLI entry: repair every log named on the command line.
 * @param {string[]} argv - process arguments after the script name.
 * @returns {Promise<number>} exit code.
 */
export async function main(argv) {
  const paths = []
  const prefixes = []
  let dryRun = false
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--dry-run') { dryRun = true; continue }
    if (argument === '--types') {
      index += 1
      const value = argv[index]
      if (value === undefined) {
        console.error('repair-session-log: --types needs a value')
        return 2
      }
      prefixes.push(...value.split(',').map(entry => entry.trim()).filter(entry => entry !== ''))
      continue
    }
    if (argument.startsWith('-')) {
      console.error(`repair-session-log: unknown option ${argument}`)
      return 2
    }
    paths.push(argument)
  }
  if (paths.length === 0) {
    console.error('usage: node scripts/repair-session-log.mjs <file-or-dir>... [--dry-run] [--types <prefix,...>]')
    return 2
  }

  const targets = []
  for (const path of paths) {
    const info = await stat(path).catch(() => undefined)
    if (info === undefined) {
      console.error(`repair-session-log: ${path} does not exist`)
      return 1
    }
    if (info.isDirectory()) targets.push(...await collect(path))
    else targets.push(path)
  }

  let repaired = 0
  let touched = 0
  for (const target of targets) {
    // A backup is not a log to repair; walking a directory would otherwise pick
    // the `.bak` files up on a second run.
    if (target.endsWith('.bak')) continue
    const result = await repairLogFile(target, { dryRun, prefixes: prefixes.length === 0 ? DEFAULT_TYPE_PREFIXES : prefixes })
    touched += 1
    if (result.changed.length === 0) continue
    repaired += 1
    const kinds = [...new Set(result.changed)].join(', ')
    console.log(`${dryRun ? 'would repair' : 'repaired'} ${target}: ${result.changed.length} × ${kinds}`)
  }
  console.log(`${dryRun ? 'dry run: ' : ''}${repaired} of ${touched} log(s) ${dryRun ? 'need' : 'were'} repaired`)
  return 0
}

const invokedDirectly = process.argv[1] !== undefined
  && import.meta.url === pathToFileURL(process.argv[1]).href

if (invokedDirectly) {
  const code = await main(process.argv.slice(2))
  process.exitCode = code
}
