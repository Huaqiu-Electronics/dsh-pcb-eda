import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { t, translateMessage } from './i18n'
import {
  descriptionFields, descriptionOf, manufacturerFields, manufacturerOf, modelOf, mpnFields,
  originalMpn, referencesLabel, type BomLine,
} from './bom-rows'
import { candidatesOf, identity, manufacturingRequest, searchTerm, type Candidate } from './procurement'

function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const dialog = ref.current!
    if (typeof dialog.showModal === 'function') dialog.showModal()
    else dialog.setAttribute('open', '')
    dialog.querySelector<HTMLInputElement>('[data-bom-autofocus]')?.focus()
    return () => {
      if (typeof dialog.close === 'function') dialog.close()
    }
  }, [])

  return <dialog ref={ref} className="ew-bom-dialog" aria-labelledby={id} onCancel={event => {
    event.preventDefault()
    close()
  }}>
    <div className="ew-bom-dialog-title">
      <h3 id={id}>{title}</h3>
      <button type="button" aria-label={t('bom.close')} onClick={close}>×</button>
    </div>
    {children}
  </dialog>
}

const valueOf = (form: FormData, key: string) => String(form.get(key) ?? '').trim()

function readMaterial(form: FormData, row?: BomLine) {
  const value = valueOf(form, 'value')
  const fields = { ...row?.fields }
  for (const [names, name, current] of [
    [mpnFields, 'mpn', row && originalMpn(row)],
    [manufacturerFields, 'manufacturer', row && manufacturerOf(row)],
    [descriptionFields, 'description', row && descriptionOf(row)],
  ] as const) {
    const edited = valueOf(form, name)
    if (edited === (current ?? '')) continue
    for (const key of names) delete fields[key]
    if (edited) fields[names[0]!] = edited
  }
  if (row && (originalMpn({fields}) !== originalMpn(row) || (!originalMpn(row) && value !== row.value))) {
    delete fields['Huaqiu PN']
    delete fields['HQPN']
    delete fields['华秋料号']
  }
  return { value, footprint: valueOf(form, 'footprint'), fields }
}

function MaterialFields({ row }: { row?: BomLine }) {
  return <>
    <label>{t('bom.model')} <input name="value" defaultValue={row?.value} maxLength={200} autoFocus data-bom-autofocus /></label>
    <label>{t('bom.mpn')} <input name="mpn" defaultValue={row && originalMpn(row)} maxLength={200} /></label>
    <label>{t('bom.manufacturer')} <input name="manufacturer" defaultValue={row && manufacturerOf(row)} maxLength={200} /></label>
    <label>{t('bom.footprint')} <input name="footprint" defaultValue={row?.footprint} maxLength={512} /></label>
    <label className="ew-bom-description">{t('bom.description')} <textarea name="description" defaultValue={row && descriptionOf(row)} rows={2} maxLength={2000} /></label>
  </>
}

function usedReferences(rows: readonly BomLine[]) {
  return new Set(rows.flatMap(row => row.references.map(ref => ref.toUpperCase())))
}

const validRef = (ref: string) => /^[A-Z0-9][A-Z0-9._-]{0,39}$/.test(ref)

export function AddPartForm({ rows, add, cancel }: {
  rows: readonly BomLine[]
  add?: (row: BomLine) => void
  cancel: () => void
}) {
  const [error, setError] = useState('')

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!add) return
    const form = new FormData(event.currentTarget)
    const material = readMaterial(form)
    const quantity = Number(form.get('quantity'))
    if (!modelOf(material) || !Number.isInteger(quantity) || quantity < 1 || quantity > 100000) {
      setError(t('bom.enterAModelOrMpn2'))
      return
    }

    const used = usedReferences(rows)
    let reference = valueOf(form, 'reference').toUpperCase()
    if (!reference) {
      let index = 1
      while (used.has('BOM-' + index)) index++
      reference = 'BOM-' + index
    }
    if (!validRef(reference) || used.has(reference)) {
      setError(t('bom.enterOneUnusedReferenceFor'))
      return
    }
    add({ ...material, manual: true, references: [reference], quantity, dnp: false })
  }

  return <form className="ew-bom-add" onSubmit={submit} aria-label={t('bom.addPart')}>
    <MaterialFields />
    <label>{t('bom.qtyPerAssembly')} <input name="quantity" type="number" min={1} max={100000} defaultValue={1} required /></label>
    <label>{t('bom.ref')} <input name="reference" maxLength={40} placeholder={t('bom.leaveBlankToNumberAutomatically')} /></label>
    {error && <span role="alert">{error}</span>}
    <div className="ew-bom-add-actions">
      <button type="button" onClick={cancel}>{t('bom.cancel')}</button>
      <button type="submit" disabled={!add}>{t('bom.addToBom')}</button>
    </div>
  </form>
}

