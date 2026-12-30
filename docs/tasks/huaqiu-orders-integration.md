# Huaqiu Orders Integration — Coding Specification

## 1. Objective

Implement a unified, read-only Huaqiu manufacturing order experience inside DSH Desktop.

Users should be able to view their existing Huaqiu orders across:

- PCB manufacturing
- PCBA assembly
- 3D printing

The integration must reuse the user's existing Huaqiu authentication wherever possible, retrieve order information from the existing Huaqiu web services, normalize the three independent response models, and display orders in a unified DSH interface.

The implementation must also establish a repeatable investigation and regression-testing workflow for undocumented Huaqiu endpoints.

### Primary user experience

Users should be able to:

1. Open the Orders page inside DSH.
2. View PCB, PCBA and 3D printing orders together.
3. Filter orders by manufacturing category.
4. View order numbers, filenames, descriptions, thumbnails, quantities, prices and statuses.
5. Refresh order information.
6. Open the corresponding order in the official Huaqiu website.
7. Inspect additional order details where available.

This feature is strictly read-only.

No payment, cancellation, modification, submission or other order-changing operation is included.

## 2. Repository and architectural boundaries

Implement the production integration in:

`packages/hardware-engineering`

Do not introduce another standalone DSH plugin for this capability.

Before implementation:

- Inspect the existing package architecture.
- Inspect how the package registers pages, tools and UI components.
- Inspect the existing authentication integration and token ownership.
- Inspect the existing desktop versus server/web runtime abstraction.
- Reuse existing HTTP, RPC, IPC, UI and logging infrastructure.
- Follow the repository's existing AGENTS.md and package conventions.

Do not introduce another authentication system or duplicate existing DSH host abstractions.

### Architectural responsibilities

Separate the implementation into:

1. Huaqiu authentication access.
2. Individual order providers.
3. Order normalization.
4. Order aggregation and pagination.
5. Order UI.
6. Development-only endpoint discovery and regression tooling.

The renderer must never receive the raw Huaqiu authentication token.

Authenticated HTTP requests must execute in a trusted host-side environment.

For DSH Desktop, reuse the existing trusted main-process or HQ Edge integration boundary.

For DSH Server + Web, use the corresponding trusted backend mechanism. Do not assume Electron APIs or desktop cookies exist in this runtime.

## 3. Known Huaqiu endpoints

The following endpoints have already been captured from actual Huaqiu order pages.

Treat them as the initial implementation baseline, not as a complete or officially guaranteed API contract.

### 3.1 PCB

Origin:

`https://www.hqpcb.com`

Method:

`GET`

Path:

`/Ucenter/PcbOrder/items`

Authentication:

`Authorization: <Huaqiu token>`

Additional headers observed:

- Cache-Control: no-cache
- Pragma: no-cache

The captured request also contained browser cookies. Determine whether these are actually required. Do not blindly copy browser cookies into the implementation.

Important response fields:

| Field | Purpose |
|---|---|
| id | Order ID |
| filename | Original design filename |
| blayer | PCB layer count |
| blength / bwidth | Board dimensions |
| bcount | Board quantity |
| color | PCB color |
| board_type | Board material |
| fee / total | Order amount |
| final_amount | Final amount |
| ordertime | Creation time |
| paytime | Payment time |
| status | Raw status |
| order_status | Additional status |
| status_desc | Human-readable status |
| shipping_status | Shipping status |
| schedule | Production schedule |
| thumb_image | Preview image |
| big_images | Additional preview images |
| pcbfile_full | Original design archive |
| buttons | Available website actions |

Pagination:

`pageInfo.pageNum`, `pageInfo.pageSize`, `pageInfo.pages`, `pageInfo.total`.

The exact pagination and filtering request parameters must be verified through browser investigation before extending the initial implementation.

### 3.2 PCBA

Origin:

`https://pcba.huaqiu.com`

Method:

`POST`

Path:

`/pcba/app/demand/list`

Authentication:

`Authorization: <Huaqiu token>`

Content-Type:

`application/json;charset=UTF-8`

Captured initial request:

```json
{
  "orderSn": "",
  "productName": "",
  "fileName": "",
  "demandStatus": "-1",
  "queryTime": 0,
  "demandEqStatus": 0,
  "demandSampleStatus": 0,
  "isDevelopOrder": "",
  "quoteStatus": -1,
  "pageSize": 10,
  "pageNum": 1
}
```

