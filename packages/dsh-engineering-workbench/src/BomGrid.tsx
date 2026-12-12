import { useState, type ReactNode } from 'react'
import { ProcurementStatus, rowState, searchedMatch, statusLabel, type BomRowState } from './bom-contract'
import { intlLocale, t, translateMessage } from './i18n'
import { useLocale } from './use-locale'
import { AddPartForm, EditPartDialog, SearchPartDialog } from './BomDialogs'
import { basket, bestOffer, type Candidate, type MatchTable } from './procurement'
import { boardReferences, demandFor, descriptionOf, manufacturerOf, modelOf, originalMpn, referencesLabel, rowKey, type BomLine } from './bom-rows'

const groups = [
  ['selected', 'common.selected'],
  ['pending', 'common.unmatched'],
  ['dnp', 'bom.notAssembled'],
] as const
const filters = [['all', 'common.allParts'], ...groups] as const
const columns = [
  'bom.ref',
  'common.requiredMaterial',
  'common.matchedPart',
  'common.qty',
  'common.stockUnitPrice',
  'common.selectionResult',
] as const

interface Props {
  rows: readonly BomLine[]
  matches: MatchTable
  reference: string
  quantity: number
  /** Key of the row a price sweep is matching right now, if any. */
  matching?: string
  editable: boolean
  summary: ReturnType<typeof basket>
  select: (ref: string) => void
  choose: (key: string, part: Candidate) => void
  nominate: (key: string, part: Candidate, results: Candidate[]) => void
  edit: (row: BomLine, next: BomLine) => void
  add?: (row: BomLine) => void
}

function Details({ fields }: { fields: readonly (readonly [string, ReactNode])[] }) {
  return <dl className="ew-bom-details">
    {fields.map(([label, value]) => <div key={label}>
      <dt>{label}</dt>
      <dd title={typeof value === 'string' ? value : undefined}>
        {value === undefined || value === '' ? <span className="ew-bom-empty">—</span> : value}
      </dd>
    </div>)}
  </dl>
}

