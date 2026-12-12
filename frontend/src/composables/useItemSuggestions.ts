import { computed, onScopeDispose, readonly, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useErrorText } from '@/composables/useErrorMessage'
import { useOnlineStatus } from '@/composables/useOnlineStatus'
import { apiErrorCode } from '@/services/api/client'
import { matchSuggestions, type RankedSuggestion } from '@/services/suggestions'
import { useItemsStore } from '@/stores/items'
import { useSuggestionsStore } from '@/stores/suggestions'
import { useToastsStore } from '@/stores/toasts'
import type { ItemSuggestion } from '@/types/api'

const RESULTS_ANNOUNCE_DELAY_MS = 450

export interface UseItemSuggestionsOptions {
  /** Household ID whose remembered suggestions are searched (undefined disables autocomplete). */
  groupId: () => string | undefined
  /** Active list ID used to mark and demote items that are already open on this list. */
  listId: () => string
  /** Current search text (raw name in ItemForm, parsed name fragment in QuickAddBar). */
  query: () => string
  /** Optional gate (e.g. false while editing an existing item). Defaults to true. */
  enabled?: () => boolean
  /** Called when the user picks a suggestion via click/tap or Enter. */
  onSelect: (suggestion: ItemSuggestion) => void
}

/**
 * Combobox state, keyboard navigation, ARIA attributes, live announcements, and
 * online-only forget handling for household item autocomplete.
 *
 * `activeIndex` defaults to -1 (no preselection) so pressing Enter without arrow
 * keys always submits the user's exact typed text instead of hijacking it.
 */
export function useItemSuggestions(options: UseItemSuggestionsOptions) {
  const { t, locale } = useI18n()
  const suggestionsStore = useSuggestionsStore()
  const itemsStore = useItemsStore()
  const toasts = useToastsStore()
  const errorText = useErrorText()
  const { online } = useOnlineStatus()

  const listboxId = useId()
  const focused = ref(false)
  const dismissed = ref(false)
  const activeIndex = ref(-1)
  const liveMessage = ref('')
  const forgettingIds = ref(new Set<string>())

  let announceTimer: ReturnType<typeof setTimeout> | undefined
  let suppressNextQueryReset = false

  function clearAnnounceTimer() {
    if (announceTimer !== undefined) {
      clearTimeout(announceTimer)
      announceTimer = undefined
    }
  }

  onScopeDispose(clearAnnounceTimer)

  const enabled = computed(() => (options.enabled ? options.enabled() : true))

  const results = computed<RankedSuggestion[]>(() => {
    const groupId = options.groupId()
    if (!enabled.value || !groupId) return []
    const openItemNames = itemsStore.openItems(options.listId()).map((item) => item.name)
    return matchSuggestions(suggestionsStore.suggestionsOf(groupId), options.query(), {
      locale: locale.value,
      openItemNames,
    })
  })

  const isOpen = computed(() => focused.value && !dismissed.value && results.value.length > 0)

  function optionId(index: number): string {
    return `${listboxId}-option-${index}`
  }

  const activeOptionId = computed(() =>
    isOpen.value && activeIndex.value >= 0 && activeIndex.value < results.value.length
      ? optionId(activeIndex.value)
      : undefined,
  )

  watch(options.query, () => {
    activeIndex.value = -1
    if (suppressNextQueryReset) {
      suppressNextQueryReset = false
      return
    }
    dismissed.value = false
  })

  watch([options.groupId, options.listId, enabled], () => {
    activeIndex.value = -1
    dismissed.value = false
  })

  watch(results, (next) => {
    if (activeIndex.value >= next.length) {
      activeIndex.value = -1
    }
  })

  watch(
    [isOpen, () => results.value.length],
    ([open, count]) => {
      clearAnnounceTimer()
      if (!open || count === 0) {
        liveMessage.value = ''
        return
      }
      announceTimer = setTimeout(() => {
        announceTimer = undefined
        if (!isOpen.value || results.value.length === 0) return
        liveMessage.value = t('list.suggestions.resultsStatus', results.value.length)
      }, RESULTS_ANNOUNCE_DELAY_MS)
    },
    { immediate: true },
  )

  function onFocus() {
    focused.value = true
    dismissed.value = false
  }

  function onBlur() {
    focused.value = false
    activeIndex.value = -1
  }

  function close() {
    dismissed.value = true
    activeIndex.value = -1
    clearAnnounceTimer()
    liveMessage.value = ''
  }

  function select(suggestion: ItemSuggestion) {
    const beforeQuery = options.query()
    close()
    options.onSelect(suggestion)
    if (options.query() !== beforeQuery) {
      suppressNextQueryReset = true
    }
  }

  function onKeydown(event: KeyboardEvent) {
    if (!isOpen.value) return
    const count = results.value.length
    if (count === 0) return

    if (event.key === 'ArrowDown') {
      event.preventDefault()
      activeIndex.value = activeIndex.value < count - 1 ? activeIndex.value + 1 : 0
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      activeIndex.value = activeIndex.value > 0 ? activeIndex.value - 1 : count - 1
      return
    }
    if (event.key === 'Enter' && activeIndex.value >= 0 && activeIndex.value < count) {
      event.preventDefault()
      select(results.value[activeIndex.value]!.suggestion)
      return
    }
    if (event.key === 'Escape') {
      // Stop here so a wrapping dialog or context card only closes on a second Escape.
      event.preventDefault()
      event.stopPropagation()
      close()
    }
  }

  function canForget(suggestion: ItemSuggestion): boolean {
    return online.value && suggestionsStore.canForget(suggestion.id)
  }

  async function forget(suggestion: ItemSuggestion) {
    const groupId = options.groupId()
    if (!groupId || !canForget(suggestion) || forgettingIds.value.has(suggestion.id)) {
      return
    }
    const nextPending = new Set(forgettingIds.value)
    nextPending.add(suggestion.id)
    forgettingIds.value = nextPending
    try {
      await suggestionsStore.remove(groupId, suggestion.id)
    } catch (err) {
      toasts.show({
        kind: 'error',
        text: t('list.suggestions.forgetFailed'),
        detail: errorText(apiErrorCode(err)),
      })
    } finally {
      const remaining = new Set(forgettingIds.value)
      remaining.delete(suggestion.id)
      forgettingIds.value = remaining
    }
  }

  const inputAttrs = computed(() =>
    enabled.value && options.groupId()
      ? {
          role: 'combobox',
          'aria-autocomplete': 'list' as const,
          'aria-expanded': isOpen.value,
          'aria-controls': isOpen.value ? listboxId : undefined,
          'aria-activedescendant': activeOptionId.value,
        }
      : {},
  )

  return {
    listboxId,
    results,
    isOpen,
    activeIndex: readonly(activeIndex),
    activeOptionId,
    liveMessage: readonly(liveMessage),
    forgettingIds: readonly(forgettingIds),
    inputAttrs,
    optionId,
    onFocus,
    onBlur,
    onKeydown,
    select,
    forget,
    canForget,
    close,
  }
}
