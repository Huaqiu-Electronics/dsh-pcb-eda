# Huaqiu orders in the engineering workbench

> This report describes the original release. The current Desktop login
> policy is in [the order integration specification](../tasks/huaqiu-orders-integration.md#43-browser-sso).
> Desktop now signs every order navigation with the current token, including
> historical links. The former `HUAQIU_ORDER_SSO` switch has been retired.

Date: 2026-12-10
Scope: `packages/dsh-engineering-workbench` (new `orders/` module + `Orders` page),
`scripts/huaqiu-order-discovery*` (dev tooling)
Spec: `docs/tasks/huaqiu-orders-integration.md`
Research baseline: `docs/research/huaqiu-order-api.md`
Status mapping: `docs/reports/huaqiu-orders-status-mapping.md`

## 1. What shipped

A read-only `订单` page in the engineering workbench: one list of the account's
PCB, PCBA and 3D-printing orders from the three Huaqiu services, sorted
newest-first, filterable per category, openable per order, refreshable, with no
way to pay, cancel or submit anything. Every fabrication file the vendor lists —
the PCB package, a BOM, a position file, a 3D model — is shown by name, and the
name is a download link served by the host. `在华秋查看 ↗` opens the vendor's list
in the user's own browser, and a download primes that browser's vendor session
first, so a file downloads on the first click rather than after the user has
opened the site by hand.

It is a page of the existing workbench, not a new surface: the same right-hand
panel, the same tab, the same `pages.ts` registry, a new rail entry beside
`评审` / `制造`, and a matching `订单` entry in the desktop caption menu. It
needs no project open (`navigation.mjs` refuses `path` / `project` /
`reference` for `orders`, `tool.mjs` says so in its description).

| File | Lines | Role |
| --- | ---: | --- |
| `src/orders/contract.ts` | 178 | Shared types only — no runtime imports, so both halves can import it. |
| `src/orders/schema.ts` | 227 | Tolerant Zod v4 schemas for the three payloads; pagination is required. |
| `src/orders/normalize.ts` | 423 | Provider → `HuaqiuOrder`; keeps raw status codes, mints a handle per file. |
| `src/orders/providers.ts` | 402 | Three adapters: request shape, envelope check, pagination arithmetic. |
| `src/orders/service.ts` | 254 | Fan-out, per-provider isolation, page cache, merged sort. |
| `src/orders/host.ts` | 307 | Token resolution, query validation, the file download, the browser handoff, one service per host. |
| `src/orders/sites.ts` | 118 | Vendor page table, the four routes and the 3D file address, shared by both halves. |
| `src/orders/download.ts` | 250 | Host-only: the handle registry, URL policy, streaming fetch. |
| `src/orders/client.ts` | 381 | Browser half: the route calls, the handoff and download links, the presentation rules. |
| `src/orders/prime.ts` | 141 | Browser-only: the hidden frame that gives the browser its vendor session before a download. |
| `src/orders/launch.ts` | 62 | Host-only: the platform's "open in the default browser" command, as one `argv` element, no shell. |
| `src/Orders.tsx` | 360 | The page (filters, cards, details, files, the two click paths, refresh, load more). |
| `src/manufacturing-host.mjs` | +59 | Registers the orders list, handoff, browser and download routes. |
| `src/ToolRail.tsx`, `src/client.tsx`, `src/pages.ts`, `src/navigation.mjs`, `src/tool.mjs` | +26 | Rail entry, page registration, view routing, navigation contract. |
| `src/caption-menu.ts`, `src/caption-copy.ts` | +5/−2 | `订单` / `Orders` entry in the Windows caption, zh + en copy. |
| `test/orders-normalize.test.ts` | 198 | 9 tests: value coercion, status rules, time zone, privacy drops. |
| `test/orders-provider.test.ts` | 167 | 9 tests: request shapes, envelope, pagination, failure states. |
| `test/orders-service.test.ts` | 136 | 6 tests: merge order, partial failure, cache, missing token. |
| `test/orders-ui.test.tsx` | 448 | 15 tests: filters, cards, details, failures, the browser handoff and its fallback, download clicks. |
| `test/orders-open.test.ts` | 145 | 12 tests: token handoff, browser handoff, kill switch, category refusals, allow-list. |
| `test/orders-prime.test.ts` | 111 | 7 tests: the frame, its timeout, per-category reuse, download order. |
| `test/orders-launch.test.ts` | 61 | 3 tests: the platform command table, spawn options, a missing opener. |
| `test/orders-download.test.ts` | 251 | 15 tests: URL policy, handle lifetime, token scope, HTML answers, end-to-end. |
| `test/caption-menu.test.ts`, `test/caption-copy.test.ts` | 97 | Caption entry: label in both languages, activation, unload, pack parity. |
| `scripts/huaqiu-order-discovery.mjs` | 171 | Dev-only Playwright capture (not a runtime dependency). |
| `scripts/huaqiu-order-discovery/services.mjs` | 688 | Per-service match + allow-list sanitiser + leak guard. |
| `scripts/__tests__/huaqiu-order-discovery.test.mjs` | 254 | 7 tests: the sanitiser cannot be talked into leaking. |

`zod@4.4.3` is the only new dependency, added to the package (the host half
validates untrusted payloads; the browser half ships no schema).

## 2. Endpoints, as implemented

| Provider | Request | Pagination | Envelope |
| --- | --- | --- | --- |
| PCB | `GET https://www.hqpcb.com/Ucenter/PcbOrder/items` | page 1 / size 20 sends **no query** (exactly as captured); later pages send `pageNum` + `pageSize` | `retCode`, `result.list`, `pageInfo` |
| PCBA | `POST https://pcba.huaqiu.com/pcba/app/demand/list` | JSON body `pageNum` / `pageSize` (default 10) | `retCode`, `result`, `page` |
| 3D | `POST https://www.hq3dp.cn/hq3dp/customer/hqsafe/order/query/queryPageOrder` | JSON body `pageNum` / `pageSize` (default 20) | `retCode`, `result`, `page` |

Headers for all three: `authorization: <token>` (no scheme prefix, matching the
capture), `accept: application/json`; PCB additionally sends `cache-control:
no-cache` + `pragma: no-cache`, PCBA sends `content-type:
application/json;charset=UTF-8`. Timeout 20 s per provider call; a requested page size is clamped to 100.

PCB and PCBA publish a full download URL for each upload; the 3D list publishes
the model's name and an internal `productFileId` only, so its address is built
from those two fields on the site's own route (`docs/research/huaqiu-order-api.md`
→ "Get 3D print file"):

