import type { HardwareArtifactInfo as FileInfo, HardwareProjectInfo as Project } from '../../dsh-hardware-ui/src/client/model'

export function filesOf(project?: Project) {
  const sheets = [project?.rootSheet, project?.schematic, ...(project?.sheets ?? [])].filter((s): s is FileInfo => !!s)
  return { sheets: [...new Map(sheets.map(s => [s.path, s])).values()], boards: project?.boards ?? [] }
}
export const basename = (path: string) => path.split(/[\\/]/).pop() || path
export function matches(path: string, wanted: string) {
  const normal = (s: string) => s.replaceAll('\\', '/').replace(/^\.\//, '')
  let p = normal(path), w = normal(wanted)
  if (/^[a-z]:\//i.test(p) || p.startsWith('//')) { p = p.toLowerCase(); w = w.toLowerCase() }
  return p === w || (!/^(?:\/|[a-z]:)/i.test(w) && p.endsWith('/' + w))
}
export interface Part {
  ref: string
  value: string
  footprint: string
  location: string
  pins: {number: string; net: string}[]
}
type Property = { name?: string|null; value?: string|null; text?: string|null }
interface Foot {
  properties_kicad_8?: Property[]|null
  fp_texts?: {type: string; text: string}[]
  library_link?: string|null
  layer?: string
  at?: {position?: {x:number; y:number}}
  pads?: {number?: string|null; net?: {name?: string|null}|null}[]|null
}
export function partsOf(footprints: Foot[]): Part[] {
  return footprints.flatMap(fp => {
    const field = (key: string) => fp.properties_kicad_8?.find(p => p.name === key)?.value ??
      fp.fp_texts?.find(text => text.type === key.toLowerCase())?.text ?? ''
    const ref = field('Reference')
    const xy = fp.at?.position
    const location = xy ? [fp.layer, `X ${xy.x.toFixed(2)} · Y ${xy.y.toFixed(2)} mm`].filter(Boolean).join(' · ') : ''
    return ref ? [{ ref, value: field('Value'), footprint: fp.library_link || '', location, pins: (fp.pads || []).filter(p => p.number).map(p => ({number: p.number!, net: p.net?.name || '—'})) }] : []
  }).sort((a,b) => a.ref.localeCompare(b.ref, undefined, {numeric:true}))
}
