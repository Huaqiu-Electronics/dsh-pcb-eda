import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'

export interface Runtime {
  scriptsDir: string
  kicadCli: string
  python: string
  uv: string
  timeoutMs: number
}

export class KiCadCliStartError extends Error {}

type JsonObject = Record<string, unknown>
const MAX_ARTIFACT_BYTES = 24 * 1024 * 1024

export function object(value: unknown): JsonObject {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Expected a JSON object')
  }
  return value as JsonObject
}

export function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function runCommand(
  file: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
  signal: AbortSignal,
  acceptedCodes = [0],
): Promise<{ code: number; stdout: string; stderr?: string }> {
  return new Promise((resolve, reject) => {
    execFile(file, args, {
      cwd, timeout: timeoutMs, signal, windowsHide: true, maxBuffer: MAX_ARTIFACT_BYTES,
      encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
    }, (error, stdout, stderr) => {
      const code = typeof error?.code === 'number' ? error.code : error ? -1 : 0
      if (error && !acceptedCodes.includes(code)) {
        const name = basename(file)
        const detail = error.killed ? 'timed out or was cancelled'
          : (stderr.trim() || (typeof error.code === 'string' ? error.code : stdout.trim())).slice(-1200)
        reject(new Error(`${name} failed${code >= 0 ? ` (exit ${code})` : ''}${detail ? `: ${detail}` : ''}`, { cause: error }))
        return
      }
      resolve({ code, stdout, stderr })
    })
  })
}

async function readArtifact(path: string): Promise<string> {
  const info = await stat(path)
  if (!info.isFile() || info.size > MAX_ARTIFACT_BYTES) {
    throw new Error(`Invalid or oversized report: ${basename(path)}`)
  }
  return readFile(path, 'utf8')
}

export type Publish = (file: string, contents: string) => Promise<string>

export async function exportNativeNetlist(
  runtime: Runtime, schematic: string, workspace: string,
  signal: AbortSignal, publish: Publish,
) {
  const cwd = dirname(schematic)
  const run = (file: string, args: string[]) => runCommand(file, args, cwd, runtime.timeoutMs, signal)
  const snapshot = () => run(runtime.python, [
    '-B', '-X', 'utf8', join(runtime.scriptsDir, 'prepare.py'), 'snapshot', schematic, workspace,
  ])
  const { stdout: before } = await snapshot()
  const source = object(JSON.parse(before))
  const temporary = await mkdtemp(join(tmpdir(), 'dsh-kicad-erc-'))
  const netlistFile = 'netlist.xml'
  const netlistPath = join(temporary, netlistFile)

  try {
    try {
      await run(runtime.kicadCli, ['sch', 'export', 'netlist', '--format', 'kicadxml', '--output', netlistPath, schematic])
    } catch (error) {
      const cause = error instanceof Error ? error.cause as NodeJS.ErrnoException | undefined : undefined
      if (typeof cause?.code === 'string' && ['ENOENT', 'EACCES', 'EPERM', 'ENOEXEC', 'EINVAL'].includes(cause.code)) {
        throw new KiCadCliStartError(message(error), { cause: error })
      }
      throw error
    }
    const contents = await readArtifact(netlistPath)
    if (!contents.trim()) throw new Error(`KiCad produced an empty ${netlistFile}`)
    const { stdout: after } = await snapshot()
    if (before.trim() !== after.trim()) {
      throw new Error('The saved project changed while KiCad was running. Run the tool again on the current snapshot.')
    }
    signal.throwIfAborted()
    const artifact = await publish(netlistFile, contents)
    const reviewInput = await publish('review-input.json', JSON.stringify({
      schematicPath: schematic, sourceHashes: source.sourceHashes,
      netlistSha256: createHash('sha256').update(contents).digest('hex'),
    }))
    return {
      ok: true,
      schematicPath: schematic,
      ...source,
      files: { netlist: artifact, reviewInput },
    }
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}