export function BomGrid({ rows, matches, reference, quantity, matching, editable, summary, select, choose, nominate, edit, add }: Props) {
  useLocale()
  const number = new Intl.NumberFormat(intlLocale())
  const money = new Intl.NumberFormat(intlLocale(), {
    style: 'currency', currency: 'CNY', minimumFractionDigits: 2, maximumFractionDigits: 6,
  })
  const [filter, setFilter] = useState<(typeof filters)[number][0]>('all')
  const [query, setQuery] = useState('')
  const [adding, setAdding] = useState(false)
  const [dialog, setDialog] = useState<{row: BomLine; kind: 'references' | 'material' | 'search'}>()
  const close = () => setDialog(undefined)
  const term = query.trim().toLowerCase()
  const entries = rows.map(row => {
    const match = matches[rowKey(row)]
    const group: (typeof groups)[number][0] = row.dnp ? 'dnp' : match?.selected ? 'selected' : 'pending'
    return { row, match, group }
  })
  const counts = { all: rows.length, selected: 0, pending: 0, dnp: 0 }
  for (const { group } of entries) counts[group]++
  const visible = entries.filter(({ row, match, group }) =>
    (filter === 'all' || group === filter) && (!term || [
      modelOf(row), referencesLabel(row), row.footprint, originalMpn(row), manufacturerOf(row), descriptionOf(row),
      ...(match?.candidates.flatMap(part => [
        part.mpn, part.huaqiuPn, part.manufacturer, part.package, part.description, ...part.offers.map(offer => offer.sku),
      ]) ?? []),
    ].some(value => value?.toLowerCase().includes(term))),
  )

  return <div className="ew-bom-grid">
    <div className="ew-bom-bar">
      <div className="ew-bom-filters" role="group" aria-label={t('bom.bomPartGroups')}>
        {filters.map(([id, label]) => <button type="button" key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>
          {t(label)} <span>{counts[id]}</span>
        </button>)}
      </div>
      <div className="ew-bom-search">
        <input type="search" value={query} aria-label={t('bom.filterBom')} placeholder={t('bom.refModelFootprintDescriptionPart')} onChange={e => setQuery(e.target.value)} />
        <button type="button" disabled={!add} aria-expanded={adding} onClick={() => setAdding(open => !open)}>{t('bom.addPart')}</button>
      </div>
    </div>
    {adding && <AddPartForm rows={rows} add={add && (row => {
      add(row)
      setAdding(false)
      setFilter('all')
      setQuery('')
    })} cancel={() => setAdding(false)} />}
    <div className="ew-bom-scroll" tabIndex={0} aria-label={t('bom.billOfMaterialsHorizontallyScrollable')}>
      <table className="ew-bom-table" aria-label={t('bom.bomDetails')}>
        <colgroup><col className="ew-bom-refs" /><col className="ew-bom-material" /><col className="ew-bom-match" />
          <col className="ew-bom-usage" /><col className="ew-bom-offer" /><col className="ew-bom-result" /></colgroup>
        <thead><tr>{columns.map(column => <th key={column} scope="col">{t(column)}</th>)}</tr></thead>
        {groups.map(([group, label]) => {
          const section = visible.filter(entry => entry.group === group)
          if (!section.length) return null
          return <tbody key={group}>
            {filter === 'all' && <tr className="ew-bom-section"><th scope="rowgroup" colSpan={columns.length}>{t(label)}</th></tr>}
            {section.map(({ row, match }) => {
              const key = rowKey(row)
              const refs = referencesLabel(row)
              const chosen = row.dnp ? undefined : match?.selected
              const demand = demandFor(row, quantity)
              const options = row.dnp ? [] : (match?.candidates ?? []).map(part => ({ part, price: bestOffer(part, demand) }))
              const preview = chosen ? undefined : options.find(option => option.part === match?.pending)
                ?? options.find(option => option.price) ?? options[0]
              const candidate = chosen ?? preview?.part
              const price = summary.priceFor(chosen) ?? preview?.price
              const state: BomRowState = rowState({
                dnp: row.dnp, error: match?.error, selected: !!chosen, needsConfirmation: match?.needsConfirmation,
                quoted: !!(chosen && summary.priceFor(chosen)), hasCandidate: !!candidate, searched: searchedMatch(match),
                busy: matching === key,
              })
              const status = statusLabel(state)
              const selected = !row.manual && boardReferences(row).some(ref => ref.toUpperCase() === reference.toUpperCase())
              const model = modelOf(row)
              const mpn = originalMpn(row)

              return <tr key={key} data-selected={selected} data-matching={matching === key || undefined} data-bom-row>
                <td>
                  <div className="ew-bom-cell-head">
                    {row.manual ? <strong className="ew-bom-clip" title={refs}>{refs}</strong> :
                      <button type="button" className="ew-bom-ref ew-bom-clip" title={refs}
                        onClick={() => select(boardReferences(row)[0] ?? '')}>{refs}</button>}
                    <button type="button" className="ew-bom-inline" disabled={!editable} title={t('bom.editReferences')}
                      aria-label={t('bom.editReferences2') + refs} onClick={() => setDialog({row,kind:'references'})}>✎</button>
                  </div>
                  {row.manual && <small>{t('bom.addedManually')}</small>}
                </td>
                <td>
                  <div className="ew-bom-cell-head">
                    <Details fields={[[ t('bom.model'), model ]]} />
                    <button type="button" className="ew-bom-inline" disabled={!editable} title={t('bom.editRequiredMaterial')}
                      aria-label={t('bom.editRequiredMaterial2') + refs} onClick={() => setDialog({row,kind:'material'})}>✎</button>
                  </div>
                  <Details fields={[
                    ...(mpn && mpn !== model ? [[t('bom.mpn'), mpn]] as const : []),
                    [t('bom.manufacturer'), manufacturerOf(row)], [t('bom.footprint'), row.footprint], [t('bom.description'), descriptionOf(row)],
                  ]} />
                </td>
                <td>
                  <div className="ew-bom-cell-head">
                    {candidate ? <Details fields={[[ t('bom.model'), candidate.mpn ]]} /> : <span className="ew-bom-empty">—</span>}
                    {!row.dnp && <button type="button" className="ew-bom-inline" disabled={!editable}
                      aria-label={t('bom.searchMatchingPart') + refs} onClick={() => setDialog({row,kind:'search'})}>{t('bom.search')}</button>}
                  </div>
                  {candidate && <Details fields={[
                    [t('bom.huaqiuPn'), candidate.huaqiuPn], [t('bom.manufacturer'), candidate.manufacturer], [t('bom.footprint'), candidate.package],
                    [t('bom.description'), candidate.description],
                  ]} />}
                </td>
                <td><Details fields={[
                  [t('bom.perAssembly'), number.format(row.quantity)], [t('bom.assemblies'), number.format(quantity)], [t('bom.total'), <strong>{number.format(demand)}</strong>],
                ]} /></td>
                <td>{price ? <Details fields={[
                  [t('bom.stock'), price.offer.stock === undefined ? undefined : number.format(price.offer.stock)],
                  [t('bom.moq'), number.format(price.offer.moq || 1)], [t('bom.unitPrice'), money.format(price.unit)],
                ]} /> : <span className="ew-bom-empty">—</span>}</td>
                <td>
                  <span className="ew-bom-status" title={match?.error ? translateMessage(match.error) : (chosen && !price ? t('bom.insufficientStockOrNoCny') : undefined)}
                    data-state={state}>{status}</span>
                  {state === ProcurementStatus.PendingConfirmation && candidate && <button type="button" className="ew-bom-inline ew-bom-confirm"
                    aria-label={t('bom.confirmPurchasePart') + refs} disabled={!editable} onClick={() => choose(key,candidate)}>{t('bom.confirm')}</button>}
                  {chosen && price && <Details fields={[
                    [t('bom.consolidatedQty'), number.format(price.count)], [t('bom.consolidatedAmount'), money.format(price.cost)],
                  ]} />}
                </td>
              </tr>
            })}
          </tbody>
        })}
      </table>
      {rows.length > 0 && !visible.length && <p role="status">{t('bom.noPartsMatchTheCurrent')}</p>}
    </div>
    {dialog?.kind === 'search' && <SearchPartDialog row={dialog.row} candidates={matches[rowKey(dialog.row)]?.candidates ?? []}
      close={close} pick={(part,results) => {nominate(rowKey(dialog.row),part,results); close()}} />}
    {dialog && dialog.kind !== 'search' && <EditPartDialog kind={dialog.kind} row={dialog.row} rows={rows}
      close={close} apply={next => {edit(dialog.row,next); close()}} />}
  </div>
}
