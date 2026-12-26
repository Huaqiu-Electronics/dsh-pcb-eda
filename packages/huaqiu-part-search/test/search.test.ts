/**
 * Tests for the search operation (queryPage → normalize).
 *
 * Covers: successful search, pagination, empty result, missing optional
 * fields, malformed entries, business-code failure, HTTP failure, timeout.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { createPartSearchService } from "../src/index.js";
import { PartSearchApiError, PartSearchHttpError } from "../src/errors.js";
import { buildQueryPageInput, clampPageSize } from "../src/operations.js";
import { normalizeUrl } from "../src/normalize.js";
import {
  QUERY_PAGE_BUSINESS_ERROR,
  QUERY_PAGE_EMPTY,
  QUERY_PAGE_MALFORMED,
  QUERY_PAGE_MISSING_OPTIONAL_FIELDS,
  QUERY_PAGE_STM32_TWO_HITS,
} from "./fixtures.js";

/** Stub fetch to return the given response body. */
function stubFetch(response: unknown) {
  const calls: Array<{ url: string; body: unknown }> = [];
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, body: init.body ? JSON.parse(String(init.body)) : null });
    return {
      ok: true,
      status: 200,
      json: async () => response,
    } as Response;
  });
  vi.stubGlobal("fetch", fetchImpl);
  return { calls, fetchImpl };
}

afterEach(() => vi.unstubAllGlobals());

describe("clampPageSize", () => {
  it("returns the fallback for non-numbers", () => {
    expect(clampPageSize(undefined, 7)).toBe(7);
    expect(clampPageSize(NaN)).toBe(10);
    expect(clampPageSize(Infinity)).toBe(10);
  });
  it("clamps to [1, 50]", () => {
    expect(clampPageSize(0)).toBe(1);
    expect(clampPageSize(-5)).toBe(1);
    expect(clampPageSize(51)).toBe(50);
    expect(clampPageSize(1000)).toBe(50);
  });
  it("passes through valid integers", () => {
    expect(clampPageSize(20)).toBe(20);
  });
});

describe("buildQueryPageInput", () => {
  it("rejects an empty query", () => {
    expect(() => buildQueryPageInput({ query: "" })).toThrow(/query.*required/i);
    expect(() => buildQueryPageInput({ query: "   " })).toThrow(/query.*required/i);
  });
  it("rejects a too-long query", () => {
    expect(() => buildQueryPageInput({ query: "x".repeat(201) })).toThrow(/too long/i);
  });
  it("sets haveEdaModel when requireEdaModel is true", () => {
    const input = buildQueryPageInput({ query: "STM32", requireEdaModel: true });
    expect(input.haveEdaModel).toBe(1);
  });
  it("leaves haveEdaModel 0 when requireEdaModel is false", () => {
    const input = buildQueryPageInput({ query: "STM32", requireEdaModel: false });
    expect(input.haveEdaModel).toBe(0);
  });
  it("sets specific model flags from requirements", () => {
    const input = buildQueryPageInput({
      query: "STM32",
      requirements: { symbol: true, footprint: true, model3d: true, simulation: true, supplier: true },
    });
    expect(input.haveEdaModel).toBe(1);
    expect(input.have3dModel).toBe(1);
    expect(input.haveSimModel).toBe(1);
    expect(input.haveSupplierModel).toBe(1);
  });
  it("maps query → desc, page → pageNum, pageSize clamped", () => {
    const input = buildQueryPageInput({ query: "STM32", page: 2, pageSize: 100 });
    expect(input.desc).toBe("STM32");
    expect(input.pageNum).toBe(2);
    expect(input.pageSize).toBe(50);
  });
  it("defaults haveEdaModel to 1 when requireEdaModel is not specified", () => {
    // The API contract says requireEdaModel defaults to true — when omitted,
    // haveEdaModel must be 1 (filter to parts with EDA models).
    const input = buildQueryPageInput({ query: "STM32" });
    expect(input.haveEdaModel).toBe(1);
  });
});

