import { useI18n } from 'vue-i18n'

import { resolveCategory } from '@/composables/useItemCategories'
import type { CategoryAssignment, ItemCategory } from '@/services/itemCategory/categories'
import { hlcParts, parseHLC, type HLC } from '@/services/sync/hlc'
import { useItemsStore } from '@/stores/items'
import { useSuggestionsStore } from '@/stores/suggestions'
import { useToastsStore } from '@/stores/toasts'

/** A category that was assigned, and the way back. */
export interface CategoryChange {
  /**
   * Whether the name is in another category now. False if someone only
   * confirmed by hand what the word list says.
   */
  moved: boolean
  /**
   * Assigns what was there before, as a new change (ADR 0020). Does nothing if
   * this change no longer counts, e.g. because someone else chose since.
   */
  undo: () => Promise<void>
}

/** What else a change did that "Undo" takes back with it. */
export interface CategoryUndo {
  /** Puts the item back where it was; checks itself whether it still may. */
  place?: () => Promise<void>
}

// The part of the clock that says which tab made the change.
function nodeOf(clock: string): string | null {
  const parsed = parseHLC(clock)
  return parsed && hlcParts(parsed).node
}

// Whether the assignment that counts now is the change stamped with `clock`.
// The server lowers the clock of a device that runs more than five minutes
// ahead and keeps only its node. The node alone says no more than "this tab",
// so the category must match too, and the clock must not be a later one.
function isStillOurs(
  now: CategoryAssignment | undefined,
  clock: HLC,
  category: ItemCategory | null,
): boolean {
  if (!now) return false
  if (now.clock === clock) return true
  return now.clock < clock && now.category === category && nodeOf(now.clock) === nodeOf(clock)
}

/**
 * Changes the category of an item name for the whole household: from the item
 * form, later also from "Zuordnen" and by dragging (#139). Works offline; a
 * refusal reaches useItemRejections.
 */
export function useCategoryChange() {
  const { t } = useI18n()
  const items = useItemsStore()
  const suggestions = useSuggestionsStore()
  const toasts = useToastsStore()

  function assignmentOf(groupId: string, name: string): CategoryAssignment | undefined {
    return items.pendingCategoryOf(groupId, name) ?? suggestions.assignmentOf(groupId, name)
  }

  /** Whether assigning this (null: back to automatic) differs from what is assigned. */
  function wouldChange(groupId: string, name: string, category: ItemCategory | null): boolean {
    return (assignmentOf(groupId, name)?.category ?? null) !== category
  }

  /**
   * Assigns the category without a message, for a caller that shows its own.
   * Null if there was nothing to change.
   */
  async function assignCategory(
    groupId: string,
    name: string,
    category: ItemCategory | null,
  ): Promise<CategoryChange | null> {
    if (!wouldChange(groupId, name, category)) return null
    const before = assignmentOf(groupId, name)?.category ?? null
    const clock = await items.setCategory(groupId, name, category)
    if (clock === null) return null
    return {
      moved: resolveCategory(name, before).category !== resolveCategory(name, category).category,
      undo: async () => {
        if (!isStillOurs(assignmentOf(groupId, name), clock, category)) return
        await items.setCategory(groupId, name, before)
      },
    }
  }

  /**
   * Assigns the category and offers "Undo" in a toast if the name moved to
   * another category. `undo.place` runs with it, whether or not the category
   * may still be taken back.
   */
  async function changeCategory(
    groupId: string,
    name: string,
    category: ItemCategory | null,
    undo: CategoryUndo = {},
  ): Promise<void> {
    const change = await assignCategory(groupId, name, category)
    if (!change?.moved) return
    toasts.show({
      kind: 'success',
      text: t('list.category.changed', {
        name,
        category: t(`itemCategories.${resolveCategory(name, category).category}`),
      }),
      detail: t('list.category.changedDetail'),
      actionLabel: t('list.category.undo'),
      onEnd: (reason) => {
        if (reason !== 'action') return
        void change.undo()
        void undo.place?.()
      },
    })
  }

  return { wouldChange, assignCategory, changeCategory }
}
