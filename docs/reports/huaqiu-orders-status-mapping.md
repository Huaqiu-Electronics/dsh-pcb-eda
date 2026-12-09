# Huaqiu order status mapping

Date: 2026-12-10
Scope: `packages/dsh-engineering-workbench/src/orders/normalize.ts`, `src/orders/client.ts`
Spec: `docs/tasks/huaqiu-orders-integration.md` §11, §4

## 1. The rule

Only a status the vendor **publishes in readable form** is translated. A bare
numeric code is shown as a code (`状态 99`) and normalises to `unknown`. The
three services do not share a code space — `order_status: 2`, `demandStatus: 99`
and `orderStatus: 100` sit in three unrelated enumerations — so a single table
mapping numbers to lifecycle states would be an invention, not a mapping.

Confidence is recorded per row:

| Level | Meaning |
| --- | --- |
| **Verified** | The captured response carries the value *and* the site's own page displays the same wording for that order. |
| **Captured** | The value is in a captured response, but the site never displayed a meaning for it. |
| **Assumed** | No capture contains it. Present because the UI needs a rule for text it may meet, not because the mapping is known. |

Evidence files are the fixtures under
`packages/dsh-engineering-workbench/test/fixtures/huaqiu/`. Each carries a
`_provenance` block naming its source (`captured` / `synthetic`).

## 2. How the viewer presents a status

| Priority | Condition | Card text | Chip tone |
| --- | --- | --- | --- |
| 1 | `status.label` is non-empty (the vendor wrote it) | the label, verbatim | from `status.normalized` |
| 2 | `status.raw` is present | `状态 <raw>` | `plain` (`unknown`) |
| 3 | neither | `状态未知` | `plain` |

Tone: `completed` / `shipped` → neutral-positive, `unpaid` → warning,
`cancelled` / `expired` → muted, everything else → plain. Tone is decoration
only; the text never claims more than the row above it can support.

Payment is **not** derived from the order status. It comes from its own evidence
and renders as a separate chip: PCB from `paytime`, PCBA from `payStatus`, 3D
from `payTime` / `payAmount`. Where the payload cannot evidence it, no chip is
shown at all.

## 3. PCB — `GET https://www.hqpcb.com/Ucenter/PcbOrder/items`

