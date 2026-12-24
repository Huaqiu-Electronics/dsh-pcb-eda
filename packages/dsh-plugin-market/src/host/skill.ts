/**
 * Skill archives, frontmatter and marketplace ownership markers.
 *
 * A skill archive is `huaqiu-market.json` plus exactly one top-level `<name>/`
 * directory holding `SKILL.md`. Installations add a hidden marker file inside
 * the managed directory; it is never required by DSH skill discovery, is
 * excluded from Share packaging, and is the only proof that this plugin owns
 * a skill directory.
 *
 * @module @huaqiu/dsh-plugin-market/host/skill
 */
import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import type {
  ArtifactType,
  MarketplaceSkillMarker,
  Version,
} from '../shared/contracts'
import { UnsafeArchiveError, readEntryData, type ZipArchive } from './zip'

export const SKILL_MARKER_FILENAME = '.huaqiu-market.json'

const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/

export function isSkillName(value: string): boolean {
  return SKILL_NAME_PATTERN.test(value) && value.length <= 64
}

/** Parse the small YAML frontmatter subset DSH skill files use. */
export function parseSkillFrontmatter(text: string): Record<string, unknown> | null {
  const normalized = text.replace(/^\uFEFF/, '')
  const lines = normalized.split(/\r?\n/)
  if (lines[0]?.trim() !== '---') return null
  let end = -1
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index]?.trim() === '---') {
      end = index
      break
    }
  }
  if (end === -1) return null

  const scalar = (value: string): unknown => {
    if (value === 'true') return true
    if (value === 'false') return false
    if (value === 'null' || value === '~') return null
    if (/^-?\d+(?:\.\d+)?$/.test(value)) return Number(value)
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      const inner = value.slice(1, -1)
      return value.startsWith('"') ? inner.replace(/\\(["\\])/g, '$1') : inner.replace(/''/g, "'")
    }
    return value
  }

  const result: Record<string, unknown> = {}
  const body = lines.slice(1, end)
  let index = 0
  while (index < body.length) {
    const line = body[index] as string
    if (line.trim() === '' || line.trimStart().startsWith('#')) {
      index += 1
      continue
    }
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line)
    if (match === null) return null
    const key = match[1] as string
    const rest = (match[2] as string).trim()
    index += 1
    if (rest === '|' || rest === '>' || rest === '|-' || rest === '>-') {
      const fold = rest.startsWith('>')
      const collected: string[] = []
      while (index < body.length && (/^\s+/.test(body[index] as string) || (body[index] as string).trim() === '')) {
        collected.push((body[index] as string).replace(/^\s+/, ''))
        index += 1
      }
      result[key] = fold ? collected.join(' ').trim() : collected.join('\n').trim()
      continue
    }
    if (rest === '') {
      const nested: Record<string, unknown> = {}
      let any = false
      while (
        index < body.length
        && /^\s+/.test(body[index] as string)
        && (body[index] as string).trim() !== ''
      ) {
        const inner = /^\s+([A-Za-z0-9_-]+):\s*(.*)$/.exec(body[index] as string)
        if (inner === null) return null
        nested[inner[1] as string] = scalar((inner[2] as string).trim())
        any = true
        index += 1
      }
      result[key] = any ? nested : null
      continue
    }
    result[key] = scalar(rest)
  }
  return result
}

export interface SkillFacts {
  readonly name: string
  readonly version: Version
  readonly directory: string
  readonly description: string
  readonly frontmatter: Readonly<Record<string, unknown>>
  readonly market: Readonly<Record<string, unknown>>
}

function entryAt(archive: ZipArchive, relative: string): (typeof archive.entries)[number] | undefined {
  return archive.entries.find((entry) => !entry.isDirectory && entry.path === relative)
}

