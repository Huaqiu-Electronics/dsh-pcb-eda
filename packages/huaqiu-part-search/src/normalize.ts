/**
 * Normalize raw Huaqiu responses to the typed domain model.
 *
 * Every `normalize*` function takes the **already Zod-parsed** raw shape (so
 * the structure is guaranteed) and returns the public domain model. The
 * normalizer is the ONLY module that knows how Huaqiu fields map to the
 * domain — anything outside `normalize.ts` should never reference raw
 * Huaqiu field names like `huaqiu_pn` or `cadUrlList`.
 *
 * @module @huaqiu/part-search/normalize
 */
import type {
  EdaModel,
  EdaModels,
  Part,
  PartAttribute,
  PartCategory,
  PartDocument,
  PartImage,
  PartSummary,
  PartTag,
  PriceBreak,
  SupportedCurrency,
  SupplyOffer,
} from "./types.js";
import { PartSearchValidationError } from "./errors.js";
import type {
  DetailAttr,
  DetailCad,
  DetailCategory,
  DetailFile,
  DetailImage,
  DetailTag,
  ProductDetailResult,
  QueryPageResponse,
  SearchHitObject,
  SupplyOfferRaw,
  SupplyPriceRaw,
} from "./schemas.js";

/** Default scheme to prepend to Huaqiu "//host/path" image/datasheet URLs. */
export const HQ_DEFAULT_SCHEME = "https:";

/** Normalize a Huaqiu URL: prepend `https:` to `//host/...` and upgrade `http://` to `https://`. */
export function normalizeUrl(url: string | undefined | null): string | undefined {
  if (typeof url !== "string" || url.length === 0) return undefined;
  const trimmed = url.trim();
  if (trimmed.startsWith("//")) return HQ_DEFAULT_SCHEME + trimmed;
  // Upgrade insecure http: URLs to https: — mixed schemes erode trust and
  // cause browser mixed-content warnings when rendered in EDA tools.
  if (trimmed.startsWith("http://")) return "https://" + trimmed.slice(7);
  return trimmed;
}

/** Manufacturer pair from a Huaqiu search hit / detail result. */
function normalizeManufacturer(name: string | undefined, id: string | number | undefined) {
  const manufacturerName = (name ?? "").toString().trim();
  const mid = id === undefined ? undefined : id.toString();
  return {
    id: mid && mid.length > 0 ? mid : undefined,
    name: manufacturerName,
  };
}

/** Category node from a search hit (flat) or a detail `cateList` entry. */
function normalizeSearchCategory(hit: SearchHitObject): PartSummary["category"] {
  const name = (hit.category ?? "").toString().trim();
  if (name.length === 0 && hit.category_id === undefined) return undefined;
  return {
    id: hit.category_id === undefined ? undefined : hit.category_id.toString(),
    name,
  };
}

function normalizeDetailCategory(c: DetailCategory): PartCategory {
  const name = (c.cateName ?? "").toString().trim();
  const displayName = (c.cateDisplayName ?? "").toString().trim();
  return {
    id: c.cateId === undefined ? undefined : c.cateId.toString(),
    name,
    displayName: displayName.length > 0 ? displayName : undefined,
    parentId: c.parentId === undefined ? undefined : c.parentId.toString(),
    level: c.level,
  };
}

function normalizeAttribute(a: DetailAttr): PartAttribute | null {
  const name =
    (a.attrName ?? a.attrNameCN ?? "").toString().trim() ||
    (a.attrShortName ?? "").toString().trim();
  const value = (a.attrValue ?? "").toString().trim();
  if (name.length === 0 && value.length === 0) return null;
  return {
    shortName: a.attrShortName && a.attrShortName.length > 0 ? a.attrShortName : undefined,
    name,
    value,
    group: a.attrGroupName,
  };
}

/**
 * Flatten the `groupAttrInfoVOList[]` structure. Huaqiu nests attributes inside
 * groups (`{ attrGroupName: "Function", attrInfoVO: [...] }`); we surface a
 * single `attributes[]` array with the group preserved per entry.
 */
