import type { ReviewLocation } from '../../dsh-kicad-schematic-review/src/review-result.js'

export const PUBLISH_TOOL = 'kicad_pcb_publish_review'

export interface BoardLocation {
  x: number
  y: number
  label: string
  uuid?: string
  layer?: string
  reference?: string
  pad?: string
}

export const areas = {
  environment:'工程环境', parity:'原理图一致性', connections:'电气连接', placement:'器件布局',
  power:'供电路径', decoupling:'去耦', return:'接地与回流', signals:'信号布线', vias:'过孔',
  zones:'铺铜', thermal:'散热', mechanical:'机械结构', dfm:'可制造性', assembly:'装配',
  silk:'丝印', test:'可测试性', emc:'电磁兼容风险', output:'制造输出',
} as const
export const states = {passed:'已通过', confirmed:'确认错误', risk:'设计风险', pending:'待核实',
  blocked:'无法检查', skipped:'不适用', missing:'未执行'} as const
export type Coverage = {area:keyof typeof areas; status:keyof typeof states; evidence:string}
export interface PcbFinding {
  rule?: string
  comparison?: 'savedOnly' | 'refilledOnly' | 'both'
  routes?: {from:string; to:string; net:string; lengthMm?:number; minWidth:number; locations:BoardLocation[]; narrow:BoardLocation[]}[]
  title: string
  severity: 'error' | 'warning' | 'excluded' | 'high' | 'medium' | 'low'
  source: 'drc' | 'unconnected' | 'parity' | 'layout'
  status: 'confirmed' | 'risk' | 'unverified'
  evidence?: string
  recommendation?: string
  locations: BoardLocation[]
  schematicLocations?: ReviewLocation[]
}

export interface PcbReview {
  ok: true
  version: 1
  boardPath: string
  projectPath?: string
  revision: string
  artifact: string
  drcPath?: string
  drcError?: string
  parityChecked: boolean
  nativeCount?: number
  coverage?: Coverage[]
  environment?: {version?:string; boardVersion?:string; projectLibraryTable?:boolean; fonts:string[]; libraries:string[]; project:boolean; schematic:boolean; rules:boolean; stackup:boolean}
  comparison?: {saved:number; refilled:number; resolved:number; added:number}
  comparisonError?: string
  parityError?: string
  fabrication?: {layers:string[]; drillFiles:number; issues:string[]}
  findings: PcbFinding[]
}

