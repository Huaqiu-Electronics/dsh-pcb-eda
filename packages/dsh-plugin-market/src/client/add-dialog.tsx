/**
 * The Add plugin dialog: install a plugin by npm package name, Git address,
 * tarball URL, or local directory through DSH's own plugin manager.
 *
 * Mirrors DSH's native Add plugin dialog flow over this plugin's same-origin
 * Host routes: the spec form (with the install guide and install source), a
 * check screen, installing, then installed / failed. A failed run that left
 * install scripts awaiting approval offers to allow them and retry.
 *
 * @module @huaqiu/dsh-plugin-market/client/add-dialog
 */
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react'
import type { AddInspection, AddInstallResult, AddRegistries } from '../shared/contracts'
import { api } from './api'
import { AlertCircleIcon, CheckCircleIcon, InfoIcon, PackageIcon, XIcon } from './icons'
import { formatCopy, type MarketCopy } from './locales'
import { errorText, messageText } from './messages'

type Accepted = Extract<AddInspection, { status: 'accepted' }>
type Phase = 'form' | 'checking' | 'installing' | 'done' | 'failed'

const EXAMPLE_SPEC = 'dsh-plugin-whale-pet'
const REGISTRY_URL = /^https?:\/\/\S+$/

export interface AddPluginDialogProps {
  readonly copy: MarketCopy
  readonly onClose: () => void
  /** Called whenever the profile may have changed, so the page refreshes its lists. */
  readonly onChanged: () => void
  /** Show a short page toast after an install or enablement settles. */
  readonly onNotice: (text: string) => void
}

function registryName(url: string, copy: MarketCopy): string {
  try {
    const host = new URL(url).host
    if (host === 'registry.npmjs.org') return copy.addRegistryOfficial
    if (host === 'registry.npmmirror.com') return copy.addRegistryNpmmirror
    return host
  } catch {
    return url
  }
}

function subjectKindLabel(kind: string, copy: MarketCopy): string | null {
  switch (kind) {
    case 'path':
      return copy.addSubjectPath
    case 'git':
      return copy.addSubjectGit
    case 'tarball':
      return copy.addSubjectTarball
    default:
      return null
  }
}

function problemText(problem: string, reason: string, reasonCode: string | undefined, copy: MarketCopy): string {
  const detail = messageText(reasonCode, reason, copy)
  switch (problem) {
    case 'invalid-spec':
      return formatCopy(copy.addProblemInvalid, { reason: detail })
    case 'already-installed':
      return copy.addProblemInstalled
    case 'not-found':
      return copy.addProblemNotFound
    case 'not-a-package':
      return copy.addProblemNotPackage
    case 'not-a-bundle':
      return formatCopy(copy.addProblemNotBundle, { reason: detail })
    case 'network':
      return copy.addProblemNetwork
    default:
      return formatCopy(copy.addProblemUnknown, { reason: detail })
  }
}

function installErrorText(result: AddInstallResult, copy: MarketCopy): string {
  if (result.application === 'cancelled') return copy.addCancelled
  const error = result.error
  if (error !== undefined) {
    switch (error.code) {
      case 'invalid-spec':
        return copy.addErrorInvalidSpec
      case 'already-installed':
        return copy.addErrorAlreadyInstalled
      case 'not-bundle':
        return copy.addErrorNotBundle
      case 'incompatible-version': {
        const packages = (error.incompatible ?? []).join(', ')
        return packages === ''
          ? copy.addErrorIncompatibleUnknown
          : formatCopy(copy.addErrorIncompatible, { packages })
      }
      case 'bundle-in-use':
        return copy.addErrorBundleInUse
      case 'stale-approval':
        return copy.addErrorStaleApproval
      case 'stop-profile':
        return copy.addErrorStopProfile
      case 'unsupported-platform':
        return copy.addErrorUnsupportedPlatform
      case 'management-required':
        return copy.addErrorManagementRequired
      case 'unaddressable':
        return copy.addErrorUnaddressable
      case 'operation-error':
        return error.diagnostic !== undefined && error.diagnostic !== '' ? error.diagnostic : copy.addErrorOperation
      default: {
        const reason = error.diagnostic !== undefined && error.diagnostic !== '' ? error.diagnostic : error.code
        return formatCopy(copy.addErrorUnknown, { reason })
      }
    }
  }
  if (result.pendingBuilds !== undefined && result.pendingBuilds.length > 0) {
    return formatCopy(copy.addApprovalText, { names: result.pendingBuilds.join(', ') })
  }
  return copy.addErrorGeneric
}