| File | Request |
| --- | --- |
| 3D model | `GET https://www.hq3dp.cn/hq3dp/customer/download/file?fileId=<productFileId>&fileName=<productName>`, same `authorization` header |

`retCode` is checked before schema validation, because a vendor error page is not
a payload. A `pageNum` that comes back different from the one requested is a
failure, not page 1 repeated forever (§7.2).

This plugin's own routes, all same-origin to the panel:

| Route | Answer |
| --- | --- |
| `GET /api/v1/engineering-workbench/orders` | the normalised page(s); `category`, `page`, `pageSize`, `refresh` |
| `GET …/orders/open?category=` | `302` to the vendor's list page, with the session token when signed in |
| `POST …/orders/browser` | starts the OS default browser on that same handoff URL; `{category}` in the body |
| `GET …/orders/download?ref=` | the file, streamed; or `302` to the vendor's own file address when it refuses this process |

## 3. Authentication behaviour

Resolution order, per request, in the host half only:

1. `HUAQIU_ACCESS_TOKEN` (trimmed, non-empty) — lets a smoke run pin a
   credential without a login window; same precedence as the place-order path.
2. `host.get('huaqiuAuth').auth.getAccessToken()` — the product's existing
   authentication, through the same narrow capability the artifact host uses.

Resolution never throws and never logs; an unreachable auth service is treated as
"not signed in". With no token the service returns `unauthenticated` for every
requested category **without any network call**, so a signed-out user gets
"未连接华秋账号" instead of an empty list.

`401` / `403` from a vendor also map to `unauthenticated`. Tokens never reach the
renderer: the browser half calls a same-origin route and receives normalised
orders; the access token lives only in the `authorization` header of the host's
outgoing request (§4.2, §12).

