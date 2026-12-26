import {createHash} from 'node:crypto'
import {join,isAbsolute,relative} from 'node:path'
import {comparePinPads} from './pin-pads.ts'
import {requirePn} from './eda-model-download.ts'
import {prepareStep} from './local-model.ts'
import {footprintRequirements,assignFootprintText,auditFootprints} from './footprint-links.ts'
import {type ModelFetchOptions} from './models.ts'
import {downloadFootprint,prepareBatch,writeProject} from './footprint-download.ts'
import {libraryName,type ProjectFileSystem} from './import-symbol.ts'
import {footprintModel} from '@huaqiu/kicad-plugin-utils'
import {prepareProjectFootprint} from './project-footprint.ts'

export interface FootprintAssignment {references:string[];huaqiu_pn?:string;footprintPath?:string;allowedExtraPads?:string[];extraPadReason?:string}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

interface FootprintRecord {
  identity: string
  sourceUrl: string
  sourceSha256?: string
  footprintPath: string
  relativePath?: string
  footprintSha256: string
  footprintId: string
  padNumbers: string[]
  allowedExtraPads: string[]
  extraPadReason: string | null
}

interface MappingManifest {
  version: 1
  sourceHash: string
  mappings: Record<string, string>
  sourceByRef?: Record<string, string>
  records: FootprintRecord[]
}

function parseManifest(text: string, sourceHash: string): MappingManifest {
  const data: MappingManifest = JSON.parse(text)
  if (data?.version !== 1 || data.sourceHash !== sourceHash || !data.mappings ||
      typeof data.mappings !== 'object' || Array.isArray(data.mappings) || !Array.isArray(data.records) ||
      (data.sourceByRef !== undefined && (!data.sourceByRef || typeof data.sourceByRef !== 'object' || Array.isArray(data.sourceByRef))) ||
      data.records.some(r => typeof r?.identity !== 'string' || typeof r.footprintId !== 'string' ||
        typeof r.footprintPath !== 'string' || typeof r.footprintSha256 !== 'string')) {
    throw new Error('Invalid footprint mapping manifest')
  }
  return data
}

async function scopedText(path: string, workspace: string, fs: ProjectFileSystem, signal: AbortSignal, max: number) {
  const base = await fs.resolve(workspace, {signal})
  const target = await fs.resolve(path, {cwd: workspace, signal})
  const info = fs.contains(base, target) ? await fs.stat(target, signal) : undefined
  if (info?.type !== 'file') throw new Error('Input must be a file inside workspace: ' + path)
  if (info.size !== undefined && info.size > max) throw new Error('Input exceeds configured byte limit')
  const text = await fs.readText(target, signal)
  if (Buffer.byteLength(text) > max) throw new Error('Input exceeds configured byte limit')
  return {target, text}
}

/** Check the project copy independently of the original file selected by the caller. */
async function projectCopy(record: FootprintRecord, project: string, fs: ProjectFileSystem, signal: AbortSignal, max: number) {
  const path = record.relativePath ? join(project, record.relativePath) : record.footprintPath
  const { text } = await scopedText(path, project, fs, signal, max)
  if (sha256(text) !== record.footprintSha256) {
    throw new Error('Previously localized footprint changed; inspect before replacing')
  }
  return text
}

/** Never carry a stale, unselected assignment into a prepared or applied schematic. */
async function verifyRetained(
  manifest: MappingManifest, selected: Set<string>, project: string, workspace: string,
  fs: ProjectFileSystem, signal: AbortSignal, max: number,
) {
  // Two different input paths can legitimately produce the same content-addressed library.
  const checked = new Set<string>()
  for (const [ref, id] of Object.entries(manifest.mappings)) {
    if (selected.has(ref)) continue
    const identity = manifest.sourceByRef?.[ref]
    const records = manifest.records.filter(r => r.footprintId === id && (!identity || r.identity === identity))
    if (!records.length) throw new Error('Footprint mapping lacks a matching model record for ' + ref)
    for (const record of records) {
      if (checked.has(record.identity)) continue
      checked.add(record.identity)
      await projectCopy(record, project, fs, signal, max + 1)
      if (record.identity.startsWith('file:')) {
        const { text } = await scopedText(record.identity.slice(5), workspace, fs, signal, max)
        // Older manifests only hashed the project copy, which has a final newline.
        const digest = record.sourceSha256 ? sha256(text) : sha256(text.endsWith('\n') ? text : text + '\n')
        if (digest !== (record.sourceSha256 ?? record.footprintSha256)) {
          throw new Error('Local footprint changed. Revalidate all assignments using ' + record.identity.slice(5))
        }
      }
    }
  }
}

