import type { Context } from '@deepseek-ai/cordis'
import type { SkillCandidate } from '@deepseek-ai/dsh-skill'
import { readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { canDelegate, drawingTool, type DrawingHost } from './delegate-drawing.ts'

export const name = '@huaqiu/dsh-kicad-schematic-generation'
export const inject = ['skills'] as const

const skillName = 'kicad-schematic-generation'
const path = fileURLToPath(new URL(`../skills/${skillName}/SKILL.md`, import.meta.url))

/** Expose the short description in discovery and the workflow only on invocation. */
export function apply(ctx: Context): void {
  ctx.inject(['tools', 'subagents', 'fs'], scope => {
    const host = scope as unknown as DrawingHost
    scope.effect(() => host.tools.register(drawingTool(host), {
      when: ({ agent }) => canDelegate(host, agent),
    }))
  })
  const markdown = readFileSync(path, 'utf8').replaceAll('\r\n', '\n')
  const header = /^---\nname: (.+)\ndescription: (.+)\n---\n/.exec(markdown)
  const content = markdown.slice(header?.[0].length).trim()
  if (header?.[1] !== skillName || !header[2]?.trim() || !content) {
    throw new Error(`Invalid bundled skill at ${path}: expected ${skillName}, description and body`)
  }

  const summary = {
    name: skillName,
    description: header[2].trim(),
    invocation: { modelInvocable: true, userInvocable: true },
    provider: `bundled:${skillName}`,
    source: 'bundled',
    resourceBase: { kind: 'directory', path: dirname(path) },
    path,
  } as const
  const candidate: SkillCandidate = { ...summary, rank: 600, locator: path }

  ctx.effect(() => ctx.skills.registerProvider(() => ({
    name: summary.provider,
    async list({ signal }) {
      signal?.throwIfAborted()
      return [candidate]
    },
    async get(request, { signal }) {
      signal?.throwIfAborted()
      if (request.name !== skillName || request.locator !== path) return undefined
      return { ...summary, content }
    },
  })))
}