/** Verify the skill package shape from an archive whose root is known. */
export function verifySkillArchive(archive: ZipArchive, bytes: Buffer): SkillFacts {
  const root = archive.root
  const prefix = root === '' ? '' : `${root}/`
  const files = archive.entries.filter((entry) => !entry.isDirectory)

  const marketEntry = entryAt(archive, `${prefix}huaqiu-market.json`)
  if (marketEntry === undefined) throw new UnsafeArchiveError('the archive contains no huaqiu-market.json')
  if (marketEntry.size > 16 * 1024) throw new UnsafeArchiveError('huaqiu-market.json is implausibly large')
  let market: unknown
  try {
    market = JSON.parse(readEntryData(archive, marketEntry).toString('utf8'))
  } catch {
    throw new UnsafeArchiveError('huaqiu-market.json is not valid JSON')
  }
  if (typeof market !== 'object' || market === null || Array.isArray(market)) {
    throw new UnsafeArchiveError('huaqiu-market.json must be a JSON object')
  }
  const marketRecord = market as Record<string, unknown>
  if (marketRecord.schemaVersion !== 1) throw new UnsafeArchiveError('huaqiu-market.json must declare schemaVersion 1')
  if (marketRecord.type !== 'skill') throw new UnsafeArchiveError('huaqiu-market.json does not declare type "skill"')
  const name = marketRecord.name
  const version = marketRecord.version
  if (typeof name !== 'string' || !isSkillName(name)) {
    throw new UnsafeArchiveError('huaqiu-market.json declares an invalid skill name')
  }
  if (typeof version !== 'string' || !SEMVER_PATTERN.test(version)) {
    throw new UnsafeArchiveError('huaqiu-market.json declares an invalid SemVer version')
  }

  const topLevel = new Set<string>()
  for (const entry of files) {
    if (entry.path === `${prefix}huaqiu-market.json`) continue
    if (!entry.path.startsWith(prefix)) {
      throw new UnsafeArchiveError(`the archive contains entries outside the skill root: ${entry.path}`)
    }
    const rest = entry.path.slice(prefix.length)
    const segments = rest.split('/')
    if (segments.length < 2) {
      throw new UnsafeArchiveError(`the skill archive contains an unexpected top-level file: ${rest}`)
    }
    topLevel.add(segments[0] as string)
  }
  if (topLevel.size === 0) throw new UnsafeArchiveError('the skill archive contains no skill directory')
  if (topLevel.size > 1) {
    throw new UnsafeArchiveError('the skill archive must contain exactly one top-level skill directory')
  }
  const directory = [...topLevel][0] as string
  if (directory !== name) {
    throw new UnsafeArchiveError('the skill directory name does not match huaqiu-market.json')
  }

  const skillEntry = entryAt(archive, `${prefix}${directory}/SKILL.md`)
  if (skillEntry === undefined) throw new UnsafeArchiveError('the skill directory does not contain SKILL.md')
  if (skillEntry.size > 256 * 1024) throw new UnsafeArchiveError('SKILL.md is implausibly large')
  const text = readEntryData(archive, skillEntry).toString('utf8')
  const frontmatter = parseSkillFrontmatter(text)
  if (frontmatter === null) throw new UnsafeArchiveError('SKILL.md has no valid YAML frontmatter')
  if (frontmatter.name !== name) {
    throw new UnsafeArchiveError('the SKILL.md name does not match the skill directory and huaqiu-market.json')
  }
  const description = frontmatter.description
  if (typeof description !== 'string' || description.trim() === '') {
    throw new UnsafeArchiveError('SKILL.md frontmatter has no description')
  }
  for (const flag of ['disable-model-invocation', 'user-invocable'] as const) {
    if (frontmatter[flag] !== undefined && typeof frontmatter[flag] !== 'boolean') {
      throw new UnsafeArchiveError(`SKILL.md frontmatter field ${flag} must be a boolean`)
    }
  }
  if (frontmatter.metadata !== undefined && frontmatter.metadata !== null) {
    if (typeof frontmatter.metadata !== 'object' || Array.isArray(frontmatter.metadata)) {
      throw new UnsafeArchiveError('SKILL.md frontmatter field metadata must be a mapping')
    }
  }
  return {
    name,
    version,
    directory,
    description: description.trim(),
    frontmatter,
    market: marketRecord,
  }
}

export interface SkillDirectoryFacts {
  readonly name: string
  readonly description: string
  readonly version: Version | null
  readonly frontmatter: Readonly<Record<string, unknown>>
}

