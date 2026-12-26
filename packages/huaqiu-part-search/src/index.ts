/**
 * `@huaqiu/part-search` — Huaqiu part-search client + domain service.
 *
 * This package is the **single implementation** of the Huaqiu public part-search
 * API integration. It exposes two layers:
 *
 *   - `HqPartApiClient`  — raw wire-protocol client (Zod-parsed, unnormalized).
 *   - `PartSearchService` — normalized domain operations used by HQ Edge /
 *     `@huaqiu/huaqiu-client` / anything else that wants the normalized model.
 *
 * Consumers should depend on `PartSearchService` (or the convenience helpers
 * `searchParts`, `getPart`, `getSupplyChain`, `downloadEdaModels`). The raw
 * client is exported only for advanced/test use.
 *
 * @module @huaqiu/part-search
 */
import { HqPartApiClient } from "./client.js";
import {
  executeGetPart,
  executeGetSupplyChain,
  executeSearch,
} from "./operations.js";
import type {
  Part,
  PartIdentifier,
  PartSearchClientOptions,
  PartSearchPage,
  SearchPartsOptions,
  SupplyOffer,
} from "./types.js";

export * from "./types.js";
export * from "./errors.js";
export * from "./schemas.js";
export * from "./normalize.js";
export * from "./eda-models.js";
export { HqPartApiClient } from "./client.js";
export {
  HUAQIU_DEFAULT_BASE_URL,
  HUAQIU_DEFAULT_LANGUAGE,
  HUAQIU_DEFAULT_TIMEOUT_MS,
  HUAQIU_ENDPOINTS,
  HUAQIU_SUCCESS_CODE,
} from "./client.js";
export { clampPageSize, buildQueryPageInput } from "./operations.js";

/**
 * Domain service — the public API of `@huaqiu/part-search`.
 *
 * Owns the normalized model: every method returns a typed object from
 * `types.ts`, never raw Huaqiu JSON. HQ Edge, `@huaqiu/huaqiu-client`, and
 * (transitively) the DSH plugin all consume this service.
 *
 * The service is runtime-independent: it does NOT know about Express, DSH,
 * HQ EDA gRPC, or skills. It only depends on a `fetch` implementation.
 */
export class PartSearchService {
  private readonly client: HqPartApiClient;

  constructor(options: PartSearchClientOptions = {}) {
    this.client = new HqPartApiClient(options);
  }

  /** Search parts by keyword. Returns a normalized page of summaries. */
  async searchParts(options: SearchPartsOptions): Promise<PartSearchPage> {
    return await executeSearch(this.client, options);
  }

  /** Get the canonical detailed part (attributes, docs, models, tags). */
  async getPart(input: PartIdentifier, language?: string): Promise<Part> {
    return await executeGetPart(this.client, input, language);
  }

  /** Get supply-chain offers for one or more parts (batched). */
  async getSupplyChain(parts: readonly PartIdentifier[]): Promise<SupplyOffer[]> {
    return await executeGetSupplyChain(this.client, parts);
  }

  /** Access the underlying raw client (advanced / test use only). */
  get raw(): HqPartApiClient {
    return this.client;
  }
}

/**
 * Convenience factory. Creates a `PartSearchService` with the given options.
 * Equivalent to `new PartSearchService(options)`.
 */
export function createPartSearchService(
  options: PartSearchClientOptions = {},
): PartSearchService {
  return new PartSearchService(options);
}