The payload carries `status` (a code), `order_status` (another code) and
`status_desc` (the site's own Chinese label). The normalised `status.raw` prefers
`order_status`, `status` is preserved as `details.statusCode`, and the label is
shown verbatim.

| `status_desc` | `status` | `order_status` | Shown | Normalised | Evidence | Confidence |
| --- | --- | --- | --- | --- | --- | --- |
| 订单失效 | 3 | 2 | 订单失效 | `expired` | `pcb/expired.json` (captured ×3), site label | **Verified** |

Every other PCB row below is produced by reading a published label, not by
decoding a number. The words are ordered because they overlap: 「已取消」 must
win over 「取消查询」, 「失效」 over 「待失效」.

| Label contains | Shown | Normalised | Confidence |
| --- | --- | --- | --- |
| 已取消, 订单取消 | as published | `cancelled` | **Assumed** |
| 失效, 已过期, 过期 | as published | `expired` | Verified for 订单失效, assumed for the rest |
| 已完成, 已收货, 交易完成 | as published | `completed` | **Assumed** |
| 已发货, 已出货, 运输中, 派送中, 已签收 | as published | `shipped` | **Assumed** |
| 生产中, 生产, 制造中, 加工中, 制作中 | as published | `processing` | **Assumed** (see `pcb/unpaid.json`, synthetic) |
| 待付款, 未付款, 未支付, 待支付 | as published | `unpaid` | **Assumed** (see `pcb/unpaid.json`, synthetic) |
| 待审核, 审核中, 待确认, 待生产, 待发货, 待处理 | as published | `pending` | **Assumed** |
| anything else | as published | `unknown` | — |

`shipping_status` is preserved raw in `details` and mapped to nothing: the
capture only ever shows `0`, which is not enough to name a state.

Payment: `paytime` is a **timestamp field, not a status field**. `"0"` and `""`
mean "not paid yet"; any other value is the moment of payment. Verified from
`pcb/expired.json` (all three orders carry `paytime: "0"`, `webpay` equal to
`final_amount`, and the site shows them as expired/unpaid).

## 4. PCBA — `POST https://pcba.huaqiu.com/pcba/app/demand/list`

Six independent dimensions, all numeric, **no display label anywhere in the
payload**. They are kept apart in `details` and every one of them stays
`unknown`.

| Field | Meaning per vendor UI | Captured value | Normalised | Evidence | Confidence |
| --- | --- | --- | --- | --- | --- |
| `demandStatus` | demand lifecycle | 99 | `unknown` | `pcba/demand.json` | **Captured** (code only) |
| `payStatus` | payment | 0 | `unknown` | `pcba/demand.json` | **Captured** (code only) |
| `quoteStatus` | quotation | 0 | `unknown` | `pcba/demand.json` | **Captured** (code only) |
| `reviewStatus` | review | 0 | `unknown` | `pcba/demand.json` | **Captured** (code only) |
| `demandEqStatus` | engineering | 0 | `unknown` | `pcba/demand.json` | **Captured** (code only) |
| `demandSampleStatus` | sample | 0 | `unknown` | `pcba/demand.json` | **Captured** (code only) |

The card shows `状态 99` for this demand. Collapsing six dimensions into one
lifecycle state was rejected: which of them wins would be a guess, and the
dimensions can legitimately disagree (a paid demand can still be unquoted).

`fileType` is the one PCBA enumeration that *is* established by evidence, because
each captured file name matches its declared kind:

| `fileType` | Kind shown | Evidence | Confidence |
| --- | --- | --- | --- |
| 1 | BOM | `sensor-board-bom.csv` in `pcba/demand.json` | **Verified** |
| 2 | PCB 设计文件 | `sensor-board-design.zip` | **Verified** |
| 3 | 坐标文件 | `sensor-board-positions.csv` | **Verified** |
| other | 其他 | — | fallback |

## 5. 3D printing — `POST https://www.hq3dp.cn/hq3dp/customer/hqsafe/order/query/queryPageOrder`

| Field | Captured value | Shown | Normalised | Evidence | Confidence |
| --- | --- | --- | --- | --- | --- |
| `orderStatus` | 100 | `状态 100` | `unknown` | `print3d/order.json` | **Captured** (code only) |
| `orderStatusShow` | 100 | preserved in `details` | — | same | **Captured** |
| `preAuditStatus` | 10 | preserved in `details` | — | same | **Captured** |
| `productStatus` (per item) | 20 | not carried into the contract | — | same | **Captured** (unused) |

`orderStatus` and `orderStatusShow` hold the same value in the only capture, so
their documented relationship (§11 asks for it explicitly) is still unverified.
The capture is also internally inconsistent with any confident reading: the order
has `payAmount: "0"`, `payTime: null`, `finishTime: null` and
`estimatedShippingDate` in the future — consistent with "just placed, waiting to
pay", but `orderStatusShow: 100` never appears next to a label anywhere in the
payload to confirm it. It therefore stays `unknown`, and the raw code is what the
user sees.

Payment: `paid` is `payTime !== undefined` — the capture has `payTime: null`, so
「未支付」 is shown. This is the one 3D conclusion the payload does support,
because a paid order cannot lack a payment timestamp.

## 6. What would raise confidence

In rough order of value, all achievable without paying for an order:

1. Capture an order in each of 「待付款」「生产中」「已发货」「已完成」 on the PCB
   site and diff `status` / `order_status` / `status_desc`. Three of those states
   turn four *assumed* label rules into *verified* ones.
2. Capture one PCBA demand through quotation → payment → engineering → shipping
   and record `demandStatus` / `quoteStatus` / `demandEqStatus` per step.
3. Capture one 3D order before and after payment, and before and after shipment,
   to fix `orderStatus` and prove `orderStatus` ≡ `orderStatusShow` or not.
4. Confirm with the vendor's QA (or their public API docs) whether the numeric
   enumerations are stable across sites.

Until then the code deliberately keeps every unmapped status `unknown`: a wrong
「已完成」 is worse than an honest `状态 100`.
