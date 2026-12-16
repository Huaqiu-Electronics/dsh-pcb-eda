/**
 * The HQDFM application row in the Hardware Engineering settings section.
 *
 * HQDFM is not a toolchain component: nothing validates its path, nothing runs
 * `--version` or `--help`, and it never enters the KiCad / SolidCraft status
 * machine. The row only stores one executable path in the `hardware-artifacts`
 * config (`hqdfmExecutable`), which the DFM workbench destination reads when it
 * launches the embedded application. Shown only where the host can embed native
 * windows (`host.capabilities.nativeEmbedding`).
 */
import { createElement, useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import type { ConfigFormLike, HardwareInstallationConfig } from './model.js'
import { COPY } from './copy.js'
import { buttonStyle, C, cardStyle, disabled, INPUT, MONO, MONO_TEXT, MUTED, pillStyle } from './theme.js'

/** Reads `hqdfmExecutable` from the shared host-backed config form and follows updates. */
function useHqdfmValue(form: ConfigFormLike<HardwareInstallationConfig> | undefined): string {
  const [value, setValue] = useState<string>(() => form?.getSnapshot().value?.hqdfmExecutable ?? '')
  useEffect(() => {
    if (form === undefined) {
      setValue('')
      return
    }
    const read = (): void => { setValue(form.getSnapshot().value?.hqdfmExecutable ?? '') }
    read()
    return form.subscribe(read)
  }, [form])
  return value
}

/** The path of a picked `<input type="file">` File, when the shell exposes host paths. */
function hostPathOf(file: File): string {
  const bridge = (globalThis as { __DSH_HOST_PATHS__?: { pathFor?: (picked: File) => string } }).__DSH_HOST_PATHS__
  try {
    return bridge?.pathFor?.(file) ?? ''
  } catch {
    return ''
  }
}

export function HqdfmCard(props: {
  readonly form: ConfigFormLike<HardwareInstallationConfig> | undefined
}): ReactNode {
  const { form } = props
  const stored = useHqdfmValue(form)
  const [draft, setDraft] = useState<string | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const [savedAt, setSavedAt] = useState<number | undefined>(undefined)
  const fileInput = useRef<HTMLInputElement | null>(null)

  // A fading "saved" confirmation, same behaviour as the toolchain cards.
  useEffect(() => {
    if (savedAt === undefined) return
    const timer = setTimeout(() => { setSavedAt(undefined) }, 2400)
    return () => { clearTimeout(timer) }
  }, [savedAt])

  const shown = draft ?? stored
  const configured = stored.trim() !== ''
  const dirty = shown.trim() !== stored.trim()

  const persist = async (path: string): Promise<void> => {
    if (form === undefined) {
      setError(COPY.settings.hostSettingsUnavailable)
      return
    }
    setBusy(true)
    try {
      const accepted = await form.set('hqdfmExecutable', path.trim())
      if (!accepted) {
        setError(COPY.settings.hostRejected('HQDFM'))
        return
      }
      setError(undefined)
      setDraft(undefined)
      setSavedAt(Date.now())
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }

  const onPicked = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (file === undefined) return
    const path = hostPathOf(file)
    if (path === '') {
      setError(COPY.settings.hostSettingsUnavailable)
      return
    }
    setError(undefined)
    setDraft(path)
  }

  const pill = configured
    ? { text: COPY.settings.hqdfmConfigured, tone: 'ok' as const }
    : { text: COPY.settings.hqdfmNotConfigured, tone: 'muted' as const }

  return createElement(
    'div',
    { style: cardStyle(), 'data-hardware-hqdfm': true },
    // Header: badge + name, status pill on the right.
    createElement(
      'div',
      { style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8, minWidth: 0 } },
      createElement(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 } },
        createElement('span', {
          style: {
            width: 24, height: 24, borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center',
            flex: '0 0 auto', background: '#0F766E', color: '#fff', fontWeight: 700, fontSize: 11, fontFamily: MONO,
          },
        }, 'Hq'),
        createElement('span', { style: { fontSize: 13, fontWeight: 600, color: C.text } }, COPY.settings.hqdfmTitle),
      ),
      createElement('span', { style: pillStyle(pill.tone), 'data-hardware-hqdfm-pill': true }, pill.text),
    ),
    createElement('p', { style: { ...MUTED, lineHeight: 1.6 } }, COPY.settings.hqdfmBlurb),
    // Path row: text field + native file selector. Picking edits the draft only;
    // Save persists it, exactly like the KiCad / SolidCraft rows — minus validation.
    createElement(
      'div',
      { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0 } },
      createElement('input', {
        type: 'text',
        value: shown,
        placeholder: COPY.settings.hqdfmPlaceholder,
        spellCheck: false,
        'aria-label': COPY.settings.pathField('HQDFM'),
        'data-hardware-hqdfm-input': true,
        style: { ...INPUT, ...MONO_TEXT, flex: '1 1 200px', minWidth: 0, fontSize: 11.5 },
        onChange: (event: ChangeEvent<HTMLInputElement>) => {
          setDraft(event.currentTarget.value)
          setError(undefined)
        },
      }),
      createElement('input', {
        ref: fileInput,
        type: 'file',
        accept: '.exe',
        style: { display: 'none' },
        'aria-hidden': true,
        tabIndex: -1,
        onChange: onPicked,
      }),
      createElement('button', {
        type: 'button',
        style: buttonStyle('secondary', disabled(busy)),
        disabled: busy,
        'data-hardware-hqdfm-browse': true,
        onClick: () => { fileInput.current?.click() },
      }, COPY.settings.hqdfmBrowse),
      createElement('button', {
        type: 'button',
        style: buttonStyle('primary', disabled(busy || !dirty)),
        disabled: busy || !dirty,
        'data-hardware-hqdfm-save': true,
        onClick: () => { void persist(shown) },
      }, COPY.settings.hqdfmSave),
    ),
    ...(savedAt === undefined
      ? []
      : [createElement('span', { key: 'saved', role: 'status', 'data-hardware-hqdfm-saved': true, style: { ...MONO_TEXT, fontSize: 11, color: C.ok } }, COPY.settings.hqdfmSaved)]),
    ...(error === undefined
      ? []
      : [createElement('p', { key: 'error', role: 'status', style: { ...MUTED, color: C.accent } }, error)]),
  )
}

/** Memoised form lookup: `configForms.get` returns one shared form per entry. */
export function useHqdfmForm(configForm: (() => ConfigFormLike<HardwareInstallationConfig> | undefined) | undefined): ConfigFormLike<HardwareInstallationConfig> | undefined {
  return useMemo(() => configForm?.(), [configForm])
}