export function normalizeAttributes(
  rawGroups: unknown[],
): PartAttribute[] {
  const out: PartAttribute[] = [];
  for (const g of rawGroups) {
    if (!g || typeof g !== "object") continue;
    const group = g as { attrGroupName?: string; attrInfoVO?: unknown[] };
    const infoList = Array.isArray(group.attrInfoVO) ? group.attrInfoVO : [];
    for (const raw of infoList) {
      if (!raw || typeof raw !== "object") continue;
      const a = raw as DetailAttr;
      const normalized = normalizeAttribute(a);
      if (normalized) {
        if (!normalized.group && group.attrGroupName) {
          normalized.group = group.attrGroupName;
        }
        out.push(normalized);
      }
    }
  }
  return out;
}

function normalizeDocument(f: DetailFile): PartDocument | null {
  const url = normalizeUrl(f.fileUrl);
  if (!url) return null;
  return {
    type: (f.fileType ?? "Datasheet").toString(),
    url,
    fileName: f.fileName && f.fileName.length > 0 ? f.fileName : undefined,
    vendor: f.vendor,
  };
}

function normalizeImage(i: DetailImage): PartImage | null {
  const url = normalizeUrl(i.imageUrl);
  if (!url) return null;
  return { url, vendor: i.vendor };
}

function normalizeTag(t: DetailTag): PartTag | null {
  const label = (t.label ?? t.name ?? "").toString().trim();
  if (label.length === 0) return null;
  return { label, type: t.tag };
}

const CAD_TYPE_ALIASES: Record<string, keyof EdaModels> = {
  symbol: "symbol",
  footprint: "footprint",
  "3d": "model3d",
  "3dmodel": "model3d",
  model3d: "model3d",
  sim: "simulation",
  simulation: "simulation",
  simmodel: "simulation",
};

/** Derive a format label from the model file URL extension (fallback when fileType is absent). */
function deriveFormatFromUrl(url: string): string | undefined {
  const lower = url.toLowerCase().split("?")[0].split("#")[0];
  if (lower.endsWith(".kicad_sym")) return "kicad_sym";
  if (lower.endsWith(".kicad_mod")) return "kicad_mod";
  if (lower.endsWith(".step") || lower.endsWith(".stp")) return "step";
  if (lower.endsWith(".wrl") || lower.endsWith(".vrml")) return "vrml";
  if (lower.endsWith(".obj")) return "obj";
  if (lower.endsWith(".igs") || lower.endsWith(".iges")) return "iges";
  return undefined;
}

function normalizeCad(c: DetailCad): { key: keyof EdaModels; model: EdaModel } | null {
  const url = normalizeUrl(c.fileUrl);
  if (!url) return null;
  const rawType = (c.type ?? "").toString().toLowerCase().trim();
  const key = CAD_TYPE_ALIASES[rawType];
  if (!key) return null;
  // Prefer the explicit fileType from the API; fall back to deriving from
  // the URL extension (Huaqiu often leaves fileType null in practice).
  const format =
    (c.fileType && c.fileType.length > 0 ? c.fileType : undefined) ??
    deriveFormatFromUrl(url);
  return {
    key,
    model: {
      url,
      fileName: c.fileName && c.fileName.length > 0 ? c.fileName : undefined,
      format,
      vendorId: typeof c.vendorId === "number" ? c.vendorId : undefined,
    },
  };
}

/** Build an `EdaModels` from a `cadUrlList[]` plus optional `simUrlList[]`. */
export function normalizeEdaModels(
  cadList: readonly DetailCad[],
  simList?: readonly unknown[],
): EdaModels {
  const out: EdaModels = {};
  for (const c of cadList) {
    const n = normalizeCad(c);
    if (n && !out[n.key]) out[n.key] = n.model;
  }
  // Huaqiu exposes simulation URLs in a separate `simUrlList[]` whose shape is
  // not stable — accept any object with a `fileUrl`/`url` field and route it
  // to the `simulation` slot if not already set.
  if (!out.simulation && Array.isArray(simList)) {
    for (const s of simList) {
      if (!s || typeof s !== "object") continue;
      const url = normalizeUrl(
        (s as { fileUrl?: string; url?: string }).fileUrl ??
          (s as { url?: string }).url,
      );
      if (url) {
        out.simulation = { url };
        break;
      }
    }
  }
  return out;
}