/** Localize exact selected models while preserving module symbols, pin positions and wires. */
export async function localizeFootprints(input:{schematicPath:string;projectDir:string;assignments:FootprintAssignment[];targetPath?:string},workspace:string,options:ModelFetchOptions,fs:ProjectFileSystem,policy:Parameters<ProjectFileSystem['writeText']>[4],signal:AbortSignal,fetcher:typeof fetch=fetch){
 const source=await scopedText(input.schematicPath,workspace,fs,signal,10000000),base=await fs.resolve(workspace,{signal}),project=await fs.resolve(input.projectDir,{cwd:workspace,signal});
 if(!fs.contains(base,project)||(await fs.stat(project,signal))?.type!=='directory'||!isAbsolute(project.displayPath))throw new Error('projectDir must be an existing workspace directory');
 const parts=footprintRequirements(source.text),refs=new Map(parts.map(p=>[p.reference,p]));
 const sourceHash=sha256(source.text);
 const manifest=await fs.resolve(join(project.displayPath,'libraries','mappings',`${sourceHash.slice(0,24)}.json`),{signal});
 if(!fs.contains(project,manifest))throw new Error('Mapping manifest escapes project');
 const manifestInfo=await fs.stat(manifest,signal);
 const existing: MappingManifest = manifestInfo
   ? parseManifest(await fs.readText(manifest,signal),sourceHash)
   : {version:1,sourceHash,mappings:{},records:[]};
 if (input.targetPath !== undefined && !input.targetPath.trim()) throw new Error('targetPath must be a non-empty path')
 const target=input.targetPath?await fs.resolve(input.targetPath,{cwd:workspace,signal}):undefined;
 if(target&&(!fs.contains(base,target)||!target.displayPath.endsWith('.kicad_sch')))throw new Error('targetPath must be a workspace .kicad_sch');
 if (target && ((target.targetKey != null && target.targetKey === source.target.targetKey) || relative(source.target.displayPath, target.displayPath) === '')) {
   throw new Error('targetPath must be a separate copy, never the source schematic')
 }
 const targetInfo=target?await fs.stat(target,signal):undefined;
 if(targetInfo&&targetInfo.type!=='file')throw new Error('targetPath must be a file');
 const selected=new Set<string>(),models=new Map<string,Promise<{raw:string;sourceUrl:string;step?:{file:string;content:string}}>>();
 // Validate references before concurrent downloads; duplicate selection is a plan error.
 for(const assignment of input.assignments){
  if(!Array.isArray(assignment.references)||!assignment.references.length)throw new Error('Each assignment needs references');
  for(const ref of assignment.references){if(!refs.has(ref)||selected.has(ref))throw new Error(`Unknown or repeated reference: ${ref}`);selected.add(ref);}
 }
 const prepared=await prepareBatch(input.assignments,async assignment=>{
  const local=assignment.footprintPath!==undefined;
  if(local && assignment.huaqiu_pn !== undefined)throw new Error('Choose footprintPath OR huaqiu_pn')
  const identity=local?'file:'+assignment.footprintPath:'hq:'+requirePn(assignment.huaqiu_pn)
  let pending = models.get(identity)
  if (!pending) {
    pending = (async () => {
      // A local path is mutable. Only reuse its bytes within this batch.
      if (assignment.footprintPath !== undefined) {
        const { text } = await scopedText(assignment.footprintPath, workspace, fs, signal, options.maxModelBytes)
        return { raw: text, sourceUrl: assignment.footprintPath }
      }
      const old = existing.records.find(record => record.identity === identity)
      if (old) {
        const raw = await projectCopy(old, project.displayPath, fs, signal, options.maxModelBytes + 1)
        return { raw, sourceUrl: old.sourceUrl }
      }
      return downloadFootprint(assignment.huaqiu_pn!, options, signal, fetcher)
    })()
    models.set(identity, pending)
  }
  const { raw, sourceUrl, step } = await pending
  const model = footprintModel(raw)
  const pads = [...new Set(model.summary.pads.map(p => p.number).filter(number => number.trim()))].sort()
  const allowed=assignment.allowedExtraPads??[];
  if(allowed.length&&!assignment.extraPadReason?.trim())throw new Error('Extra pads require an explicit mechanical/thermal pad explanation');
  for (const ref of assignment.references) {
    const check = comparePinPads(refs.get(ref)!.pinNumbers, pads, allowed)
    if (!check.matches) {
      throw new Error(`PIN_PAD_MISMATCH ${ref}: missing [${check.missingPads}], unexplained extra [${check.extraPads}]`)
    }
  }
  const nickname = local ? 'Module_' + sha256(model.text).slice(0, 16) : libraryName(assignment.huaqiu_pn!)
  return {assignment,identity,step,raw:model.text,nickname,sourceUrl,pads,footprintId:nickname+':'+model.name,
    sourceSha256:local ? sha256(raw) : undefined}
 });
 const prospective={...existing.mappings};
 for(const item of prepared)for(const ref of item.assignment.references)prospective[ref]=item.footprintId;
 const patched=assignFootprintText(source.text,prospective);
 if(await fs.readText(source.target,signal)!==source.text)throw new Error('Source changed during localization');
 if(targetInfo&&await fs.readText(target!,signal)!==patched)throw new Error('Target already exists with different content');
 // Model validation for the entire batch precedes writes. Later I/O failure can leave reusable libraries.
 return writeProject(project.displayPath,signal,async()=>{
 if(await fs.readText(source.target,signal)!==source.text)throw new Error('Source changed before localization commit');
 await verifyRetained(existing, selected, project.displayPath, workspace, fs, signal, options.maxModelBytes)
 for (const [identity, pending] of models) {
   if (!identity.startsWith('file:')) continue
   const { sourceUrl, raw } = await pending
   const current = await scopedText(sourceUrl, workspace, fs, signal, options.maxModelBytes)
   if (current.text !== raw) throw new Error('Local footprint changed during localization: ' + sourceUrl)
 }
 existing.sourceByRef ??= {}
 for (const item of prepared) {
   const saved = await prepareProjectFootprint(project, item.nickname, item.raw, fs, signal)
   const step = await prepareStep(project, item.step, fs, signal)
   if (step && !step.existing) await fs.writeText(step.target, step.content, {kind:'createIfAbsent'}, signal, policy)
   await saved.write(policy)
   for (const ref of item.assignment.references) {
     existing.mappings[ref] = saved.footprintId
     existing.sourceByRef[ref] = item.identity
   }
   existing.records = existing.records.filter(r => r.identity !== item.identity)
   existing.records.push({
     identity: item.identity, sourceUrl: item.sourceUrl, sourceSha256: item.sourceSha256,
     footprintPath: saved.footprintPath,
     relativePath: relative(project.displayPath, saved.footprintPath).replaceAll('\\', '/'),
     footprintId: saved.footprintId, footprintSha256: saved.footprintSha256,
     padNumbers: item.pads, allowedExtraPads: item.assignment.allowedExtraPads ?? [],
     extraPadReason: item.assignment.extraPadReason ?? null,
   })
 }
 // Never replace a schematic, including through a link or alias. Identical copies are idempotent.
 const output = target?.displayPath ?? null
 if (target) {
   if (await fs.readText(source.target, signal) !== source.text) throw new Error('Source changed during localization')
   if (!targetInfo) await fs.writeText(target, patched, {kind:'createIfAbsent'}, signal, policy)
   else if (await fs.readText(target, signal) !== patched) throw new Error('Target changed during localization')
 }
 await fs.writeText(manifest,JSON.stringify(existing,null,2)+'\n',manifestInfo?{kind:'replaceIfVersion',version:manifestInfo.version}:{kind:'createIfAbsent'},signal,policy);
 const warnings = prepared.filter(item => item.assignment.huaqiu_pn && !item.raw.includes('(model ')).map(item => 'MISSING_STEP: ' + item.identity)
 return {warnings,stage:output?'applied':'prepared',sourceUpdated:false,mappingPath:manifest.displayPath,mappings:existing.mappings,schematicPath:output,validationScope:'source_with_mapping_applied',validation:await auditFootprints(patched,project.displayPath,fs,signal),nextAction:output
  ? 'Run check on the separate copy. Verify package dimensions and electrical compatibility separately.'
  : 'The source is unchanged. Run check_mapping on the source. To apply mappings, supply a new path for targetPath and verify that copy with check.'};
 });
}