/** Read and validate one skill directory's SKILL.md (local/user skills). */
export async function readSkillDirectory(directory: string, expectedName: string): Promise<SkillDirectoryFacts> {
  const text = await readFile(join(directory, 'SKILL.md'), 'utf8').catch(() => undefined)
  if (text === undefined) throw new UnsafeArchiveError('the skill directory does not contain SKILL.md')
  const frontmatter = parseSkillFrontmatter(text)
  if (frontmatter === null) throw new UnsafeArchiveError('SKILL.md has no valid YAML frontmatter')
  if (frontmatter.name !== expectedName || typeof frontmatter.name !== 'string') {
    throw new UnsafeArchiveError('SKILL.md name does not match its directory')
  }
  const description = frontmatter.description
  if (typeof description !== 'string' || description.trim() === '') {
    throw new UnsafeArchiveError('SKILL.md frontmatter has no description')
  }
  let version: Version | null = null
  const direct = frontmatter.version
  if (typeof direct === 'string' && SEMVER_PATTERN.test(direct)) version = direct
  const metadata = frontmatter.metadata
  if (version === null && typeof metadata === 'object' && metadata !== null && !Array.isArray(metadata)) {
    const metaVersion = (metadata as Record<string, unknown>).version
    if (typeof metaVersion === 'string' && SEMVER_PATTERN.test(metaVersion)) version = metaVersion
  }
  return {
    name: expectedName,
    description: description.trim(),
    version,
    frontmatter,
  }
}

/** Write the marketplace ownership marker into a managed skill directory. */
export async function writeSkillMarker(directory: string, marker: MarketplaceSkillMarker): Promise<void> {
  await writeFile(join(directory, SKILL_MARKER_FILENAME), `${JSON.stringify(marker, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o644,
  })
}

/** Read the ownership marker, or null when absent or malformed. */
export async function readSkillMarker(directory: string): Promise<MarketplaceSkillMarker | null> {
  const text = await readFile(join(directory, SKILL_MARKER_FILENAME), 'utf8').catch(() => undefined)
  if (text === undefined) return null
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>
    if (parsed.schemaVersion !== 1) return null
    if (parsed.managedBy !== 'huaqiu-plugin-market') return null
    if (typeof parsed.name !== 'string' || parsed.name === '') return null
    if (typeof parsed.version !== 'string' || !SEMVER_PATTERN.test(parsed.version)) return null
    if (parsed.artifactId !== undefined && typeof parsed.artifactId !== 'string') return null
    return {
      schemaVersion: 1,
      name: parsed.name,
      version: parsed.version,
      managedBy: 'huaqiu-plugin-market',
      ...(parsed.artifactId === undefined ? {} : { artifactId: parsed.artifactId }),
    }
  } catch {
    return null
  }
}

/** Source label for each root DSH's filesystem skill provider scans. */
export type SkillRootSource = 'user-dsh' | 'project-dsh' | 'project-agents' | 'user-agents'

export interface SkillRoot {
  readonly label: 'user' | 'project' | 'agents'
  readonly path: string
  /** The `SkillSummary.source` DSH would report for skills discovered here. */
  readonly source: SkillRootSource
  /** DSH's user-dsh root skips its internal `.system` directory. */
  readonly skipSystem?: boolean
}

/**
 * Resolve the shared agent configuration root the way DSH does:
 * `$DSH_AGENTS_HOME` (expanding a leading `~`) then `~/.agents`.
 */
export function resolveAgentsHome(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string {
  const raw = env.DSH_AGENTS_HOME?.trim()
  const selected = raw === undefined || raw === ''
    ? join(home, '.agents')
    : raw === '~'
      ? home
      : raw.startsWith('~/') || raw.startsWith('~\\')
        ? join(home, raw.slice(2))
        : raw
  return resolve(selected)
}

/**
 * Every skill root DSH may load, for name-conflict scanning and local
 * discovery fallback.
 *
 * The managed install target is always the user root (`$DSH_HOME/skills`).
 * Project roots follow DSH's filesystem provider: `<project>/.dsh/skills` and
 * `<project>/.agents/skills`. The shared agents root is `$DSH_AGENTS_HOME/skills`
 * (`~/.agents/skills` by default).
 */
export function skillRoots(
  homeRoot: string,
  profileDir?: string,
  agentsHome: string = resolveAgentsHome(),
): SkillRoot[] {
  return [
    { label: 'user', path: join(homeRoot, 'skills'), source: 'user-dsh', skipSystem: true },
    ...(profileDir === undefined
      ? []
      : [
          { label: 'project' as const, path: join(profileDir, '.dsh', 'skills'), source: 'project-dsh' as const },
          { label: 'project' as const, path: join(profileDir, '.agents', 'skills'), source: 'project-agents' as const },
        ]),
    { label: 'agents', path: join(agentsHome, 'skills'), source: 'user-agents' },
  ]
}

export type { ArtifactType }