/** Context about the original search request, threaded into hit normalization. */
export interface SearchHitContext {
  /** Value of `requireEdaModel` the caller originally used. */
  requireEdaModel?: boolean;
  /** Fine-grained model requirements the caller originally set. */
  requirements?: Readonly<{
    symbol?: boolean;
    footprint?: boolean;
    model3d?: boolean;
    simulation?: boolean;
    supplier?: boolean;
  }>;
}

/** Convert a Huaqiu `queryPage` envelope into the search-result page. */
export function normalizeSearchPage(
  response: QueryPageResponse,
  options: {
    requestedPage?: number;
    requestedPageSize?: number;
    /** Context about the original search request, threaded into each hit. */
    hitContext?: SearchHitContext;
  } = {},
): import("./types.js").PartSearchPage {
  // result may be null, undefined, or a non-array when the upstream is
  // degraded — coerce to [] so the normalizer never sees a bad shape.
  const hits = Array.isArray(response.result) ? response.result : [];
  const page =
    typeof response.pageNum === "number"
      ? response.pageNum
      : options.requestedPage ?? 1;
  const pageSize =
    typeof response.pageSize === "number"
      ? response.pageSize
      : options.requestedPageSize ?? hits.length;
  const pages = typeof response.pages === "number" ? response.pages : 0;
  const total = typeof response.total === "number" ? response.total : hits.length;
  const ctx = options.hitContext ?? {};

  // Filter out malformed rows (null entries, objects without an `mpn`).
  const items: import("./types.js").PartSummary[] = [];
  for (const hit of hits) {
    if (!hit || typeof hit !== "object") continue;
    const mpn = (hit as { mpn?: unknown }).mpn;
    if (typeof mpn !== "string" || mpn.length === 0) continue;
    items.push(normalizeSearchHit(hit as SearchHitObject, ctx));
  }
  return { page, pageSize, pages, total, items };
}

/** Convert a Huaqiu search hit into the compact summary shape. */
export function normalizeSearchHit(
  hit: SearchHitObject,
  ctx: SearchHitContext = {},
): PartSummary {
  const description = (hit.Description ?? "").toString().trim();
  const category = normalizeSearchCategory(hit);
  const attrs = Array.isArray(hit.attrs) ? hit.attrs : [];
  // If the search hit carries an attrs[] with a "Description" row, prefer the
  // Description field; fall back to the attrs Description row.
  let descFromAttrs: string | undefined;
  for (const a of attrs) {
    const label = (a.name_display ?? a.name ?? "").toString().trim().toLowerCase();
    if (label === "description" && a.value_display) {
      descFromAttrs = a.value_display.toString().trim();
      break;
    }
  }

  const manufacturer = normalizeManufacturer(hit.manufacturer, hit.manufacturer_id);
  const datasheetUrl = normalizeUrl(hit.Datasheet);
  const imageUrl = normalizeUrl(hit.image);

  // ── Model-availability flags ──────────────────────────────────────────
  // The search API filters server-side: `haveEdaModel=1` means the returned
  // parts have EDA models available. Per HQ's data model, "EDA model" means
  // the part has a symbol and/or footprint — these are the EDA model kinds
  // that the coarse filter guarantees. When the filter is active (the
  // default), we set both flags to `true` — the detail endpoint is the
  // authoritative source for the exact model list, but the search can
  // reliably signal availability so clients don't need a per-part
  // round-trip just to discover whether models exist.
  //
  // Per user note: HQ never has simulation models, and 3D models are not
  // guaranteed by the EDA model filter. Only set those when explicitly
  // requested via `requirements`.
  const req = ctx.requirements ?? {};
  const edaModelFiltered = ctx.requireEdaModel ?? true; // default true
  const hasSymbol = edaModelFiltered || !!req.symbol;
  const hasFootprint = edaModelFiltered || !!req.footprint;
  const has3dModel = !!req.model3d;           // never implied by EDA filter
  const hasSimulationModel = false;            // HQ never has simulation models

  return {
    // `mpn` is `string | undefined` per the Zod schema, but `normalizeSearchHit`
    // is only called from `normalizeSearchPage` after the caller has verified
    // `mpn` is a non-empty string. The non-null assertion is safe here.
    mpn: hit.mpn!,
    manufacturer,
    huaqiuPn: hit.huaqiu_pn,
    category,
    package: (hit.package ?? "").toString().trim() || undefined,
    description: description.length > 0 ? description : descFromAttrs,
    datasheetUrl,
    imageUrl,
    hasSymbol,
    hasFootprint,
    has3dModel,
    hasSimulationModel,
  };
}

