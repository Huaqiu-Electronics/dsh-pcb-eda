import { useState, type ReactNode } from 'react'
import { AddPartForm, EditPartDialog, SearchPartDialog } from './BomDialogs'
import { basket, bestOffer, type Candidate, type MatchTable } from './procurement'
import { boardReferences, demandFor, descriptionOf, manufacturerOf, modelOf, originalMpn, referencesLabel, rowKey, type BomLine } from './bom-rows'

const groups = [
  ['selected', '已选型'],
  ['pending', '待匹配'],
  ['dnp', '不装配'],
] as const
const filters = [['all', '全部器件'], ...groups] as const
const columns = ['位号', '需求物料', '匹配物料', '用量', '库存 / 单价', '选型结果']
const number = new Intl.NumberFormat('zh-CN')
const money = new Intl.NumberFormat('zh-CN', {
  style: 'currency', currency: 'CNY', minimumFractionDigits: 2, maximumFractionDigits: 6,
})

interface Props {
  rows: readonly BomLine[]
  matches: MatchTable
  reference: string
  quantity: number
  busy: boolean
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

export function BomGrid({ rows, matches, reference, quantity, busy, editable, summary, select, choose, nominate, edit, add }: Props) {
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
      <div className="ew-bom-filters" role="group" aria-label="BOM 器件分类">
        {filters.map(([id, label]) => <button type="button" key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>
          {label} <span>{counts[id]}</span>
        </button>)}
      </div>
      <div className="ew-bom-search">
        <input type="search" value={query} aria-label="筛选 BOM" placeholder="位号、型号、封装、描述、料号" onChange={e => setQuery(e.target.value)} />
        <button type="button" disabled={!add} aria-expanded={adding} onClick={() => setAdding(open => !open)}>新增器件</button>
      </div>
    </div>
    {adding && <AddPartForm rows={rows} add={add && (row => {
      add(row)
      setAdding(false)
      setFilter('all')
      setQuery('')
    })} cancel={() => setAdding(false)} />}
    <div className="ew-bom-scroll" tabIndex={0} aria-label="物料清单，可横向滚动">
      <table className="ew-bom-table" aria-label="BOM 明细">
        <colgroup><col className="ew-bom-refs" /><col className="ew-bom-material" /><col className="ew-bom-match" />
          <col className="ew-bom-usage" /><col className="ew-bom-offer" /><col className="ew-bom-result" /></colgroup>
        <thead><tr>{columns.map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
        {groups.map(([group, label]) => {
          const section = visible.filter(entry => entry.group === group)
          if (!section.length) return null
          return <tbody key={group}>
            {filter === 'all' && <tr className="ew-bom-section"><th scope="rowgroup" colSpan={columns.length}>{label}</th></tr>}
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
              const status = row.dnp ? '不装配' : match?.error ? '查询失败' : chosen ? (price ? '已匹配' : '未报价')
                : candidate ? '待确认' : match ? '无匹配' : busy ? '匹配中' : '待查询'
              const selected = !row.manual && boardReferences(row).some(ref => ref.toUpperCase() === reference.toUpperCase())
              const model = modelOf(row)
              const mpn = originalMpn(row)

              return <tr key={key} data-selected={selected} data-bom-row>
                <td>
                  <div className="ew-bom-cell-head">
                    {row.manual ? <strong className="ew-bom-clip" title={refs}>{refs}</strong> :
                      <button type="button" className="ew-bom-ref ew-bom-clip" title={refs}
                        onClick={() => select(boardReferences(row)[0] ?? '')}>{refs}</button>}
                    <button type="button" className="ew-bom-inline" disabled={!editable} title="编辑位号"
                      aria-label={'编辑位号 ' + refs} onClick={() => setDialog({row,kind:'references'})}>✎</button>
                  </div>
                  {row.manual && <small>手动新增</small>}
                </td>
                <td>
                  <div className="ew-bom-cell-head">
                    <Details fields={[[ '型号', model ]]} />
                    <button type="button" className="ew-bom-inline" disabled={!editable} title="编辑需求物料"
                      aria-label={'编辑需求物料 ' + refs} onClick={() => setDialog({row,kind:'material'})}>✎</button>
                  </div>
                  <Details fields={[
                    ...(mpn && mpn !== model ? [['原厂型号', mpn]] as const : []),
                    ['制造商', manufacturerOf(row)], ['封装', row.footprint], ['描述', descriptionOf(row)],
                  ]} />
                </td>
                <td>
                  <div className="ew-bom-cell-head">
                    {candidate ? <Details fields={[[ '型号', candidate.mpn ]]} /> : <span className="ew-bom-empty">—</span>}
                    {!row.dnp && <button type="button" className="ew-bom-inline" disabled={!editable}
                      aria-label={'搜索匹配物料 ' + refs} onClick={() => setDialog({row,kind:'search'})}>搜索</button>}
                  </div>
                  {candidate && <Details fields={[
                    ['华秋料号', candidate.huaqiuPn], ['制造商', candidate.manufacturer], ['封装', candidate.package],
                    ['描述', candidate.description],
                  ]} />}
                </td>
                <td><Details fields={[
                  ['每套', number.format(row.quantity)], ['套数', number.format(quantity)], ['总量', <strong>{number.format(demand)}</strong>],
                ]} /></td>
                <td>{price ? <Details fields={[
                  ['库存', price.offer.stock === undefined ? undefined : number.format(price.offer.stock)],
                  ['起订量', number.format(price.offer.moq || 1)], ['单价', money.format(price.unit)],
                ]} /> : <span className="ew-bom-empty">—</span>}</td>
                <td>
                  <span className="ew-bom-status" title={match?.error || (chosen && !price ? '库存不足或缺少人民币阶梯价' : undefined)}
                    data-state={status}>{status}</span>
                  {status === '待确认' && candidate && <button type="button" className="ew-bom-inline ew-bom-confirm"
                    aria-label={'确认采购型号 ' + refs} disabled={!editable} onClick={() => choose(key,candidate)}>确认</button>}
                  {chosen && price && <Details fields={[
                    ['合购数量', number.format(price.count)], ['合购金额', money.format(price.cost)],
                  ]} />}
                </td>
              </tr>
            })}
          </tbody>
        })}
      </table>
      {rows.length > 0 && !visible.length && <p role="status">没有符合当前筛选条件的器件。</p>}
    </div>
    {dialog?.kind === 'search' && <SearchPartDialog row={dialog.row} candidates={matches[rowKey(dialog.row)]?.candidates ?? []}
      close={close} pick={(part,results) => {nominate(rowKey(dialog.row),part,results); close()}} />}
    {dialog && dialog.kind !== 'search' && <EditPartDialog kind={dialog.kind} row={dialog.row} rows={rows}
      close={close} apply={next => {edit(dialog.row,next); close()}} />}
  </div>
}
