/** Source attribution for the managed NewAPI inference route only. */
export type NewApiSource = 'desktop' | 'kicad' | 'huaqiu_eda_desktop' | 'website'

export function resolveNewApiSource(hostMode: boolean, deployment?: string, targetHost?: string): NewApiSource | undefined {
  if (hostMode) {
    if (targetHost === 'kicad') return 'kicad'
    if (targetHost === 'hq-eda') return 'huaqiu_eda_desktop'
    return undefined
  }
  if (deployment === 'desktop') return 'desktop'
  if (deployment === 'server') return 'website'
  return undefined
}

/** Structural public Harness seam, without coupling auth to an LLM package. */
export interface NewApiHeaderContext {
  on(name: 'llm-pi-ai/request-headers', listener: (
    request: { provider: string }, headers: Headers, next: () => Headers,
  ) => Headers): unknown
}