export function EditPartDialog({ kind, rows, row, close, apply }: {
  kind: 'references' | 'material'
  rows: readonly BomLine[]
  row: BomLine
  close: () => void
  apply: (next: BomLine) => void
}) {
  const [error, setError] = useState('')
  const editingRefs = kind === 'references'

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    if (!editingRefs) {
      const next = { ...row, ...readMaterial(form, row) }
      if (!modelOf(next)) {
        setError(t('bom.enterAModelOrMpn'))
        return
      }
      apply(next)
      return
    }

    const refs = valueOf(form, 'reference').toUpperCase().split(/[,，;；\s]+/).filter(Boolean)
    const used = usedReferences(rows.filter(line => line !== row))
    if (!refs.length || (row.manual && refs.length !== 1) || new Set(refs).size !== refs.length ||
      refs.some(ref => !validRef(ref) || used.has(ref))) {
      setError(t(row.manual ? 'common.enterOneUnusedReference' : 'common.enterValidUniqueReferencesSeparated'))
      return
    }
    apply({ ...row, references: refs, quantity: row.manual ? row.quantity : refs.length })
  }

  return <Dialog title={editingRefs ? t('bom.editReferences') : t('bom.editRequiredMaterial')} close={close}>
    <form className="ew-bom-edit" onSubmit={submit}>
      {editingRefs ? <label>{t('bom.ref')}
        <input name="reference" defaultValue={referencesLabel(row)} required data-bom-autofocus />
      </label> : <MaterialFields row={row} />}
      {error && <span role="alert">{error}</span>}
      <div className="ew-bom-add-actions">
        <button type="button" onClick={close}>{t('bom.cancel')}</button>
        <button type="submit">{t('bom.apply')}</button>
      </div>
    </form>
  </Dialog>
}

export function SearchPartDialog({ row, candidates, close, pick }: {
  row: BomLine
  candidates: Candidate[]
  close: () => void
  pick: (part: Candidate, results: Candidate[]) => void
}) {
  const [query, setQuery] = useState(() => searchTerm(row))
  const [results, setResults] = useState(candidates)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const request = useRef<AbortController>()
  useEffect(() => () => request.current?.abort(), [])

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const term = query.trim()
    if (!term) return
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setMessage('')
    try {
      const reply = await manufacturingRequest<{ candidates: unknown[] }>('parts', { query: term }, controller.signal)
      if (!controller.signal.aborted) {
        const found = candidatesOf(reply)
        setResults(found)
        setMessage(found.length ? '' : t('bom.noMatchingPartWasFound'))
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setResults([])
        setMessage(error instanceof Error ? translateMessage(error.message) : String(error))
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return <Dialog title={t('bom.searchMatchingPart2') + referencesLabel(row)} close={close}>
    <form className="ew-bom-part-search" onSubmit={search}>
      <input type="search" aria-label={t('bom.searchByModelOrHuaqiu')} placeholder={t('bom.enterAModelOrHuaqiu')}
        maxLength={200} value={query} onChange={event => setQuery(event.target.value)} data-bom-autofocus />
      <button type="submit" disabled={!query.trim() || busy}>{t('bom.search')}</button>
    </form>
    {busy ? <p role="status">{t('bom.searching')}</p> : message && <p role="status">{message}</p>}
    {!!results.length && <ul className="ew-bom-search-results">
      {results.map((part, index) => <li key={identity(part) + ':' + index}>
        <div className="ew-bom-result-text">
          <strong title={part.mpn}>{part.mpn}</strong>
          <small title={[part.manufacturer, part.package, part.huaqiuPn].filter(Boolean).join(' · ')}>
            {[part.manufacturer, part.package, part.huaqiuPn].filter(Boolean).join(' · ')}
          </small>
          {part.description && <small title={part.description}>{part.description}</small>}
        </div>
        <button type="button" disabled={busy} aria-label={t('bom.setAsCandidate') + part.mpn} onClick={() => pick(part, results)}>{t('bom.setAsCandidate').trim()}</button>
      </li>)}
    </ul>}
  </Dialog>
}