/** Convert the `productDetail` result into the canonical Part. */
export function normalizePart(result: ProductDetailResult): Part {
  const manufacturer = normalizeManufacturer(result.mfg, result.mfgId);
  const categories = (result.cateList ?? []).map(normalizeDetailCategory);
  const attributes = normalizeAttributes(
    Array.isArray(result.groupAttrInfoVOList) ? result.groupAttrInfoVOList : [],
  );
  const documents: PartDocument[] = [];
  for (const f of result.fileInfoVOList ?? []) {
    const d = normalizeDocument(f);
    if (d) documents.push(d);
  }
  const images: PartImage[] = [];
  for (const i of result.imageInfoVOList ?? []) {
    const img = normalizeImage(i);
    if (img) images.push(img);
  }
  const models = normalizeEdaModels(
    result.cadUrlList ?? [],
    result.simUrlList,
  );
  const tags: PartTag[] = [];
  for (const t of result.edaTagVOList ?? []) {
    const tag = normalizeTag(t);
    if (tag) tags.push(tag);
  }
  const lifecycle = (result.lifecycle ?? "").toString().trim();
  const pkg = (result.mfPackageCode && result.mfPackageCode.length > 0
    ? result.mfPackageCode
    : undefined);

  return {
    mpn: result.mpn,
    manufacturer,
    huaqiuPn: result.huaqiu_pn,
    description: (result.description ?? "").toString().trim() || undefined,
    package: pkg ?? undefined,
    lifecycle: lifecycle.length > 0 ? lifecycle : undefined,
    categories,
    attributes,
    documents,
    images,
    models,
    tags,
  };
}

const CURRENCY_KEYS = [
  "usd",
  "rmb",
  "cny",
  "cad",
  "eur",
  "aud",
  "jpy",
  "gbp",
] as const;

/** Normalize a single Huaqiu price-break tier. */
export function normalizePriceBreak(raw: SupplyPriceRaw): PriceBreak {
  const prices: Partial<Record<SupportedCurrency, number | null>> = {};
  for (const key of CURRENCY_KEYS) {
    const v = raw[key];
    if (typeof v === "number") prices[key] = v;
    else if (v === null) prices[key] = null;
  }
  return {
    breakMin: typeof raw.breakMin === "number" ? raw.breakMin : undefined,
    breakMax: raw.breakMax === undefined ? undefined : raw.breakMax,
    prices,
  };
}

/** Normalize a single supply offer. */
export function normalizeSupplyOffer(raw: SupplyOfferRaw): SupplyOffer | null {
  const mpn = (raw.mpn ?? "").toString().trim();
  const manufacturerId =
    raw.mfgId === undefined ? undefined : raw.mfgId.toString();
  if (mpn.length === 0 || !manufacturerId) return null;

  const priceBreaks = Array.isArray(raw.price) ? raw.price.map(normalizePriceBreak) : [];

  return {
    mpn,
    manufacturerId,
    vendor: raw.vendor,
    vendorName: raw.vendorName,
    sku: raw.sku && raw.sku.length > 0 ? raw.sku : undefined,
    stock: typeof raw.stock === "number" ? raw.stock : undefined,
    quantity: typeof raw.quantity === "number" ? raw.quantity : undefined,
    moq: typeof raw.moq === "number" ? raw.moq : undefined,
    leadTimeDays: typeof raw.factoryLeadDays === "number" ? raw.factoryLeadDays : undefined,
    distributorUrl: normalizeUrl(raw.distributorUrl),
    currency: raw.currencyUnit,
    priceBreaks,
    authorizedDealer: toBool(raw.isAuthorizedDealers),
    recommended: toBool(raw.recommend),
  };
}

function toBool(v: number | boolean | undefined): boolean | undefined {
  if (v === undefined) return undefined;
  if (typeof v === "boolean") return v;
  return v === 1;
}

/** Throw a `PartSearchValidationError` with context. Public for callers. */
export function throwValidationError(
  message: string,
  context: import("./errors.js").PartSearchErrorContext = {},
): never {
  throw new PartSearchValidationError(message, context);
}
