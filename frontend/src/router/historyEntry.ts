type EntryState = Record<string, unknown>

/** What a page keeps in its entry of the browser's history. */
export interface HistoryEntry {
  read(key: string): unknown
  /** Does nothing once the browser is at another entry. */
  write(key: string, value: unknown): void
}

/**
 * The current entry of the browser's history. What stands there survives a
 * reload and is back with back and forward; Vue Router keeps the keys it does
 * not know. A page takes it when it opens: later the browser can already be
 * elsewhere, as after "back" while a guard still waits, or with a window
 * (settings) open over the page.
 */
export function currentHistoryEntry(): HistoryEntry {
  const position = state()?.position
  return {
    read: (key) => state()?.[key],
    write(key, value) {
      const now = state()
      if (!now || now.position !== position) return
      window.history.replaceState({ ...now, [key]: value }, '')
    },
  }
}

// null without a web history (tests with a memory history).
function state(): EntryState | null {
  return window.history.state as EntryState | null
}
