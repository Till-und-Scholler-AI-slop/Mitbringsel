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
  // Stays dismissed until the user actually types (or presses ArrowDown) so
  // opening a form with a prefilled name does not cover quantity/unit fields.
  const dismissed = ref(true)
  const composing = ref(false)
  const activeId = ref<string | null>(null)
  const liveMessage = ref('')
  const forgettingIds = ref(new Set<string>())

  let announceTimer: ReturnType<typeof setTimeout> | undefined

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

  const activeIndex = computed(() =>
    activeId.value === null
      ? -1
      : results.value.findIndex((entry) => entry.suggestion.id === activeId.value),
  )

  function optionId(index: number): string {
    return `${listboxId}-option-${index}`
  }

  const activeOptionId = computed(() =>
    isOpen.value && activeIndex.value >= 0 ? optionId(activeIndex.value) : undefined,
  )

  watch(options.query, () => {
    activeId.value = null
  })

  watch([options.groupId, options.listId, enabled], () => {
    activeId.value = null
    dismissed.value = true
  })

  watch(results, () => {
    if (activeId.value !== null && activeIndex.value === -1) {
      activeId.value = null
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
  }

  function onBlur() {
    focused.value = false
    dismissed.value = true
    composing.value = false
    activeId.value = null
  }

  function onInput() {
    dismissed.value = false
  }

  function onCompositionStart() {
    composing.value = true
  }

  function onCompositionEnd() {
    composing.value = false
  }

  function close() {
    dismissed.value = true
    activeId.value = null
    clearAnnounceTimer()
    liveMessage.value = ''
  }

  function select(suggestion: ItemSuggestion) {
    close()
    options.onSelect(suggestion)
  }

  function onKeydown(event: KeyboardEvent) {
    // Let the browser/IME handle navigation and confirmation while composing.
    if (event.isComposing || event.keyCode === 229 || composing.value) return

    const count = results.value.length
    if (count === 0) return

    if (!isOpen.value) {
      if (event.key === 'ArrowDown' && focused.value) {
        event.preventDefault()
        dismissed.value = false
        activeId.value = results.value[0]!.suggestion.id
      }
      return
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault()
      const next = activeIndex.value < count - 1 ? activeIndex.value + 1 : 0
      activeId.value = results.value[next]!.suggestion.id
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      const next = activeIndex.value > 0 ? activeIndex.value - 1 : count - 1
      activeId.value = results.value[next]!.suggestion.id
      return
    }
    if (event.key === 'Enter' && activeIndex.value >= 0) {
      event.preventDefault()
      select(results.value[activeIndex.value]!.suggestion)
      return
    }
    if (event.key === 'Delete' && event.shiftKey && activeIndex.value >= 0) {
      const current = results.value[activeIndex.value]
      if (current && canForget(current.suggestion)) {
        event.preventDefault()
        void forget(current.suggestion)
      }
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
    activeIndex,
    activeOptionId,
    liveMessage: readonly(liveMessage),
    forgettingIds: readonly(forgettingIds),
    inputAttrs,
    optionId,
    onFocus,
    onBlur,
    onInput,
    onCompositionStart,
    onCompositionEnd,
    onKeydown,
    select,
    forget,
    canForget,
    close,
  }
}
