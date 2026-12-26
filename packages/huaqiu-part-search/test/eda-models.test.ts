import { describe, expect, it, vi } from "vitest";
import { strToU8, zipSync } from "fflate";
import {
  HUAQIU_MODEL_DOWNLOAD_URL,
  downloadEdaModels,
  requireHuaqiuPn,
} from "../src/index.js";

function modelZip(extra: Record<string, Uint8Array> = {}) {
  return Uint8Array.from(zipSync({
    "a.kicad_sym": strToU8("(kicad_symbol_lib (version 1))"),
    "b.kicad_mod": strToU8("(footprint \"Demo\")"),
    ...extra,
  }));
}

describe("downloadEdaModels", () => {
  it("downloads by huaqiu_pn only and treats absent STEP as normal", async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      expect(Object.keys(JSON.parse(String(init?.body)))).toEqual(["huaqiu_pn"]);
      expect(JSON.parse(String(init?.body))).toEqual({ huaqiu_pn: "G123456" });
      return new Response(modelZip());
    });
    vi.stubGlobal("fetch", fetchMock);
    const bundle = await downloadEdaModels("G123456");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(HUAQIU_MODEL_DOWNLOAD_URL);
    expect(bundle.symbol).toContain("kicad_symbol_lib");
    expect(bundle.footprint).toContain("footprint");
    expect(bundle.files).toEqual({ symbol: "a.kicad_sym", footprint: "b.kicad_mod" });
    expect(bundle.step).toBeUndefined();
    expect(bundle.hasStep).toBe(false);
    expect(bundle.warnings).toEqual([]);
  });

  it("returns STEP bytes when the archive carries one", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(modelZip({
      "folder/model.step": strToU8("ISO-10303-21;\n"),
    }))));
    const bundle = await downloadEdaModels("G123456");
    expect(bundle.hasStep).toBe(true);
    expect(bundle.files.step).toBe("folder/model.step");
    expect(bundle.step?.length).toBeGreaterThan(0);
    expect(bundle.warnings).toEqual([]);
  });

  it("validates huaqiu_pn and rejects malformed archives", async () => {
    expect(() => requireHuaqiuPn("bad pn")).toThrow(/INVALID_HUAQIU_PN/);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("not a zip")));
    await expect(downloadEdaModels("G123456")).rejects.toThrow(/INVALID_ZIP/);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(Uint8Array.from(zipSync({
      "a.kicad_sym": strToU8("(kicad_symbol_lib)"),
    })))));
    await expect(downloadEdaModels("G123456")).rejects.toThrow(/MISSING_FOOTPRINT/);
  });

  it("uses the shared bundle cache when provided", async () => {
    const entries = new Map();
    const cache = { bundles: { get: (key: string) => entries.get(key), set: (key: string, value: unknown) => { entries.set(key, value); } } };
    const fetchMock = vi.fn(async () => new Response(modelZip()));
    vi.stubGlobal("fetch", fetchMock);
    const first = await downloadEdaModels("G123456", { cache });
    const second = await downloadEdaModels("G123456", { cache });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(second).toBe(first);
  });
});
