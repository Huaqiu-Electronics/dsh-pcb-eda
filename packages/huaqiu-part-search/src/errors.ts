/**
 * Custom error hierarchy for the Huaqiu part-search integration.
 *
 * The Huaqiu public API has two failure layers:
 *   1. HTTP transport (network, non-2xx)
 *   2. Business response (`code !== 200000` even when HTTP 200)
 *
 * Both must surface as typed errors so consumers can branch on the failure
 * mode without parsing error messages. Every error carries as much context
 * as is available (operation, manufacturerId, mpn, HTTP status, Huaqiu code).
 *
 * @module @huaqiu/part-search/errors
 */

/** Common shape appended to every part-search error for diagnostics. */
export interface PartSearchErrorContext {
  /** Logical operation that failed, e.g. `search` / `detail` / `supply-chain`. */
  operation?: string;
  /** Huaqiu manufacturer id, when known. */
  manufacturerId?: string;
  /** Manufacturer part number, when known. */
  mpn?: string;
  /** HTTP status code, when an HTTP response was received. */
  status?: number;
  /** Huaqiu business response code, when a body was parsed. */
  code?: number | string;
}

/** Base class for every part-search error. Carries structured context. */
export class PartSearchError extends Error {
  readonly operation?: string;
  readonly manufacturerId?: string;
  readonly mpn?: string;
  readonly status?: number;
  readonly code?: number | string;

  constructor(message: string, context: PartSearchErrorContext = {}) {
    super(message);
    this.name = "PartSearchError";
    this.operation = context.operation;
    this.manufacturerId = context.manufacturerId;
    this.mpn = context.mpn;
    this.status = context.status;
    this.code = context.code;
  }
}

/** HTTP transport failure: non-2xx, network abort, or invalid JSON body. */
export class PartSearchHttpError extends PartSearchError {
  constructor(message: string, context: PartSearchErrorContext = {}) {
    super(message, { ...context, operation: context.operation ?? "http" });
    this.name = "PartSearchHttpError";
  }
}

/** Huaqiu business failure: HTTP 200 but `code !== 200000`. */
export class PartSearchApiError extends PartSearchError {
  constructor(message: string, context: PartSearchErrorContext = {}) {
    super(message, context);
    this.name = "PartSearchApiError";
  }
}

/** Response did not match the expected schema and could not be normalized. */
export class PartSearchValidationError extends PartSearchError {
  constructor(message: string, context: PartSearchErrorContext = {}) {
    super(message, context);
    this.name = "PartSearchValidationError";
  }
}

/** A specific part (manufacturerId + mpn) could not be found. */
export class PartNotFoundError extends PartSearchError {
  constructor(message: string, context: PartSearchErrorContext = {}) {
    super(message, { ...context, operation: context.operation ?? "detail" });
    this.name = "PartNotFoundError";
  }
}

/** EDA model lookup succeeded but no model of the requested kind exists. */
export class PartModelNotFoundError extends PartSearchError {
  constructor(message: string, context: PartSearchErrorContext = {}) {
    super(message, { ...context, operation: context.operation ?? "models" });
    this.name = "PartModelNotFoundError";
  }
}
