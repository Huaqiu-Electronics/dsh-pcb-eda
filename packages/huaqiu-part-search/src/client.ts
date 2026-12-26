/**
 * Raw Huaqiu API client.
 *
 * This layer knows the EXACT Huaqiu wire protocol — endpoints, request body
 * shape, response envelope, language header. It returns raw responses typed
 * via the TS interfaces in `schemas.ts` (no Zod runtime validation — the
 * upstream API is too unstable for strict schema validation). It does NOT
 * normalize to the public domain model — that is `normalize.ts`'s job.
 *
 * Only `PartSearchService` (the domain service) calls into this layer.
 * Consumers of `@huaqiu/part-search` should NEVER use `HqPartApiClient`
 * directly — the public API is `PartSearchService` (see `index.ts`).
 *
 * @module @huaqiu/part-search/client
 */
import {
  PartSearchApiError,
  PartSearchHttpError,
} from "./errors.js";
import type {
  ProductDetailResponse,
  QueryPageResponse,
  SearchSupplyChainResponse,
} from "./schemas.js";
import type { PartSearchClientOptions, PartSearchLogger } from "./types.js";
import { noopLogger } from "./types.js";

/** Hardcoded Huaqiu base URL. */
export const HUAQIU_DEFAULT_BASE_URL = "https://kiapi.eda.cn";

/** Default headers to match the original Huaqiu web API (eda.cn).
 * The `Referer` header is required by the upstream — requests without it
 * may be rejected by the detail/models endpoints even though the search
 * endpoint is more lenient. */
const HUAQIU_DEFAULT_HEADERS: Record<string, string> = {
  Accept: "application/json, text/plain, */*",
  "Content-Type": "application/json",
  Referer: "https://www.eda.cn/",
};
/** Default per-request timeout (15s). Huaqiu is a public, unauthenticated API. */
export const HUAQIU_DEFAULT_TIMEOUT_MS = 15_000;

/** Default language for the `x-language` header. */
export const HUAQIU_DEFAULT_LANGUAGE = "zh";

/** Endpoint paths (relative to the base URL). */
export const HUAQIU_ENDPOINTS = {
  search: "/api/chiplet/products/kicad/queryPage",
  detail: "/api/chiplet/kicad/productDetail",
  supplyChain: "/api/chiplet/kicad/searchSupplyChain",
} as const;

/** Huaqiu success business code. HTTP 200 + code !== 200000 is a failure. */
export const HUAQIU_SUCCESS_CODE = 200000;

/** Input to `queryPage` (the part-discovery/search endpoint). */
export interface QueryPageInput {
  /** Free-text search keyword (Huaqiu `desc` field). */
  desc: string;
  pageNum?: number;
  pageSize?: number;
  haveEdaModel?: 0 | 1;
  have3dModel?: 0 | 1;
  haveSimModel?: 0 | 1;
  haveSupplierModel?: 0 | 1;
  data?: unknown[];
}

/** Input to `productDetail`. */
export interface ProductDetailInput {
  manufacturer_id: string;
  mpn: string;
}

/** A raw Huaqiu client. NOT the public API. */
export class HqPartApiClient {
  private readonly baseUrl: string;
  private readonly language: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly log: PartSearchLogger;

