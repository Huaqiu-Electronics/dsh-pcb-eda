// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { BomGrid } from '../src/BomGrid'
import { EngineeringTabTitle } from '../src/client'
import { ToolRail } from '../src/ToolRail'
import { basket } from '../src/procurement'
import { ProcurementStatus } from '../src/bom-contract'
import type { BomLine } from '../src/bom-rows'

const row: BomLine = { references: ['R1'], value: '10k', quantity: 1, footprint: '0603', dnp: false, fields: {} }
const matches = { R1: { candidates: [], selected: {
  mpn: 'PART', manufacturer: 'Maker', manufacturerId: '1',
  offers: [{ stock: 10, priceBreaks: [{ breakMin: 1, prices: { rmb: 1 } }] }],
} } }
const props = {
  rows: [row], matches, reference: '', quantity: 5, busy: false, editable: false,
  summary: basket([row], matches, 5), select: () => {}, choose: () => {}, nominate: () => {}, edit: () => {},
}

afterEach(() => { cleanup(); document.documentElement.lang = 'zh-CN' })

it('renders the BOM grid in the active language and follows a live locale switch', async () => {
  document.documentElement.lang = 'en'
  render(<BomGrid {...props} />)
  expect(screen.getByRole('columnheader', { name: 'Ref' })).toBeTruthy()
  expect(screen.getByText('Quoted')).toBeTruthy()

  document.documentElement.lang = 'zh-CN'
  await waitFor(() => expect(screen.getByRole('columnheader', { name: '位号' })).toBeTruthy())
  expect(screen.getByText('已报价')).toBeTruthy()
})

it('exports the contract enum in both locales', async () => {
  document.documentElement.lang = 'en'
  const { bomCsv } = await import('../src/bom-export')
  const { parseCsv } = await import('../src/bom-csv')
  const [header, first] = parseCsv(bomCsv([row], matches, 5, 'date').replace(/^\uFEFF/u, ''))
  expect(header).toContain('ProcurementStatus')
  expect(first![header!.indexOf('ProcurementStatus')]).toBe(ProcurementStatus.Quoted)
})

it('relabels an already-open tab chip when the language switches', async () => {
  document.documentElement.lang = 'zh-CN'
  const app = render(<EngineeringTabTitle view="manufacture" />)
  expect(app.container.textContent).toBe('制造')

  document.documentElement.lang = 'en'
  await waitFor(() => expect(app.container.textContent).toBe('Manufacture'))
})

it('uses compact rail chips in English while keeping full labels in tooltips', async () => {
  document.documentElement.lang = 'en'
  const mounted = { getSnapshot: () => 'session-1', subscribe: () => () => {} }
  const app = render(<ToolRail mounted={mounted} activate={() => {}} />)
  const rail = app.getByRole('navigation')
  // The 54px rail cannot show "Schematic" / "Mechanical part" / "Manufacture".
  expect(rail.textContent).toContain('Sch')
  expect(rail.textContent).toContain('Mech')
  expect(rail.textContent).toContain('Fab')
  expect(rail.textContent).not.toContain('Schematic')
  expect(rail.textContent).not.toContain('Manufacture')
  // Full English text stays available to tooltips and assistive technology.
  expect(app.getByRole('button', { name: 'Schematic' }).getAttribute('title')).toBe('Schematic')
  expect(app.getByRole('button', { name: 'Manufacture' }).getAttribute('title')).toBe('Manufacture')

  document.documentElement.lang = 'zh-CN'
  await waitFor(() => expect(rail.textContent).toContain('制造'))
  expect(rail.textContent).toContain('原理图')
})
