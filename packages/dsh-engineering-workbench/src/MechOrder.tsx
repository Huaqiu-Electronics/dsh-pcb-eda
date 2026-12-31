/**
 * 3D printing / CNC order configurator — one component for both order types.
 *
 * Opened from the Mech tab toolbar with the selected workspace model in the tab
 * params. Layout follows `docs/prototype/huaqiu_workbench_3d_cnc_prototype.html`:
 * header + mode switch, Step 1 model files & geometry, Step 2 material
 * (+ color for 3D), CNC machining specs, process options, and a production
 * Order Summary & Action panel on the right.
 *
 * All orderable models in the mechanical folder can be selected together and
 * share one material / finish configuration. Geometry, option catalogues and
 * live prices come from the host (`/mech-order/model` and `/mech-order`
 * operations). Submission returns the official quote page URL, opened in the
 * built-in browser with the current Huaqiu login.
 */

import { useEffect, useMemo, useState } from 'react'
import { openOrderPage } from '../../dsh-hardware-ui/src/client/order-page'
import { t, translateMessage } from './i18n'
import { useLocale } from './use-locale'
import { styles } from './styles'
import {
  MAX_QUANTITY,
  MECH_ORDER_EXTENSIONS,
  mechFileGate,
  mechOrderExtension,
  type MechMaterial,
  type MechOrderCategory,
  type MechPreparedOrder,
  type MechPriceResult,
  type MechProcess,
  buildProcessParams,
  optionLeaves,
  pickDefaultOption,
  type OptionLeaf,
  type MechQuoteSelection,
  type MechSubmittedOrder,
} from './mech-order/contract'
import {
  MechOrderTransportError,
  prepareMechOrderModel,
  priceMechOrder,
  queryMechOrderOptions,
  submitMechOrder,
} from './mech-order/client'
import { scan, type WorkspaceModels } from './Mechanical'

export interface MechOrderProps {
  recordDraft?:(session:string,category:MechOrderCategory,title:string,id:string,description:string)=>void
  readonly files?: WorkspaceModels
  readonly sessionId?: string
  readonly useTabInfo?: () => { tab: { navigation: { params?: unknown } } }
  /** Overridable for tests; the real opener puts the page in a built-in browser tab. */
  readonly openPage?: (url: string) => void
}

const presets:Record<string,[RegExp,RegExp]>={
  SLA:[/树脂|resin/i,/9660/], SLS:[/尼龙|nylon/i,/PA12/i], FDM:[/工程塑料|plastic/i,/PLA|ABS-M30/i],
  AL6061:[/铝合金|aluminum/i,/6061/], AL7075:[/铝合金|aluminum/i,/7075/], SUS304:[/不锈钢|stainless/i,/SUS\s*304/i],
}

interface TabParams {
  readonly models?:ModelEntry[]
  readonly preset?:string
  readonly reorderName?:string
  readonly requestId?:string
  readonly mode?: unknown
  readonly path?: unknown
  readonly name?: unknown
  readonly session?: unknown
}

interface Failure {
  readonly code: string
  readonly message: string
}

interface ModelEntry {
  readonly path: string
  readonly name: string
}

interface PreparedFile {
  readonly model: ModelEntry
  readonly order: MechPreparedOrder
}

type Phase = 'idle' | 'loading' | 'ready' | 'error' | 'guarded'
type ScanState = 'loading' | 'ready' | 'error'
type PriceState = 'idle' | 'loading' | 'ready' | 'error'

function modeOf(value: unknown): MechOrderCategory {
  return value === 'cnc' ? 'cnc' : '3d-print'
}

function failureOf(error: unknown): Failure {
  if (error instanceof MechOrderTransportError) return { code: error.code, message: error.message }
  if (error instanceof Error) return { code: 'error', message: error.message }
  return { code: 'error', message: String(error) }
}

function describeFailure(failure: Failure, mode: MechOrderCategory): string {
  switch (failure.code) {
    case 'workspaceUnavailable': return t('mechOrder.workspaceUnavailable')
    case 'presetMissing': return t('studio.presetMissing')
    case 'readFailed': return t('mechOrder.modelReadFailed')
    case 'invalid-file': return t('mechOrder.fileEmpty')
    case 'file-too-large': return t('mechOrder.fileTooLarge')
    case 'unauthorized': return t('mechOrder.signInRequired')
    case 'unsupported-file':
      return mode === 'cnc'
        ? t('mechOrder.cncNeedsStepFile')
        : t('mechOrder.unsupportedFile', { formats: '.stl / .step / .stp' })
    case 'network':
    case 'upstream-unreachable':
    case 'upload-unreachable':
      return t('mechOrder.serviceUnavailable')
    case 'upstream-error':
    case 'upstream-http':
    case 'upload-http':
    case 'upload-rejected':
    case 'upload-invalid':
    case 'invalid-response':
      return t('mechOrder.orderServiceFailed', { message: failure.message })
    default:
      return translateMessage(failure.message)
  }
}