The vendor's own pages are opened through a **signed-in handoff** — the shape the
captured traffic came from (§4.3): `GET /api/v1/engineering-workbench/orders/open?category=pcb`
answers `302` with `Location: https://www.hqpcb.com/mycenter/order/pcb/list?token=<token>`.
The panel links to that route, so the token is attached by the host on the way
out and never exists in renderer state; the destination comes from the fixed
`ORDER_SITE_PAGES` table and is re-checked against `ORDER_SITE_HOSTS`, so no
payload or query string can steer it elsewhere. Signed out (or with
`HUAQIU_ORDER_SSO=0`), the same route redirects to the plain list page.

`在华秋查看 ↗` hands that handoff URL to the **user's own browser**, not to an
in-app tab. A redirect cannot start a browser, so the button posts to
`POST /api/v1/engineering-workbench/orders/browser` with `{category}` and the host
builds the same signed-in URL and runs the platform's opener
(`rundll32 url.dll,FileProtocolHandler` on Windows, `open` on macOS, `xdg-open`
elsewhere) detached, with the URL as a single `argv` element and no shell
(`orders/launch.ts`). The in-app order tab stays as the fallback when the host
answers `503` (no opener, or an older host without the route). The reason is
what the desktop run showed: a tab opened from inside DSH stays inside DSH, so
the click reads as "nothing happened" while the browser the user is looking at is
untouched.

### Priming the session a download needs

An artifact click no longer depends on that other button being pressed first.
`orders/prime.ts` loads the signed-in handoff page in a **hidden frame**
(`hqpcb.com` sends neither `X-Frame-Options` nor `frame-ancestors`, which is why
the order tab can frame it too), waits for `load` plus a short settle for the
page's own sign-in call, and only then starts the file — from a temporary anchor,
so the panel is not replaced by a navigation. One frame per category is kept and
reused for 10 minutes; the click waits at most 4 s, so a page that never arrives
degrades to the download the user would have got anyway. A modified click
(Ctrl/Cmd/Shift/middle) is left to the browser: the user asked for a new tab, and
that tab has a session of its own.

### Download handoff

Every artifact name is a link to
`GET /api/v1/engineering-workbench/orders/download?ref=<handle>`, never to a
vendor URL:

- `normalize.ts` keeps each file's name and kind, and asks the service for a
  **handle** (`ArtifactRegistry`, `download.ts`) instead of keeping the URL. The
  registry holds `handle → url` for 30 minutes, capped at 500 entries, and the
  handle is a random UUID, so a page cannot construct one for a file it was never
  shown.
- The route resolves the handle, fetches the file and streams it back with
  `Content-Disposition: attachment`, `Cache-Control: no-store` and
  `X-Content-Type-Options: nosniff`. Only handles this process minted resolve;
  `?ref=` cannot name a URL.
- Before fetching — and again on the final URL after redirects — the target must
  be `https` on `hqpcb.com`, `huaqiu.com` or `hq3dp.cn` (or a subdomain of one).
  A payload that pointed at `example.test` would simply produce no link.
- The token is attached **only** when the file is on the provider's own API host
  (`www.hqpcb.com` for a PCB package). A CDN such as `file1.huaqiu.com` gets no
  session header: the browser would not have sent one there either.
- A file the vendor will not serve to this process is **handed to the browser**
  instead of being faked into a download. The PCB file backend is the case that
  forced this: `GET /files/pcbfile/…` on `www.hqpcb.com` authorises by the site's
  **browser session**, and was probed on 2026-12-10 — `403 Access Forbidden`
  (`<h1>Access Forbidden</h1>`, PHP session headers, `Tengine` + Aliyun CDN)
  for the API token in `authorization`, for the token as `?token=`, for browser
  `User-Agent` / `Referer` / `Origin`, for `x-user-token`, and for a cookie-less
  headless Chrome. The vendor's own 下载 button rides on the session cookie that
  `passport.huaqiu.com` sets after login, which a plugin host never holds. So on
  a `401`/`403` or an HTML answer the route answers `302` to the vendor's **own
  file address** (the one the handle already named, re-checked against the
  download allow-list, `no-store`, no referrer), and the browser's session — if
  it has one — downloads it exactly as the site does. A login page is never
  saved as the file.
- No `Content-Length` is forwarded. `fetch` decompresses, so the vendor's length
  would describe bytes the client never sees.

