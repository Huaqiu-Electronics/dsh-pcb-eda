import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { runCommand } from '../../dsh-kicad-schematic-review/src/runner.js'
import type { Coverage, PcbFinding, PcbReview } from './result.js'
import { areas, states } from './result.js'

export function fontWarnings(log: string) {
  return [...new Set(log.split(/\r?\n/).filter(line => /字体|font/i.test(line)
    && /找不到|替代|substitut|replac|not found|using|instead|missing/i.test(line))
    .map(line => line.replace(/^\d+:\d+:\d+:\s*/, '').trim().slice(0,240)))]
}

export function compareDrc(saved: PcbFinding[], refilled: PcbFinding[], preferRefilled: boolean) {
  const key = (f: PcbFinding) => JSON.stringify([f.source,f.rule,f.severity,f.title,
    f.locations.map(p => [p.label,p.x,p.y,p.layer].join('/')).sort()])
  const available = new Map<string,PcbFinding[]>()
  for (const item of refilled) {
    item.comparison = 'refilledOnly'
    const id = key(item)
    if (!available.has(id)) available.set(id,[])
    available.get(id)!.push(item)
  }
  let common = 0
  for (const item of saved) {
    const match = available.get(key(item))?.pop()
    if (match) {
      item.comparison = match.comparison = 'both'
      common++
    } else item.comparison = 'savedOnly'
  }
  const findings = preferRefilled ? [...refilled,...saved.filter(f=>f.comparison==='savedOnly')]
    : [...saved,...refilled.filter(f=>f.comparison==='refilledOnly')]
  return { findings, comparison:{saved:saved.length,refilled:refilled.length,resolved:saved.length-common,added:refilled.length-common} }
}

export function coverageFor(input: readonly {area:string; status:string; evidence:string}[] = [], report: PcbReview) {
  const checked = new Map<string,Coverage>()
  for (const item of input) {
    if (!Object.hasOwn(areas,item.area) || !Object.hasOwn(states,item.status) || checked.has(item.area)
      || !item.evidence.trim() || item.evidence.length>600) throw new Error('Provide one concise evidence record per valid area: '+item.area)
    checked.set(item.area,item as Coverage)
  }
  if (!report.parityChecked) checked.set('parity',{area:'parity',status:'blocked',evidence:report.parityError || '未完成原生一致性检查'})
  if (report.drcError) checked.set('connections',{area:'connections',status:'blocked',evidence:report.drcError})
  for (const area of ['parity','connections'] as const) {
    const relevant = report.findings.filter(f => f.severity !== 'excluded' && (area === 'parity'
      ? f.source === 'parity' : f.source === 'unconnected' || ['shorting_items','net_conflict'].includes(f.rule ?? '')))
    if (relevant.length && (!checked.has(area) || checked.get(area)?.status === 'passed')) {
      checked.set(area,{area,status:'pending',evidence:'原生检查有 '+relevant.length+' 条相关记录，需逐项复核。'})
    }
  }
  if (report.comparisonError && checked.get('zones')?.status === 'passed') {
    checked.set('zones',{area:'zones',status:'blocked',evidence:report.comparisonError})
  }
  if (!report.fabrication && checked.get('output')?.status === 'passed') checked.delete('output')
  const env = report.environment
  if (env && (env.fonts.length || env.libraries.length)) checked.set('environment',{area:'environment',status:'risk',
    evidence:'检测到字体替换或封装库问题，详见环境信息。'})
  if (report.fabrication?.issues.length) checked.set('output',{area:'output',status:'blocked',evidence:report.fabrication.issues.join(' · ')})
  return (Object.keys(areas) as Coverage['area'][]).map(area => checked.get(area) ?? {area,status:'missing',evidence:''})
}

export async function checkFabrication(cli:string, board:string, copper:string[], holes:boolean, timeout:number, signal:AbortSignal) {
  const dir = await mkdtemp(join(tmpdir(),'pcb-output-'))
  const issues:string[] = []
  const layers:string[] = []
  let drillFiles = 0
  let log = ''
  try {
    for (const format of ['gerbers','drill']) {
      const options = format==='gerbers' ? ['--layers',[...copper,'Edge.Cuts','F.Mask','B.Mask','F.Silkscreen','B.Silkscreen'].join(',')] : []
      const result = await runCommand(cli,['pcb','export',format,...options,'--output',dir+sep,board],dirname(board),timeout,signal)
      log += (result.stderr ?? "")+'\n'
    }
    for (const name of await readdir(dir)) {
      if (!/\.(gbr|g[bt][lsomy]|gm\d+|g\d+|drl)$/i.test(name)) continue
      const text = await readFile(join(dir,name),'utf8')
      if (/\.drl$/i.test(name)) {
        if (/^M48/m.test(text) && /^M30/m.test(text) && /[XY]-?\d/m.test(text)) drillFiles++
        continue
      }
      const layer = text.match(/TF\.FileFunction,([^*]+)/)?.[1]
      if (layer) layers.push(layer)
      if (!text.includes('M02*')) issues.push(name+' 缺少结束标识')
      if (layer?.startsWith('Profile') && !/D01\*/.test(text)) issues.push('板框无绘制线段')
    }
    if (!layers.some(l=>l.startsWith('Profile'))) issues.push('未检测到板框层')
    if (layers.filter(l=>l.startsWith('Copper,')).length!==copper.length) issues.push('导出铜层数与 PCB 不一致')
    if (holes && !drillFiles) issues.push('未检测到有效钻孔输出')
    return {layers,drillFiles,issues,log}
  } finally {
    await rm(dir,{recursive:true,force:true,maxRetries:3})
  }
}
