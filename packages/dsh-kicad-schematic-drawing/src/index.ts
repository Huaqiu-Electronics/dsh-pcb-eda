import type { Context } from '@deepseek-ai/cordis'
import type { SkillCandidate } from '@deepseek-ai/dsh-skill'
import { readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = '@huaqiu/dsh-kicad-schematic-drawing'
export const inject = ['skills'] as const

const skillName = 'kicad-schematic-drawing'
const path = fileURLToPath(new URL(`../skills/${skillName}/SKILL.md`, import.meta.url))

/** Keep the drawing guide out of discovery and resolve references from the installed package. */
export function apply(ctx: Context): void {
  const markdown = readFileSync(path, 'utf8').replaceAll('\r\n', '\n')
  const header = /^---\n([\s\S]*?)\n---\n/.exec(markdown)
  const description = header?.[1]?.match(/^description: (.+)$/m)?.[1]?.trim()
  const content = header && markdown.slice(header[0].length).trim()
  if (header?.[1]?.match(/^name: (.+)$/m)?.[1]?.trim() !== skillName || !description || !content) {
    throw new Error(`Invalid bundled skill at ${path}: expected ${skillName}, description and body`)
  }

  const summary = {
    name: skillName,
    description,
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