/** One package as the dialog describes it above or beside the outcome. */
function SubjectCard(props: {
  readonly spec: string
  readonly inspection: Accepted | null
  readonly version: string | null
  readonly copy: MarketCopy
}): ReactElement {
  const { inspection, copy } = props
  const title = inspection?.name ?? props.spec
  const description = inspection?.description ?? ''
  const kind = inspection === null ? null : subjectKindLabel(inspection.kind, copy)
  return (
    <div className="hqpm-add__subject">
      <span className="hqpm-add__subject-icon" aria-hidden="true"><PackageIcon size={18} /></span>
      <div className="hqpm-add__subject-body">
        <div className="hqpm-add__subject-head">
          <span className="hqpm-add__subject-name">{title}</span>
          {kind === null ? null : <span className="hqpm-tag hqpm-tag--category">{kind}</span>}
          {props.version === null || props.version === ''
            ? null
            : <span className="hqpm-tag hqpm-tag--mono">{formatCopy(copy.addVersion, { version: props.version })}</span>}
        </div>
        {description === '' ? null : <p className="hqpm-add__subject-desc">{description}</p>}
        <code className="hqpm-add__subject-spec">{props.spec}</code>
      </div>
    </div>
  )
}

/**
 * The modal itself. Mounted only while open; its state starts fresh every
 * time the dialog opens.
 */
