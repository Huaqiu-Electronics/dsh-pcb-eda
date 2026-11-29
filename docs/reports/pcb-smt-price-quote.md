# PCB / SMT price quoting without the order page

## The problem

`@huaqiu/hardware-artifacts` could already order a board from a file
(`hardware_place_pcb_order`, `hardware_place_smt_order` → `service.placeOrder`),
but asking **how much it costs** had no local answer:

- the order endpoints (`…/External/fileQuote`, `…/pcba/saveDfmTmpOrder`) answer
  with a *page URL*; the price is rendered by that page. So "多少钱" meant
  uploading the gerbers and opening the order page.
- `@huaqiu/dsh-tool-quote`'s `quote_pcb` / `quote_smt` do return structured
  prices, but through **hq-edge**, which is not mounted on the file-based path
  (and which derives the form from a running KiCad via `QuoteService`).

The vendor has a third thing, and it is the right one: a pair of anonymous
valuation endpoints that return itemized JSON.

## What was added

| Tool | Answer | Implementation |
|---|---|---|
| `hardware_quote_pcb` | `¥173.00 for 5 boards (¥34.60 each), lead time 3 days` | `service.quotePcb` → `quote.ts` |
| `hardware_quote_smt` | `¥912.48 for 5 boards assembled (¥182.50 each)` | `service.quoteSmt` → `quote.ts` |

Both take a `.kicad_pcb` path and nothing else that matters: **no `kicad-cli`,
no KiCad installation, no HQ Edge, no upload, no confirmation, no order.** The
board's own s-expression is the source of every input (outline size, copper
layers, thickness, min track/hole, copper weight, SMD and plated pad counts, and
the distinct value/footprint pairs).

```
PCB   POST https://www.eda.cn/openapi/api/hqpcb/public/ajax_valuation              form-urlencoded
SMT   POST https://www.eda.cn/openapi/api/smt-hqchip/smtservice/app/price/pricing  JSON
```

## The invariant that matters

`pcbQuoteForm()` is `pcbOrderForm()` plus the valuation endpoint's transport
block, and nothing else:

```ts
return { ...pcbOrderForm(shaped, overrides), ...CN_QUOTE_TRANSPORT }
```

`pcbOrderForm` owns every board-derived and user-facing choice — the thickness
menu per layer count, trace/hole tiers, TG grade, inner copper, default mask and
finish — so a quote and an order for the same board cannot describe different
boards. A test asserts exactly five fields differ (`service`, `region_id`,
`country`, `express`, `address`).

The assembly side is the opposite: it must **not** reuse `smtOrderForm`. The
order endpoint reads `pcb_ban_height` as the board's *thickness* and
`pcb_ban_width` as its *length*; the price endpoint reads them as the panel's
height and width in **cm**. Same key names, different meanings, hence
`smtQuoteForm`.

## Traps found by running it, not by reading it

1. **`address` is required.** Without it the endpoint answers a bare Spring
   `400 {"timestamp":…,"error":"Bad Request"}` with no field name. `pbnum=1` is
   required too, and `insidecopper` must be sent even for 2-layer boards (value
   `0`). All three were confirmed by ablation against the live endpoint.
2. **`total` already includes `expressage`.** The fee lines plus the shipping
   line are what the total is made of; adding both gives a price 12 ¥ too high.
   `parsePcbQuote` therefore reports `shipping` separately and sums only as a
   fallback when the payload has no `total`.
3. **`smt_goods_fee` / `smt_order_fee` are aggregates, not fees.** A naive
   `key.endsWith('fee')` item list doubles the assembly price. They are excluded
   by name; every other `*_fee` line (including `patch_fixture_fee`,
   `steel_no_express_fee`) is a real charge and their sum equals the total.
4. **The SMT tax field is a tax amount, not a price.** CN returns
   `smt_goods_fee_no_tax` + `smt_goods_fee_tax` (13% VAT); the price is their
   sum, and the response keeps the split under `price.smt`.

## Verified live

`mini-motor-controller.kicad_pcb` (2 layers, 28.15 × 24.45 mm, 129 SMD pads,
20 parts), through the built package:

| Call | Result |
|---|---|
| `hardware_quote_pcb` | ¥173.00 / 5 boards (¥34.60 each), 3 days — `gch` 30 + `sprayfee` 30 + `viasfee` 101 + shipping 12 |
| `… quantity: 50, surface_finish: 'enig'` | ¥637.00 / 50 (¥12.74 each) — `sprayfee` 450 |
| `… layers: 4` | ¥183.00 / 5, 4 days — `board_tg` TG150, `insidecopper` 0.5 |
| `hardware_quote_smt` | ¥912.48 / 5 (¥182.50 each) — stencil 339, placement 18.08, second-side fixture 339, X-ray 24.3, engineering 56.5, packing 22.6, stencil handling 113 |
| `… sides: 'single', quantity: 20` | ¥910.22 / 20 (¥45.51 each) |

The raw payloads of the first PCB and SMT quote are checked in as
`packages/hardware-artifacts/test/fixtures/quote-{pcb,smt}-cn.json`, so the
parser tests run against what the endpoint actually sends rather than a
hand-written approximation.

20 new tests (`test/quote.test.ts`) cover the form invariants, both payload
shapes, the arithmetic reconciliation, the required-field/root-cause errors, the
service transport, and the tool surface.

## Limits, stated in the tool descriptions

- **Component cost is not included** in an assembly price: no BOM is uploaded,
  so the quote is labour + fixtures + stencil. The tool says so rather than
  implying a turnkey figure.
- **China only (¥).** This plugin's order path submits to `www.eda.cn`; pricing
  another region through a different vendor's endpoint would not be the price of
  the order this plugin can place. `hq-edge` remains the multi-region path.
- **A board with no `Edge.Cuts` outline is refused** (`quote-needs-outline`,
  422) instead of being priced at 0 × 0 mm.
- **SMT lead time is not reported**: the assembly body's `delivery.normal_dt`
  has no documented unit, and guessing between hours and days is worse than
  saying nothing. The PCB quote does report `leadTimeDays` (the endpoint sends
  `正常5天` / `正常72小时`).
