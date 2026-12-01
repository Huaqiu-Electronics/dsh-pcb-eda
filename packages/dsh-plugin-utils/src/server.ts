/**
 * Server-side host context: which deployment this backend is.
 *
 * The fact is not sniffed. `profile-boot` provides `profileContext` to the root
 * context before any plugin mounts, and the Electron launcher boots a profile
 * literally named `desktop` — a name the CLI refuses to boot
 * (`apps/cli/src/args.ts`: *profile "desktop" is managed exclusively by the
 * Electron application*). Any other profile is a server deployment.
 *
 * @module @huaqiu/dsh-plugin-utils/server
 */
import {
  DEPLOYMENT_FACT, DESKTOP_PROFILE, HostContextError, provideHost,
  serverHostContext, type HostContextCarrier, type HostDeployment, type ServerHostContext,
} from './index.js'

/** The one field this side reads from the launcher's profile facts. */
interface ProfileFact {
  readonly name?: unknown
}

/**
 * Map a boot profile name to a deployment.
 * @param profile - the profile this process booted.
 * @returns `desktop` only for the launcher's reserved profile.
 */
export function deploymentOfProfile(profile: string): HostDeployment {
  return profile.toLowerCase() === DESKTOP_PROFILE ? 'desktop' : 'server'
}

/**
 * Read the deployment from the launcher's profile fact.
 * @param ctx - Cordis context carrying `profileContext`.
 * @returns the deployment.
 * @throws HostContextError when the fact is absent or carries no name.
 */
export function readDeployment(ctx: HostContextCarrier): HostDeployment {
  const fact = ctx.get(DEPLOYMENT_FACT) as ProfileFact | undefined
  if (fact === undefined || typeof fact !== 'object') {
    throw new HostContextError(
      `host: no ${DEPLOYMENT_FACT} service — this backend was not booted through dsh, so its deployment cannot be determined`,
    )
  }
  if (typeof fact.name !== 'string' || fact.name === '') {
    throw new HostContextError(`host: ${DEPLOYMENT_FACT}.name is missing, so the deployment cannot be determined`)
  }
  return deploymentOfProfile(fact.name)
}

/**
 * Build the server host context from the launcher's facts.
 * @param ctx - Cordis context.
 * @returns the context.
 * @throws HostContextError when the deployment cannot be determined.
 */
export function serverHostOf(ctx: HostContextCarrier): ServerHostContext {
  return serverHostContext(readDeployment(ctx))
}

/**
 * Build the server host context when the plugin can work without one.
 * @param ctx - Cordis context.
 * @returns the context, or `undefined` when the deployment is unknown.
 */
export function optionalServerHostOf(ctx: HostContextCarrier): ServerHostContext | undefined {
  try {
    return serverHostOf(ctx)
  } catch (error) {
    if (error instanceof HostContextError) return undefined
    throw error
  }
}

/**
 * Register the server host context for other rows, reusing one already there.
 * @param ctx - Cordis context.
 * @returns the registered context.
 * @throws HostContextError when the deployment cannot be determined or conflicts.
 */
export function provideServerHost(ctx: HostContextCarrier): ServerHostContext {
  return provideHost(ctx, serverHostOf(ctx)) as ServerHostContext
}
