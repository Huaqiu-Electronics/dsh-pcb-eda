# HQ 3D Printing & CNC Order Architecture

## Canonical References

| Document | Purpose |
| :--- | :--- |
| [`huaqiu_workbench_3d_cnc_prototype.html`](huaqiu_workbench_3d_cnc_prototype.html) | **Clean production UI reference for the local agent.** All user-facing layout, copy, states and interactions for 3D printing / CNC ordering should match this prototype. |
| [`huaqiu_workbench_3d_cnc_spec.md`](huaqiu_workbench_3d_cnc_spec.md) | Entrypoints, end-to-end workbench flow and API contract notes. |
| [`../reports/huaqiu-3d-printing-and-cnc-openapi.md`](../reports/huaqiu-3d-printing-and-cnc-openapi.md) | Huaqiu OpenAPI field reference, request/response examples and error codes. |
| [`../research/support-mutiple-files-and-querying-price.md`](../research/support-mutiple-files-and-querying-price.md) | Vendor customer endpoints for multi-file pricing (`calcPrice/getPrice`, coupons) and the payloads captured from the website. |

The prototype contains only production UI. Developer diagnostics — the live `paramJson`
preview console, raw API endpoint badges, raw field IDs, the safety/contract checklist and
the `100008` retry simulation control — are intentionally excluded and must not be added back
to the user-facing workbench.

## Surfaces

1. **Mech tab toolbar (primary entrypoint)**
   - `Place 3D printing order` and `Place CNC order` sit beside `Open in SolidCraft ↗`.
   - The selected workspace model is already previewed; order setup reuses that file.
   - `.stl` is valid for 3D printing only. In CNC mode it is blocked with a prompt to switch
     to a `.step`/`.stp` model or switch mode to 3D printing.
2. **Manufacture (Fab) hub (discovery only)**
   - A single compact row reports the detected mechanical part count, project name and supported
     formats (`.stl / .step / .stp`), with a link into the Mech tab.
   - When no mechanical parts are found, the row tells the user to create a model in the Mech
     tab first. PCB / PCBA ordering remains unchanged above it.
3. **Orders tab (history only)**
   - Lists PCB, PCBA, 3D printing and CNC orders with category filters. There are no order
     creation buttons here.
4. **Mech order configurator tab**
   - Docked tab titled `3D Printing Order Setup` or `CNC Machining Order Setup`, with a
     3D Printing / CNC Machining mode switch.
   - Left column: Step 1 `Model File & Geometry` lists every orderable model in the
     workspace's mechanical folder (`.stl / .step / .stp`) with checkboxes and per-file
     quantities so several models can be ordered together, followed by each selected model's
     five geometry values. Step 2 `Material Selection` (category, material, and color for 3D),
     CNC `Machining Specifications` (roughness and tolerance), and `Surface Finish &
     Post-Processing` (process tree with optional leaf options). Selecting a process with leaf
     options preselects its first leaf so 3D quotes stay machine-priced.
   - Right column: production **Order Summary & Action** panel. It shows the service badge,
     a concise summary (selected files with quantities, total quantity, dimensions/models,
     total volume, material, color or roughness/tolerance, post-processing, live estimated
     price/discount/lead time) and the primary `Continue to Quote on Huaqiu ↗` action with a
     short explanation and success/error feedback.
   - Raw API paths, field names, internal file IDs and process IDs are never rendered.

## Implementation Map (`packages/dsh-engineering-workbench`)

| Module | Responsibility |
| :--- | :--- |
| `src/mech-order/contract.ts` | Category prefixes, quote hosts, extension guards, request payload builders and quote handoff paths. |
| `src/mech-order/api.ts` | `MechOrderClient`: uploads models through the vendor website customer API (`upload/file` with the signed-in token), parses geometry via OpenAPI `file/updateParseFile` with bounded retry on `100008` / transient failures using the same `fileId`, hydrates options, creates `tempRecord/saveOrUpdate`, and queries live multi-item prices through the vendor customer API (`calcPrice/getPrice` + usable coupon lookup, `retCode === 0`). Validates OpenAPI `responseCode === "0"` per step and stringifies IDs. |
| `src/mech-order/host.ts` | Workbench host routes and Huaqiu identity resolution; builds the official quote page URL for the embedded browser. |
| `src/mech-order/client.ts` | Browser-side same-origin transport with typed transport errors; receives the official quote URL built by the host. |
| `src/MechOrder.tsx` | Production configurator UI and Order Summary panel, backed by `useLocale` copy and the workspace model reader. |
| `src/Mechanical.tsx` | Toolbar entrypoints into the configurator. |
| `src/Manufacture.tsx` | Compact Fab discovery row with recursive mechanical-part detection. |
| `src/Orders.tsx`, `src/orders/*` | Order history for PCB, PCBA, 3D printing and CNC. |

### Host routes

- `POST /api/v1/engineering-workbench/mech-order` — `options`, `price` and `submit` operations.
- `POST /api/v1/engineering-workbench/mech-order/model?category=…&fileName=…` — upload and
  geometry preparation (`application/octet-stream`, 64 MiB limit).
- `GET /api/v1/engineering-workbench/mech-order/quote?category=…&initDataId=…` — redirects to
  the official quote page with the access token (`Cache-Control: no-store`,
  `Referrer-Policy: no-referrer`).

## End-to-End Flow

1. Scan the workspace's mechanical folder, select one or more orderable models and upload each
   through the vendor website customer API (`/customer/upload/file`) with the signed-in
   website token. The file must belong to that website account; files created by OpenAPI
   `upload/remoteFile` are rejected by the quote page's `file/updateParse` with
   `100008 无权访问此文件`, which discards geometry and forces manual review.
2. For every selected model call OpenAPI `file/updateParseFile` to read the five geometry
   values, retrying transient failures with the same `fileId`.
3. Hydrate material types, materials (and colors for 3D), CNC roughness/tolerance lists and
   process options; shared choices apply to every selected model.
4. Query the live estimated price with `calcPrice/getPrice` (one `calcItemList` entry per model),
   apply the website-selected usable coupon when present, and show price/discount/lead time in
   the summary. Price failures never block order submission.
5. `tempRecord/saveOrUpdate` creates a `quoteInitData` record containing all selected models and
   returns `initDataId`. All five geometry fields (`productWidth`, `productLength`,
   `productHeight`, `productVolume`, `productSurfaceArea`) are included; no weight fields are
   required. The quote page re-reads geometry from the website-owned `productFileId`, so the
   customer upload in step 1 is what keeps its quote automatic rather than manual.
6. Open the official `https://www.hq3dp.cn/quote?...` or `https://www.hqcncx.cn/quote?...`
   URL in the workbench's built-in browser tab. The desktop embedded browser only accepts
   absolute HTTP(S) URLs and blocks the Host's loopback origin, so submit returns the official
   vendor URL rather than a relative/local handoff path.

## UI Conventions

- Every visible string goes through the `zh` / `en` dictionaries in `src/locales.ts`; vendor
  material, color, finish, roughness and tolerance values are displayed verbatim.
- The prototype's right-hand Order Summary is the only side panel in the configurator; the
  multi-file picker and live price rows extend that panel without adding debug UI.
- Errors are localized user-facing messages; technical response codes and endpoint names stay
  in logs/tests, not in the UI.
