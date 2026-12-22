/**
 * 3D printing / CNC order configurator — one component for both order types.
 *
 * Opened from the Mech tab toolbar with the selected workspace model in the tab
 * params. Layout follows `docs/prototype/huaqiu_workbench_3d_cnc_prototype.html`:
 * header + mode switch, Step 1 model file & geometry, Step 2 material
 * (+ color for 3D), CNC machining specs, process options, and a production
 * Order Summary & Action panel on the right.
 *
 * Geometry and option catalogues come from the host (`/mech-order/model` and
 * `/mech-order` operations). Submission returns a local handoff URL, which is
 * opened in the built-in browser; the renderer never sees the vendor token.
 */

import { useEffect, useMemo, useState } from 'react'
import { openOrderPage } from '../../dsh-hardware-ui/src/client/order-page'
import { t, translateMessage } from './i18n'
import { useLocale } from './use-locale'
import { styles } from './styles'
import {
  mechFileGate,
  type MechMaterial,
  type MechOrderCategory,
  type MechPreparedOrder,
  type MechProcess,
  type MechProcessOptionNode,
  type MechProcessParam,
  type MechQuoteSelection,
  type MechSubmittedOrder,
} from './mech-order/contract'
import {
  MechOrderTransportError,
  prepareMechOrderModel,
  queryMechOrderOptions,
  submitMechOrder,
} from './mech-order/client'
import type { WorkspaceModels } from './Mechanical'

export interface MechOrderProps {
  readonly files?: WorkspaceModels
  readonly sessionId?: string
  readonly useTabInfo?: () => { tab: { navigation: { params?: unknown } } }
  /** Overridable for tests; the real opener puts the page in a built-in browser tab. */
  readonly openPage?: (url: string) => void
}

interface TabParams {
  readonly mode?: unknown
  readonly path?: unknown
  readonly name?: unknown
  readonly session?: unknown
}

interface Failure {
  readonly code: string
  readonly message: string
}

interface OptionLeaf {
  readonly id: string
  readonly label: string
}

type Phase = 'idle' | 'loading' | 'ready' | 'error' | 'guarded'

function modeOf(value: unknown): MechOrderCategory {
  return value === 'cnc' ? 'cnc' : '3d-print'
}

function optionLeaves(nodes: readonly MechProcessOptionNode[]): OptionLeaf[] {
  const leaves: OptionLeaf[] = []
  const walk = (node: MechProcessOptionNode): void => {
    if (node.children.length > 0) {
      for (const child of node.children) walk(child)
      return
    }
    leaves.push({
      id: node.id,
      label: node.propertyValueName ?? node.propertyTypeName ?? node.propertyValueCode ?? node.id,
    })
  }
  for (const node of nodes) walk(node)
  return leaves
}

function pickDefaultOption<T extends { readonly id: string; readonly defaultFlag?: number }>(items: readonly T[]): T | undefined {
  return items.find(item => item.defaultFlag === 1) ?? items[0]
}

function failureOf(error: unknown): Failure {
  if (error instanceof MechOrderTransportError) return { code: error.code, message: error.message }
  if (error instanceof Error) return { code: 'error', message: error.message }
  return { code: 'error', message: String(error) }
}

