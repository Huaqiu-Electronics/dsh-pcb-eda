/**
 * Tests for the product-detail operation (productDetail → normalize).
 *
 * Covers: complete part, categories flattening, attributes flattening,
 * multiple datasheets, multiple images, symbol+footprint models, missing
 * CAD models, part not found, business error, HTTP error.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { createPartSearchService } from "../src/index.js";
import {
  PartNotFoundError,
  PartSearchApiError,
  PartSearchHttpError,
} from "../src/errors.js";
import {
  PRODUCT_DETAIL_NOT_FOUND,
  PRODUCT_DETAIL_NO_CAD_MODELS,
  PRODUCT_DETAIL_STM32F410,
  QUERY_PAGE_BUSINESS_ERROR,
} from "./fixtures.js";

function stubFetch(response: unknown) {
  const calls: Array<{ body: unknown }> = [];
  const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
    calls.push({ body: init.body ? JSON.parse(String(init.body)) : null });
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

describe("PartSearchService.getPart", () => {
  it("normalizes a complete part", async () => {
    const { calls } = stubFetch(PRODUCT_DETAIL_STM32F410);
    const ps = createPartSearchService();
    const part = await ps.getPart({ manufacturerId: "7189", mpn: "STM32F410T8Y6TR" });

    expect(part.mpn).toBe("STM32F410T8Y6TR");
    expect(part.manufacturer.id).toBe("7189");
    expect(part.manufacturer.name).toBe("STMicroelectronics");
    expect(part.huaqiuPn).toBe("G3338974");
    expect(part.description).toContain("STM32动态效率MCU");
    expect(part.package).toBeUndefined(); // mfPackageCode was null
    expect(part.lifecycle).toBeUndefined(); // empty string

    // Two-level category path
    expect(part.categories).toHaveLength(2);
    expect(part.categories[0]).toMatchObject({
      id: "1382",
      name: "其它微处理器",
      displayName: "Other Microprocessors",
      level: 2,
    });
    expect(part.categories[1]).toMatchObject({ id: "1378", level: 1 });

    // Flattened attributes from three groups
    expect(part.attributes).toHaveLength(5);
    const freq = part.attributes.find((a) => a.shortName === "frequency");
    expect(freq).toMatchObject({
      name: "频率",
      value: "100 MHz",
      group: "Function",
      shortName: "frequency",
    });
    const pkg = part.attributes.find((a) => a.shortName === "package");
    expect(pkg).toMatchObject({ value: "UFBGA36", group: "Physical" });

    // Two datasheets
    expect(part.documents).toHaveLength(2);
    expect(part.documents[0].url).toBe("https://www.st.com/resource/en/datasheet/stm32f410t8.pdf");
    expect(part.documents[1].url).toBe("https://file.elecfans.com/web2/M00/27/84/pYYBAGHCidSAW5gIAB-qvHLb9fo910.pdf");
    expect(part.documents[1].fileName).toBe("STM32F410T8Y6TR");

    // Two images
    expect(part.images).toHaveLength(2);

    // Symbol + footprint models
    expect(part.models.symbol).toBeDefined();
    expect(part.models.symbol?.url).toBe("https://file.eda.cn/web1/M00/00/51/wKgzJGblXFyAJfpgAAAsHBCUlVI2466786.kicad_sym");
    expect(part.models.symbol?.fileName).toBe("STM32F410T8Yx");
    expect(part.models.symbol?.format).toBe("kicad_sym"); // derived from URL when fileType is null
    expect(part.models.symbol?.vendorId).toBe(32);
    expect(part.models.footprint).toBeDefined();
    expect(part.models.footprint?.fileName).toBe("ST_WLCSP-36_Die458");
    expect(part.models.footprint?.format).toBe("kicad_mod"); // derived from URL
    expect(part.models.model3d).toBeUndefined();
    expect(part.models.simulation).toBeUndefined();

    // Tags
    expect(part.tags).toHaveLength(2);
    expect(part.tags[0].label).toBe("128KB Flash");

    // Verify request body shape
    expect(calls[0].body).toMatchObject({
      manufacturer_id: "7189",
      mpn: "STM32F410T8Y6TR",
    });
  });

  it("handles parts with no CAD models", async () => {
    stubFetch(PRODUCT_DETAIL_NO_CAD_MODELS);
    const ps = createPartSearchService();
    const part = await ps.getPart({ manufacturerId: "7189", mpn: "X-NOMODEL" });
    expect(part.models).toEqual({});
    expect(part.attributes).toEqual([]);
    expect(part.documents).toEqual([]);
    expect(part.images).toEqual([]);
    expect(part.tags).toEqual([]);
  });

  it("throws PartNotFoundError when result is null", async () => {
    stubFetch(PRODUCT_DETAIL_NOT_FOUND);
    const ps = createPartSearchService();
    await expect(
      ps.getPart({ manufacturerId: "9999", mpn: "NOTREAL" }),
    ).rejects.toMatchObject({
      name: "PartNotFoundError",
      manufacturerId: "9999",
      mpn: "NOTREAL",
    });
  });

  it("treats an empty-object result ({}) as PartNotFoundError (not a schema failure)", async () => {
    // The live API occasionally returns {} for not-found or degraded results
    // rather than null. The schema union tolerates this by coercing anything
    // that doesn't match ProductDetailResultSchema or null to null.
    stubFetch({ code: 200000, message: "success", result: {} });
    const ps = createPartSearchService();
    await expect(
      ps.getPart({ manufacturerId: "9999", mpn: "EMPTY" }),
    ).rejects.toMatchObject({
      name: "PartNotFoundError",
      manufacturerId: "9999",
      mpn: "EMPTY",
    });
  });

  it("tolerates unexpected result shapes (e.g. an array) as not-found", async () => {
    // Weird shape that strictly should never happen — schema union fallback
    // must NOT throw a schema validation error; it should coerce to null and
    // let the normalizer yield PartNotFoundError.
    stubFetch({ code: 200000, message: "success", result: [] });
    const ps = createPartSearchService();
    await expect(
      ps.getPart({ manufacturerId: "7189", mpn: "BADSHAPE" }),
    ).rejects.toMatchObject({ name: "PartNotFoundError" });
  });

  it("passes per-request language to the upstream x-language header", async () => {
    const { fetchImpl } = stubFetch(PRODUCT_DETAIL_STM32F410);
    const ps = createPartSearchService({ language: "zh" });
    await ps.getPart(
      { manufacturerId: "7189", mpn: "STM32F410T8Y6TR" },
      "en",
    );
    const init = (fetchImpl.mock.calls[0] as unknown[])[1] as RequestInit;
    expect((init.headers as Record<string, string>)["x-language"]).toBe("en");
  });

  it("accepts extra fields in the response envelope without rejecting", async () => {
    // Simulate Huaqiu adding debug/telemetry fields to the envelope — these
    // should never cause schema validation thanks to .passthrough().
    const withExtras = JSON.parse(JSON.stringify(PRODUCT_DETAIL_STM32F410));
    withExtras.traceId = "abc-123";
    withExtras.debug = { timestamp: "2026-08-24T00:00:00Z" };
    withExtras.result.supplyChainVOList = [];
    withExtras.result.hasEDAByBoCangKu = null;
    stubFetch(withExtras);
    const ps = createPartSearchService();
    const part = await ps.getPart({ manufacturerId: "7189", mpn: "STM32F410T8Y6TR" });
    expect(part.mpn).toBe("STM32F410T8Y6TR");
    expect(part.models.symbol?.url).toBeDefined();
  });

  it("rejects business-level failures", async () => {
    stubFetch(QUERY_PAGE_BUSINESS_ERROR);
    const ps = createPartSearchService();
    await expect(
      ps.getPart({ manufacturerId: "7189", mpn: "STM32F410T8Y6TR" }),
    ).rejects.toMatchObject({ name: "PartSearchApiError", code: 400001 });
  });

  it("rejects non-2xx HTTP responses", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}), text: async () => "" }) as Response));
    const ps = createPartSearchService();
    await expect(
      ps.getPart({ manufacturerId: "7189", mpn: "X" }),
    ).rejects.toMatchObject({ name: "PartSearchHttpError", status: 500 });
  });

  it("derives format from URL extension when fileType is null", async () => {
    // The fixture has fileType: null for both CAD entries — format should be
    // derived from the URL extension (.kicad_sym, .kicad_mod).
    stubFetch(PRODUCT_DETAIL_STM32F410);
    const ps = createPartSearchService();
    const part = await ps.getPart({ manufacturerId: "7189", mpn: "STM32F410T8Y6TR" });
    expect(part.models.symbol?.format).toBe("kicad_sym");
    expect(part.models.footprint?.format).toBe("kicad_mod");
  });

  it("prefers explicit fileType over URL-derived format", async () => {
    // When Huaqiu provides an explicit fileType, it should take precedence.
    const detail = JSON.parse(JSON.stringify(PRODUCT_DETAIL_STM32F410));
    detail.result.cadUrlList[0].fileType = "kicad_sym_v8";
    detail.result.cadUrlList[1].fileType = "kicad_mod_v8";
    stubFetch(detail);
    const ps = createPartSearchService();
    const part = await ps.getPart({ manufacturerId: "7189", mpn: "STM32F410T8Y6TR" });
    expect(part.models.symbol?.format).toBe("kicad_sym_v8");
    expect(part.models.footprint?.format).toBe("kicad_mod_v8");
  });

  it("accepts null fileName in cadUrlList entries (upstream returns null for 3D models)", async () => {
    // Reproduces the STM32F407VGT6 bug: upstream's cadUrlList includes a
    // 3d entry with fileName: null. The old schema required fileName to be
    // a string (optional but not nullable), which caused the entire
    // ProductDetailResultSchema to reject the object, triggering the union
    // fallback that coerced result to null → PartNotFoundError.
    const detail = JSON.parse(JSON.stringify(PRODUCT_DETAIL_STM32F410));
    detail.result.cadUrlList.unshift({
      type: "3d",
      fileUrl: "https://www.eda.cn/all/32/LQFP-100.step",
      fileName: null,
      fileType: null,
      vendorId: 32,
    });
    stubFetch(detail);
    const ps = createPartSearchService();
    const part = await ps.getPart({ manufacturerId: "7189", mpn: "STM32F407VGT6" });
    expect(part.mpn).toBe("STM32F410T8Y6TR");
    expect(part.models.symbol?.url).toBeDefined();
    expect(part.models.footprint?.url).toBeDefined();
    // 3D model should be captured (fileName null is coerced to undefined)
    expect(part.models.model3d?.url).toBe("https://www.eda.cn/all/32/LQFP-100.step");
    expect(part.models.model3d?.fileName).toBeUndefined();
  });
});

// Re-export for the supply-chain tests file to reuse the helper.
export { stubFetch, PartSearchApiError, PartSearchHttpError };