export function AddPluginDialog(props: AddPluginDialogProps): ReactElement {
  const { copy, onClose, onChanged, onNotice } = props
  const [phase, setPhase] = useState<Phase>('form')
  const [spec, setSpec] = useState('')
  const [registryChoice, setRegistryChoice] = useState('')
  const [customRegistry, setCustomRegistry] = useState('')
  const [registryError, setRegistryError] = useState<string | null>(null)
  const [registries, setRegistries] = useState<AddRegistries | null>(null)
  const [guideOpen, setGuideOpen] = useState(false)
  const [inputError, setInputError] = useState<string | null>(null)
  const [inspection, setInspection] = useState<Accepted | null>(null)
  const [result, setResult] = useState<AddInstallResult | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [enabling, setEnabling] = useState(false)
  const [enabledNow, setEnabledNow] = useState(false)
  const [enableError, setEnableError] = useState<string | null>(null)

  const mounted = useRef(true)
  const seq = useRef(0)
  const specInput = useRef<HTMLInputElement | null>(null)

  const busy = phase === 'checking' || phase === 'installing' || enabling

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      seq.current += 1
    }
  }, [])

  useEffect(() => {
    void api.addRegistries()
      .then((value) => {
        if (mounted.current) setRegistries(value)
      })
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    if (phase === 'form') specInput.current?.focus()
  }, [phase])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      if (phase === 'checking' || phase === 'installing' || enabling) return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => { document.removeEventListener('keydown', onKeyDown, true) }
  }, [enabling, onClose, phase])

  const chosenRegistry = useCallback((): { readonly ok: true; readonly value: string | undefined } | { readonly ok: false } => {
    if (registryChoice === '') return { ok: true, value: undefined }
    if (registryChoice === 'custom') {
      const url = customRegistry.trim()
      if (!REGISTRY_URL.test(url)) return { ok: false }
      return { ok: true, value: url }
    }
    return { ok: true, value: registryChoice }
  }, [customRegistry, registryChoice])

  const runInstall = useCallback(async (
    specText: string,
    registry: string | undefined,
    approvedBuilds: readonly string[] | undefined,
  ): Promise<void> => {
    const token = ++seq.current
    setPhase('installing')
    setFailure(null)
    setInputError(null)
    setEnableError(null)
    setEnabledNow(false)
    setDetailsOpen(false)
    try {
      const value = await api.addInstall({
        spec: specText,
        ...(registry === undefined ? {} : { registry }),
        enable: false,
        ...(approvedBuilds === undefined ? {} : { approvedBuilds: [...approvedBuilds] }),
      })
      if (!mounted.current || token !== seq.current) return
      setResult(value)
      onChanged()
      if (value.application === 'failed' || value.application === 'cancelled') {
        setFailure(installErrorText(value, copy))
        setPhase('failed')
        return
      }
      setPhase('done')
    } catch (error) {
      if (!mounted.current || token !== seq.current) return
      setFailure(errorText(error, copy))
      setPhase('failed')
      onChanged()
    }
  }, [copy, onChanged])

  /** Check the spec with the Host, then install what it names. */
  const begin = useCallback(async (
    specText: string,
    registry: string | undefined,
    approvedBuilds?: readonly string[],
  ): Promise<void> => {
    const token = ++seq.current
    setFailure(null)
    setInputError(null)
    setEnableError(null)
    setEnabledNow(false)
    setDetailsOpen(false)
    if (approvedBuilds === undefined) {
      setPhase('checking')
      let inspected: AddInspection
      try {
        inspected = await api.addInspect({
          spec: specText,
          ...(registry === undefined ? {} : { registry }),
        })
      } catch (error) {
        if (!mounted.current || token !== seq.current) return
        setPhase('form')
        setInputError(errorText(error, copy))
        return
      }
      if (!mounted.current || token !== seq.current) return
      if (inspected.status === 'refused') {
        setPhase('form')
        setInspection(null)
        setInputError(problemText(inspected.problem, inspected.reason, inspected.reasonCode, copy))
        return
      }
      setInspection(inspected)
    }
    await runInstall(specText, registry, approvedBuilds)
  }, [copy, runInstall])

  const submit = (): void => {
    if (busy) return
    const specText = spec.trim()
    if (specText === '') {
      specInput.current?.focus()
      return
    }
    const registry = chosenRegistry()
    if (!registry.ok) {
      setRegistryError(copy.addRegistryCustomInvalid)
      return
    }
    setRegistryError(null)
    setGuideOpen(false)
    void begin(specText, registry.value)
  }

  const retry = (): void => {
    if (busy) return
    const specText = spec.trim()
    if (specText === '') return
    const registry = chosenRegistry()
    const value = registry.ok ? registry.value : undefined
    const pending = result?.pendingBuilds
    if (pending !== undefined && pending.length > 0) {
      void begin(specText, value, pending)
      return
    }
    void begin(specText, value)
  }

  const editAgain = (): void => {
    if (busy) return
    seq.current += 1
    setFailure(null)
    setResult(null)
    setInputError(null)
    setEnableError(null)
    setDetailsOpen(false)
    setPhase('form')
  }

  const enableNow = async (): Promise<void> => {
    const bundle = inspection?.name ?? result?.bundle
    if (bundle === undefined || bundle === '' || enabling) return
    setEnabling(true)
    setEnableError(null)
    try {
      const answer = await api.setEnabled(bundle, true)
      if (!mounted.current) return
      setEnabledNow(true)
      setResult((current) => (current === null ? current : { ...current, enabled: true }))
      onChanged()
      onNotice(answer.restartRequired ? copy.dangerRestart : formatCopy(copy.enabledToast, { name: bundle }))
    } catch (error) {
      if (!mounted.current) return
      setEnableError(errorText(error, copy))
    } finally {
      if (mounted.current) setEnabling(false)
    }
  }

  const close = (): void => {
    if (busy) return
    onClose()
  }

  const specText = spec.trim()
  const bundle = inspection?.name ?? result?.bundle
  const canEnable = phase === 'done' && bundle !== undefined && bundle !== '' && result?.enabled !== true && !enabledNow
  const approvalPending = phase === 'failed' && result?.pendingBuilds !== undefined && result.pendingBuilds.length > 0

  let heading: string
  if (phase === 'done') heading = copy.addInstalledTitle
  else if (phase === 'failed') heading = copy.addFailedTitle
  else heading = copy.addTitle

  let body: ReactElement
  let footer: ReactElement

  if (phase === 'form' || phase === 'checking') {
    const checking = phase === 'checking'
    const offered = registries === null
      ? []
      : [registries.defaultUrl, ...registries.urls].filter((url): url is string => url !== null && url !== '')
    const selected = registryChoice
    body = (
      <div className="hqpm-add">
        <p className="hqpm-add__desc">{copy.addDescription}</p>
        <div className="hqpm-field">
          <label className="hqpm-field__label" htmlFor="hqpm-add-spec">{copy.addSpecLabel}</label>
          <input
            ref={specInput}
            id="hqpm-add-spec"
            type="text"
            className="hqpm-input hqpm-input--lg"
            value={spec}
            placeholder={copy.addSpecPlaceholder}
            disabled={checking}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={inputError !== null}
            onChange={(event) => {
              setSpec(event.target.value)
              if (inputError !== null) setInputError(null)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !checking && !event.nativeEvent.isComposing) {
                event.preventDefault()
                submit()
              }
            }}
          />
          {inputError === null ? null : <p className="hqpm-add__error" role="alert">{inputError}</p>}
        </div>

        <div className="hqpm-add__options">
          <button
            type="button"
            className="hqpm-add__guide-toggle"
            aria-expanded={guideOpen}
            disabled={checking}
            onClick={() => { setGuideOpen((open) => !open) }}
          >
            {guideOpen ? copy.addGuideHide : copy.addGuideToggle}
          </button>
          <label className="hqpm-add__registry">
            <span>{copy.addRegistry}</span>
            <select
              className="hqpm-select hqpm-select--inline"
              value={selected}
              disabled={checking}
              aria-label={copy.addRegistry}
              onChange={(event) => {
                setRegistryChoice(event.target.value)
                setRegistryError(null)
              }}
            >
              <option value="">
                {registries?.defaultUrl
                  ? `${copy.addRegistryDefault} · ${registryName(registries.defaultUrl, copy)}`
                  : copy.addRegistryDefault}
              </option>
              {offered
                .filter((url) => url !== registries?.defaultUrl)
                .map((url) => <option key={url} value={url}>{registryName(url, copy)}</option>)}
              <option value="custom">{copy.addRegistryCustom}</option>
            </select>
          </label>
        </div>

        {registryChoice === 'custom'
          ? (
            <div className="hqpm-add__custom">
              <input
                type="text"
                className="hqpm-input"
                value={customRegistry}
                placeholder={copy.addRegistryCustomPlaceholder}
                disabled={checking}
                aria-label={copy.addRegistryCustom}
                aria-invalid={registryError !== null}
                onChange={(event) => {
                  setCustomRegistry(event.target.value)
                  if (registryError !== null) setRegistryError(null)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !checking && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    submit()
                  }
                }}
              />
              {registryError === null
                ? <p className="hqpm-add__hint">{copy.addRegistryCustomHint}</p>
                : <p className="hqpm-add__error" role="alert">{registryError}</p>}
            </div>
          )
          : null}

        {guideOpen
          ? (
            <div className="hqpm-add__guide">
              <div className="hqpm-add__guide-main">
                <span className="hqpm-add__guide-title">{copy.addGuideTitle}</span>
                <span className="hqpm-add__hint">{copy.addGuideHint}</span>
                <span className="hqpm-add__guide-example">
                  <span>{copy.addGuideExampleLabel}</span>
                  <code>{EXAMPLE_SPEC}</code>
                </span>
              </div>
              <button
                type="button"
                className="hqpm-btn hqpm-btn--outline hqpm-btn--xs"
                aria-label={formatCopy(copy.addGuideFillAria, { example: EXAMPLE_SPEC })}
                disabled={checking}
                onClick={() => {
                  setSpec(EXAMPLE_SPEC)
                  setInputError(null)
                }}
              >
                {copy.addGuideFill}
              </button>
            </div>
          )
          : null}

        <div className="hqpm-add__safety" role="note">
          <InfoIcon size={14} className="hqpm-add__safety-icon" />
          <span>
            <span>{copy.addSafety}</span>
            <span>{copy.addUpgradeNotice}</span>
          </span>
        </div>
      </div>
    )
    footer = (
      <>
        <button
          type="button"
          className="hqpm-btn hqpm-btn--ghost hqpm-btn--sm"
          disabled={checking}
          onClick={close}
        >
          {copy.addCancel}
        </button>
        <button
          type="button"
          className="hqpm-btn hqpm-btn--primary hqpm-btn--sm"
          disabled={checking || specText === ''}
          aria-busy={checking}
          onClick={submit}
        >
          {checking ? <span className="hqpm-spinner" aria-hidden="true" /> : null}
          {checking ? copy.addChecking : copy.addRun}
        </button>
      </>
    )
  } else {
    const version = result?.version ?? inspection?.version ?? null
    if (phase === 'installing') {
      body = (
        <div className="hqpm-add">
          <SubjectCard spec={specText} inspection={inspection} version={version} copy={copy} />
        </div>
      )
      footer = (
        <button type="button" className="hqpm-btn hqpm-btn--primary hqpm-btn--sm" disabled aria-busy="true">
          <span className="hqpm-spinner" aria-hidden="true" />
          {copy.addInstalling}
        </button>
      )
    } else if (phase === 'done') {
      const note = result?.application === 'restart-required'
        ? copy.addDoneRestart
        : result?.application === 'overridden' ? copy.addDoneOverridden : null
      body = (
        <div className="hqpm-add">
          <p className="hqpm-add__outcome hqpm-add__outcome--done" role="status">
            <CheckCircleIcon size={24} />
            <span>{copy.addInstalledTitle}</span>
          </p>
          <SubjectCard spec={specText} inspection={inspection} version={version} copy={copy} />
          {note === null ? null : <p className="hqpm-add__note">{note}</p>}
          {enableError === null ? null : <p className="hqpm-add__error" role="alert">{enableError}</p>}
        </div>
      )
      footer = (
        <>
          <button
            type="button"
            className={canEnable ? 'hqpm-btn hqpm-btn--ghost hqpm-btn--sm' : 'hqpm-btn hqpm-btn--primary hqpm-btn--sm'}
            disabled={enabling}
            onClick={close}
          >
            {copy.addDone}
          </button>
          {canEnable
            ? (
              <button
                type="button"
                className="hqpm-btn hqpm-btn--primary hqpm-btn--sm"
                disabled={enabling}
                aria-busy={enabling}
                onClick={() => { void enableNow() }}
              >
                {enabling ? <span className="hqpm-spinner" aria-hidden="true" /> : null}
                {copy.addEnableNow}
              </button>
            )
            : null}
        </>
      )
    } else {
      const pending = result?.pendingBuilds ?? []
      const output = result?.output
      body = (
        <div className="hqpm-add">
          <p className="hqpm-add__outcome hqpm-add__outcome--failed" role="alert">
            <AlertCircleIcon size={22} />
            <span>{failure ?? copy.addErrorGeneric}</span>
          </p>
          <SubjectCard spec={specText} inspection={inspection} version={version} copy={copy} />
          {pending.length > 0
            ? (
              <div className="hqpm-add__approval" role="group" aria-label={copy.addApprovalTitle}>
                <p className="hqpm-add__approval-title">{copy.addApprovalTitle}</p>
                <p className="hqpm-add__note">{formatCopy(copy.addApprovalText, { names: pending.join(', ') })}</p>
                <ul className="hqpm-add__approval-list">
                  {pending.map((name) => <li key={name}><code>{name}</code></li>)}
                </ul>
                <p className="hqpm-add__note">{copy.addApprovalConsequence}</p>
                <p className="hqpm-add__note hqpm-add__note--warning">{copy.addApprovalCaution}</p>
              </div>
            )
            : null}
          {output === undefined || output === ''
            ? null
            : (
              <details
                className="hqpm-details"
                open={detailsOpen}
                onToggle={(event) => { setDetailsOpen(event.currentTarget.open) }}
              >
                <summary>{detailsOpen ? copy.addDetailsHide : copy.addDetailsShow}</summary>
                <pre className="hqpm-add__output">{output}</pre>
              </details>
            )}
        </div>
      )
      footer = (
        <>
          <button
            type="button"
            className="hqpm-btn hqpm-btn--ghost hqpm-btn--sm"
            disabled={busy}
            aria-label={copy.addEditAria}
            onClick={editAgain}
          >
            {copy.addEdit}
          </button>
          <button
            type="button"
            className="hqpm-btn hqpm-btn--primary hqpm-btn--sm"
            disabled={busy || specText === ''}
            aria-busy={busy}
            onClick={retry}
          >
            {busy ? <span className="hqpm-spinner" aria-hidden="true" /> : null}
            {approvalPending ? copy.addApproveAndRetry : copy.addRetry}
          </button>
        </>
      )
    }
  }

  return (
    <div
      className="hqpm-scrim"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close()
      }}
    >
      <div
        className="hqpm-dialog hqpm-add-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="hqpm-add-title"
        aria-busy={busy}
      >
        <div className="hqpm-dialog__header">
          <h2 id="hqpm-add-title" className="hqpm-dialog__title">{heading}</h2>
          <button
            type="button"
            className="hqpm-icon-btn"
            aria-label={copy.close}
            disabled={busy}
            onClick={close}
          >
            <XIcon size={14} />
          </button>
        </div>
        <div className="hqpm-dialog__body">{body}</div>
        <div className="hqpm-dialog__footer">{footer}</div>
      </div>
    </div>
  )
}