Important response fields:

| Field | Purpose |
|---|---|
| demandId | Demand ID |
| demandSn | Order number |
| productName | Product name |
| createTime | Creation time |
| demandStatus | Demand lifecycle status |
| payStatus | Payment status |
| quoteStatus | Quotation status |
| orderPriceTotal | Total order price |
| payablePrice | Payable amount |
| qty | Quantity |
| demandFileVoList | Associated files |
| pcbaDataVoList | PCBA-related information |
| demandBomVo | BOM information |
| demandSampleStatus | Sample status |
| demandEqStatus | Engineering status |

Pagination:

`page.pageNum`, `page.pageSize`, `page.pages`, `page.total`.

The response contains nested BOM, placement and design-file information. Preserve this data in the normalized order's provider-specific details.

Do not expose invoice or delivery personal information in the order list.

### 3.3 3D printing

Origin:

`https://www.hq3dp.cn`

Method:

`POST`

Path:

`/hq3dp/customer/hqsafe/order/query/queryPageOrder`

Authentication:

`Authorization: <Huaqiu token>`

Content-Type:

`application/json`

Captured initial request:

```json
{
  "pageNum": 1,
  "pageSize": 20,
  "counted": true,
  "reqChannelCode": "web",
  "dateType": "orderTime",
  "keyword": "",
  "orderDateRange": null
}
```

Important response fields:

| Field | Purpose |
|---|---|
| orderId | Order ID |
| orderNo | Order number |
| orderStatus | Raw order status |
| orderStatusShow | Display status |
| orderTime | Creation time |
| finishTime | Completion time |
| payAmount | Actual payment amount |
| payTotalAmount | Total payment amount |
| productName | Model filename |
| productImageUrl | Model preview |
| materialName | Printing material |
| materialColor | Material color |
| productLength | Model length |
| productWidth | Model width |
| productHeight | Model height |
| productVolume | Model volume |
| quantity | Quantity |
| surfaceList | Surface treatment |
| expressName | Courier |
| expressBizlineName | Shipping service |
| estimatedShippingDate | Estimated shipping date |

Pagination:

`page.pageNum`, `page.pageSize`, `page.pages`, `page.total`.

Preserve nested `itemList` and `product` data in provider-specific details.

## 4. Authentication and session management

### 4.1 Token source

Reuse the existing Huaqiu authentication integration.

The order service must not implement an independent login flow if an existing authenticated token is available.

Define a narrow authentication dependency:

```ts
interface HuaqiuAuthProvider {
  getAccessToken(): Promise<string | null>;
}
```

Adapt this interface to the existing authentication architecture rather than duplicating token storage.

### 4.2 API authentication

Use the Authorization header for API calls.

Do not:

- Store the token in renderer state or a session transcript. The Desktop browser receives the signed navigation URL described in §4.3.
- Store it in localStorage.
- Print it in logs.
- Include it in error messages.
- Include it in analytics.
- Persist token-bearing URLs in messages, tool results or presentation metadata.

Treat browser cookies as optional until verified.

If a provider requires additional cookies, implement that requirement explicitly within its trusted authentication adapter.

### 4.3 Browser SSO

Desktop synchronizes the Huaqiu login through the `token` query parameter.
Always use the current login when opening a quote or an order list. This
handoff is required even if the browser already has a Huaqiu session.
The Desktop application owns the navigation and resolves the token again
on every open. A signed URL belongs to that navigation only.

| Category | Quote page | Order list |
| --- | --- | --- |
| PCB | `www.hqpcb.com/mycenter/orders/pcb/quote` | `www.hqpcb.com/mycenter/order/pcb/list` |
| PCBA | `www.hqpcb.com/mycenter/orders/smt/quote` | `www.hqpcb.com/mycenter/order/pcba/list/new` |
| 3D printing | `www.hq3dp.cn/quote` | `www.hqpcb.com/mycenter/order/3dprint/list` |
| CNC | `www.hqcncx.cn/quote` | `www.hqcncx.cn/mycenter/order/cnc/list` |