The 3D model is the one file without a URL in its payload. `normalize.ts` builds
`/hq3dp/customer/download/file?fileId=…&fileName=…` from the item's
`productFileId` and name (`print3dFileUrl()` in `sites.ts`) and hands that
address to the registry like any other — so the card title and the `模型文件` row
are download links too, and the address never reaches the panel.

## 4. What a card and a detail view show

Cards: thumbnail, category chip, status chip (vendor label verbatim, else
`状态 <code>`, else `状态未知`), payment chip only when the payload evidences it,
title, description, order number, order time, quantity, amount. A PCB order is
named after its uploaded package and a 3D order after its model, so that title
*is* the file name and is rendered as the download link; a PCBA order is named
after its product, so its files are linked in the detail view instead.

Details are provider-specific rows over the normalised `details`, not a raw JSON
dump: PCB shows layers, size, thickness, material, colour, surface finish, lead
time, weight, raw status code and site wording, schedule count, pay time, image
count; PCBA shows the six status dimensions separately, BOM number/quantity,
file names with their kind (BOM / PCB 设计文件 / 坐标文件, by `fileType`) rendered as
download links, materials; 3D shows per-item material, colour, size, volume,
weight, surface treatment, quantity, amount, and the model as a download link.
Images render only when `detailImages` returns absolute http(s) URLs.

`加载更多` advances every provider that still has pages and appends page `n+1`;
the merge is per provider, so one exhausted category does not block another.
Refresh re-fetches page 1 with `refresh=1` and rebuilds the list.

## 5. Partial failure, caching, ordering

- The three providers are queried in parallel; each answer becomes a
  `ProviderResult` with its own state (`ok` / `empty` / `unauthenticated` /
  `network` / `rate-limited` / `invalid-response` / `unavailable`). A failure is
  never rendered as an empty list: the category keeps a banner naming its reason
  while the others keep their orders (§7.1).
- Pages are cached for 45 s keyed by `category:page:pageSize`; `refresh=1`
  bypasses the cache for every requested category. The response's `cached` flag is
  true only when *every* answer came from cache.
- The merged list is sorted by `createdAt` descending, then category order, then id, as a
  stable tie-break, so two orders with the same timestamp cannot swap places
  between refreshes. An order without a readable timestamp sorts last rather than
  claiming "now".

## 6. Security decisions (§12)

| Requirement | Implementation |
| --- | --- |
| Token never in the renderer | Route returns normalised orders only; token read and used in the host half. |
| No persisted token-bearing URL | The handoff `302` is `no-store`; the panel keeps no copy of it, and the vendor consumes and rewrites the token out of its own URL. |
| No open redirect | Destination from the fixed page table, re-checked against the host allow-list; `category` must be one of the three. |
| No private file URLs in the renderer | `fileUrl` / `pcbfile_full` / the address built for a 3D model go into the host's `ArtifactRegistry`; the order carries only a random handle. None appears in an API response, a link, or a log. One deliberate exception: when the vendor refuses the server-side fetch, the route's `302 Location` is the file's own address — it reaches the browser as a navigation target (never renderer state, never a token). |
| Downloads cannot be steered | The route accepts a handle only; target host re-checked against `hqpcb.com` / `huaqiu.com` / `hq3dp.cn` at mint time and again after redirects. |
| Token scope | Sent to the provider's API host only; not to `file1.huaqiu.com` or any CDN. |
| Download hygiene | `Content-Disposition: attachment`, `no-store`, `nosniff`, 60 s timeout, HTML answers rejected rather than saved. |
| Handle lifetime | 30 min, 500 entries, evicted oldest-first; expired/unknown → `410`, missing → `400`. |
| No personal blocks | PCB `customer`, PCBA invoice/delivery blocks are not part of the contract and never reach the UI. |
| External navigation | Only `www.hqpcb.com` over https passes `isAllowedOrderUrl`; the handoff route refuses anything else, including `all`. |
| Starting an external program | One module (`orders/launch.ts`), reached only by a `POST` from the panel; the argument is the allow-listed handoff URL, passed as one `argv` element with `shell: false`, `detached`, `stdio: 'ignore'`. |
| Errors | Provider messages are sanitised; no header, URL or token text is included. |
| Route hygiene | `cache-control: no-store`; non-GET → 405; unknown category / bad page → 400; 30 s handler timeout. |

