import { onScopeDispose, ref, type Ref } from 'vue'

const DEFAULT_INTERVAL_MS = 30_000

/**
 * Reactive clock that ticks every `intervalMs` (default 30 s) so relative
 * timestamps ("4 min. ago") and midnight day groups stay up to date.
 */
export function useNow(intervalMs = DEFAULT_INTERVAL_MS): Ref<Date> {
  const now = ref(new Date())
  const timer = setInterval(() => {
    now.value = new Date()
  }, intervalMs)
  onScopeDispose(() => clearInterval(timer))
  return now
}