function describeFailure(failure: Failure, mode: MechOrderCategory): string {
  switch (failure.code) {
    case 'workspaceUnavailable': return t('mechOrder.workspaceUnavailable')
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

function buildProcessParams(
  processes: readonly MechProcess[],
  selected: Readonly<Record<string, string>>,
): MechProcessParam[] {
  const params: MechProcessParam[] = []
  for (const process of processes) {
    const propertyId = selected[process.processId]
    if (propertyId === undefined) continue
    params.push({
      processId: process.processId,
      processPropertyId: propertyId,
      value: '',
    })
  }
  return params
}

export function MechOrder(props: MechOrderProps) {
  useLocale()
  const params = (props.useTabInfo?.().tab.navigation.params ?? {}) as TabParams
  const initialMode = modeOf(params.mode)
  const path = typeof params.path === 'string' ? params.path : ''
  const fileName = typeof params.name === 'string' && params.name !== ''
    ? params.name
    : path.split(/[\\/]/u).pop() ?? ''
  const session = typeof params.session === 'string' && params.session !== ''
    ? params.session
    : props.sessionId ?? ''
  const hasModel = path !== '' && fileName !== ''

  const [mode, setMode] = useState<MechOrderCategory>(initialMode)
  const gate = hasModel ? mechFileGate(mode, fileName) : undefined
  const [phase, setPhase] = useState<Phase>('idle')
  const [failure, setFailure] = useState<Failure>()
  const [prepared, setPrepared] = useState<MechPreparedOrder>()
  const [quantity, setQuantity] = useState('1')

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

  const [submitting, setSubmitting] = useState(false)
  const [submitFailure, setSubmitFailure] = useState<Failure>()
  const [submitted, setSubmitted] = useState<MechSubmittedOrder>()

  const openPage = props.openPage ?? openOrderPage

  // Keep mode in sync when the tab params change (a reused tab can be reopened
  // for another model or the other order type).
  useEffect(() => {
    setMode(initialMode)
  }, [initialMode, path, fileName, session])

  /**
   * Ask the host to upload, parse and hydrate the model for the chosen order
   * type. Aborting cancels the in-flight parse and drops stale answers.
   */
  useEffect(() => {
    setPrepared(undefined)
    setFailure(undefined)
    setOptionsFailure(undefined)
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

    if (!hasModel) {
      setPhase('idle')
      return
    }
    const fileGate = mechFileGate(mode, fileName)
    if (!fileGate.ok) {
      setPhase('guarded')
      return
    }
    if (props.files === undefined || session === '') {
      setPhase('error')
      setFailure({ code: 'workspaceUnavailable', message: 'workspace files are unavailable' })
      return
    }

    const controller = new AbortController()
    const { signal } = controller
    setPhase('loading')

    void (async () => {
      const result = await props.files!.readBytes(session, path, {}, signal)
      if (signal.aborted) return
      if (!result.ok) {
        throw Object.assign(new Error(result.error.message ?? 'read failed'), { mechCode: 'readFailed' })
      }
      if (!result.value.eof) {
        throw Object.assign(new Error('the model file is incomplete'), { mechCode: 'file-too-large' })
      }
      const bytes = new Uint8Array(result.value.data)
      return prepareMechOrderModel(mode, fileName, bytes, { signal })
    })().then(order => {
      if (signal.aborted || order === undefined) return
      setPrepared(order)
      setPhase('ready')
      setMaterialTypeCode(order.materialTypes[0]?.materialTypeCode ?? '')
      const roughness = pickDefaultOption(order.cnc?.roughnessList ?? [])
      const tolerance = pickDefaultOption(order.cnc?.toleranceList ?? [])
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
  }, [mode, hasModel, path, fileName, session, props.files])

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
      setMaterialId(previous => list.some(item => item.materialId === previous) ? previous : (list[0]?.materialId ?? ''))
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
    setColorId(material?.colorList[0]?.id ?? '')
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
  const quantityNumber = Number(quantity)
  const quantityValid = Number.isSafeInteger(quantityNumber) && quantityNumber >= 1 && quantityNumber <= 100_000
  const cncReady = mode !== 'cnc' || (roughnessId !== '' && toleranceId !== '')
  const colorReady = mode !== '3d-print' || material === undefined || material.colorList.length === 0 || colorId !== ''
  const optionsBusy = materialsLoading || processesLoading

  const selection = useMemo<MechQuoteSelection | undefined>(() => {
    if (
      phase !== 'ready'
      || prepared === undefined
      || material === undefined
      || materialTypeCode === ''
      || !quantityValid
      || !cncReady
      || !colorReady
    ) return undefined
    const color = material.colorList.find(entry => entry.id === colorId)
    return {
      category: mode,
      fileId: prepared.file.fileId,
      fileName: prepared.file.fileName,
      quantity: quantityNumber,
      geometry: prepared.geometry,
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
    phase, prepared, material, materialTypeCode, quantityValid, cncReady, colorReady,
    mode, quantityNumber, colorId, roughnessId, toleranceId, processes, selectedProcesses,
  ])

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
  const dimensionsLabel = prepared === undefined
    ? '—'
    : `${prepared.geometry.length} × ${prepared.geometry.width} × ${prepared.geometry.height} cm`
  const volumeLabel = prepared === undefined ? '—' : `${prepared.geometry.volume} cm³`
  const materialLabel = material?.materialName ?? '—'
  const colorLabel = material?.colorList.length
    ? material.colorList.find(color => color.id === colorId)?.materialColor ?? '—'
    : t('mechOrder.noColorRequired')

  async function submit(): Promise<void> {
    if (selection === undefined || submitting) return
    setSubmitting(true)
    setSubmitFailure(undefined)
    setSubmitted(undefined)
    try {
      const result = await submitMechOrder(selection)
      setSubmitted(result)
      openPage(result.quoteUrl)
    } catch (error) {
      setSubmitFailure(failureOf(error))
    } finally {
      setSubmitting(false)
    }
  }

  const title = mode === 'cnc' ? t('mechOrder.titleCnc') : t('mechOrder.title3d')

  return <section className="ew ew-mech-order" data-view="mech-order" data-mode={mode} aria-label={title}>
    <style>{styles}</style>
    <header className="ew-mech-order-head">
      <div className="ew-mech-order-title">
        <h2>{title}</h2>
      </div>
      <div className="ew-mech-order-modes" role="group" aria-label={t('mechOrder.modeGroup')}>
        <button type="button" aria-pressed={mode === '3d-print'} onClick={() => setMode('3d-print')}>{t('common.n3dPrinting')}</button>
        <button type="button" aria-pressed={mode === 'cnc'} onClick={() => setMode('cnc')}>{t('common.cncMachining')}</button>
      </div>
    </header>

    {!hasModel && <div className="ew-mech-order-empty" role="status">{t('mechOrder.selectModel')}</div>}

    {hasModel && phase === 'guarded' && gate !== undefined && !gate.ok && <div className="ew-mech-order-guard" role="alert">
      <p>{gate.reason === 'cncRequiresStep'
        ? t('mechOrder.cncNeedsStepFile')
        : t('mechOrder.unsupportedFile', { formats: '.stl / .step / .stp' })}</p>
      {mode === 'cnc' && gate.extension === 'stl' && <button type="button" onClick={() => setMode('3d-print')}>{t('mechOrder.switchTo3d')}</button>}
    </div>}

    {hasModel && phase !== 'guarded' && <div className="ew-mech-order-body">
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
          <div className="ew-mech-order-row">
            <label className="ew-mech-order-grow">{t('mechOrder.activeModel')}
              <input type="text" readOnly value={fileName} /></label>
            <label>{t('mechOrder.quantity')}
              <input type="number" min={1} max={100000} value={quantity} onChange={event => setQuantity(event.target.value)} />
            </label>
          </div>
          {!quantityValid && <p className="ew-mech-order-error" role="alert">{t('mechOrder.invalidQuantity')}</p>}
          {prepared && <>
            <dl className="ew-mech-order-geometry">
              <div><dt>{t('mechOrder.length')}</dt><dd>{prepared.geometry.length}</dd></div>
              <div><dt>{t('mechOrder.width')}</dt><dd>{prepared.geometry.width}</dd></div>
              <div><dt>{t('mechOrder.height')}</dt><dd>{prepared.geometry.height}</dd></div>
              <div><dt>{t('mechOrder.volume')}</dt><dd>{prepared.geometry.volume}</dd></div>
              <div><dt>{t('mechOrder.area')}</dt><dd>{prepared.geometry.surfaceArea}</dd></div>
            </dl>
          </>}
          {phase === 'error' && failure && <p className="ew-mech-order-error" role="alert">{describeFailure(failure, mode)}</p>}
        </section>

        {phase === 'ready' && prepared && <>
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
                  onChange={event => setMaterialId(event.target.value)}>
                  {!materials?.length && <option value="">{materialsLoading ? t('mechOrder.loadingOptions') : t('mechOrder.noMaterials')}</option>}
                  {materials?.map(item => <option key={item.materialId} value={item.materialId}>{item.materialName}</option>)}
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
                        if (event.target.checked) next[process.processId] = '0'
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
            <div><dt>{t('mechOrder.summaryFile')}</dt><dd>{fileName || '—'}</dd></div>
            <div><dt>{t('mechOrder.summaryQuantity')}</dt><dd>{quantityValid ? t('mechOrder.pcsValue', { count: quantityNumber }) : '—'}</dd></div>
            <div><dt>{t('mechOrder.summaryDimensions')}</dt><dd>{dimensionsLabel}</dd></div>
            <div><dt>{t('mechOrder.summaryVolume')}</dt><dd>{volumeLabel}</dd></div>
            <div><dt>{t('mechOrder.summaryMaterial')}</dt><dd>{materialLabel}</dd></div>
            {mode === '3d-print'
              ? <div><dt>{t('mechOrder.summaryColor')}</dt><dd>{colorLabel}</dd></div>
              : <>
                <div><dt>{t('mechOrder.summaryRoughness')}</dt><dd>{roughnessLabel}</dd></div>
                <div><dt>{t('mechOrder.summaryTolerance')}</dt><dd>{toleranceLabel}</dd></div>
              </>}
            <div><dt>{t('mechOrder.summaryPostProcessing')}</dt><dd>{selectedProcessSummary}</dd></div>
          </dl>
          <div className="ew-mech-order-submit">
            {mode === 'cnc' && !cncReady && <p className="ew-mech-order-error" role="alert">{t('mechOrder.precisionRequired')}</p>}
            <button type="button" className="ew-mech-order-primary" disabled={selection === undefined || submitting || optionsBusy}
              onClick={() => { void submit() }}>
              {submitting ? t('mechOrder.submitting') : t('mechOrder.submit')}
            </button>
            <p className="ew-mech-order-hint">{t('mechOrder.submitHint')}</p>
            {submitted && <p className="ew-mech-order-success" role="status">
              {t('mechOrder.openedQuote')}{' '}
              <button type="button" onClick={() => openPage(submitted.quoteUrl)}>{t('mechOrder.openQuoteAgain')}</button>
            </p>}
            {submitFailure && <p className="ew-mech-order-error" role="alert">{describeFailure(submitFailure, mode)}</p>}
          </div>
        </section>
      </aside>
    </div>}
  </section>
}