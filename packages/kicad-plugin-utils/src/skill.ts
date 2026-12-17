import type { Context } from '@deepseek-ai/cordis'
import type { SkillCandidate } from '@deepseek-ai/dsh-skill'
import { readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Register a directory-backed skill for the lifetime of its owning plugin. */
export function registerSkill(ctx: Context, skillName: string, url: URL): void {
  const path = fileURLToPath(url)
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
