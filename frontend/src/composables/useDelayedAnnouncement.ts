import { onScopeDispose, readonly, ref, type Ref } from 'vue'

const ANNOUNCE_DELAY_MS = 1000

/**
 * A text for a live region (role="status"), said once the user pauses: 1 s
 * after the last announce(). It is emptied first, so the same text is said
 * again after another change. The text is read only then, as it may still
 * change; clear() drops what is waiting, e.g. when a sheet closes.
 */
export function useDelayedAnnouncement(text: () => string): {
  announced: Readonly<Ref<string>>
  announce(): void
  clear(): void
} {
  const announced = ref('')
  let timer: ReturnType<typeof setTimeout> | undefined

  function clear() {
    clearTimeout(timer)
    announced.value = ''
  }

  function announce() {
    clear()
    timer = setTimeout(() => (announced.value = text()), ANNOUNCE_DELAY_MS)
  }

  onScopeDispose(() => clearTimeout(timer))

  return { announced: readonly(announced), announce, clear }
}
