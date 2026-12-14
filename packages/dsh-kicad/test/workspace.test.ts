import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { KICAD_SKILL_IDS, kicadSkill } from '../src/skills.js'

test('the design brief delegates file locations to the bundled workspace skill', () => {
  const id = 'hardware-workspace'
  expect(KICAD_SKILL_IDS).toContain(id)
  expect(kicadSkill(id).ownsScripts).toBe(false)
  const read = (name: string) =>
    readFileSync(new URL(`../skills/${name}/SKILL.md`, import.meta.url), 'utf8')
  const layout = read(id)
  for (const token of [`name: ${id}`, 'workspace root', 'docs/', 'mechanical/', '.kicad_pcb']) {
    expect(layout).toContain(token)
  }
  const brief = read('hardware-design-brief')
  expect(brief).toContain(id)
  expect(brief).toContain('docs/project-brief.md')
})
