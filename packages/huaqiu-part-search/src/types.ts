/**
 * Normalized domain models for Huaqiu part search.
 *
 * These types are the **public contract** of `@huaqiu/part-search`. They are
 * deliberately decoupled from the raw Huaqiu wire protocol so that consumers
 * (HQ Edge, `@huaqiu/huaqiu-client`, DSH) never see the raw Huaqiu field
 * names (`desc`, `huaqiu_pn`, `manufacturer_id`, `cateList`, etc.).
 *
 * Field renaming reference:
 *   desc             → query     (search input)
 *   pageNum          → page
 *   result           → items
 *   manufacturer_id  → manufacturer.id
 *   huaqiu_pn        → huaqiuPn
 *   cadUrlList       → models (typed via EdaModels)
 *   cateList         → categories
 *   groupAttrInfoVOList → attributes (flattened)
 *   fileInfoVOList   → documents
 *   imageInfoVOList  → images
 *
 * @module @huaqiu/part-search/types
 */

/** A single manufacturer / vendor identification pair. */
export interface PartManufacturer {
  id?: string;
  name: string;
}

/** A category node (Huaqiu returns a two-level path for each part). */
export interface PartCategory {
  id?: string;
  name: string;
  /** Display name when available (often English; the canonical name is zh). */
  displayName?: string;
  parentId?: string;
  level?: number;
}

/** A flattened attribute, regardless of which Huaqiu group it came from. */
export interface PartAttribute {
  /** Stable short name when Huaqiu provided one (e.g. `supply_voltage`). */
  shortName?: string;
  /** Human-readable name (typically zh; falls back to displayName). */
  name: string;
  value: string;
  /** Huaqiu attribute group, e.g. `Function`, `Physical`, `Compliance`. */
  group?: string;
}

/** A document attached to a part (typically a datasheet). */
export interface PartDocument {
  type: string;
  url: string;
  fileName?: string;
  vendor?: string;
}

/** An image attached to a part. */
export interface PartImage {
  url: string;
  vendor?: string;
}

/** A user-visible tag for a part (e.g. "128KB Flash", "100MHz"). */
export interface PartTag {
  label: string;
  type?: string;
}

/** A single EDA model reference (symbol / footprint / 3D / simulation). */
export interface EdaModel {
  /** Absolute URL to download the model file. */
  url: string;
  /** Original file name when Huaqiu supplied one (e.g. `ST_WLCSP-36_Die458`). */
  fileName?: string;
  /** Format hint, e.g. `kicad_sym`, `kicad_mod`. */
  format?: string;
  /** Huaqiu vendor id (numeric, e.g. 32 = KiCad native). */
  vendorId?: number;
}

/** All EDA models associated with a part. At most one of each kind. */
export interface EdaModels {
  symbol?: EdaModel;
  footprint?: EdaModel;
  model3d?: EdaModel;
  simulation?: EdaModel;
}

/** A single price-break tier in a supply offer. */
export interface PriceBreak {
  breakMin?: number;
  breakMax?: number | null;
  /** Localized price; Huaqiu returns one per supported currency. */
  prices: Partial<Record<SupportedCurrency, number | null>>;
}

/** Currencies Huaqiu returns price breaks in. */
export type SupportedCurrency =
  | "usd"
  | "rmb"
  | "cny"
  | "cad"
  | "eur"
  | "aud"
  | "jpy"
  | "gbp";

/** A supply-chain offer for a part. A single part may have several offers. */
export interface SupplyOffer {
  mpn: string;
  manufacturerId: string;

  vendor?: string;
  vendorName?: string;
  sku?: string;

  stock?: number;
  quantity?: number;
  moq?: number;
  /** Huaqiu exposes this as `factoryLeadDays`. */
  leadTimeDays?: number;

  distributorUrl?: string;

  currency?: string;

  priceBreaks: PriceBreak[];

  authorizedDealer?: boolean;
  recommended?: boolean;
}

/** A search hit — compact, selection-oriented. */
export interface PartSummary {
  mpn: string;
  manufacturer: PartManufacturer;
  huaqiuPn?: string;
  category?: PartCategory;
  package?: string;
  description?: string;
  datasheetUrl?: string;
  imageUrl?: string;

  hasSymbol: boolean;
  hasFootprint: boolean;
  has3dModel: boolean;
  hasSimulationModel: boolean;
}

/** A single page of search results. */
export interface PartSearchPage {
  page: number;
  pageSize: number;
  pages: number;
  total: number;
  items: PartSummary[];
}

/** A canonical, fully detailed part. */
export interface Part {
  mpn: string;
  manufacturer: PartManufacturer;
  huaqiuPn?: string;
  description?: string;
  package?: string;
  lifecycle?: string;
  categories: PartCategory[];
  attributes: PartAttribute[];
  documents: PartDocument[];
  images: PartImage[];
  models: EdaModels;
  tags: PartTag[];
}

/** Identifier for a part, used for detail / model / supply-chain lookups. */
export interface PartIdentifier {
  manufacturerId: string;
  mpn: string;
}

/** Requirements that filter the search results (EDA models present, etc.). */
export interface PartSearchRequirements {
  symbol?: boolean;
  footprint?: boolean;
  model3d?: boolean;
  simulation?: boolean;
  supplier?: boolean;
}

/** Options for `PartSearchService.searchParts`. */
export interface SearchPartsOptions {
  /** Free-text query (Huaqiu `desc` field — fuzzy keyword match). */
  query: string;
  /** 1-based page index. */
  page?: number;
  /** Page size; clamped to `[1, 50]`. */
  pageSize?: number;
  /** When true, only return parts that have any EDA model. */
  requireEdaModel?: boolean;
  /** Fine-grained model requirements. */
  requirements?: PartSearchRequirements;
  /** ISO 639-1 language code, default `zh`. */
  language?: string;
}

/** Public configuration for the part-search client. */
export interface PartSearchClientOptions {
  /**
   * Upstream Huaqiu base URL. Defaults to `https://kiapi.eda.cn`. Production
   * deployments should NOT override this without an explicit reason — the
   * package restricts the upstream host to the configured value.
   */
  baseUrl?: string;
  /** Default language for the `x-language` header. */
  language?: string;
  /** Per-request timeout in milliseconds. Default 15s. */
  timeoutMs?: number;
  /**
   * Optional fetch implementation. Tests stub this; production leaves it
   * undefined to use the global `fetch`.
   */
  fetch?: typeof fetch;
  /** Optional diagnostic logger. When omitted, all logging is suppressed. */
  logger?: PartSearchLogger;
}

/** Minimal logger interface compatible with pino/console. */
export interface PartSearchLogger {
  debug(msg: string, data?: Record<string, unknown>): void;
  info(msg: string, data?: Record<string, unknown>): void;
  warn(msg: string, data?: Record<string, unknown>): void;
  error(msg: string, data?: Record<string, unknown>): void;
}

/** No-op logger used when none is provided. */
export const noopLogger: PartSearchLogger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};
