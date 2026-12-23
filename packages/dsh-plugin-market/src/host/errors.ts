/**
 * Host-local error vocabulary shared by the service layer.
 *
 * Kept in its own module so the update service, the share service and the
 * top-level service can all throw the same refusal type without importing each
 * other.
 *
 * @module @huaqiu/dsh-plugin-market/host/errors
 */

export type ServiceErrorCode =
  | 'not_installed'
  | 'not_eligible'
  | 'invalid_input'
  | 'not_shareable'
  | 'submission_failed'
  /** The DSH plugin manager is not available in this profile. */
  | 'manager_unavailable'
  /** No newer version is known for this installed artifact. */
  | 'no_update'

/** A request this service refuses, with the wire code the route reports. */
export class ServiceError extends Error {
  override readonly name = 'ServiceError'
  readonly code: ServiceErrorCode

  constructor(
    code: ServiceErrorCode,
    message: string,
    readonly params?: Readonly<Record<string, string>>,
  ) {
    super(message)
    this.code = code
  }
}
