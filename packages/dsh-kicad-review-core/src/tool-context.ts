/** Shared tool context and artifact publishing helpers for KiCad review plugins. */
import { randomUUID } from 'node:crypto'
import { isAbsolute, join } from 'node:path'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { Publish } from './runner.js'

interface Target { displayPath: string }

export interface ErcContext {
  tools: { register(tool: ToolDefinition): () => void }
  skills: { register(skill: {
    name: string
    description: string
    content: string
    source: 'runtime'
    resourceBase: { kind: 'directory'; path: string }
  }): () => void }
  fs: {
    resolve(path: string, opts: { cwd?: string; signal: AbortSignal }): Promise<Target>
    contains(root: Target, target: Target): boolean
    stat(target: Target, signal: AbortSignal): Promise<{ type: string } | undefined>
    readText(target: Target, signal: AbortSignal): Promise<string>
    writeText(target: Target, content: string, intent: { kind: 'createIfAbsent' },
      signal: AbortSignal, policy: unknown): Promise<unknown>
  }
  sandboxPolicy: { resolve(options: { session: unknown }): unknown }
}

export type ReviewContext = ErcContext

type Json = string | number | boolean | null | Json[] | { [key: string]: Json }
export const output = {
  schema: { type: 'json' as const },
  render: (_args: unknown, data: unknown) => [{ type: 'text' as const, text: JSON.stringify(data) }],
}

export function json(value: unknown): Json {
  return JSON.parse(JSON.stringify(value)) as Json
}

export async function workspace(
  ctx: ErcContext, exec: ToolRunContext,
): Promise<{ root: Target; session: unknown; cwd: string }> {
  const session = exec.agent?.session
  const cwd = session?.header.cwd
  if (!cwd) throw new Error('Start the DSH session in the KiCad project workspace')
  const root = await ctx.fs.resolve(cwd, { signal: exec.signal })
  if (!isAbsolute(root.displayPath)) throw new Error('This tool requires a local filesystem workspace')
  return { root, session, cwd }
}

export function publisher(
  ctx: ErcContext, exec: ToolRunContext, root: Target, session: unknown, category: string,
): Publish {
  const directory = join(root.displayPath, '.erc-review', `${category}-${randomUUID()}`)
  const policy = ctx.sandboxPolicy.resolve({ session })
  return async (file, content) => {
    const target = await ctx.fs.resolve(join(directory, file), { signal: exec.signal })
    if (!ctx.fs.contains(root, target)) throw new Error('Report path escaped the current workspace')
    await ctx.fs.writeText(target, content, { kind: 'createIfAbsent' }, exec.signal, policy)
    return target.displayPath
  }
}
