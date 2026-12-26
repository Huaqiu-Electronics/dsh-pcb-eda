/** Shared KiCad CLI execution infrastructure for schematic and PCB review plugins. */
import { execFile } from 'node:child_process'
import { basename } from 'node:path'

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

export type Publish = (file: string, contents: string) => Promise<string>