## 7. Development tooling and fixtures

`scripts/huaqiu-order-discovery.mjs` opens a persistent Chromium profile, lets
the developer sign in by hand, watches the three list endpoints, screenshots each
page and writes one sanitised fixture per service. `node scripts/huaqiu-order-discovery.mjs`
(or `pnpm run discover:orders`) — Playwright is **not** a repository dependency;
the script says how to install it if it is missing. `.discovery/` (profile +
screenshots) is git-ignored.

The sanitiser (`scripts/huaqiu-order-discovery/services.mjs`) is allow-list
based: only named fields survive, ids and serials are replaced with demo values
of the same shape, a *known* file field keeps the vendor's public host with a demo
path (`https://file1.huaqiu.com/web3/demo/…`) while every other URL becomes an
example URL, free text is scrubbed of
phone numbers and e-mail addresses, and a final guard refuses to write a fixture
that still matches `Bearer …`, `"authorization":`, `"cookie":`, `?token=` /
`?sign=` or a mainland mobile number. Dropped field *names* are recorded in
`_provenance.omitted`, so a reviewer can see that something was left out without
seeing the value. `scripts/__tests__/huaqiu-order-discovery.test.mjs` feeds it
hostile payloads to keep that property from regressing.

Committed fixtures:

| Fixture | Source | Contents |
| --- | --- | --- |
| `test/fixtures/huaqiu/pcb/expired.json` | captured | 3 expired orders (`status_desc` 「订单失效」, `order_status` 2). |
| `test/fixtures/huaqiu/pcb/unpaid.json` | **synthetic** | 待付款 / 生产中 orders — exercises the label rules; no real order was placed. |
| `test/fixtures/huaqiu/pcba/demand.json` | captured | one demand, `demandStatus` 99 / `payStatus` 0 / `quoteStatus` 0; invoice and delivery blocks dropped. |
| `test/fixtures/huaqiu/print3d/order.json` | captured | one order, `orderStatus` 100, unpaid, no `finishTime`; coupon block dropped. |

Every fixture carries `_provenance.source` (`captured` / `synthetic`), endpoint,
date and a note. No real order was paid, cancelled or submitted to obtain any of
them.

## 8. Verification actually run

| Check | Result |
| --- | --- |
| `npx tsc --noEmit` (package) | clean |
| `npx vitest run` (package) | **137 tests / 20 files, all passing** (76 of them in the eight `orders-*` files) |
| `pnpm build` (package) | `lib/host.mjs` contains the orders route and bundles `zod`; `lib/client.js` contains the Orders page |
| `node --test scripts/__tests__/huaqiu-order-discovery.test.mjs` | 7/7 passing |
| `pnpm run check:publish` | all packages OK, both release manifests valid |
| `pnpm run test:scripts` | **2 pre-existing failures** in `scripts/__tests__/packages.test.mjs` (`productBundles()` empty; `@huaqiu/dsh-kicad-drc` missing from `plugins-release-manifest.json`). Reproduced on a clean `HEAD` worktree with none of these changes — unrelated, left alone. |

Desktop packaging was out of scope by instruction; the page is verified through
the package suite and the built `lib/` bundles, and the user will verify the
desktop on Windows.

## 9. Unverified assumptions (§16.10)

1. **PCB pagination.** The captured request carried no query at all, so page 1 is
   reproduced verbatim; `pageNum` / `pageSize` on later pages are the other two
   services' convention, optimistic until a real second page is captured. If the
   endpoint ignores them, `readPage` fails the page instead of repeating page 1.
2. **PCB page size 20** comes from `pageInfo`, not from the request.
3. **PCBA / 3D status codes.** No meaning is published anywhere in the payloads;
   all six PCBA dimensions and both 3D codes stay `unknown` (see the mapping doc).
4. **3D list page path.** The API lives on `www.hq3dp.cn`, but the order list the
   user sees was captured as `www.hqpcb.com/mycenter/order/3dprint/list`; the
   same is true for PCBA. If those paths move, `在华秋查看 ↗` lands on a 404 — the
   API traffic is unaffected.