Agent messages and tool results contain a reusable HTTPS link with the vendor
order identifiers. A click in Desktop calls `POST /api/v1/hardware/order/resolve`
with that reference. The host validates the destination and sets `token` to
the current value, replacing any token in a legacy link. The Browser tab
opens the resulting URL. The system browser uses the same rule through
`/api/v1/hardware/order/open`. Workbench list redirects and system browser
launches resolve the current token in `openHuaqiuOrders`.

An expired or missing login requires sign-in before navigation. A link may
outlive the session that created it. Reopening it must work after token
rotation without another upload or submission. The vendor determines access
to the referenced order for the current account.

### 4.4 Credential failure

Handle authentication failures consistently.

Possible user-facing states:

- Huaqiu account not connected.
- Authentication expired.
- Authentication rejected.
- Provider temporarily unavailable.

Use the existing DSH login/reconnection mechanism.

Do not repeatedly trigger login flows for transient network errors.

## 5. Normalized order contract

Introduce a unified internal order contract.

```ts
export type HuaqiuOrderCategory =
  | 'pcb'
  | 'pcba'
  | '3d-print';

export interface HuaqiuOrder {
  id: string;

  orderNumber?: string;

  category: HuaqiuOrderCategory;

  title: string;

  description?: string;

  createdAt?: string;

  quantity?: number;

  amount?: {
    value: number;
    currency: string;
  };

  status: {
    raw: string | number | null;
    label: string;
    normalized?: HuaqiuOrderStatus;
  };

  payment?: {
    rawStatus?: string | number;
    amount?: number;
  };

  previewImage?: string;

  source: {
    provider: HuaqiuOrderCategory;
    originalId: string;
  };

  details: Record<string, unknown>;
}

export type HuaqiuOrderStatus =
  | 'unpaid'
  | 'pending'
  | 'processing'
  | 'shipped'
  | 'completed'
  | 'cancelled'
  | 'expired'
  | 'unknown';
```

Important requirements:

- Preserve original provider identifiers.
- Preserve raw status values.
- Preserve provider-specific details.
- Do not invent status meanings.
- Allow optional fields.
- Do not force every provider into the same lifecycle interpretation.
- Keep payment status separate from manufacturing status.
- Do not confuse an expired order with a cancelled order unless verified.

The normalized status must be optional and may remain `unknown` until verified.

### 5.1 Provider-specific normalization

Implement three independent adapters:

```ts
interface HuaqiuOrderProvider {
  readonly category: HuaqiuOrderCategory;

  listOrders(
    options: OrderListOptions
  ): Promise<OrderPage<HuaqiuOrder>>;
}
```

Implement:

- `PcbOrderProvider`
- `PcbaOrderProvider`
- `Print3dOrderProvider`

Each adapter owns:

- Request construction.
- Authentication.
- HTTP error handling.
- Response validation.
- Pagination.
- Field normalization.
- Provider-specific status interpretation.

Do not put provider-specific response logic in React components.

## 6. Runtime validation

Use Zod for upstream response validation.

The captured responses demonstrate:

- Numeric values represented as strings.
- Nullable values.
- Empty strings representing absent values.
- Optional nested arrays.
- Different pagination formats.
- Additional unknown fields.

Requirements:

1. Validate the minimum fields needed for the order list.
2. Handle optional and nullable fields.
3. Normalize numeric strings safely.
4. Reject invalid pagination metadata.
5. Preserve useful unknown provider-specific fields.
6. Avoid failing the entire order list because one optional field changes.

Do not use a single strict schema that rejects otherwise usable orders whenever an unrelated upstream field changes.

Include sanitized validation errors in diagnostic logs.

## 7. Unified order service

Implement an aggregation service.

Suggested contract:

```ts
interface OrderListOptions {
  page?: number;
  pageSize?: number;

  category?: HuaqiuOrderCategory;

  refresh?: boolean;
}

interface OrderPage<T> {
  items: T[];

  page: number;
  pageSize: number;

  total: number;
  pages: number;

  hasMore: boolean;
}

interface HuaqiuOrdersService {
  listOrders(
    options: OrderListOptions
  ): Promise<{
    items: HuaqiuOrder[];
    providers: Record<
      HuaqiuOrderCategory,
      ProviderResult
    >;
    refreshedAt: string;
  }>;
}
```

Adapt the contract to the actual DSH RPC architecture.

### 7.1 Partial failure

