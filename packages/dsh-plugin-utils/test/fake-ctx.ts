/** Minimal Cordis-context stand-in: a service map plus a one-shot `provide`. */
export interface FakeCtx {
  get(name: string): unknown
  provide(name: string, value: unknown): void
  readonly services: Map<string, unknown>
  readonly provides: number
}

/**
 * Build a fake context seeded with the given services.
 * @param services - service values keyed by service name.
 * @returns the context; `provide` throws on a duplicate like Cordis does.
 */
export function fakeCtx(services: Record<string, unknown> = {}): FakeCtx {
  const store = new Map(Object.entries(services))
  let provides = 0
  return {
    get: name => store.get(name),
    provide(name, value) {
      if (store.has(name)) throw new Error(`duplicate service ${name}`)
      provides += 1
      store.set(name, value)
    },
    get services() { return store },
    get provides() { return provides },
  }
}
