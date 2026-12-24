import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createSkillCatalog,
  isProjectSkillSource,
  isShareableSkillSource,
  isSystemSkillSource,
  skillEligibilityOf,
  skillSourceKind,
  type SkillEntry,
  type SkillScopeLease,
  type SkillSummaryLike,
} from '../src/host/skill-catalog'

let root: string

async function writeSkill(skillsRoot: string, name: string, frontmatter: string): Promise<string> {
  const dir = join(skillsRoot, name)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'SKILL.md'), `---\n${frontmatter}\n---\n\n# ${name}\n`)
  return dir
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'hqpm-skills-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('createSkillCatalog filesystem fallback', () => {
  it('scans user, project and shared agents roots with DSH rank order', async () => {
    const homeRoot = join(root, 'dsh')
    const projectDir = join(root, 'project')
    const agentsHome = join(root, 'agents')

    const userSkill = await writeSkill(join(homeRoot, 'skills'), 'user-skill', 'name: user-skill\ndescription: From user\nversion: 1.2.3')
    const shared = await writeSkill(join(homeRoot, 'skills'), 'shared-skill', 'name: shared-skill\ndescription: User wins')
    await writeSkill(join(agentsHome, 'skills'), 'shared-skill', 'name: shared-skill\ndescription: Agents loses')
    const agentsSkill = await writeSkill(join(agentsHome, 'skills'), 'find-skills', 'name: find-skills\ndescription: Agents only')
    const projectSkill = await writeSkill(join(projectDir, '.dsh', 'skills'), 'project-skill', 'name: project-skill\ndescription: Project')
    const projectAgents = await writeSkill(join(projectDir, '.agents', 'skills'), 'agents-project', 'name: agents-project\ndescription: Project agents')

    // DSH's user root skips its internal `.system` directory; dot entries and
    // directories without SKILL.md are not skills.
    await writeSkill(join(homeRoot, 'skills', '.system'), 'system-skill', 'name: system-skill\ndescription: Internal')
    await writeSkill(join(homeRoot, 'skills', '.hidden'), 'hidden-skill', 'name: hidden-skill\ndescription: Hidden')
    await mkdir(join(homeRoot, 'skills', 'empty-dir'), { recursive: true })

    const catalog = createSkillCatalog({ homeRoot, cwd: projectDir, agentsHome })
    const entries = await catalog.list()
    expect(entries.map((entry) => entry.name)).toEqual([
      'shared-skill',
      'user-skill',
      'project-skill',
      'agents-project',
      'find-skills',
    ])
    expect(entries[0]).toMatchObject({
      name: 'shared-skill',
      description: 'User wins',
      source: 'user-dsh',
      directory: shared,
      version: null,
      valid: true,
    })
    expect(entries[1]).toMatchObject({
      name: 'user-skill',
      source: 'user-dsh',
      directory: userSkill,
      version: '1.2.3',
      valid: true,
    })
    expect(entries[2]).toMatchObject({ source: 'project-dsh', directory: projectSkill })
    expect(entries[3]).toMatchObject({ source: 'project-agents', directory: projectAgents })
    expect(entries[4]).toMatchObject({
      name: 'find-skills',
      description: 'Agents only',
      source: 'user-agents',
      directory: agentsSkill,
      version: null,
    })

    expect(await catalog.directoryOf('find-skills')).toBe(agentsSkill)
    expect(await catalog.directoryOf('user-skill')).toBe(userSkill)
    expect(await catalog.directoryOf('project-skill')).toBe(projectSkill)
    expect(await catalog.directoryOf('agents-project')).toBe(projectAgents)
    expect(await catalog.directoryOf('missing-skill')).toBeNull()
    expect(await catalog.directoryOf('Not_A_Skill')).toBeNull()
  })

  it('marks a skill with invalid frontmatter as invalid instead of dropping it', async () => {
    const homeRoot = join(root, 'dsh')
    const agentsHome = join(root, 'agents')
    const broken = join(homeRoot, 'skills', 'broken-skill')
    await mkdir(broken, { recursive: true })
    await writeFile(join(broken, 'SKILL.md'), '# no frontmatter\n')

    const catalog = createSkillCatalog({ homeRoot, agentsHome })
    const [entry] = await catalog.list()
    expect(entry).toMatchObject({
      name: 'broken-skill',
      description: null,
      source: 'user-dsh',
      directory: broken,
      version: null,
      valid: false,
    })
    // Invalid skills still resolve to their directory; packaging then reports
    // the invalid skill package rather than "not found".
    expect(await catalog.directoryOf('broken-skill')).toBe(broken)
  })
})