describe("normalizeUrl", () => {
  it("prepends https: to protocol-relative URLs", () => {
    expect(normalizeUrl("//file.elecfans.com/test.pdf")).toBe("https://file.elecfans.com/test.pdf");
  });
  it("upgrades http:// to https://", () => {
    expect(normalizeUrl("http://file.elecfans.com/test.pdf")).toBe("https://file.elecfans.com/test.pdf");
  });
  it("leaves https:// URLs unchanged", () => {
    expect(normalizeUrl("https://www.st.com/datasheet.pdf")).toBe("https://www.st.com/datasheet.pdf");
  });
  it("returns undefined for empty/null/non-string", () => {
    expect(normalizeUrl("")).toBeUndefined();
    expect(normalizeUrl(null)).toBeUndefined();
    expect(normalizeUrl(undefined)).toBeUndefined();
  });
});

describe("PartSearchService.searchParts", () => {
  it("normalizes a successful two-hit search", async () => {
    const { calls } = stubFetch(QUERY_PAGE_STM32_TWO_HITS);
    const ps = createPartSearchService();
    const page = await ps.searchParts({ query: "STM32", page: 1, pageSize: 10 });

    expect(page.page).toBe(1);
    expect(page.pageSize).toBe(10);
    expect(page.pages).toBe(50);
    expect(page.total).toBe(500);
    expect(page.items).toHaveLength(2);

    const first = page.items[0];
    expect(first.mpn).toBe("STM32F410T8Y6TR");
    expect(first.manufacturer.name).toBe("STMicroelectronics");
    expect(first.manufacturer.id).toBe("7189");
    expect(first.huaqiuPn).toBe("G3338974");
    expect(first.category?.id).toBe("1382");
    expect(first.category?.name).toBe("Other Microprocessors");
    expect(first.package).toBeUndefined();
    expect(first.description).toContain("STM32动态效率MCU");
    expect(first.datasheetUrl).toBe("https://file.elecfans.com/web2/M00/27/84/pYYBAGHCidSAW5gIAB-qvHLb9fo910.pdf");
    expect(first.imageUrl).toBe("https://file.elecfans.com/web2/M00/20/D4/pYYBAGGffdaARWG-AAIj7BgK_Kw559.png");

    const second = page.items[1];
    expect(second.package).toBe("QFP48");

    // Verify the request body was constructed correctly.
    expect(calls[0].url).toBe("https://kiapi.eda.cn/api/chiplet/products/kicad/queryPage");
    expect(calls[0].body).toMatchObject({
      desc: "STM32",
      pageNum: 1,
      pageSize: 10,
    });
  });

  it("paginates with custom page + pageSize", async () => {
    const { calls } = stubFetch(QUERY_PAGE_STM32_TWO_HITS);
    const ps = createPartSearchService();
    await ps.searchParts({ query: "STM32", page: 3, pageSize: 25 });
    expect(calls[0].body).toMatchObject({ pageNum: 3, pageSize: 25 });
  });

  it("clamps pageSize to [1, 50]", async () => {
    const { calls } = stubFetch(QUERY_PAGE_STM32_TWO_HITS);
    const ps = createPartSearchService();
    await ps.searchParts({ query: "STM32", pageSize: 1000 });
    expect(calls[0].body).toMatchObject({ pageSize: 50 });
    await ps.searchParts({ query: "STM32", pageSize: 0 });
    expect(calls[1].body).toMatchObject({ pageSize: 1 });
  });

  it("handles an empty result", async () => {
    stubFetch(QUERY_PAGE_EMPTY);
    const ps = createPartSearchService();
    const page = await ps.searchParts({ query: "zzzznotfound" });
    expect(page.items).toEqual([]);
    expect(page.total).toBe(0);
  });

  it("falls back to empty strings / undefined for missing optional fields", async () => {
    stubFetch(QUERY_PAGE_MISSING_OPTIONAL_FIELDS);
    const ps = createPartSearchService();
    const page = await ps.searchParts({ query: "X1" });
    expect(page.items).toHaveLength(1);
    expect(page.items[0].mpn).toBe("X1");
    expect(page.items[0].manufacturer.name).toBe("");
    expect(page.items[0].manufacturer.id).toBeUndefined();
    expect(page.items[0].datasheetUrl).toBeUndefined();
    expect(page.items[0].description).toBeUndefined();
  });

  it("skips malformed entries defensively", async () => {
    stubFetch(QUERY_PAGE_MALFORMED);
    const ps = createPartSearchService();
    const page = await ps.searchParts({ query: "X" });
    expect(page.items).toHaveLength(1);
    expect(page.items[0].mpn).toBe("X1");
  });

  it("rejects business-level failures even when HTTP is 200", async () => {
    stubFetch(QUERY_PAGE_BUSINESS_ERROR);
    const ps = createPartSearchService();
    await expect(ps.searchParts({ query: "X" })).rejects.toMatchObject({
      name: "PartSearchApiError",
      code: 400001,
    });
  });

  it("rejects non-2xx HTTP responses", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 502, json: async () => ({}), text: async () => "" }) as Response));
    const ps = createPartSearchService();
    await expect(ps.searchParts({ query: "X" })).rejects.toMatchObject({
      name: "PartSearchHttpError",
      status: 502,
    });
  });

  it("rejects on timeout (AbortError)", async () => {
    vi.stubGlobal("fetch", vi.fn((_: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        // Simulate AbortController firing after the configured timeout.
        const signal = init.signal as AbortSignal;
        if (signal.aborted) {
          const e = new Error("aborted"); e.name = "AbortError"; throw e;
        }
        signal.addEventListener("abort", () => {
          const e = new Error("aborted"); e.name = "AbortError"; reject(e);
        });
      }),
    ));
    const ps = createPartSearchService({ timeoutMs: 50 });
    await expect(ps.searchParts({ query: "X" })).rejects.toMatchObject({
      name: "PartSearchHttpError",
    });
  });

  it("sends the configured language header", async () => {
    const { fetchImpl } = stubFetch(QUERY_PAGE_STM32_TWO_HITS);
    const ps = createPartSearchService({ language: "en" });
    await ps.searchParts({ query: "STM32" });
    const init = (fetchImpl.mock.calls[0] as unknown[])[1] as RequestInit;
    expect((init.headers as Record<string, string>)["x-language"]).toBe("en");
  });

  it("rejects an empty query before any network call", async () => {
    const fetchImpl = vi.fn();
    vi.stubGlobal("fetch", fetchImpl);
    const ps = createPartSearchService();
    await expect(ps.searchParts({ query: "" })).rejects.toThrow(/query.*required/i);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  // ── Flag propagation: search-hit model flags reflect request context ──
  it("leaves all EDA flags false when no model filters are requested", async () => {
    stubFetch(QUERY_PAGE_STM32_TWO_HITS);
    const ps = createPartSearchService();
    // requireEdaModel: false + no requirements → flags stay false
    const page = await ps.searchParts({ query: "STM32", requireEdaModel: false });
    for (const hit of page.items) {
      expect(hit.hasSymbol).toBe(false);
      expect(hit.hasFootprint).toBe(false);
      expect(hit.has3dModel).toBe(false);
      expect(hit.hasSimulationModel).toBe(false);
    }
  });

  it("sets hasSymbol/hasFootprint true when requireEdaModel is true (default)", async () => {
    stubFetch(QUERY_PAGE_STM32_TWO_HITS);
    const ps = createPartSearchService();
    // requireEdaModel: true means Huaqiu filtered to parts with EDA models.
    // Per HQ's data model, "EDA model" = symbol + footprint availability.
    // 3D and simulation are NOT implied by the EDA filter.
    const page = await ps.searchParts({ query: "STM32", requireEdaModel: true });
    for (const hit of page.items) {
      expect(hit.hasSymbol).toBe(true);
      expect(hit.hasFootprint).toBe(true);
      expect(hit.has3dModel).toBe(false);
      expect(hit.hasSimulationModel).toBe(false);
    }
  });

  it("defaults hasSymbol/hasFootprint true when requireEdaModel is omitted", async () => {
    stubFetch(QUERY_PAGE_STM32_TWO_HITS);
    const ps = createPartSearchService();
    // No requireEdaModel specified → defaults to true → flags are true.
    const page = await ps.searchParts({ query: "STM32" });
    for (const hit of page.items) {
      expect(hit.hasSymbol).toBe(true);
      expect(hit.hasFootprint).toBe(true);
      expect(hit.has3dModel).toBe(false);
      expect(hit.hasSimulationModel).toBe(false);
    }
  });

  it("sets the exact per-kind flags derived from requirements filter", async () => {
    stubFetch(QUERY_PAGE_STM32_TWO_HITS);
    const ps = createPartSearchService();
    const page = await ps.searchParts({
      query: "STM32",
      requirements: { symbol: true, footprint: true },
    });
    for (const hit of page.items) {
      expect(hit.hasSymbol).toBe(true);
      expect(hit.hasFootprint).toBe(true);
      expect(hit.has3dModel).toBe(false);
      expect(hit.hasSimulationModel).toBe(false);
    }
  });

  it("sets model flags when every requirement was requested, except simulation (HQ never has sim models)", async () => {
    stubFetch(QUERY_PAGE_STM32_TWO_HITS);
    const ps = createPartSearchService();
    const page = await ps.searchParts({
      query: "STM32",
      requirements: { symbol: true, footprint: true, model3d: true, simulation: true },
    });
    for (const hit of page.items) {
      expect(hit.hasSymbol).toBe(true);
      expect(hit.hasFootprint).toBe(true);
      expect(hit.has3dModel).toBe(true);
      expect(hit.hasSimulationModel).toBe(false); // HQ never has simulation models
    }
  });

  it("does not set per-kind flags for supplier-only requirements when requireEdaModel is false", async () => {
    stubFetch(QUERY_PAGE_STM32_TWO_HITS);
    const ps = createPartSearchService();
    const page = await ps.searchParts({
      query: "STM32",
      requireEdaModel: false,
      requirements: { supplier: true },
    });
    for (const hit of page.items) {
      expect(hit.hasSymbol).toBe(false);
      expect(hit.hasFootprint).toBe(false);
      expect(hit.has3dModel).toBe(false);
      expect(hit.hasSimulationModel).toBe(false);
    }
  });

  // ── Per-request language (issue #7) ──────────────────────────────────
  it("per-request language overrides the service-level default in the header", async () => {
    const { fetchImpl } = stubFetch(QUERY_PAGE_STM32_TWO_HITS);
    const ps = createPartSearchService({ language: "zh" });
    await ps.searchParts({ query: "STM32", language: "en" });
    const init = (fetchImpl.mock.calls[0] as unknown[])[1] as RequestInit;
    expect((init.headers as Record<string, string>)["x-language"]).toBe("en");
  });

  it("falls back to the service-level language when per-request language is omitted", async () => {
    const { fetchImpl } = stubFetch(QUERY_PAGE_STM32_TWO_HITS);
    const ps = createPartSearchService({ language: "en" });
    await ps.searchParts({ query: "STM32" });
    const init = (fetchImpl.mock.calls[0] as unknown[])[1] as RequestInit;
    expect((init.headers as Record<string, string>)["x-language"]).toBe("en");
  });

  // ── Retry on transient HTTP failures (issue #1) ───────────────────────
  it("retries once on a transient PartSearchHttpError for search", async () => {
    let callCount = 0;
    const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) => {
      callCount++;
      if (callCount === 1) {
        return { ok: false, status: 502, json: async () => ({}), text: async () => "" } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => QUERY_PAGE_STM32_TWO_HITS,
      } as Response;
    });
    vi.stubGlobal("fetch", fetchImpl);
    const ps = createPartSearchService();
    const page = await ps.searchParts({ query: "STM32" });
    expect(callCount).toBe(2); // first failed, retry succeeded
    expect(page.items).toHaveLength(2);
  });

  it("does NOT retry on business errors (deterministic, not transient)", async () => {
    let callCount = 0;
    const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) => {
      callCount++;
      return {
        ok: true,
        status: 200,
        json: async () => QUERY_PAGE_BUSINESS_ERROR,
      } as Response;
    });
    vi.stubGlobal("fetch", fetchImpl);
    const ps = createPartSearchService();
    await expect(ps.searchParts({ query: "STM32" })).rejects.toMatchObject({
      name: "PartSearchApiError",
    });
    expect(callCount).toBe(1); // no retry for business errors
  });

  it("rethrows PartSearchHttpError after retry also fails", async () => {
    let callCount = 0;
    const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) => {
      callCount++;
      return { ok: false, status: 502, json: async () => ({}), text: async () => "" } as Response;
    });
    vi.stubGlobal("fetch", fetchImpl);
    const ps = createPartSearchService();
    await expect(ps.searchParts({ query: "STM32" })).rejects.toMatchObject({
      name: "PartSearchHttpError",
      status: 502,
    });
    expect(callCount).toBe(2); // tried once, retried, both failed
  });

  // ── Referer header (issue: upstream rejects requests without it) ──────
  it("sends Referer: https://www.eda.cn/ header to match the original API", async () => {
    const { fetchImpl } = stubFetch(QUERY_PAGE_STM32_TWO_HITS);
    const ps = createPartSearchService();
    await ps.searchParts({ query: "STM32" });
    const init = (fetchImpl.mock.calls[0] as unknown[])[1] as RequestInit;
    expect((init.headers as Record<string, string>)["Referer"]).toBe("https://www.eda.cn/");
  });

  // ── Schema tolerance: result: null (no results) ────────────────────────
  it("accepts result: null in queryPage response (upstream null-result edge case)", async () => {
    const { fetchImpl } = stubFetch({
      code: 200000,
      message: "success",
      result: null,
    });
    const ps = createPartSearchService();
    const page = await ps.searchParts({ query: "NONEXISTENT" });
    expect(page.items).toEqual([]);
    expect(page.total).toBe(0);
  });

  // ── Schema tolerance: result is a non-array value ─────────────────────
  it("accepts result: {} (non-array) in queryPage response", async () => {
    const { fetchImpl } = stubFetch({
      code: 200000,
      message: "success",
      result: {},
    });
    const ps = createPartSearchService();
    const page = await ps.searchParts({ query: "WEIRD" });
    expect(page.items).toEqual([]);
  });

  // ── Schema tolerance: pageNum/pageSize as strings ─────────────────────
  it("accepts string pageNum/pageSize/total/pages in queryPage response", async () => {
    const { fetchImpl } = stubFetch({
      code: 200000,
      message: "success",
      pageNum: "1",
      pageSize: "10",
      total: "500",
      pages: "50",
      result: [{ mpn: "STM32F407VGT6", manufacturer: "STMicroelectronics" }],
    });
    const ps = createPartSearchService();
    const page = await ps.searchParts({ query: "STM32F407VGT6" });
    expect(page.items).toHaveLength(1);
    expect(page.items[0].mpn).toBe("STM32F407VGT6");
  });

  // ── Schema tolerance: garbage rows in result array ────────────────────
  it("tolerates garbage (string/number) elements in result array", async () => {
    const { fetchImpl } = stubFetch({
      code: 200000,
      message: "success",
      result: [
        { mpn: "STM32F407VGT6", manufacturer: "STMicroelectronics" },
        "garbage string",
        42,
        null,
        { notAHit: true },
      ],
    });
    const ps = createPartSearchService();
    const page = await ps.searchParts({ query: "STM32F407VGT6" });
    expect(page.items).toHaveLength(1);
    expect(page.items[0].mpn).toBe("STM32F407VGT6");
  });
});
