import { onScopeDispose } from 'vue'

/** idle: not loaded yet. error: the last load failed (data loaded before may still be shown). */
export type LoadStatus = 'idle' | 'loading' | 'ready' | 'error'

/**
 * The order of the server: oldest first, ties by ID. Dates are compared as
 * instants, not as text: the server drops trailing zeros of the fraction, so
 * "…:00.5Z" and "…:00.25Z" do not sort as strings.
 */
export function compareCreatedAt(
  a: { createdAt: string; id: string },
  b: { createdAt: string; id: string },
): number {
  const byTime = Date.parse(a.createdAt) - Date.parse(b.createdAt)
  if (byTime !== 0) {
    return byTime
  }
  if (a.id === b.id) {
    return 0
  }
  return a.id < b.id ? -1 : 1
}

/** Inserts `value` before the first element that sorts after it (stable for equal ones). */
export function insertSorted<T>(array: T[], value: T, compare: (a: T, b: T) => number): void {
  const index = array.findIndex((other) => compare(other, value) > 0)
  if (index === -1) {
    array.push(value)
  } else {
    array.splice(index, 0, value)
  }
}

/**
 * Whether a state from the server is older than the one held. An event must
 * have a greater serverSeq; an answer may be equal, because it can be the
 * very state we hold (e.g. the answer to create after the event of the same create).
 */
export function isOutdated(
  incoming: { serverSeq: number },
  held: { serverSeq: number },
  mode: 'event' | 'answer',
): boolean {
  return mode === 'event'
    ? incoming.serverSeq <= held.serverSeq
    : incoming.serverSeq < held.serverSeq
}

/** The held state if it is newer than the one from the server, else the server's. */
export function newerByServerSeq<T extends { serverSeq: number }>(
  held: T | undefined,
  server: T,
): T {
  return held && held.serverSeq > server.serverSeq ? held : server
}

/**
 * False if a load for `key` that started later was applied already.
 * Otherwise records this load as the newest one applied and returns true.
 * The caller checks the generation (user change) itself, before this.
 */
export function claimNewestLoad(
  applied: Map<string, number>,
  key: string,
  startedAt: number,
): boolean {
  if (startedAt < (applied.get(key) ?? 0)) {
    return false
  }
  applied.set(key, startedAt)
  return true
}

/**
 * Calls every unsubscribe function when the current effect scope ends. In a
 * setup store that is $dispose(): event handlers must not outlive the store,
 * as the socket outlives it.
 */
export function unsubscribeOnDispose(unsubscribes: readonly (() => void)[]): void {
  onScopeDispose(() => {
    for (const unsubscribe of unsubscribes) {
      unsubscribe()
    }
  })
}

/**
 * Wraps `run` for event-driven reloads: a call while it runs starts no
 * second run in parallel but one more after it, shared by every call
 * until then. The running one may have asked the server before the change
 * the event reports, the one after it cannot have. So a burst of events
 * (e.g. one groupChanged per household after a rename) costs at most two
 * runs instead of one per event.
 */
export function coalesce(run: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | null = null
  let queued: Promise<void> | null = null

  function start(): Promise<void> {
    running = run().finally(() => {
      running = null
    })
    return running
  }

  return () => {
    if (!running) {
      return start()
    }
    const after = () => {
      queued = null
      return start()
    }
    queued ??= running.then(after, after)
    return queued
  }
}
