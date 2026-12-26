/**
 * EDA model archive download keyed by `huaqiu_pn`.
 *
 * The download API is intentionally independent of `PartIdentifier`: a
 * `huaqiu_pn` is the authoritative identity of one downloadable KiCad model
 * archive, and search results expose it directly. The archive normally carries
 * a symbol and footprint; STEP is optional on the server side and its absence
 * is a normal package state, never an import warning or error.
 *
 * @module @huaqiu/part-search/eda-models
 */
import { unzipSync } from "fflate";

/** Default Huaqiu symbol/footprint archive endpoint. */
export const HUAQIU_MODEL_DOWNLOAD_URL =
  "https://www.eda.cn/api/chiplet/products/downloadSymbolAndFootprint";

export const HUAQIU_MODEL_DEFAULT_TIMEOUT_MS = 15_000;
export const HUAQIU_MODEL_DEFAULT_MAX_BYTES = 10_000_000;

/** Decoded contents of one Huaqiu EDA model ZIP. */
export interface DownloadedEdaModels {
  /** Parsed/trimmed KiCad symbol library source. */
  symbol: string;
  /** Parsed/trimmed KiCad footprint source. */
  footprint: string;
  /** Raw STEP bytes when the archive contains one. */
  step?: Uint8Array;
  /** Original archive entry paths for diagnostics. */
  files: { symbol: string; footprint: string; step?: string };
  /** Whether a STEP model rides in this archive. */
  hasStep: boolean;
  /** Deliberately empty: an absent STEP is not a degraded package. */
  warnings: string[];
}

/** Minimal cache surface used across the downloader boundary. */
export interface EdaModelBundleCache {
  get(key: string): DownloadedEdaModels | undefined;
  set(key: string, value: DownloadedEdaModels): void;
}

export interface EdaModelDownloadOptions {
  requestTimeoutMs?: number;
  maxModelBytes?: number;
  cache?: { bundles?: EdaModelBundleCache };
  signal?: AbortSignal;
  fetch?: typeof fetch;
}

/** Validate a `huaqiu_pn` before using it as a model/archive identity. */
export function requireHuaqiuPn(input: unknown): string {
  if (typeof input !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/u.test(input)) {
    throw new Error("INVALID_HUAQIU_PN: supply huaqiu_pn from a Huaqiu search result");
  }
  return input;
}

/** Backwards-compatible alias used by existing KiCad importers. */
export const requirePn = requireHuaqiuPn;

function unpack(bytes: Uint8Array, limit: number): DownloadedEdaModels {
  if (bytes[0] !== 80 || bytes[1] !== 75) throw new Error("INVALID_ZIP: expected a model ZIP");
  const names = new Map<string, string>();
  const sizes = new Map<string, number>();
  let count = 0;
  let total = 0;
  try {
    const files = unzipSync(bytes, {
      filter(entry) {
        const { name, originalSize } = entry;
        if (
          ++count > 32 ||
          /[\\:\x00-\x1f]|^\/|(^|\/)\.\.(\/|$)/u.test(name)
        ) {
          throw new Error("unsafe ZIP entry");
        }
        const kind = /\.(kicad_sym|kicad_mod|step|stp)$/iu.exec(name)?.[1]?.toLowerCase();
        if (!kind) return false;
        const key = kind === "stp" ? "step" : kind;
        if (names.has(key)) throw new Error("duplicate " + key);
        if (!originalSize || originalSize > limit || (total += originalSize) > 2 * limit) {
          throw new Error("empty model or size exceeds limit");
        }
        names.set(key, name);
        sizes.set(name, originalSize);
        return true;
      },
    });
    for (const [file, size] of sizes) {
      if (files[file]?.byteLength !== size) throw new Error("truncated model file");
    }
    const symbol = names.get("kicad_sym");
    const footprint = names.get("kicad_mod");
    const step = names.get("step");
    if (!symbol || !footprint) {
      throw new Error(!symbol ? "MISSING_SYMBOL" : "MISSING_FOOTPRINT");
    }
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const sym = decoder.decode(files[symbol]).trim();
    const mod = decoder.decode(files[footprint]).trim();
    if (!sym || !mod) throw new Error("empty KiCad file");
    return {
      symbol: sym,
      footprint: mod,
      ...(step && { step: files[step]! }),
      files: { symbol, footprint, ...(step && { step }) },
      hasStep: !!step,
      warnings: [],
    };
  } catch (error) {
    throw new Error(
      "INVALID_MODEL_PACKAGE: " + (error instanceof Error ? error.message : String(error)),
      { cause: error },
    );
  }
}

/**
 * Download and decode the KiCad symbol/footprint archive for one `huaqiu_pn`.
 *
 * The request body stays exactly `{ huaqiu_pn }`: optional server-side model
 * selection is not sent by the default client download workflow.
 */
export async function downloadEdaModels(
  huaqiuPn: string,
  options: EdaModelDownloadOptions = {},
): Promise<DownloadedEdaModels> {
  const pn = requireHuaqiuPn(huaqiuPn);
  const signal = options.signal ?? new AbortController().signal;
  signal.throwIfAborted();
  const requestTimeoutMs = options.requestTimeoutMs ?? HUAQIU_MODEL_DEFAULT_TIMEOUT_MS;
  const maxModelBytes = options.maxModelBytes ?? HUAQIU_MODEL_DEFAULT_MAX_BYTES;
  const fetcher = options.fetch ?? fetch;
  const key = pn + ":" + maxModelBytes;
  const cache = options.cache?.bundles;
  const cached = cache?.get(key);
  if (cached) return cached;
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(requestTimeoutMs)]);
  const request = () =>
    fetcher(HUAQIU_MODEL_DOWNLOAD_URL, {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json", Cookie: "i18n_redirected=zh" },
      body: JSON.stringify({ huaqiu_pn: pn }),
      signal: deadline,
    });
  const response = await request().catch((error: unknown) => {
    deadline.throwIfAborted();
    if ((error as { cause?: { code?: string } })?.cause?.code !== "UND_ERR_CONNECT_TIMEOUT") {
      throw error;
    }
    // No request reached the server. Retry only within the original budget.
    return request();
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("Huaqiu model ZIP: HTTP " + response.status);
  }
  const length = Number(response.headers.get("content-length"));
  if (Number.isFinite(length) && length > maxModelBytes) {
    await response.body?.cancel();
    throw new Error(`Huaqiu model ZIP exceeds ${maxModelBytes} bytes`);
  }
  if (response.body === null) throw new Error("Huaqiu model ZIP: empty response");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxModelBytes) {
        await reader.cancel();
        throw new Error(`Huaqiu model ZIP exceeds ${maxModelBytes} bytes`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  signal.throwIfAborted();
  const bundle = unpack(bytes, maxModelBytes);
  if (
    bundle.symbol.length + bundle.footprint.length + (bundle.step?.length ?? 0) <= 2_000_000 &&
    !/no-store/i.test(response.headers.get("cache-control") ?? "")
  ) {
    cache?.set(key, bundle);
  }
  return bundle;
}