describe('createSkillCatalog registry source', () => {
  it('prefers the DSH skill registry summaries and resolves their directories', async () => {
    const homeRoot = join(root, 'dsh')
    const customDir = await writeSkill(join(root, 'custom'), 'resource-skill', 'name: resource-skill\ndescription: Custom root')
    const findSkillsDir = await writeSkill(join(root, 'agents', 'skills'), 'find-skills', 'name: find-skills\ndescription: Registry description')
    const calls: Array<{ readonly cwd?: string } | undefined> = []

    const summaries: SkillSummaryLike[] = [
      {
        name: 'find-skills',
        description: 'Registry description',
        source: 'user-agents',
        path: join(findSkillsDir, 'SKILL.md'),
      },
      {
        name: 'resource-skill',
        source: 'custom',
        resourceBase: { kind: 'directory', path: customDir },
      },
      { name: 'flat-skill', source: 'user-agents', path: join(root, 'agents', 'skills', 'flat-skill.md') },
      { name: 'virtual-skill', source: 'bundled', resourceBase: { kind: 'opaque' } },
    ]
    const catalog = createSkillCatalog({
      homeRoot,
      cwd: root,
      agentsHome: join(root, 'agents'),
      resolveRegistry: () => ({
        async list(options) {
          calls.push(options)
          return summaries
        },
      }),
    })

    const entries = await catalog.list()
    expect(calls).toEqual([{ cwd: root }])
    expect(entries.map((entry) => entry.name)).toEqual(['find-skills', 'resource-skill', 'flat-skill', 'virtual-skill'])
    expect(entries[0]).toMatchObject({
      description: 'Registry description',
      directory: findSkillsDir,
      source: 'user-agents',
      version: null,
      valid: true,
    })
    expect(entries[1]).toMatchObject({
      description: 'Custom root',
      directory: customDir,
      source: 'custom',
      valid: true,
    })
    expect(entries[2]).toMatchObject({ directory: null, valid: false, version: null })
    expect(entries[3]).toMatchObject({ directory: null, valid: false, version: null })

    // Custom roots are host-configured (DSH's own agent preset exposes its
    // bundled skills through one), so they are inventoried but not shareable.
    expect(await catalog.directoryOf('resource-skill')).toBeNull()
    expect(await catalog.directoryOf('find-skills')).toBe(findSkillsDir)
    expect(await catalog.directoryOf('flat-skill')).toBeNull()
    expect(await catalog.directoryOf('virtual-skill')).toBeNull()
  })

  it('falls back to the filesystem roots when the registry fails', async () => {
    const homeRoot = join(root, 'dsh')
    const agentsDir = await writeSkill(join(root, 'agents', 'skills'), 'find-skills', 'name: find-skills\ndescription: Agents only')
    const catalog = createSkillCatalog({
      homeRoot,
      agentsHome: join(root, 'agents'),
      resolveRegistry: () => ({
        async list() {
          throw new Error('skills service not ready')
        },
      }),
    })
    const entries = await catalog.list()
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ name: 'find-skills', directory: agentsDir, source: 'user-agents', valid: true })
  })
})

describe('createSkillCatalog scoped registry reads', () => {
  it('retains the default preset scope for the read and releases it afterwards', async () => {
    const dir = await writeSkill(join(root, 'agents', 'skills'), 'find-skills', 'name: find-skills\ndescription: Find skills')
    const calls: Array<{ readonly cwd?: string; readonly scope?: unknown } | undefined> = []
    let disposed = 0
    const scopeKey = { preset: 'default' }
    const catalog = createSkillCatalog({
      homeRoot: join(root, 'dsh'),
      cwd: root,
      agentsHome: join(root, 'agents'),
      resolveRegistry: () => ({
        async list(options) {
          calls.push(options)
          return options?.scope === scopeKey
            ? [{ name: 'find-skills', description: 'Find skills', source: 'user-agents', path: join(dir, 'SKILL.md') }]
            : []
        },
      }),
      acquireScope: async (): Promise<SkillScopeLease> => ({
        key: scopeKey,
        async [Symbol.asyncDispose]() {
          disposed += 1
        },
      }),
    })

    const entries = await catalog.list()
    expect(calls).toEqual([{ cwd: root, scope: scopeKey }])
    expect(disposed).toBe(1)
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ name: 'find-skills', source: 'user-agents', directory: dir, valid: true })
  })

  it('falls back to an unscoped read when the scoped read throws, and still releases the scope', async () => {
    const calls: Array<{ readonly cwd?: string; readonly scope?: unknown } | undefined> = []
    let disposed = 0
    const catalog = createSkillCatalog({
      homeRoot: join(root, 'dsh'),
      resolveRegistry: () => ({
        async list(options) {
          calls.push(options)
          if (options?.scope !== undefined) throw new Error('unknown scope')
          return [{ name: 'runtime-skill', description: 'Runtime', source: 'runtime' }]
        },
      }),
      acquireScope: async (): Promise<SkillScopeLease> => ({
        key: { preset: 'default' },
        async [Symbol.asyncDispose]() {
          disposed += 1
        },
      }),
    })

    const entries = await catalog.list()
    expect(calls).toEqual([{ scope: { preset: 'default' } }, {}])
    expect(disposed).toBe(1)
    expect(entries[0]).toMatchObject({ name: 'runtime-skill', source: 'runtime', directory: null, valid: false })
  })

  it('still reads the registry unscoped when acquiring a scope fails', async () => {
    const calls: Array<{ readonly cwd?: string; readonly scope?: unknown } | undefined> = []
    const catalog = createSkillCatalog({
      homeRoot: join(root, 'dsh'),
      resolveRegistry: () => ({
        async list(options) {
          calls.push(options)
          return [{ name: 'runtime-skill', description: 'Runtime', source: 'runtime' }]
        },
      }),
      acquireScope: async () => {
        throw new Error('no default preset')
      },
    })

    const entries = await catalog.list()
    expect(calls).toEqual([{}])
    expect(entries.map((entry) => entry.name)).toEqual(['runtime-skill'])
  })
})

