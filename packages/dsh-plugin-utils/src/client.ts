/**
 * Client-side host context: which shell is drawing this frontend.
 *
 * DSH Web and the Electron renderer run the *same* bundle (`AppWebEntry` in
 * `@deepseek-ai/dsh-client-web`), so the shell cannot be deduced from the page.
 * The composition that knows supplies the fact: `apps/web` passes `desktop`
 * when the Electron preload exposed `dshDesktopBoot`, and `AppWebEntry`
 * registers it as `hostShell` before any client plugin mounts. Reading a global
 * or a URL here would be a second, divergent detection.
 *
 * @module @huaqiu/dsh-plugin-utils/client
 */
import {
  HostContextError, NATIVE_EMBEDDING_FACT, SHELL_FACT, clientHostContext, isShell, provideHost,
  type ClientHostContext, type HostContextCarrier, type HostShell,
} from './index.js'

/**
 * Read the shell fact the composition supplied.
 * @param ctx - Cordis context carrying `hostShell`.
 * @returns the shell.
 * @throws HostContextError when the fact is absent or not a known shell.
 */
export function readShell(ctx: HostContextCarrier): HostShell {
  const value = ctx.get(SHELL_FACT)
  if (value === undefined) {
    throw new HostContextError(
      `host: no ${SHELL_FACT} fact — the client composition must supply it before plugins mount`,
    )
  }
  if (!isShell(value)) throw new HostContextError(`host: ${SHELL_FACT} is not a known shell (got ${JSON.stringify(value)})`)
  return value
}

/**
 * Read whether the composition's host can embed native windows.
 * @param ctx - Cordis context that may carry `nativeEmbedding`.
 * @returns true only when the fact was published as exactly `true`.
 */
export function readNativeEmbedding(ctx: HostContextCarrier): boolean {
  return ctx.get(NATIVE_EMBEDDING_FACT) === true
}

/**
 * Build the client host context from the composition's fact.
 * @param ctx - Cordis context.
 * @returns the context.
 * @throws HostContextError when the shell cannot be determined.
 */
export function clientHostOf(ctx: HostContextCarrier): ClientHostContext {
  return clientHostContext(readShell(ctx), readNativeEmbedding(ctx))
}

/**
 * Build the client host context when the plugin only gates optional features.
 * @param ctx - Cordis context.
 * @returns the context, or `undefined` when the shell is unknown.
 */
export function optionalClientHostOf(ctx: HostContextCarrier): ClientHostContext | undefined {
  try {
    return clientHostOf(ctx)
  } catch (error) {
    if (error instanceof HostContextError) return undefined
    throw error
  }
}

/**
 * Register the client host context for other rows, reusing one already there.
 * @param ctx - Cordis context.
 * @returns the registered context.
 * @throws HostContextError when the shell cannot be determined or conflicts.
 */
export function provideClientHost(ctx: HostContextCarrier): ClientHostContext {
  return provideHost(ctx, clientHostOf(ctx)) as ClientHostContext
}