function isOrderableModel(name: string): boolean {
  return MECH_ORDER_EXTENSIONS['3d-print'].includes(mechOrderExtension(name))
}

export function MechOrder(props: MechOrderProps) {
  useLocale()
  const params = (props.useTabInfo?.().tab.navigation.params ?? {}) as TabParams
  const preset=params.preset?presets[params.preset]:undefined
  const initialMode = modeOf(params.mode)
  const path = typeof params.path === 'string' ? params.path : ''
  const fileName = typeof params.name === 'string' && params.name !== ''
    ? params.name
    : path.split(/[\\/]/u).pop() ?? ''
  const session = typeof params.session === 'string' && params.session !== ''
    ? params.session
    : props.sessionId ?? ''
  const tabModel = path !== '' && fileName !== '' ? { path, name: fileName } : undefined

  const [activePreset,setActivePreset]=useState(preset)
  const [mode, setMode] = useState<MechOrderCategory>(initialMode)
  const [phase, setPhase] = useState<Phase>('idle')
  const [failure, setFailure] = useState<Failure>()
  const [prepared, setPrepared] = useState<MechPreparedOrder>()
  const [preparedFiles, setPreparedFiles] = useState<readonly PreparedFile[]>([])
  const [prepareProgress, setPrepareProgress] = useState({ done: 0, total: 0 })

  const [models, setModels] = useState<readonly ModelEntry[]>(tabModel === undefined ? [] : [tabModel])
  const [modelsScan, setModelsScan] = useState<ScanState>('loading')
  const [selectedPaths, setSelectedPaths] = useState<readonly string[]>(tabModel === undefined ? [] : [tabModel.path])
  const [quantities, setQuantities] = useState<Record<string, string>>({})
  const [confirmedUpload, setConfirmedUpload] = useState<{ key: string; files: WorkspaceModels }>()

  const [materialTypeCode, setMaterialTypeCode] = useState('')
  const [materialsLoading, setMaterialsLoading] = useState(false)
  const [materials, setMaterials] = useState<readonly MechMaterial[]>([])
  const [materialId, setMaterialId] = useState('')
  const [colorId, setColorId] = useState('')
  const [roughnessId, setRoughnessId] = useState('')
  const [toleranceId, setToleranceId] = useState('')

  const [processesLoading, setProcessesLoading] = useState(false)
  const [processes, setProcesses] = useState<readonly MechProcess[]>([])
  const [selectedProcesses, setSelectedProcesses] = useState<Record<string, string>>({})
  const [optionsFailure, setOptionsFailure] = useState<Failure>()

  const [priceState, setPriceState] = useState<PriceState>('idle')
  const [price, setPrice] = useState<MechPriceResult>()
  const [priceFailure, setPriceFailure] = useState<Failure>()

  const [submitting, setSubmitting] = useState(false)
  const [submitFailure, setSubmitFailure] = useState<Failure>()
  const [submitted, setSubmitted] = useState<MechSubmittedOrder>()

  const openPage = props.openPage ?? openOrderPage

  // Keep mode in sync when the tab params change (a reused tab can be reopened
  // for another model or the other order type).
  useEffect(() => {
    setMode(initialMode)
    setActivePreset(preset)
  }, [initialMode, path, fileName, session,params.requestId])

  // Scan the workspace's mechanical folder so every orderable model can be
  // selected together. The model carried by the tab params stays available even
  // if the scan cannot see it (or the workspace is unavailable).
  useEffect(() => {
    const fallback: ModelEntry[] = params.models ?? (path !== '' && fileName !== '' ? [{ path, name: fileName }] : [])
    setConfirmedUpload(undefined)
    setModels(fallback)
    setSelectedPaths(fallback.map(model=>model.path))
    setQuantities({})
    setModelsScan('loading')
    if (props.files === undefined || session === '') {
      setModelsScan('ready')
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    void scan(props.files, session, undefined, signal).then(catalog => {
      if (signal.aborted) return
      const orderable = catalog.models
        .filter(model => isOrderableModel(model.name))
        .map<ModelEntry>(model => ({ path: model.path, name: model.name }))
      const merged = [...orderable]
      for (const fallbackModel of fallback) {
        if (!merged.some(model => model.path === fallbackModel.path)) merged.unshift(fallbackModel)
      }
      setModels(merged)
      setSelectedPaths(previous => {
        const matched = merged.filter(model => previous.includes(model.path)).map(model => model.path)
        if (matched.length > 0) return matched
        if (fallback.length > 0) {
          return merged.filter(model => model.path === fallback[0]!.path).map(model => model.path)
        }
        const named=merged.filter(model=>model.name===params.reorderName && mechFileGate(initialMode,model.name).ok)
        return named.length===1?[named[0]!.path]:[]
      })
      setModelsScan('ready')
    }).catch(() => {
      if (signal.aborted) return
      setModels(fallback)
      setSelectedPaths(fallback.map(model=>model.path))
      setModelsScan('error')
    })
    return () => { controller.abort() }
  }, [props.files, session, path, fileName,params.requestId])

  const selectedModels = useMemo(() => {
    const wanted = new Set(selectedPaths)
    return models.filter(model => wanted.has(model.path))
  }, [models, selectedPaths])
  // Consent is scoped to the exact model paths, workspace, request and service.
  // A reused tab or a changed selection must never inherit upload permission.
  const uploadKey = JSON.stringify([session, params.requestId, initialMode, path, fileName, mode, selectedModels.map(model => model.path)])
  const uploadConfirmed = confirmedUpload?.key === uploadKey
    && confirmedUpload.files === props.files && modelsScan !== 'loading'
  const eligibleModels = useMemo(
    () => models.filter(model => mechFileGate(mode, model.name).ok),
    [models, mode],
  )
  const allEligibleSelected = eligibleModels.length > 0
    && eligibleModels.every(model => selectedPaths.includes(model.path))

  const invalidModel = selectedModels.find(model => !mechFileGate(mode, model.name).ok)
  const invalidGate = invalidModel === undefined ? undefined : mechFileGate(mode, invalidModel.name)

  function quantityFor(modelPath: string): string {
    return quantities[modelPath] ?? '1'
  }

  const quantityNumbers = selectedModels.map(model => ({
    path: model.path,
    value: Number(quantityFor(model.path)),
  }))
  const invalidQuantityModel = quantityNumbers.find(entry =>
    !Number.isSafeInteger(entry.value) || entry.value < 1 || entry.value > MAX_QUANTITY)
  const quantitiesValid = selectedModels.length > 0 && invalidQuantityModel === undefined
  const totalQuantity = quantitiesValid
    ? quantityNumbers.reduce((sum, entry) => sum + entry.value, 0)
    : undefined

  /**
   * Ask the host to upload, parse and hydrate every selected model for the
   * chosen order type. Aborting cancels in-flight parses and drops stale answers.
   */
  useEffect(() => {
    setPrepared(undefined)
    setPreparedFiles([])
    setPrepareProgress({ done: 0, total: 0 })
    setFailure(undefined)
    setOptionsFailure(undefined)
    setPriceFailure(undefined)
    setSubmitFailure(undefined)
    setSubmitted(undefined)
    setMaterials([])
    setMaterialId('')
    setMaterialTypeCode('')
    setColorId('')
    setRoughnessId('')
    setToleranceId('')
    setProcesses([])
    setSelectedProcesses({})
    setSubmitting(false)

    if (selectedModels.length === 0) {
      setPhase('idle')
      return
    }
    if (invalidModel !== undefined) {
      setPhase('guarded')
      return
    }
    if (props.files === undefined || session === '') {
      setPhase('error')
      setFailure({ code: 'workspaceUnavailable', message: 'workspace files are unavailable' })
      return
    }

    if (!uploadConfirmed) {
      setPhase('idle')
      return
    }

    const controller = new AbortController()
    const { signal } = controller
    setPhase('loading')
    setPrepareProgress({ done: 0, total: selectedModels.length })

    void (async () => {
      const results: PreparedFile[] = []
      for (let index = 0; index < selectedModels.length; index += 1) {
        const model = selectedModels[index]!
        const result = await props.files!.readBytes(session, model.path, {}, signal)
        if (signal.aborted) return
        if (!result.ok) {
          throw Object.assign(new Error(result.error.message ?? 'read failed'), { mechCode: 'readFailed' })
        }
        if (!result.value.eof) {
          throw Object.assign(new Error('the model file is incomplete'), { mechCode: 'file-too-large' })
        }
        const bytes = new Uint8Array(result.value.data)
        const order = await prepareMechOrderModel(mode, model.name, bytes, { signal })
        if (signal.aborted) return
        results.push({ model, order })
        setPreparedFiles([...results])
        setPrepareProgress({ done: index + 1, total: selectedModels.length })
      }
      return results
    })().then(results => {
      if (signal.aborted || results === undefined) return
      const primary = results[0]?.order
      if (primary === undefined) return
      setPrepared(primary)
      setPreparedFiles(results)
      setPhase('ready')
      const type=primary.materialTypes.find(item=>activePreset?.[0].test(item.materialTypeName))
      setMaterialTypeCode(type?.materialTypeCode ?? primary.materialTypes[0]?.materialTypeCode ?? '')
      const roughness = pickDefaultOption(primary.cnc?.roughnessList ?? [])
      const tolerance = pickDefaultOption(primary.cnc?.toleranceList ?? [])
      setRoughnessId(roughness?.id ?? '')
      setToleranceId(tolerance?.id ?? '')
    }).catch((error: unknown) => {
      if (signal.aborted) return
      const mechCode = typeof (error as { mechCode?: unknown })?.mechCode === 'string'
        ? (error as { mechCode: string }).mechCode
        : undefined
      setFailure({ ...failureOf(error), ...(mechCode === undefined ? {} : { code: mechCode }) })
      setPhase('error')
    })

    return () => { controller.abort() }
    // The upload key captures selection and navigation changes.
  }, [mode, uploadKey, uploadConfirmed, props.files])

  // Materials follow the selected material type.
  useEffect(() => {
    if (phase !== 'ready' || prepared === undefined || materialTypeCode === '') return
    const controller = new AbortController()
    const { signal } = controller
    setMaterialsLoading(true)
    setOptionsFailure(undefined)
    queryMechOrderOptions(mode, { materialTypeCode }, { signal }).then(result => {
      if (signal.aborted) return
      const list = result.materials ?? []
      setMaterials(list)
      const match=list.find(item=>activePreset?.[1].test(item.materialName))
      if(activePreset && !match){
        setOptionsFailure({code:'presetMissing',message:t('studio.presetMissing')})
        setMaterialId('')
        setMaterialsLoading(false)
        return
      }
      setMaterialId(previous => match?.materialId ?? (list.some(item => item.materialId === previous) ? previous : (list[0]?.materialId ?? '')))
      setMaterialsLoading(false)
    }).catch((error: unknown) => {
      if (signal.aborted) return
      setOptionsFailure(failureOf(error))
      setMaterialsLoading(false)
    })
    return () => { controller.abort() }
  }, [phase, prepared, mode, materialTypeCode])

  // A new material resets its colour and process selections.
  useEffect(() => {
    const material = materials.find(item => item.materialId === materialId)
    setColorId(material?.colorList.find(color=>/白色|white/i.test(color.materialColor))?.id ?? material?.colorList[0]?.id ?? '')
    setSelectedProcesses({})
  }, [materialId, materials])

  // Processes follow the selected material.
  useEffect(() => {
    if (phase !== 'ready' || prepared === undefined || materialId === '') {
      setProcesses([])
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    setProcessesLoading(true)
    queryMechOrderOptions(mode, { materialId }, { signal }).then(result => {
      if (signal.aborted) return
      setProcesses(result.processes ?? [])
      setProcessesLoading(false)
    }).catch((error: unknown) => {
      if (signal.aborted) return
      setOptionsFailure(failureOf(error))
      setProcessesLoading(false)
    })
    return () => { controller.abort() }
  }, [phase, prepared, mode, materialId])

  const material = useMemo(
    () => materials?.find(item => item.materialId === materialId),
    [materials, materialId],
  )
  const readyFiles = useMemo(() => {
    const byPath = new Map(preparedFiles.map(entry => [entry.model.path, entry]))
    return selectedModels.map(model => byPath.get(model.path)).filter((entry): entry is PreparedFile => entry !== undefined)
  }, [preparedFiles, selectedModels])
  const cncReady = mode !== 'cnc' || (roughnessId !== '' && toleranceId !== '')
  const colorReady = mode !== '3d-print' || material === undefined || material.colorList.length === 0 || colorId !== ''
  const optionsBusy = materialsLoading || processesLoading

  const selection = useMemo<MechQuoteSelection | undefined>(() => {
    if (
      !uploadConfirmed
      || phase !== 'ready'
      || prepared === undefined
      || material === undefined
      || materialTypeCode === ''
      || !quantitiesValid
      || !cncReady
      || !colorReady
      || readyFiles.length === 0
      || readyFiles.length !== selectedModels.length
    ) return undefined
    const color = material.colorList.find(entry => entry.id === colorId)
    return {
      category: mode,
      items: readyFiles.map(({ model, order }) => ({
        fileId: order.file.fileId,
        fileName: order.file.fileName,
        quantity: Number(quantityFor(model.path)),
        geometry: order.geometry,
      })),
      materialTypeCode,
      materialId: material.materialId,
      materialName: material.materialName,
      ...(mode === '3d-print' && color !== undefined
        ? { materialColorId: color.id, materialColor: color.materialColor }
        : {}),
      ...(mode === 'cnc' ? { roughnessId, toleranceId } : {}),
      processParams: buildProcessParams(processes, selectedProcesses),
    }
  }, [
    uploadConfirmed, phase, prepared, material, materialTypeCode, quantitiesValid, cncReady, colorReady,
    readyFiles, selectedModels.length, mode, quantities, colorId, roughnessId, toleranceId,
    processes, selectedProcesses,
  ])

  // Live price follows the settled selection. Coupons and pausing while option
  // catalogues load are handled by the host client.
  useEffect(() => {
    if (selection === undefined) {
      setPrice(undefined)
      setPriceFailure(undefined)
      setPriceState('idle')
      return
    }
    if (optionsBusy) {
      setPrice(undefined)
      setPriceState('loading')
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    setPrice(undefined)
    setPriceFailure(undefined)
    setPriceState('loading')
    priceMechOrder(selection, { signal }).then(result => {
      if (signal.aborted) return
      setPrice(result)
      setPriceState('ready')
    }).catch((error: unknown) => {
      if (signal.aborted) return
      setPriceFailure(failureOf(error))
      setPriceState('error')
    })
    return () => { controller.abort() }
  }, [selection, optionsBusy])

  const materialLeaves = useMemo(() => {
    const map = new Map<string, readonly OptionLeaf[]>()
    for (const process of processes) map.set(process.processId, optionLeaves(process.options))
    return map
  }, [processes])

  const selectedProcessSummary = useMemo(() => {
    const names: string[] = []
    for (const process of processes) {
      const chosen = selectedProcesses[process.processId]
      if (chosen === undefined) continue
      const base = process.processName.split(' (')[0] ?? process.processName
      const leaf = (materialLeaves.get(process.processId) ?? []).find(item => item.id === chosen)
      names.push(leaf === undefined ? base : `${base} · ${leaf.label}`)
    }
    return names.length === 0 ? t('mechOrder.summaryNone') : names.join(', ')
  }, [processes, selectedProcesses, materialLeaves])

  const roughnessLabel = prepared?.cnc?.roughnessList.find(option => option.id === roughnessId)?.value ?? '—'
  const toleranceLabel = prepared?.cnc?.toleranceList.find(option => option.id === toleranceId)?.value ?? '—'
  const dimensionsLabel = readyFiles.length === 0
    ? '—'
    : `${readyFiles[0]!.order.geometry.length} × ${readyFiles[0]!.order.geometry.width} × ${readyFiles[0]!.order.geometry.height} cm`
  const volumeLabel = readyFiles.length === 0
    ? '—'
    : readyFiles.length === 1
      ? `${readyFiles[0]!.order.geometry.volume} cm³`
      : (() => {
        let total = 0
        for (const entry of readyFiles) {
          const value = Number(entry.order.geometry.volume)
          if (!Number.isFinite(value)) return '—'
          total += value
        }
        return `${Number(total.toFixed(2))} cm³`
      })()
  const materialLabel = material?.materialName.replace(/([一-龥])(?=\d)/g,'$1 ') ?? '—'
  const colorLabel = material?.colorList.length
    ? material.colorList.find(color => color.id === colorId)?.materialColor ?? '—'
    : t('mechOrder.noColorRequired')

  function toggleModel(modelPath: string, checked: boolean): void {
    setConfirmedUpload(undefined)
    setSelectedPaths(previous => {
      if (checked) return previous.includes(modelPath) ? previous : [...previous, modelPath]
      return previous.filter(entry => entry !== modelPath)
    })
    if (checked) {
      setQuantities(previous => previous[modelPath] === undefined ? { ...previous, [modelPath]: '1' } : previous)
    }
  }

  function toggleAllModels(): void {
    if (eligibleModels.length === 0) return
    setConfirmedUpload(undefined)
    if (allEligibleSelected) {
      setSelectedPaths([])
      return
    }
    const paths = eligibleModels.map(model => model.path)
    setSelectedPaths(paths)
    setQuantities(previous => {
      const next = { ...previous }
      for (const modelPath of paths) {
        if (next[modelPath] === undefined) next[modelPath] = '1'
      }
      return next
    })
  }

  function changeMode(next: MechOrderCategory): void {
    if (next === mode) return
    setConfirmedUpload(undefined)
    setActivePreset(undefined)
    setMode(next)
  }

  async function submit(): Promise<void> {
    if (selection === undefined || submitting) return
    setSubmitting(true)
    setSubmitFailure(undefined)
    setSubmitted(undefined)
    try {
      const result = await submitMechOrder(selection)
      props.recordDraft?.(session,mode,selectedModels.map(item=>item.name).join(', '),result.initDataId,materialLabel)
      setSubmitted(result)
      openPage(result.quoteUrl)
    } catch (error) {
      setSubmitFailure(failureOf(error))
    } finally {
      setSubmitting(false)
    }
  }

  const title = mode === 'cnc' ? t('mechOrder.titleCnc') : t('mechOrder.title3d')
  const discountValue = price?.discountTotal === undefined ? 0 : Number(price.discountTotal)

  return <section className="ew ew-mech-order" data-view="mechOrder" data-mode={mode} aria-label={title}>
    <style>{styles}</style>
    <header className="ew-mech-order-head">
      <div className="ew-mech-order-title">
        <h2>{title}</h2>
      </div>
      <div className="ew-mech-order-modes" role="group" aria-label={t('mechOrder.modeGroup')}>
        <button type="button" aria-pressed={mode === '3d-print'} onClick={() => changeMode('3d-print')}>{t('common.n3dPrinting')}</button>
        <button type="button" aria-pressed={mode === 'cnc'} onClick={() => changeMode('cnc')}>{t('common.cncMachining')}</button>
      </div>
    </header>

    <div className="ew-mech-order-body">
      <div className="ew-mech-order-main">
        <section className="ew-mech-order-card">
          <div className="ew-mech-order-card-head">
            <strong><span className="ew-mech-order-step">1</span>{t('mechOrder.step1')}</strong>
            <span className="ew-mech-order-pill" data-state={phase} role="status">
              {phase === 'loading' ? t('mechOrder.uploadingParsing')
                : phase === 'ready' ? t('mechOrder.parsed')
                  : phase === 'error' ? t('mechOrder.parseFailed') : ''}
            </span>
          </div>

          {modelsScan === 'loading' && <p className="ew-mech-order-muted" role="status">
            {t('mechOrder.scanningModels')}
          </p>}

          {models.length > 0 && <div className="ew-mech-order-file-picker">
            <div className="ew-mech-order-file-picker-head">
              <span className="ew-mech-order-label">{t('mechOrder.selectModels')}</span>
              <button type="button" className="ew-mech-order-file-toggle"
                disabled={eligibleModels.length === 0 || modelsScan === 'loading'}
                onClick={toggleAllModels}>
                {allEligibleSelected ? t('mechOrder.uncheckAll') : t('mechOrder.checkAll')}
              </button>
            </div>
            <div className="ew-mech-order-file-list">
              {models.map(model => {
                const checked = selectedPaths.includes(model.path)
                const fileGate = mechFileGate(mode, model.name)
                const disabled = !checked && !fileGate.ok
                const quantity = quantityFor(model.path)
                return <div className="ew-mech-order-file-item" data-selected={checked} key={model.path}>
                  <label title={disabled && !fileGate.ok
                    ? (fileGate.reason === 'cncRequiresStep' ? t('mechOrder.cncNeedsStepFile') : t('mechOrder.unsupportedFile', { formats: '.stl / .step / .stp' }))
                    : model.path}>
                    <input type="checkbox" checked={checked} disabled={disabled || modelsScan === 'loading'} aria-label={model.name}
                      onChange={event => toggleModel(model.path, event.target.checked)} />
                    <span className="ew-mech-order-file-name">{model.name}
                      <small>{model.path}</small>
                    </span>
                  </label>
                  {checked && <label className="ew-mech-order-file-qty">
                    <span>{t('mechOrder.quantityShort')}</span>
                    <input type="number" min={1} max={100000}
                      aria-label={`${model.name} ${t('mechOrder.quantity')}`}
                      value={quantity}
                      onChange={event => setQuantities(previous => ({ ...previous, [model.path]: event.target.value }))} />
                  </label>}
                </div>
              })}
            </div>
          </div>}

          {modelsScan === 'ready' && models.length === 0 && <p className="ew-mech-order-empty-inline" role="status">
            {t('mechOrder.noOrderableModels')}
          </p>}
          {modelsScan === 'error' && <p className="ew-mech-order-muted" role="status">{t('mechOrder.scanFailed')}</p>}

          {phase === 'guarded' && invalidGate !== undefined && !invalidGate.ok && <div className="ew-mech-order-guard" role="alert">
            <p>{invalidGate.reason === 'cncRequiresStep'
              ? t('mechOrder.cncNeedsStepFile')
              : t('mechOrder.unsupportedFile', { formats: '.stl / .step / .stp' })}</p>
            {mode === 'cnc' && invalidGate.extension === 'stl' && <button type="button" onClick={() => changeMode('3d-print')}>{t('mechOrder.switchTo3d')}</button>}
          </div>}

          {phase === 'idle' && modelsScan !== 'loading' && models.length > 0 && selectedModels.length === 0 &&
            <p className="ew-mech-order-muted" role="status">{t('mechOrder.selectAtLeastOne')}</p>}

          {!uploadConfirmed && modelsScan !== 'loading' && selectedModels.length > 0 && !invalidModel &&
            props.files !== undefined && session !== '' && <div className="ew-mech-order-upload-confirm">
              <p className="ew-mech-order-muted">{t('mechOrder.uploadConfirmationHint')}</p>
              <button type="button" className="ew-mech-order-primary"
                onClick={() => setConfirmedUpload({ key: uploadKey, files: props.files! })}>
                {t('mechOrder.confirmUpload', { count: selectedModels.length })}
              </button>
            </div>}

          {invalidQuantityModel !== undefined && <p className="ew-mech-order-error" role="alert">{t('mechOrder.invalidQuantity')}</p>}

          {phase === 'loading' && <p className="ew-mech-order-muted" role="status">
            {t('mechOrder.preparingModels', { done: prepareProgress.done, total: prepareProgress.total })}
          </p>}

          {readyFiles.map(({ model, order }) => <div className="ew-mech-order-geometry-group" key={model.path}>
            {readyFiles.length > 1 && <strong className="ew-mech-order-geometry-name">{model.name}</strong>}
            <dl className="ew-mech-order-geometry">
              <div><dt>{t('mechOrder.length')}</dt><dd>{order.geometry.length}</dd></div>
              <div><dt>{t('mechOrder.width')}</dt><dd>{order.geometry.width}</dd></div>
              <div><dt>{t('mechOrder.height')}</dt><dd>{order.geometry.height}</dd></div>
              <div><dt>{t('mechOrder.volume')}</dt><dd>{order.geometry.volume}</dd></div>
              <div><dt>{t('mechOrder.area')}</dt><dd>{order.geometry.surfaceArea}</dd></div>
            </dl>
          </div>)}

          {phase === 'error' && failure && <p className="ew-mech-order-error" role="alert">{describeFailure(failure, mode)}</p>}
        </section>

        {uploadConfirmed && phase === 'ready' && prepared && <>
          <section className="ew-mech-order-card">
            <div className="ew-mech-order-card-head">
              <strong><span className="ew-mech-order-step">2</span>{t('mechOrder.step2')}</strong>
            </div>
            <div className="ew-mech-order-grid">
              <div>
                <span className="ew-mech-order-label">{t('mechOrder.materialType')}</span>
                <div className="ew-mech-order-chips">
                  {prepared.materialTypes.map(type => <button key={type.materialTypeCode} type="button"
                    aria-pressed={type.materialTypeCode === materialTypeCode}
                    onClick={() => {
                      setActivePreset(undefined)
                      if(type.materialTypeCode===materialTypeCode)return
                      setMaterialTypeCode(type.materialTypeCode)
                      setMaterials([])
                      setMaterialId('')
                      setColorId('')
                      setProcesses([])
                      setSelectedProcesses({})
                    }}>{type.materialTypeName}</button>)}
                </div>
              </div>
              <label>{t('mechOrder.material')}
                <select value={materialId} disabled={materialsLoading || !materials?.length}
                  onChange={event => {setOptionsFailure(undefined);setMaterialId(event.target.value)}}>
                  {materials.length>0 && !materialId && <option value="" disabled>{t('studio.presetMissing')}</option>}
                  {!materials?.length && <option value="">{materialsLoading ? t('mechOrder.loadingOptions') : t('mechOrder.noMaterials')}</option>}
                  {materials?.map(item => <option key={item.materialId} value={item.materialId}>{item.materialName.replace(/([一-龥])(?=\d)/g,'$1 ')}</option>)}
                </select>
              </label>
            </div>
            {mode === '3d-print' && <div className="ew-mech-order-subsection">
              <span className="ew-mech-order-label">{t('mechOrder.color')}</span>
              {material !== undefined && material.colorList.length > 0
                ? <div className="ew-mech-order-chips">
                  {material.colorList.map(color => <button key={color.id} type="button"
                    aria-pressed={color.id === colorId}
                    onClick={() => setColorId(color.id)}>{color.materialColor}</button>)}
                </div>
                : <span className="ew-mech-order-muted">{t('mechOrder.noColorRequired')}</span>}
            </div>}
          </section>

          {mode === 'cnc' && <section className="ew-mech-order-card" data-kind="cnc">
            <div className="ew-mech-order-card-head">
              <strong><span className="ew-mech-order-step">3</span>{t('mechOrder.step3Cnc')}</strong>
            </div>
            <div className="ew-mech-order-grid">
              <label>{t('mechOrder.roughness')}
                <select value={roughnessId} disabled={!prepared.cnc?.roughnessList.length}
                  onChange={event => setRoughnessId(event.target.value)}>
                  {!prepared.cnc?.roughnessList.length && <option value="">{t('mechOrder.loadingOptions')}</option>}
                  {prepared.cnc?.roughnessList.map(option => <option key={option.id} value={option.id}>{option.value}</option>)}
                </select>
              </label>
              <label>{t('mechOrder.tolerance')}
                <select value={toleranceId} disabled={!prepared.cnc?.toleranceList.length}
                  onChange={event => setToleranceId(event.target.value)}>
                  {!prepared.cnc?.toleranceList.length && <option value="">{t('mechOrder.loadingOptions')}</option>}
                  {prepared.cnc?.toleranceList.map(option => <option key={option.id} value={option.id}>{option.value}</option>)}
                </select>
              </label>
            </div>
          </section>}

          <section className="ew-mech-order-card">
            <div className="ew-mech-order-card-head">
              <strong><span className="ew-mech-order-step">{mode === 'cnc' ? '4' : '3'}</span>{t('mechOrder.processHeading')}</strong>
            </div>
            {processesLoading && <p className="ew-mech-order-muted" role="status">{t('mechOrder.loadingOptions')}</p>}
            {!processesLoading && processes.length === 0 && materialId !== '' && <p className="ew-mech-order-muted">{t('mechOrder.noProcesses')}</p>}
            <div className="ew-mech-order-processes">
              {processes.map(process => {
                const selected = selectedProcesses[process.processId] !== undefined
                const leaves = materialLeaves.get(process.processId) ?? []
                return <div className="ew-mech-order-process" key={process.processId}>
                  <label>
                    <input type="checkbox" checked={selected} onChange={event => {
                      setSelectedProcesses(previous => {
                        const next = { ...previous }
                        if (event.target.checked) next[process.processId] = leaves[0]?.id ?? '0'
                        else delete next[process.processId]
                        return next
                      })
                    }} />
                    <span>{process.processName}</span>
                  </label>
                  {leaves.length > 0
                    ? <div className="ew-mech-order-options">
                      {leaves.map(leaf => <button key={leaf.id} type="button"
                        aria-pressed={selectedProcesses[process.processId] === leaf.id}
                        onClick={() => setSelectedProcesses(previous => ({ ...previous, [process.processId]: leaf.id }))}>
                        {leaf.label}
                      </button>)}
                    </div>
                    : <p className="ew-mech-order-muted">{t('mechOrder.noSubOptions')}</p>}
                </div>
              })}
            </div>
            {optionsFailure && <p className="ew-mech-order-error" role="alert">{describeFailure(optionsFailure, mode)}</p>}
          </section>
        </>}
      </div>

      <aside className="ew-mech-order-side">
        <section className="ew-mech-order-card ew-mech-order-summary">
          <div className="ew-mech-order-summary-head">
            <strong>{t('mechOrder.orderSummary')}</strong>
            <span className="ew-mech-order-service" data-kind={mode}>
              {mode === 'cnc' ? t('common.cncMachining') : t('common.n3dPrinting')}
            </span>
          </div>
          <dl className="ew-mech-order-summary-rows" data-testid="mech-order-summary">
            <div><dt>{t('mechOrder.summaryFile')}</dt><dd className="ew-mech-order-summary-files">
              {readyFiles.length > 0
                ? readyFiles.map(({ model }) => <span key={model.path}>{model.name} × {quantityFor(model.path) || '—'}</span>)
                : selectedModels.map(model => <span key={model.path}>{model.name}</span>)}
              {readyFiles.length === 0 && selectedModels.length === 0 && <span>—</span>}
            </dd></div>
            <div><dt>{t('mechOrder.summaryQuantity')}</dt><dd>{totalQuantity === undefined ? '—' : t('mechOrder.pcsValue', { count: totalQuantity })}</dd></div>
            {readyFiles.length === 1
              ? <div><dt>{t('mechOrder.summaryDimensions')}</dt><dd>{dimensionsLabel}</dd></div>
              : readyFiles.length > 1
                ? <div><dt>{t('mechOrder.summaryModels')}</dt><dd>{t('mechOrder.modelsValue', { count: readyFiles.length })}</dd></div>
                : null}
            <div><dt>{t('mechOrder.summaryVolume')}</dt><dd>{volumeLabel}</dd></div>
            <div><dt>{t('mechOrder.summaryMaterial')}</dt><dd>{materialLabel}</dd></div>
            {mode === '3d-print'
              ? <div><dt>{t('mechOrder.summaryColor')}</dt><dd>{colorLabel}</dd></div>
              : <>
                <div><dt>{t('mechOrder.summaryRoughness')}</dt><dd>{roughnessLabel}</dd></div>
                <div><dt>{t('mechOrder.summaryTolerance')}</dt><dd>{toleranceLabel}</dd></div>
              </>}
            <div><dt>{t('mechOrder.summaryPostProcessing')}</dt><dd>{selectedProcessSummary}</dd></div>
            <div><dt>{t('mechOrder.summaryPrice')}</dt><dd data-testid="mech-order-price">{t('mechOrder.manualQuote')}</dd></div>
            {price?.autoPriced === true && discountValue > 0 && <div>
              <dt>{t('mechOrder.summaryDiscount')}</dt><dd>-¥{price.discountTotal}</dd>
            </div>}
            {price?.autoPriced === true && price.deliveryTimeNum !== undefined && <div>
              <dt>{t('mechOrder.summaryLeadTime')}</dt><dd>{t('mechOrder.hoursValue', { count: price.deliveryTimeNum })}</dd>
            </div>}
          </dl>
          <div className="ew-mech-order-submit">
            {mode === 'cnc' && phase === 'ready' && !cncReady && <p className="ew-mech-order-error" role="alert">{t('mechOrder.precisionRequired')}</p>}
            <button type="button" className="ew-mech-order-primary" disabled={selection === undefined || submitting || optionsBusy}
              onClick={() => { void submit() }}>
              {submitting ? t('mechOrder.submitting') : t('mechOrder.submit')}
            </button>
            <p className="ew-mech-order-hint">{t('mechOrder.submitHint')}</p>
            {priceState === 'error' && priceFailure !== undefined && <p className="ew-mech-order-muted" role="status">
              {t('mechOrder.priceFetchFailed')}
            </p>}
            {submitted && <p className="ew-mech-order-success" role="status">
              {t('mechOrder.openedQuote')}{' '}
              <button type="button" onClick={() => openPage(submitted.quoteUrl)}>{t('mechOrder.openQuoteAgain')}</button>
            </p>}
            {submitFailure && <p className="ew-mech-order-error" role="alert">{describeFailure(submitFailure, mode)}</p>}
          </div>
        </section>
      </aside>
    </div>
  </section>
}