Provider requests must be isolated.

If PCB succeeds but PCBA fails, PCB orders must still be displayed.

Return provider-specific outcomes:

- Success.
- Empty.
- Authentication failure.
- Network failure.
- Rate limited.
- Invalid response.
- Temporarily unavailable.

Do not convert an API failure into an empty order list.

### 7.2 Pagination

Implement pagination independently for each provider.

Do not assume that PCB, PCBA and 3D printing have identical page sizes or page numbering behavior.

The unified list must not silently drop records because one provider has fewer pages than another.

For the initial implementation, support:

- Category-specific pagination.
- Load more within a category.
- All-category aggregation.
- Refresh.

Do not implement complex cross-provider server-side pagination without a demonstrated requirement.

### 7.3 Refresh and caching

Initial behavior:

- Fetch on opening the Orders page.
- Provide explicit refresh.
- Use a short in-memory cache.
- Show the last successful refresh timestamp.
- Avoid aggressive background polling.
- Do not persist sensitive order data unnecessarily.

One provider's refresh must not invalidate successful data from other providers.

## 8. Orders UI

Add an Orders page to the existing hardware engineering interface.

Do not introduce a new navigation system.

### 8.1 Main list

Provide:

- All
- PCB
- PCBA
- 3D Printing

Display order cards with:

- Product/design filename or product name.
- Order number.
- Category.
- Creation date.
- Thumbnail where available.
- Quantity.
- Price where available.
- Manufacturing status.
- Payment status where available.

Provide:

- Refresh.
- Load more.
- Open on Huaqiu.
- View details.

### 8.2 Order details

The detail view should show provider-specific information.

PCB:
- Board dimensions.
- Layer count.
- Quantity.
- Material.
- Color.
- Surface finish.
- Production schedule.
- Shipping status.
- Preview images.

PCBA:
- Product name.
- Order number.
- Quantity.
- BOM files.
- Placement files.
- PCB design file.
- Quotation and payment information.
- Engineering/sample status.

3D printing:
- Model filename.
- Material.
- Material color.
- Dimensions.
- Volume where available.
- Surface treatment.
- Quantity.
- Preview image.
- Shipping information.

Do not display sensitive delivery addresses, telephone numbers, invoice identifiers or encoded personal information.

### 8.3 Original website navigation

Each order should offer an action to open its original Huaqiu order page.

Do not guess detail-page URL formats.

Discover and verify the actual detail routes during the browser investigation.

If a reliable detail URL cannot be established, open the corresponding provider's order list instead.

External navigation must be restricted to explicitly allowed Huaqiu domains.

### 8.4 Empty and error states

Support:

- No orders.
- No orders in selected category.
- Authentication unavailable.
- Provider unavailable.
- Partial provider failure.
- Loading.
- Refreshing.
- Malformed response.
- Pagination exhausted.

Clearly distinguish:

- No orders exist.
- The provider returned no records.
- The provider could not be queried.

## 9. Playwright investigation tooling

Create a development-only investigation tool.

It must not become a runtime dependency of the production order viewer.

First inspect existing repository tooling. Place it in an appropriate development-tools or test location rather than introducing an unnecessary new package.

Use Playwright with a persistent, dedicated browser context.

The developer must authenticate manually using an authorized test account.

Do not hardcode credentials or reuse the captured session cookies.

### 9.1 Network discovery

Observe requests and responses from:

- `hqpcb.com`
- `pcba.huaqiu.com`
- `hq3dp.cn`

Capture:

- Request URL with sensitive query parameters redacted.
- HTTP method.
- Request body with sensitive fields removed.
- Relevant request headers, excluding authentication secrets.
- Response status.
- Response content type.
- Sanitized JSON response.
- Pagination metadata.

Focus on XHR/fetch traffic.

Identify additional endpoints used when:

- Opening order details.
- Changing filters.
- Loading additional pages.
- Viewing production progress.
- Viewing shipping information.
- Opening order-related files.

### 9.2 Lifecycle investigation

Explore the actual website's available filters.

Investigation targets:

- All orders.
- Unpaid.
- Awaiting quotation.
- Awaiting review.
- Awaiting production.
- In production.
- Shipped.
- Completed.
- Cancelled.
- Expired.
- After-sales.

These are research targets, not assumed filter names.