5. **One token, three hosts.** All three services accept the same `authorization`
   value in the capture; a per-host token or SSO cookie requirement would surface
   as `unauthenticated` for that category only.
6. **Per-order deep links (§8.3).** No detail URL pattern was ever verified, so
   `在华秋查看 ↗` opens the vendor's *list* page for that category rather than
   guessing an order URL.
7. **Browser SSO (§4.3).** Only the URL *shape* is evidenced: the captured
   traffic came from `.../list?token=…` on all three list pages. Whether that
   establishes a cookie session that survives later navigation, whether it is
   shared across the two API hosts, whether token expiry invalidates it, and
   whether the site strips the parameter from the address bar are all
   vendor-side behaviour we cannot verify from here. The handoff assumes only
   that the vendor accepts what its own links carry; `HUAQIU_ORDER_SSO=0`
   reverts to the plain list page without a rebuild.
8. **`orderStatus` vs `orderStatusShow`** are equal in the only capture; their
   documented relationship is still unproven.
9. **3D model downloads.** The route and both its parameters are captured
   (`/hq3dp/customer/download/file?fileId=…&fileName=…`, same `authorization`
   header), and both values come straight from the list payload
   (`productFileId`, `productName`). What no capture exercises is a model the
   vendor has since removed: that answer is reported as the vendor's status code
   rather than translated into "this file is gone".
10. **Which files need the site's session.** Answered for the PCB package, and
    answered *no* for the token: `/files/pcbfile/…` demands the browser session
    (§3, probed 2026-12-10). The PCBA (`file1.huaqiu.com`) and 3D
    (`www.hq3dp.cn`) file routes could not be exercised — this account carries no
    PCBA or 3D orders — so they stream when the vendor allows it and hand off
    when it does not; only the PCB refusal is observed.
11. **Whether a hidden frame can keep the session.** The priming frame is a
    third-party context (a localhost panel framing `www.hqpcb.com`) and it is the
    same mechanism the in-app order tab already uses, which is why a download
    works after that tab has been opened. The desktop's Chromium stores the
    cookies it receives there; a future build that blocks third-party cookies
    would make priming a no-op and leave the previous behaviour — the vendor's
    `Access Forbidden` page. One click on the desktop tells which of the two is
    happening.

## 10. Known limitations

- No order detail route on the vendor side is used, so the user finishes an
  action (pay, upload, confirm) on the vendor's site, not here — by design.
- Downloads are streamed once: no resume, no range requests, no progress bar. A
  handle older than 30 minutes needs a list refresh before it works again.
- The first download of each category waits for the priming page (usually under a
  second, at most 4 s). Later downloads in the same 10 minutes start at once.
- A PCB package is not streamed. Its backend authorises by the site's own browser
  session, so a click ends at the vendor's file address instead (see §3), and a
  browser that is signed out there — or an order that is 失效/未付款 — shows the
  vendor's own refusal rather than a file.
- The 3D detail view is item-level but read-only summary; per-item status history
  is not in the payload.
- `加载更多` is per category; a category that failed must be refreshed once the
  failure is resolved (there is no automatic retry loop).
- The handoff leaves the token in the browser tab's URL until the vendor consumes
  it, and the vendor page's own subresource requests may carry it as a referrer.
  That is the vendor's existing SSO design, not something this integration can
  remove; we only avoid adding to it (`no-store`, no referrer on our redirect, no
  copy kept in the panel).
- Refresh is manual; there is no polling or push. A 45 s cache keeps tab switches
  from re-hitting the vendors on every click.

## 11. Future work

1. Capture the missing lifecycle states (see the mapping doc §6) and promote the
   label rules from *assumed* to *verified*.
2. Verify PCB pagination with a real second page and drop the optimistic branch.
3. Verify §4.3 end to end on the desktop: does the `?token=` handoff leave a
   session that survives a reload, and is it shared with the PCBA/3D hosts? If it
   is not, the handoff may need a per-host step or an SSO route instead.
4. If the vendor exposes an order detail endpoint, replace the list-page link with
   a real deep link (still allow-listed, still token-free).
5. Optional: a "只看未支付" filter once payment semantics are verified for all
   three providers.
6. Optional: surface a "文件已失效" message for a `404` on the 3D file route, once
   the vendor's answer for a removed model is captured.
