type Handler<T> = (value: T) => void

/** A minimal typed event emitter. */
export class Emitter<Events extends Record<string, unknown>> {
  private handlers: {[K in keyof Events]?: Set<Handler<Events[K]>>} = {}

  on<K extends keyof Events>(event: K, fn: Handler<Events[K]>): () => void {
    const set = (this.handlers[event] ??= new Set())
    set.add(fn)
    return () => set.delete(fn)
  }

  protected emit<K extends keyof Events>(event: K, value: Events[K]): void {
    for (const fn of this.handlers[event] ?? []) {
      try {
        fn(value)
      } catch (err) {
        console.error(`[vindo] ${String(event)} handler failed`, err)
      }
    }
  }
}