Record the actual available filters and their corresponding request parameters.

For each representative order, capture:

- Raw status fields.
- Website-displayed status.
- Payment status.
- Production status.
- Relevant timeline entries.
- Available actions, for observation only.

Do not invoke payment, cancellation, modification, submission or other mutating actions.

### 9.3 DOM and screenshot validation

Use accessible names, visible text and semantic DOM structure rather than brittle CSS selectors whenever possible.

Capture screenshots for representative order states.

Use screenshots to verify that the normalized DSH representation matches the official Huaqiu presentation.

### 9.4 Sanitized fixtures

Save investigation results as version-controlled sanitized fixtures.

Suggested layout:

```text
test/
  fixtures/
    huaqiu/
      pcb/
        unpaid.json
        expired.json
        processing.json
        shipped.json
        completed.json

      pcba/
        pending.json
        quoted.json
        processing.json
        completed.json

      print3d/
        unpaid.json
        processing.json
        shipped.json
        completed.json

  integration/
    huaqiu-orders.test.ts

tools/
  huaqiu-order-discovery/
```

The fixture filenames are target scenarios, not a claim that those real records already exist.

Every fixture must identify its provenance:

- Real captured case.
- Sanitized browser observation.
- Synthetic test case.

Never present synthetic cases as real Huaqiu orders.

Remove:

- Authorization tokens.
- Session cookies.
- Personal information.
- Delivery addresses.
- Phone numbers.
- Invoice information.
- Private or temporary file URLs.
- Other account-specific secrets.

Do not store unredacted browser traces in the repository.

## 10. Real-world test coverage

The currently captured dataset provides the initial regression baseline.

Known cases:

| Provider | Captured cases | Known coverage |
|---|---:|---|
| PCB | 5 | Expired orders, filenames, thumbnails, pagination |
| PCBA | 1 | Demand, BOM, placement and payment fields |
| 3D printing | 1 | STL filename, material, dimensions, preview and shipping fields |

The existing cases must be used as initial regression fixtures after sanitization.

### Additional lifecycle cases

Use browser discovery to locate real examples of:

- Unpaid orders.
- Awaiting quotation.
- Awaiting production.
- In production.
- Shipped.
- Completed.
- Cancelled or expired.

Do not require every lifecycle state to exist for every provider.

If no real example exists, create synthetic fixtures and label them clearly.

Do not pay, submit or complete real orders to manufacture test coverage.

Where necessary, coordinate with Huaqiu's internal QA team for a dedicated test account.

## 11. Status mapping

Create separate provider-specific status mappings.

Do not assume the same numeric code has the same meaning across services.

For each mapping, record:

- Provider.
- Raw status field.
- Raw status value.
- Display label.
- Normalized status.
- Evidence source.
- Verification confidence.

Evidence sources:

- Official website display.
- Captured real response.
- Manual verification.
- Synthetic fixture.

Only map a status to a normalized lifecycle state when sufficient evidence exists.

For example, the PCB response contains `status_desc` and `order_status`. Prefer the verified human-readable description for presentation while preserving both raw fields.

PCBA has separate demand, payment, quotation and engineering statuses. Keep these dimensions separate.

3D printing exposes `orderStatus` and `orderStatusShow`. Verify their relationship before assigning lifecycle meanings.

Unknown values must remain visible as unknown rather than being silently misclassified.

## 12. Security requirements

This feature handles account-authenticated order information.

Mandatory requirements:

- Never expose the raw authentication token to the renderer.
- Never log authorization headers.
- Never persist raw cookies.
- Never persist token-bearing URLs.
- Validate all upstream response data.
- Restrict external navigation.
- Avoid rendering arbitrary upstream HTML.
- Sanitize external links.
- Do not expose private file URLs in diagnostics.
- Do not include personal delivery or invoice data in list responses.
- Keep the integration read-only.

Treat the previously shared network capture as potentially compromised because it contains authorization and session material.

Do not copy those secrets into tests, source code or fixtures.

## 13. Testing requirements

### Unit tests

Test:

- PCB normalization.
- PCBA normalization.
- 3D printing normalization.
- Numeric-string conversion.
- Nullable fields.
- Empty fields.
- Missing optional fields.
- Unknown statuses.
- Pagination normalization.
- Partial provider failure.

### Integration tests

