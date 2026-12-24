/**
 * `@huaqiu/component-gen-app` — Symbol generation page.
 *
 * Upload an image (required by the symbol-from-image generator) + optional
 * instruction → `runGenerateSymbol` via the component-gen server → live
 * progress → preview + download + history.
 *
 * Two layouts (prototype `dsh_pcb_eda_desktop_web_profile_ui_prototype`):
 * 1. No input / no output — a single card with the dropzone above the
 *    optional-instruction row (input + Generate Symbol).
 * 2. With input + generated output — a compact 2-column summary bar
 *    (uploaded image / replace on the left, instruction + Regenerate on the
 *    right) above the output card, so the preview canvas fits without
 *    scrolling in the narrower workspace.
 */
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import type { ComponentGenConfig, ComponentGenPorts, ReopenRequest } from '../ports.js'
import type { Translate } from '../copy/index.js'
import { UploadInput } from '../components/UploadInput.js'
import { ResultStage } from '../components/ResultStage.js'
import { useAuthGate } from '../hooks/useAuthGate.js'
import { useJobRunner } from '../hooks/useJobRunner.js'
import { symbolPinCount } from '../utils/symbol-pins.js'

export interface SymbolGenPageProps {
  ports: ComponentGenPorts
  t: Translate
  /** reopen a generated history entry into the completed stage. */
  reopen?: ReopenRequest | null
  /** the app calls back to switch tabs (not used on the symbol page). */
  onClose?: () => void
}

