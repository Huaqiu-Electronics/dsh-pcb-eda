/**
 * Share eligibility (v2).
 *
 * Candidates are marketplace-managed plugins and skills, plus validated
 * user-installed artifacts (registry plugins, user-level skills). Refused:
 * development links, Git installs, bundled/official packages, unknown sources,
 * project-level skills, and artefacts whose manifests are missing or invalid.
 *
 * @module @huaqiu/dsh-plugin-market/host/eligibility
 */
import type { DisplayNotice, ShareEligibility } from '../shared/contracts'

/** What the Host knows about one installed bundle, reduced to what matters. */
export interface EligibilityFacts {
  readonly name: string
  readonly official: boolean
  readonly availability: 'installation' | 'profile' | 'missing'
  readonly installed: boolean
  readonly source?: string
  readonly readOnlyReason?: string
  /** Recorded in the marketplace `installed.json` for this same identity. */
  readonly managed?: boolean
}

const GIT_FORMS = /^(?:git\+|git:|github:|gitlab:|bitbucket:|gist:|git@)|^https?:\/\/\S+\/\S+?\/\S+(?:\.git)?(?:#.*)?$/i
const PATH_LIKE = /^(?:[A-Za-z]:[\\/]|\/|\\\\)/
const REGISTRY_SPEC = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*(?:@[A-Za-z0-9.<>=^~*|\s+-]*)?$/

export function classifySource(source: string | undefined): ShareEligibility['kind'] {
  const spec = (source ?? '').trim()
  if (spec === '') return 'unknown'
  if (/^link:/i.test(spec)) return 'link'
  if (/^file:/i.test(spec)) return 'file'
  if (PATH_LIKE.test(spec)) return 'file'
  if (GIT_FORMS.test(spec)) return 'git'
  if (/^https?:\/\//i.test(spec)) return 'git'
  if (REGISTRY_SPEC.test(spec)) return 'registry'
  return 'unknown'
}

const REASONS: Readonly<Record<string, DisplayNotice>> = Object.freeze({
  'share.managed': { code: 'share.managed', text: 'installed from the Huaqiu marketplace' },
  'share.marketInstalled': { code: 'share.marketInstalled', text: 'this plugin cannot be shared from its source' },
  'share.registry': { code: 'share.registry', text: 'installed from a registry package, which can be packaged for sharing' },
  'share.notInstalled': { code: 'share.notInstalled', text: 'this artifact is not installed in the current profile' },
  'share.bundled': { code: 'share.bundled', text: 'this artifact is supplied by the DSH installation and cannot be shared by users' },
  'share.link': { code: 'share.link', text: 'this is a development checkout linked into the profile, not a distributable package' },
  'share.file': { code: 'share.file', text: 'this was installed from a local directory and has no distributable identity' },
  'share.git': { code: 'share.git', text: 'this was installed from Git; its exact revision and redistribution permission cannot be verified here' },
  'share.unknown': { code: 'share.unknown', text: 'the profile does not declare where this artifact came from' },
  'share.projectLevel': { code: 'share.projectLevel', text: 'project-level skills cannot be shared from this workspace' },
  'share.invalidManifest': { code: 'share.invalidManifest', text: 'the artifact manifest is missing or invalid' },
  'share.invalidFrontmatter': { code: 'share.invalidFrontmatter', text: 'SKILL.md frontmatter is missing or invalid' },
  'share.managedConflict': { code: 'share.managedConflict', text: 'the local directory is not owned by the marketplace and cannot be replaced' },
})

function refusal(kind: ShareEligibility['kind'], code: string): ShareEligibility {
  const notice = REASONS[code] as DisplayNotice
  return { eligible: false, kind, reason: notice.text, reasonCode: code }
}

function acceptance(kind: ShareEligibility['kind'], code: string): ShareEligibility {
  const notice = REASONS[code] as DisplayNotice
  return { eligible: true, kind, reason: notice.text, reasonCode: code }
}

export function evaluateShareEligibility(facts: EligibilityFacts): ShareEligibility {
  // Installation-supplied bundles are not profile dependencies, so DSH reports
  // `installed: false` for them in Desktop mode. They are still built into the
  // installation and must be classified as bundled, not as not-installed/unknown.
  if (facts.availability === 'installation') {
    return refusal('bundled', 'share.bundled')
  }
  if (!facts.installed && facts.managed !== true) {
    return refusal('unknown', 'share.notInstalled')
  }
  if (facts.official) {
    return refusal('bundled', 'share.bundled')
  }
  if (facts.managed === true) {
    return refusal('market', 'share.marketInstalled')
  }
  const kind = classifySource(facts.source)
  switch (kind) {
    case 'registry':
      return acceptance('registry', 'share.registry')
    case 'link':
      return refusal(kind, 'share.link')
    case 'file':
      return refusal(kind, 'share.file')
    case 'git':
      return refusal(kind, 'share.git')
    case 'bundled':
      return refusal(kind, 'share.bundled')
    default:
      return refusal('unknown', 'share.unknown')
  }
}

/** Eligibility for a skill candidate. */
export function skillEligibility(input: {
  readonly managed: boolean
  readonly projectLevel: boolean
  readonly valid: boolean
  /** Bundled/shipped skills cannot be shared by users. */
  readonly bundled?: boolean
  /** False for skills DSH lists without a shareable directory bundle. */
  readonly shareable?: boolean
}): ShareEligibility {
  if (input.bundled === true) return refusal('bundled', 'share.bundled')
  if (input.shareable === false) return refusal('unknown', 'share.unknown')
  if (!input.valid) return refusal('unknown', 'share.invalidFrontmatter')
  if (input.managed) return refusal('market', 'share.marketInstalled')
  return acceptance(input.projectLevel ? 'project' : 'local', 'share.registry')
}

export function shareRefusal(code: string, kind: ShareEligibility['kind'] = 'unknown'): ShareEligibility {
  return refusal(kind, code)
}