Mock the upstream endpoints using sanitized fixtures.

Verify:

- Correct request method and path.
- Correct Authorization header.
- Correct request payload.
- Correct pagination parameters.
- Correct normalization.
- Correct error classification.
- No token leakage.

### UI tests

Verify:

- All-category list.
- Category filters.
- Empty state.
- Provider-specific errors.
- Partial provider failure.
- Refresh.
- Load more.
- Order detail navigation.
- External website navigation.

### Browser investigation tests

Verify:

- Manual login workflow.
- Network capture.
- Sensitive information redaction.
- Response fixture generation.
- Status extraction.
- Screenshot capture.

Do not make automated integration tests dependent on a live Huaqiu account.

Live smoke tests should be an explicit developer-run operation.

## 14. Implementation milestones

### Milestone 1: Production POC

Implement:

- Authentication adapter.
- Three provider adapters.
- Initial response schemas.
- Normalized order contract.
- Unified order service.
- Unified order list.
- Category filtering.
- Refresh.
- Basic pagination.
- Original website navigation.
- Regression tests using existing captured cases.

Acceptance criteria:

1. Existing authenticated Huaqiu users can view their orders.
2. PCB, PCBA and 3D printing records are displayed.
3. One provider failure does not block other providers.
4. Missing fields do not crash the viewer.
5. Raw status information is preserved.
6. No unsupported status assumptions are introduced.
7. The renderer never receives the raw token.
8. No order-changing action is exposed.

### Milestone 2: Browser investigation and lifecycle verification

Implement:

- Playwright discovery workflow.
- Additional endpoint discovery.
- Filter and pagination investigation.
- Detail-page investigation.
- Production schedule investigation.
- Shipping information investigation.
- Cross-domain authentication investigation.
- Sanitized fixture generation.
- Verified status mappings.

Acceptance criteria:

1. The investigation tool can reproduce the three existing order-list requests.
2. It can capture additional real order cases.
3. It can identify actual website-displayed status labels.
4. It can produce sanitized, reusable fixtures.
5. It does not persist authentication secrets.

### Milestone 3: Enhanced order details

Implement only after the POC is stable:

- Provider-specific detail views.
- Production progress.
- Shipment tracking.
- Additional order previews.
- 3D model preview integration.
- Improved order/project association.

Do not block Milestone 1 on this milestone.

## 15. Explicit non-goals

Out of scope:

- Creating PCB orders.
- Creating PCBA orders.
- Creating 3D printing orders.
- Payment.
- Order cancellation.
- Order modification.
- After-sales operations.
- Uploading revised design files.
- Automatically operating the Huaqiu order center.
- Building a general-purpose web automation agent.
- Replacing the official Huaqiu order center.
- Reimplementing Huaqiu's complete business workflow.
- Introducing a new login/account management system.

Existing DSH order-placement capabilities must not regress.

## 16. Final deliverables

The implementation should produce:

1. Production Huaqiu order providers for PCB, PCBA and 3D printing.
2. Normalized order contracts.
3. Trusted authentication integration.
4. Unified Orders UI.
5. Provider-specific order detail support where data is available.
6. Unit and integration tests.
7. Playwright development investigation tooling.
8. Sanitized real-world regression fixtures.
9. A verified status mapping document.
10. A short implementation report documenting:
    - Discovered endpoints.
    - Authentication behavior.
    - Unverified assumptions.
    - Supported statuses.
    - Known limitations.
    - Future integration opportunities.

## 17. Agent execution instructions

Work incrementally.

First inspect the existing repository and architecture.

Before introducing new infrastructure, identify existing abstractions that should be reused.

Do not rewrite existing order-placement functionality.

Do not introduce unnecessary dependencies or a new service layer when existing DSH infrastructure already provides the required capability.

Start with Milestone 1 and use the provided captured requests and responses as the initial baseline.

Do not wait for complete lifecycle discovery before implementing the basic order viewer.

Keep unknown status values unknown.

Keep the production viewer independent of Playwright.

After implementation, run the relevant package tests, type checks and build.

Report the actual files changed, test results, discovered limitations and remaining work.

The implementation is complete when a user can open DSH Desktop, authenticate through the existing Huaqiu integration and view their PCB, PCBA and 3D printing orders in one read-only interface without affecting existing order-placement functionality.