export function SymbolGenPage({ ports, t, reopen = null }: SymbolGenPageProps): ReactElement {
  const auth = useAuthGate(ports)
  const runner = useJobRunner(ports)
  const [config, setConfig] = useState<ComponentGenConfig | null>(null)
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [instruction, setInstruction] = useState('')
  // Placement option: checked keeps the legacy per-symbol library; unchecked
  // asks the editor to show its symbol-library chooser.
  const [useDefaultLibName, setUseDefaultLibName] = useState(true)
  // True once a result has been shown in this page session: while a
  // regeneration runs the compact summary stays in place instead of flashing
  // back to the empty dropzone.
  const hadResult = useRef(false)

  // Stable refs so the reopen effect only re-runs when the request changes.
  const runnerRef = useRef(runner)
  runnerRef.current = runner
  const portsRef = useRef(ports)
  portsRef.current = ports

  // Reopen: load the generated artifact into the result stage and restore the
  // source image + instruction so the user can inspect / regenerate.
  useEffect(() => {
    if (!reopen) return
    const { entry } = reopen
    runnerRef.current.loadHistory(entry)
    if (entry.input?.imageId) {
      portsRef.current.inputImage(entry.input.imageId)
        .then((dataUrl) => setImageDataUrl(dataUrl))
        .catch(() => { /* best effort */ })
    }
    if (entry.input?.instruction) setInstruction(entry.input.instruction)
  }, [reopen])

  useEffect(() => {
    ports.config().then(setConfig).catch(() => { /* best effort */ })
  }, [ports])

  // 神策埋点：生成symbol
  useEffect(() => {
    if (runner.phase === 'failed') {
      ports.track?.('generate_symbol', { success: false, err_msg: runner.error })
    }
    if (runner.phase === 'completed' && !runner.jobId?.startsWith('history:')) {
      const artifact = runner.result.artifact as { id?: unknown } | undefined
      if (typeof artifact?.id === 'string') {
        void ports.artifactContent(artifact.id).then((source) => {
          ports.track?.('generate_symbol', { success: true, err_msg: '', pin_count: symbolPinCount(source) })
        })
      }
    }
  }, [runner.phase])

  useEffect(() => {
    if (runner.phase === 'completed') hadResult.current = true
    else if (runner.phase === 'idle' || runner.phase === 'cancelled' || runner.phase === 'failed') hadResult.current = false
  }, [runner.phase])

  const maxBytes = config?.limits.imageBytes ?? 4 * 1024 * 1024
  const authed = auth.phase === 'authenticated'
  const busy = runner.phase === 'running'
  const canGenerate = authed && !!imageDataUrl && !busy
  // The result layout is kept while a regeneration is in flight.
  const showSummary = runner.phase === 'completed' || (busy && hadResult.current)

  const generate = (): void => {
    if (!imageDataUrl) return
    void runner.run({
      kind: 'symbol',
      input: { imageDataUrl, ...(instruction.trim() ? { instruction: instruction.trim() } : {}) },
    })
  }

  const resultKey = useMemo(() => `${runner.jobId ?? 'none'}:${runner.phase}`, [runner.jobId, runner.phase])

  const authLead = (
    <>
      {auth.phase === 'unknown' ? <div className="cga-progress"><span className="cga-spinner" />{t('app.loading')}</div> : null}
      {auth.phase === 'unauthenticated'
        ? (
          <div className="cga-auth">
            <span>{t('auth.loginRequired')}</span>
            <button type="button" className="cga-btn" onClick={auth.login}>{t('auth.login')}</button>
          </div>
        )
        : null}
    </>
  )

  const progressAndError = (
    <>
      {busy ? <div className="cga-progress"><span className="cga-spinner" />{runner.progress || t('symbol.progress')}</div> : null}
      {runner.phase === 'failed'
        ? (
          <div className="cga-banner cga-banner--error">
            {t('symbol.failed')}: {runner.error}
            {runner.result?.status === 'needs_auth' ? ` (${t('auth.loginRequired')})` : ''}
          </div>
        )
        : null}
    </>
  )

  const instructionField = (
    <label className="cga-symbol-input">
      <span className="cga-field__label">{t('symbol.instructionPlaceholder')}</span>
      <input
        className="cga-field__input cga-field__input--grow"
        type="text"
        value={instruction}
        disabled={!authed || busy}
        onChange={(ev) => setInstruction(ev.target.value)}
      />
    </label>
  )

  return (
    <div className="cga-app">
      {showSummary
        ? (
          <>
            <div className="cga-panel">
              <div className="cga-panel__body">
                {authLead}
                <div className="cga-input-summary">
                  <UploadInput
                    variant="compact"
                    className="cga-input-summary__source"
                    maxBytes={maxBytes}
                    t={t}
                    disabled={!authed || busy}
                    imageDataUrl={imageDataUrl}
                    file={file}
                    onFile={(f, url) => { setFile(f); setImageDataUrl(url) }}
                  />
                  <div className="cga-symbol-input__side">
                    {instructionField}
                    <div className="cga-symbol-input__actions">
                      <button
                        type="button"
                        className="cga-btn cga-btn--primary"
                        disabled={!canGenerate}
                        onClick={generate}
                      >
                        {busy ? t('symbol.progress') : t('symbol.regenerate')}
                      </button>
                      {busy
                        ? <button type="button" className="cga-btn" onClick={() => void runner.cancel()}>{t('editor.cancelLabel')}</button>
                        : null}
                    </div>
                  </div>
                </div>
                {progressAndError}
              </div>
            </div>
            {runner.phase === 'completed'
              ? (
                <ResultStage
                  ports={ports}
                  kind="symbol"
                  result={runner.result}
                  t={t}
                  srcKey={resultKey}
                  useDefaultLibName={useDefaultLibName}
                  onUseDefaultLibNameChange={setUseDefaultLibName}
                />
              )
              : null}
          </>
        )
        : (
          <div className="cga-panel">
            <div className="cga-panel__body">
              {authLead}
              <UploadInput
                maxBytes={maxBytes}
                t={t}
                disabled={!authed || busy}
                imageDataUrl={imageDataUrl}
                file={file}
                onFile={(f, url) => { setFile(f); setImageDataUrl(url) }}
              />
              <div className="cga-symbol-input__row">
                {instructionField}
                <button
                  type="button"
                  className="cga-btn cga-btn--primary"
                  disabled={!canGenerate}
                  onClick={generate}
                >
                  {busy ? t('symbol.progress') : (runner.phase === 'completed' ? t('symbol.regenerate') : t('symbol.generate'))}
                </button>
                {busy
                  ? <button type="button" className="cga-btn" onClick={() => void runner.cancel()}>{t('editor.cancelLabel')}</button>
                  : null}
              </div>
              {progressAndError}
            </div>
          </div>
        )}
    </div>
  )
}
