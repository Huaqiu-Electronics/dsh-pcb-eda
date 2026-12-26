/**
 * TypeScript interfaces for the raw Huaqiu API responses.
 *
 * These interfaces describe the **raw wire protocol** — they are intentionally
 * lenient on optional fields (Huaqiu frequently omits fields rather than
 * returning `null`). They are NOT the public domain model: see `types.ts` and
 * `normalize.ts` for the normalized shape that consumers see.
 *
 * We use plain TS interfaces instead of Zod schemas because the upstream
 * Huaqiu API has too many unstable corner cases (null vs missing vs empty
 * string, extra fields, type drift) that caused repeated schema validation
 * failures. The interfaces shape the data for TypeScript without runtime
 * validation — the normalizer handles defensive coercion.
 *
 * @module @huaqiu/part-search/schemas
 */

// ---------------------------------------------------------------------------
// Shared envelope
// ---------------------------------------------------------------------------

/** Huaqiu's standard envelope: `{ code, message, ...payload }`. */
export interface HuaqiuEnvelope {
  code: number | string;
  message?: string;
  [key: string]: unknown;
}

// ---------------------------------------------------------------------------
// queryPage (search) response
// ---------------------------------------------------------------------------

/** A single attribute row in a search hit (`attrs[]`). */
export interface SearchAttr {
  name?: string | null;
  name_display?: string | null;
  value?: string | null;
  value_display?: string | null;
  [key: string]: unknown;
}

/**
 * A row in `queryPage`'s `result[]`. May be `null` when Huaqiu's database is
 * mid-update — the normalizer filters out null rows.
 */
export interface SearchHitObject {
  mpn?: string;
  manufacturer?: string;
  manufacturer_id?: string | number;
  category?: string;
  category_id?: string | number;
  image?: string;
  sku?: string;
  attrs?: SearchAttr[];
  package?: string;
  Description?: string;
  Datasheet?: string;
  huaqiu_pn?: string;
  Value?: string;
  [key: string]: unknown;
}

/** A search hit row that may be null (garbage/missing data). */
export type SearchHit = SearchHitObject | null;

/** The `queryPage` response payload (envelope fields included). */
export interface QueryPageResponse extends HuaqiuEnvelope {
  pageNum?: number | string;
  pageSize?: number | string;
  pages?: number | string;
  total?: number | string;
  result?: SearchHit[];
  [key: string]: unknown;
}

// ---------------------------------------------------------------------------
// productDetail response
// ---------------------------------------------------------------------------

/** A category node inside `productDetail`'s `cateList[]`. */
export interface DetailCategory {
  cateId?: string | number;
  cateName?: string;
  cateDisplayName?: string;
  parentId?: string | number;
  level?: number;
  [key: string]: unknown;
}

/** A flattened attribute (`groupAttrInfoVOList[].attrInfoVO[]`). */
export interface DetailAttr {
  attrId?: string | number;
  attrGroup?: string | number;
  attrGroupName?: string;
  attrName?: string;
  attrShortName?: string;
  attrValue?: string;
  attrNameCN?: string | null;
  [key: string]: unknown;
}

/** A document row (`fileInfoVOList[]`). */
export interface DetailFile {
  fileType?: string;
  fileName?: string | null;
  fileUrl?: string;
  vendor?: string;
  createTime?: string;
  [key: string]: unknown;
}

/** An image row (`imageInfoVOList[]`). */
export interface DetailImage {
  imageUrl?: string;
  vendor?: string;
  [key: string]: unknown;
}

/** A CAD model row (`cadUrlList[]`). */
export interface DetailCad {
  type?: string;
  fileUrl?: string;
  fileName?: string | null;
  fileType?: string | null;
  vendorId?: number;
  [key: string]: unknown;
}

/** A tag row (`edaTagVOList[]`). */
export interface DetailTag {
  id?: string | number;
  label?: string;
  name?: string;
  tag?: string;
  bizType?: string;
  [key: string]: unknown;
}

/** The `result` object inside `productDetail`'s envelope. */
export interface ProductDetailResult {
  leaderPartId?: string;
  mfgId?: string | number;
  mfg?: string;
  mpn: string;
  description?: string;
  mfPackageCode?: string | null;
  datasheet?: string;
  image?: string;
  lifecycle?: string;
  cateList?: DetailCategory[];
  groupAttrInfoVOList?: unknown[];
  fileInfoVOList?: DetailFile[];
  imageInfoVOList?: DetailImage[];
  cadUrlList?: DetailCad[];
  simUrlList?: unknown[];
  edaTagVOList?: DetailTag[];
  huaqiu_pn?: string;
  [key: string]: unknown;
}

/** The `productDetail` envelope (result is a single object or null). */
export interface ProductDetailResponse extends HuaqiuEnvelope {
  result: ProductDetailResult | null;
  [key: string]: unknown;
}

// ---------------------------------------------------------------------------
// searchSupplyChain response
// ---------------------------------------------------------------------------

/** A single price-break entry inside a supply offer. */
export interface SupplyPriceRaw {
  breakMin?: number;
  breakMax?: number | null;
  usd?: number | null;
  rmb?: number | null;
  cny?: number | null;
  cad?: number | null;
  eur?: number | null;
  aud?: number | null;
  jpy?: number | null;
  gbp?: number | null;
  [key: string]: unknown;
}

/** A single supply offer (`searchSupplyChain`'s `result[]`). */
export interface SupplyOfferRaw {
  vendorPartId?: string | null;
  mpn?: string;
  mfgId?: string | number;
  sku?: string;
  vendor?: string;
  quantity?: number;
  moq?: number;
  factoryLeadDays?: number;
  packing?: string | null;
  distributorUrl?: string;
  price?: SupplyPriceRaw[];
  vendorName?: string;
  stock?: number;
  batchNumber?: string;
  currencyUnit?: string;
  selected?: number | boolean;
  recommend?: number | boolean;
  itemPrice?: number | null;
  isAuthorizedDealers?: number | boolean;
  [key: string]: unknown;
}

/** The `searchSupplyChain` response envelope (result is an array of offers). */
export interface SearchSupplyChainResponse extends HuaqiuEnvelope {
  result?: SupplyOfferRaw[];
  [key: string]: unknown;
}
