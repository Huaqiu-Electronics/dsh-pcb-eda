/**
 * Domain operations for Huaqiu part search.
 *
 * Each operation maps the public domain API (in `types.ts`) onto the raw
 * client (`client.ts`) + normalizer (`normalize.ts`). They form the
 * implementation of `PartSearchService`.
 *
 * @module @huaqiu/part-search/operations
 */
import { HqPartApiClient } from "./client.js";
import { PartNotFoundError, PartSearchError } from "./errors.js";
import {
  normalizePart,
  normalizeSearchPage,
  normalizeSupplyOffer,
  type SearchHitContext,
} from "./normalize.js";
import type {
  Part,
  PartIdentifier,
  PartSearchPage,
  SearchPartsOptions,
  SupplyOffer,
} from "./types.js";

/** Clamp a page size to the Huaqiu-supported range. */
export function clampPageSize(value: number | undefined, fallback = 10): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const i = Math.floor(value);
  if (i < 1) return 1;
  if (i > 50) return 50;
  return i;
}

/** Build the Huaqiu `queryPage` body from the public search options. */
export function buildQueryPageInput(
  options: SearchPartsOptions,
): import("./client.js").QueryPageInput {
  if (typeof options.query !== "string" || options.query.trim().length === 0) {
    throw new PartSearchError("search: `query` is required and must be a non-empty string");
  }
  if (options.query.length > 200) {
    throw new PartSearchError(`search: query too long (${options.query.length} > 200)`);
  }

  const page = options.page ?? 1;
  const pageSize = clampPageSize(options.pageSize, 10);

  const requirements = options.requirements ?? {};
  // The Huaqiu `haveEdaModel` flag is a single coarse boolean. The API
  // contract defaults `requireEdaModel` to `true` — when the caller omits
  // it, we filter to parts that have at least one EDA model. If the caller
  // explicitly sets `requireEdaModel: false`, search across all parts.
  // Any specific model requirement (symbol/footprint/3d/sim) also implies
  // `haveEdaModel: 1` since those are subsets of "has EDA model".
  const requireEdaModel = options.requireEdaModel ?? true;
  const anyModelRequested =
    requireEdaModel ||
    !!(requirements.symbol ||
      requirements.footprint ||
      requirements.model3d ||
      requirements.simulation);

  return {
    desc: options.query,
    pageNum: page,
    pageSize,
    haveEdaModel: anyModelRequested ? 1 : 0,
    have3dModel: requirements.model3d ? 1 : 0,
    haveSimModel: requirements.simulation ? 1 : 0,
    haveSupplierModel: requirements.supplier ? 1 : 0,
    data: [],
  };
}

/** Execute a search against the raw client and normalize the response. */
export async function executeSearch(
  client: HqPartApiClient,
  options: SearchPartsOptions,
): Promise<PartSearchPage> {
  const input = buildQueryPageInput(options);
  const response = await client.queryPage(input, options.language);
  // Pass the caller's model-requirement context into the normalizer so each
  // hit's hasSymbol/hasFootprint/... flags reflect what Huaqiu actually
  // filtered on (the search hits don't carry the flags directly).
  const hitContext: SearchHitContext = {
    requireEdaModel: options.requireEdaModel ?? true,
    requirements: options.requirements
      ? {
          symbol: options.requirements.symbol,
          footprint: options.requirements.footprint,
          model3d: options.requirements.model3d,
          simulation: options.requirements.simulation,
          supplier: options.requirements.supplier,
        }
      : undefined,
  };
  return normalizeSearchPage(response, {
    requestedPage: input.pageNum,
    requestedPageSize: input.pageSize,
    hitContext,
  });
}

/** Resolve a normalized Part from the Huaqiu productDetail endpoint. */
export async function executeGetPart(
  client: HqPartApiClient,
  input: PartIdentifier,
  language?: string,
): Promise<Part> {
  const response = await client.productDetail({
    manufacturer_id: input.manufacturerId,
    mpn: input.mpn,
  }, language);
  const result = response.result;
  // Treat null, undefined, empty object, or non-object as not found —
  // the upstream sometimes returns {} for unknown parts.
  if (result === null || result === undefined || typeof result !== "object" || !("mpn" in result)) {
    throw new PartNotFoundError(
      `Part not found: manufacturerId=${input.manufacturerId}, mpn=${input.mpn}`,
      { manufacturerId: input.manufacturerId, mpn: input.mpn },
    );
  }
  return normalizePart(result);
}

/**
 * Resolve supply-chain offers for one or more parts. Huaqiu accepts a batched
 * request — we surface the same interface so callers do not need to learn the
 * Huaqiu-specific `manufacturerId-mpn` key format.
 */
export async function executeGetSupplyChain(
  client: HqPartApiClient,
  parts: readonly PartIdentifier[],
): Promise<SupplyOffer[]> {
  if (parts.length === 0) return [];
  const keys = parts.map((p) => `${p.manufacturerId}-${p.mpn}`);
  const response = await client.searchSupplyChain(keys);
  const out: SupplyOffer[] = [];
  for (const raw of response.result ?? []) {
    if (!raw || typeof raw !== "object") continue;
    const normalized = normalizeSupplyOffer(raw);
    if (normalized) out.push(normalized);
  }
  return out;
}
