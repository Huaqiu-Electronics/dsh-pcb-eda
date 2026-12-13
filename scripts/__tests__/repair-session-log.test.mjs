import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { zstdDecompressSync } from 'node:zlib'
import { decodeLog, isSessionLogPath, repairLogFile, repairLogText, zstdBinary } from '../repair-session-log.mjs'

const header = { type: 'session', version: 4, id: 'session-1', cwd: 'C:\\code\\kicad' }
const start = { type: 'turn/start', seq: 0, time: 1, data: { turn: 1 } }
const selected = { type: 'engineering/project-selected', seq: 1, time: 2, data: { projectPath: '/w/a.kicad_pro', selectedAt: 2 } }
const line = value => JSON.stringify(value)

/** Compress one chunk with the zstd tool, as the log writer packs a write batch. */
function frame(text) {
  const binary = zstdBinary()
  assert.ok(binary, 'the zstd tool is required by the compressed tests')
  const result = spawnSync(binary, ['-c', '-q'], { input: Buffer.from(text, 'utf8') })
  assert.equal(result.status, 0)
  return result.stdout
}

/** A multi-frame artifact shaped like a real log: header frame, then event frames. */
const artifact = () => Buffer.concat([
  frame(`${line(header)}\n`),
  frame(`${line(start)}\n`),
  frame(`${line(selected)}\n`),
])

test('marks a business record ignorable and leaves every other byte alone', () => {
  const text = [line(header), line(start), line(selected), line({ type: 'turn/end', seq: 2, data: {} })].join('\n') + '\n'
  const result = repairLogText(text)
  assert.deepEqual(result.changed, ['engineering/project-selected'])
  const rows = result.text.trimEnd().split('\n')
  assert.equal(rows.length, 4)
  // Only the offending record gains the marker; the neighbours are untouched.
  assert.equal(rows[0], line(header))
  assert.equal(rows[1], line(start))
  assert.deepEqual(JSON.parse(rows[2]), { ...selected, ignorable: true })
  assert.equal(rows[3], line({ type: 'turn/end', seq: 2, data: {} }))
})

test('is idempotent, and never touches a record it does not own', () => {
  const text = [line(selected), line({ type: 'tool/result', seq: 3, data: {} })].join('\n') + '\n'
  const once = repairLogText(text)
  const twice = repairLogText(once.text)
  assert.deepEqual(twice.changed, [])
  assert.equal(twice.text, once.text)
})

test('keeps a file without a trailing newline exactly that way', () => {
  const result = repairLogText(line(selected))
  assert.equal(result.text.endsWith('\n'), false)
})

test('survives a line that is not JSON at all', () => {
  const result = repairLogText(`not json\n${line(selected)}\n`)
  assert.deepEqual(result.changed, ['engineering/project-selected'])
  assert.equal(result.text.split('\n')[0], 'not json')
})

test('rewrites a multi-frame zstd artifact in place, keeping the header frame alone', async () => {
  const root = await mkdtemp(join(tmpdir(), 'repair-log-'))
  try {
    const dir = join(root, '--C-code-kicad--', 'session-1')
    await mkdir(dir, { recursive: true })
    const path = join(dir, 'session.v4.jsonl.zstd')
    const original = artifact()
    await writeFile(path, original)

    const result = await repairLogFile(path)
    assert.deepEqual(result.changed, ['engineering/project-selected'])
    // The artifact keeps its suffix: a root configured for one encoding refuses
    // artifacts of the other, so "repair by rewriting as plain jsonl" would break it.
    assert.equal(isSessionLogPath(path), true)

    const repairedBytes = await readFile(path)
    // The reader takes the first frame to be exactly one header line. Node's own
    // decoder returns only that first frame, which is precisely the assertion.
    assert.equal(zstdDecompressSync(repairedBytes).toString('utf8'), `${line(header)}\n`)
    // Every frame still decodes: nothing of the conversation was dropped.
    const repaired = decodeLog(repairedBytes, true)
    assert.equal(repaired.trimEnd().split('\n').length, 3)
    assert.equal(JSON.parse(repaired.split('\n')[2]).ignorable, true)
    // The backup is the pristine multi-frame artifact, untouched.
    assert.equal(decodeLog(await readFile(`${path}.bak`), true), decodeLog(original, true))

    // A second run has nothing to do and must not overwrite the pristine backup.
    const again = await repairLogFile(path)
    assert.deepEqual(again.changed, [])
    assert.equal(decodeLog(await readFile(`${path}.bak`), true), decodeLog(original, true))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('refuses to touch a compressed log when the zstd tool is missing', async () => {
  const root = await mkdtemp(join(tmpdir(), 'repair-log-nozstd-'))
  const previous = process.env.DSH_ZSTD
  try {
    const dir = join(root, 'p', 's')
    await mkdir(dir, { recursive: true })
    const path = join(dir, 'session.v4.jsonl.zstd')
    const original = artifact()
    await writeFile(path, original)
    process.env.DSH_ZSTD = 'zstd-that-does-not-exist'
    // A loud refusal is recoverable; a truncated log would not be. Node's zstd
    // decodes only the first frame, so it is never used as a fallback.
    await assert.rejects(() => repairLogFile(path), /zstd command line tool/u)
    assert.deepEqual(await readFile(path), original)
  } finally {
    if (previous === undefined) delete process.env.DSH_ZSTD
    else process.env.DSH_ZSTD = previous
    await rm(root, { recursive: true, force: true })
  }
})