describe('skill source classification', () => {
  it('separates project-level, user-shareable and system-provided sources', () => {
    expect(isProjectSkillSource('project-dsh')).toBe(true)
    expect(isProjectSkillSource('project-agents')).toBe(true)
    expect(isProjectSkillSource('user-dsh')).toBe(false)
    expect(isProjectSkillSource('user-agents')).toBe(false)

    expect(isShareableSkillSource('user-dsh')).toBe(true)
    expect(isShareableSkillSource('user-agents')).toBe(true)
    expect(isShareableSkillSource('project-dsh')).toBe(true)
    expect(isShareableSkillSource('project-agents')).toBe(true)
    expect(isShareableSkillSource('custom')).toBe(false)
    expect(isShareableSkillSource('bundled')).toBe(false)
    expect(isShareableSkillSource('runtime')).toBe(false)
    expect(isShareableSkillSource('unknown')).toBe(false)

    expect(isSystemSkillSource('bundled')).toBe(true)
    expect(isSystemSkillSource('custom')).toBe(true)
    expect(isSystemSkillSource('runtime')).toBe(true)
    expect(isSystemSkillSource('user-dsh')).toBe(false)
    expect(isSystemSkillSource('user-agents')).toBe(false)

    expect(skillSourceKind('user-dsh')).toBe('local')
    expect(skillSourceKind('user-agents')).toBe('local')
    expect(skillSourceKind('bundled')).toBe('bundled')
    expect(skillSourceKind('custom')).toBe('bundled')
    expect(skillSourceKind('runtime')).toBe('bundled')
    expect(skillSourceKind('project-dsh')).toBe('project')
    expect(skillSourceKind('project-agents')).toBe('project')
    expect(skillSourceKind('weird')).toBe('unknown')
  })

  it('derives share eligibility for DSH skills from their source and directory', () => {
    const entry = (overrides: Partial<SkillEntry>): SkillEntry => ({
      name: 'demo-skill',
      description: 'A test skill',
      source: 'user-agents',
      directory: '/Users/dev/.agents/skills/demo-skill',
      version: null,
      valid: true,
      ...overrides,
    })

    expect(skillEligibilityOf(entry({}), false)).toMatchObject({ eligible: true, kind: 'local', reasonCode: 'share.registry' })
    expect(skillEligibilityOf(entry({}), true)).toMatchObject({ eligible: false, kind: 'market', reasonCode: 'share.marketInstalled' })
    expect(skillEligibilityOf(entry({ source: 'project-dsh' }), false)).toMatchObject({ eligible: true, kind: 'project', reasonCode: 'share.registry' })
    expect(skillEligibilityOf(entry({ source: 'bundled' }), false)).toMatchObject({ eligible: false, kind: 'bundled', reasonCode: 'share.bundled' })
    expect(skillEligibilityOf(entry({ source: 'custom' }), false)).toMatchObject({ eligible: false, kind: 'bundled', reasonCode: 'share.bundled' })
    expect(skillEligibilityOf(entry({ source: 'runtime' }), false)).toMatchObject({ eligible: false, kind: 'bundled', reasonCode: 'share.bundled' })
    expect(skillEligibilityOf(entry({ directory: null, valid: false }), false)).toMatchObject({ eligible: false, reasonCode: 'share.unknown' })
    expect(skillEligibilityOf(entry({ valid: false }), false)).toMatchObject({ eligible: false, reasonCode: 'share.invalidFrontmatter' })
  })

  it('parses flow JSON metadata and ignores non-object metadata (tencent-docs style)', async () => {
    const homeRoot = join(root, 'dsh')
    await writeSkill(
      join(homeRoot, 'skills'),
      'tencent-docs',
      'name: tencent-docs\ndescription: 腾讯文档在线云文档平台\nversion: 1.0.42\nmetadata: {"openclaw":{"primaryEnv":"TOKEN","category":"tencent"}}',
    )
    await writeSkill(
      join(homeRoot, 'skills'),
      'plain-meta',
      'name: plain-meta\ndescription: Non-object metadata should be ignored\nmetadata: just-a-string',
    )
    const catalog = createSkillCatalog({ homeRoot })
    const entries = await catalog.list()
    expect(entries.find((e) => e.name === 'tencent-docs')).toMatchObject({
      valid: true,
      version: '1.0.42',
    })
    expect(entries.find((e) => e.name === 'plain-meta')).toMatchObject({
      valid: true,
    })
  })
})
