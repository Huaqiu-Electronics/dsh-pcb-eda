export const REVIEW_TOOL = 'kicad_publish_review'
export const REVIEW_SEVERITIES = ['high', 'medium', 'low'] as const
export const REVIEW_STATUSES = ['confirmed', 'unverified'] as const

export interface ReviewTarget {
  reference: string
  pin?: string
}

export interface ReviewLocation extends ReviewTarget {
  path: string
  sheetPath: string
  uuid: string
  revision: string
}

export interface ReviewFinding {
  severity: typeof REVIEW_SEVERITIES[number]
  status: typeof REVIEW_STATUSES[number]
  title: string
  evidence?: string
  recommendation?: string
  targets: ReviewTarget[]
  locations: ReviewLocation[]
}

export interface ReviewResult {
  ok: true
  version: 1
  schematicPath: string
  projectPath?: string
  artifact: string
  findings: ReviewFinding[]
}
