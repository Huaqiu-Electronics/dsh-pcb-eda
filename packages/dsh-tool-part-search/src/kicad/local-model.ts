import { checkModelIdentity } from './models.ts'
import { join } from 'node:path'
import { children, parse, quote, value } from '@huaqiu/kicad-plugin-utils'
import { requirePn, type ModelBundle } from './eda-model-download.ts'
import type { ProjectFileSystem } from './import-symbol.ts'

export function localModel(pn: string, bundle: ModelBundle) {
  const raw = bundle.footprint
  const form = parse(raw)
  if (form.head !== 'footprint') throw new Error('Expected a KiCad footprint')
  checkModelIdentity(form, pn)
  const refs = children(form, 'model')
  const file = 'HQ_' + requirePn(pn) + '.step'
  const uri = quote('${KIPRJMOD}/models/3d/' + file)
  if (!bundle.step) {
    let text = raw
    for (const ref of refs.reverse()) text = text.slice(0, ref.start) + text.slice(ref.end)
    return { text }
  }
  if (refs.length > 1) throw new Error('Ambiguous footprint model references')
  // DSH supports guarded text writes only. Never transcode a non-round-trippable STEP.
  const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bundle.step)
  if (!Buffer.from(content).equals(bundle.step)) throw new Error('Cannot preserve STEP bytes')
  const ref = refs[0]
  let text: string
  if (ref) {
    value(ref)
    const at = ref.start + /^\(\s*model\s+/u.exec(raw.slice(ref.start))![0].length
    text = raw.slice(0, at) + uri + raw.slice(at + (ref.items[1] as string).length)
  } else {
    text = raw.slice(0, form.end - 1) + '\n  (model ' + uri + ')\n)'
  }
  return { text, step: { file, content } }
}

export async function prepareStep(project: Awaited<ReturnType<ProjectFileSystem['resolve']>>,
  step: ReturnType<typeof localModel>['step'], fs: ProjectFileSystem, signal: AbortSignal) {
  if (!step) return
  const target = await fs.resolve(join(project.displayPath, 'models', '3d', step.file), { signal })
  if (!fs.contains(project, target)) throw new Error('STEP target must stay inside projectDir')
  const existing = await fs.stat(target, signal)
  if (existing && (existing.type !== 'file' || await fs.readText(target, signal) !== step.content)) {
    throw new Error('STEP already exists with different content')
  }
  return { target, content: step.content, existing: !!existing }
}
