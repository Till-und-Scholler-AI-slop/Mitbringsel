import { onScopeDispose } from 'vue'

import type { ApiErrorCode } from '@/types/api'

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

// What the API answers to a load if the list or household is gone, or if we have
// no access (it does not tell which). The items of a list answer ITEM_NOT_FOUND.
const GONE: ReadonlySet<string> = new Set<ApiErrorCode>([
  'LIST_NOT_FOUND',
  'GROUP_NOT_FOUND',
  'ITEM_NOT_FOUND',
])

/** Which of several loads of the same data counts; see createLoadOrder. */
export interface LoadOrder {
  /** Whether the answer of the load counts. If so, it is now the newest one. */
  claimAnswer(key: string, startedAt: number): boolean
  /** Whether the error of the load counts. If so, it is now the newest one. */
  claimError(key: string, startedAt: number, errorCode: string): boolean
  /** Whether any load of `key` got an answer. */
  hasAnswer(key: string): boolean
  forget(key: string): void
  clear(): void
}

/**
 * Loads of the same data may overlap and end in any order. This keeps, per key,
 * when the newest ones started (on the logical clock of the store).
 *
 * An answer counts unless a load that started later was answered. A load that
 * failed (no network, a server error) says nothing about the data, so the
 * answer of an older one still counts after it (#632). That the data is gone is
 * an answer, too: an older one must not bring it back.
 *
 * A failure counts only if no load that started later is over, however it ended.
 */
export function createLoadOrder(): LoadOrder {
  const answered = new Map<string, number>()
  const failed = new Map<string, number>()

  function claimAnswer(key: string, startedAt: number): boolean {
    if (startedAt < (answered.get(key) ?? 0)) {
      return false
    }
    answered.set(key, startedAt)
    return true
  }

  return {
    claimAnswer,
    claimError(key, startedAt, errorCode) {
      if (GONE.has(errorCode)) {
        return claimAnswer(key, startedAt)
      }
      if (startedAt < Math.max(answered.get(key) ?? 0, failed.get(key) ?? 0)) {
        return false
      }
      failed.set(key, startedAt)
      return true
    },
    hasAnswer: (key) => answered.has(key),
    forget(key) {
      answered.delete(key)
      failed.delete(key)
    },
    clear() {
      answered.clear()
      failed.clear()
    },
  }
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