  constructor(options: PartSearchClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? HUAQIU_DEFAULT_BASE_URL).replace(/\/+$/, "");
    // The package RESTRICTS the upstream host: callers MAY override the base
    // URL (tests do), but they should NOT pass arbitrary per-request URLs to
    // the client — there is no `proxy` capability by design (§25 security).
    this.language = options.language ?? HUAQIU_DEFAULT_LANGUAGE;
    this.timeoutMs = options.timeoutMs ?? HUAQIU_DEFAULT_TIMEOUT_MS;
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.log = options.logger ?? noopLogger;
  }

  /** POST to the search endpoint and return the typed response. */
  async queryPage(input: QueryPageInput, language?: string): Promise<QueryPageResponse> {
    const body: Record<string, unknown> = {
      pageNum: 1,
      pageSize: 10,
      data: [],
      haveEdaModel: 0,
      have3dModel: 0,
      haveSimModel: 0,
      haveSupplierModel: 0,
      ...input,
    };
    const exec = () => this.postJson<QueryPageResponse>(
      HUAQIU_ENDPOINTS.search,
      body,
      { operation: "search" },
      language,
    );
    try {
      return await exec();
    } catch (err) {
      // Retry once for transient HTTP failures (timeout, network blip,
      // upstream 502/503). Do NOT retry business errors — those are
      // deterministic for a given query and retrying just adds latency.
      if (err instanceof PartSearchHttpError) {
        await new Promise((r) => setTimeout(r, 500));
        return await exec();
      }
      throw err;
    }
  }

  /** POST to the product-detail endpoint and return the typed response. */
  async productDetail(input: ProductDetailInput, language?: string): Promise<ProductDetailResponse> {
    return await this.postJson<ProductDetailResponse>(
      HUAQIU_ENDPOINTS.detail,
      input,
      {
        operation: "detail",
        manufacturerId: input.manufacturer_id,
        mpn: input.mpn,
      },
      language,
    );
  }

  /** POST to the supply-chain endpoint and return the typed response. */
  async searchSupplyChain(parts: readonly string[], language?: string): Promise<SearchSupplyChainResponse> {
    return await this.postJson<SearchSupplyChainResponse>(
      HUAQIU_ENDPOINTS.supplyChain,
      // Huaqiu expects a JSON array of `manufacturerId-mpn` keys — NOT a
      // wrapped object. Send the array as the body.
      [...parts],
      { operation: "supply-chain" },
      language,
    );
  }

  /**
   * Internal: build the request, fetch, validate HTTP + business code, and
   * cast the JSON response to the expected TS interface. Throws typed errors
   * on failure. No Zod runtime validation — the upstream API is too unstable
   * for strict schema validation; the normalizer handles defensive coercion.
   *
   * When `language` is provided, it overrides the client-level default for
   * this single request (the `x-language` header). This lets callers like HQ
   * Edge pass per-request language preferences without creating a new client.
   */
  private async postJson<T>(
    path: string,
    body: unknown,
    context: import("./errors.js").PartSearchErrorContext,
    language?: string,
  ): Promise<T> {
    const url = this.baseUrl + path;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const effectiveLanguage = language ?? this.language;

    this.log.debug("Huaqiu API request", {
      url,
      operation: context.operation,
      language: effectiveLanguage,
      body,
    });

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "POST",
        headers: {
          ...HUAQIU_DEFAULT_HEADERS,
          "x-language": effectiveLanguage,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      // AbortController aborts surface as a DOMException named "AbortError".
      // Treat them as timeouts (they are user-configured bounds).
      const isAbort = err instanceof Error && err.name === "AbortError";
      this.log.error("Huaqiu fetch failed", {
        url,
        operation: context.operation,
        isAbort,
        error: String((err as Error)?.message ?? err),
      });
      throw new PartSearchHttpError(
        isAbort
          ? `Huaqiu request timed out after ${this.timeoutMs}ms`
          : `Huaqiu request failed: ${String((err as Error)?.message ?? err)}`,
        { ...context, status: undefined },
      );
    }
    clearTimeout(timer);

    this.log.debug("Huaqiu API response status", {
      url,
      operation: context.operation,
      status: response.status,
      ok: response.ok,
    });

    if (!response.ok) {
      let errText = "";
      try { errText = await response.text(); } catch { /* mock may not impl text() */ }
      this.log.warn("Huaqiu non-2xx response", {
        url,
        operation: context.operation,
        status: response.status,
        bodyPreview: errText.slice(0, 500),
      });
      throw new PartSearchHttpError(
        `Huaqiu HTTP ${response.status}`,
        { ...context, status: response.status },
      );
    }

    let json: unknown;
    try {
      json = await response.json();
    } catch (err) {
      this.log.error("Huaqiu response not valid JSON", {
        url,
        operation: context.operation,
        error: String((err as Error)?.message ?? err),
      });
      throw new PartSearchHttpError(
        `Huaqiu response was not valid JSON: ${String((err as Error)?.message ?? err)}`,
        { ...context, status: response.status },
      );
    }

    // Business envelope: HTTP 200 does NOT mean success. Verify the code.
    const envelope =
      json && typeof json === "object" ? (json as { code?: unknown }) : {};
    if (envelope.code !== undefined && Number(envelope.code) !== HUAQIU_SUCCESS_CODE) {
      const message =
        typeof (json as { message?: unknown }).message === "string"
          ? (json as { message?: string }).message
          : "";
      this.log.warn("Huaqiu business error code", {
        url,
        operation: context.operation,
        code: envelope.code,
        message,
      });
      throw new PartSearchApiError(
        `Huaqiu business code ${String(envelope.code)}${message ? `: ${message}` : ""}`,
        { ...context, code: envelope.code as number | string },
      );
    }

    // No Zod validation — just cast to the expected TS interface.
    // The normalizer handles defensive coercion of null/undefined/missing
    // fields downstream.
    const rawResult = (json as { result?: unknown }).result;
    this.log.debug("Huaqiu response parsed", {
      url,
      operation: context.operation,
      resultType: context.operation === "search"
        ? `array[${Array.isArray(rawResult) ? (rawResult as unknown[]).length : "n/a"}]`
        : typeof rawResult,
      resultIsNull: rawResult === null,
    });
    return json as T;
  }
}
