/**
 * Tests for the supply-chain operation (searchSupplyChain → normalize).
 *
 * Covers: single offer, multiple offers, empty result, missing stock /
 * price, multiple parts (batching), business error.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { createPartSearchService } from "../src/index.js";
import {
  SUPPLY_CHAIN_BUSINESS_ERROR,
  SUPPLY_CHAIN_EMPTY,
  SUPPLY_CHAIN_MISSING_FIELDS,
  SUPPLY_CHAIN_MULTIPLE_OFFERS,
  SUPPLY_CHAIN_ONE_OFFER,
} from "./fixtures.js";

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

describe("PartSearchService.getSupplyChain", () => {
  it("normalizes a single offer with full fields", async () => {
    const { calls } = stubFetch(SUPPLY_CHAIN_ONE_OFFER);
    const ps = createPartSearchService();
    const offers = await ps.getSupplyChain([
      { manufacturerId: "7189", mpn: "STM32H743XIH6" },
    ]);
    expect(offers).toHaveLength(1);
    const o = offers[0];
    expect(o.mpn).toBe("STM32H743XIH6");
    expect(o.manufacturerId).toBe("7189");
    expect(o.vendor).toBe("hqself");
    expect(o.vendorName).toBe("HQ Chip");
    expect(o.sku).toBe("2500405496");
    expect(o.stock).toBe(210);
    expect(o.leadTimeDays).toBe(0);
    expect(o.distributorUrl).toBe("https://item.hqchip.com/2500405496.html");
    expect(o.authorizedDealer).toBe(true);
    expect(o.recommended).toBe(true);
    expect(o.priceBreaks).toHaveLength(2);
    expect(o.priceBreaks[0]).toMatchObject({
      breakMin: 1,
      breakMax: 10,
    });
    expect(o.priceBreaks[0].prices.rmb).toBe(187.0918);
    expect(o.priceBreaks[1].prices.rmb).toBe(181.2608);
    expect(o.priceBreaks[1].breakMax).toBeNull();

    // Verify the body is the Huaqiu array form: ["7189-STM32H743XIH6"]
    expect(calls[0].url).toBe("https://kiapi.eda.cn/api/chiplet/kicad/searchSupplyChain");
    expect(calls[0].body).toEqual(["7189-STM32H743XIH6"]);
  });

  it("normalizes multiple offers for the same part", async () => {
    stubFetch(SUPPLY_CHAIN_MULTIPLE_OFFERS);
    const ps = createPartSearchService();
    const offers = await ps.getSupplyChain([
      { manufacturerId: "7189", mpn: "STM32H743XIH6" },
    ]);
    expect(offers).toHaveLength(2);
    expect(offers[0].vendorName).toBe("HQ Chip");
    expect(offers[0].authorizedDealer).toBe(true);
    expect(offers[1].vendorName).toBe("LCSC");
    expect(offers[1].authorizedDealer).toBe(false);
    expect(offers[1].priceBreaks[0].prices.usd).toBe(23.5);
  });

  it("handles an empty result", async () => {
    stubFetch(SUPPLY_CHAIN_EMPTY);
    const ps = createPartSearchService();
    const offers = await ps.getSupplyChain([
      { manufacturerId: "7189", mpn: "STM32H743XIH6" },
    ]);
    expect(offers).toEqual([]);
  });

  it("handles offers with missing price/stock fields", async () => {
    stubFetch(SUPPLY_CHAIN_MISSING_FIELDS);
    const ps = createPartSearchService();
    const offers = await ps.getSupplyChain([
      { manufacturerId: "7189", mpn: "STM32H743XIH6" },
    ]);
    expect(offers).toHaveLength(1);
    expect(offers[0].priceBreaks).toEqual([]);
    expect(offers[0].stock).toBeUndefined();
    expect(offers[0].moq).toBeUndefined();
  });

  it("batches multiple parts into one request", async () => {
    const { calls } = stubFetch(SUPPLY_CHAIN_EMPTY);
    const ps = createPartSearchService();
    await ps.getSupplyChain([
      { manufacturerId: "7189", mpn: "STM32H743XIH6" },
      { manufacturerId: "8598", mpn: "STM32F103C8T6" },
    ]);
    expect(calls[0].body).toEqual([
      "7189-STM32H743XIH6",
      "8598-STM32F103C8T6",
    ]);
  });

  it("short-circuits to [] when no parts are passed", async () => {
    const fetchImpl = vi.fn();
    vi.stubGlobal("fetch", fetchImpl);
    const ps = createPartSearchService();
    const offers = await ps.getSupplyChain([]);
    expect(offers).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects business-level failures", async () => {
    stubFetch(SUPPLY_CHAIN_BUSINESS_ERROR);
    const ps = createPartSearchService();
    await expect(
      ps.getSupplyChain([{ manufacturerId: "7189", mpn: "STM32H743XIH6" }]),
    ).rejects.toMatchObject({ name: "PartSearchApiError", code: 400001 });
  });
});