export async function inspectModuleFootprints(path:string,project:string|undefined,workspace:string,fs:ProjectFileSystem,signal:AbortSignal,checkMapping=false,maxModelBytes=1000000){
 const source=await scopedText(path,workspace,fs,signal,10000000);
 if(!project)return {schematicPath:source.target.displayPath,parts:footprintRequirements(source.text)};
 const base=await fs.resolve(workspace,{signal}),target=await fs.resolve(project,{cwd:workspace,signal});if(!fs.contains(base,target)||(await fs.stat(target,signal))?.type!=='directory')throw new Error('projectDir must be inside workspace');
 if(!checkMapping)return {...await auditFootprints(source.text,target.displayPath,fs,signal),validationScope:'actual_schematic',nextAction:'This checks actual Footprint fields, not prepared mappings. Use check_mapping for unchanged source modules; check the actual schematic after applying mappings.'};
 const hash=sha256(source.text);
 const manifest=await fs.resolve(join(target.displayPath,'libraries','mappings',`${hash.slice(0,24)}.json`),{signal});
 if(!fs.contains(target,manifest))throw new Error('Mapping escapes projectDir');
 if(!await fs.stat(manifest,signal))return {stage:'not_prepared',status:'unresolved',validationScope:'source_with_mapping_applied',nextAction:'No mapping exists for this exact source revision. Import explicitly selected footprints first.'};
 const record = parseManifest(await fs.readText(manifest, signal), hash)
 try {
   await verifyRetained(record, new Set(), target.displayPath, workspace, fs, signal, maxModelBytes)
 } catch (error) {
   signal.throwIfAborted()
   return { stage: 'stale', status: 'unresolved', validationScope: 'source_with_mapping_applied',
     sourceUpdated: false, mappingPath: manifest.displayPath,
     nextAction: error instanceof Error ? error.message : String(error) }
 }
 return {...await auditFootprints(assignFootprintText(source.text,record.mappings),target.displayPath,fs,signal),stage:'prepared',mappingPath:manifest.displayPath,validationScope:'source_with_mapping_applied',sourceUpdated:false,nextAction:'Check the actual copy after applying the mappings.'};
}
