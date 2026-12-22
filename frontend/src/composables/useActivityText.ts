import { useI18n } from 'vue-i18n'

import { useQuantityText } from '@/composables/useQuantityText'
import { activityActor, type ActivityActor } from '@/services/personName'
import { useAuthStore } from '@/stores/auth'
import { useGroupsStore } from '@/stores/groups'
import { useListsStore } from '@/stores/lists'
import type { ActivityEntry } from '@/types/api'

export interface ActivityTextParams {
  name: string
  item: string
  quantity?: string
  list?: string
  from?: string
  recipe?: string
}

export interface ActivityText {
  keypath: string
  params: ActivityTextParams
}

type KindVariant =
  | 'added'
  | 'checked'
  | 'unchecked'
  | 'changedQuantity'
  | 'changedQuantityCleared'
  | 'changedName'
  | 'changedNote'
  | 'changedNoteCleared'
  | 'changed'
  | 'moved'
  | 'movedUnknown'
  | 'deleted'
  | 'checkedRemoved'
  | 'recipeAdded'
  | 'recipeAddedUnnamed'
  | 'listCreated'
  | 'listRenamed'
  | 'listArchived'
  | 'listUnarchived'
  | 'listDeleted'
  | 'unknown'

/**
 * Turns an activity entry into `{ keypath, params }` for `<i18n-t>` (so `name`
 * and `item` can be bold slots while `quantity` and `list` stay plain text)
 * a `plain()` helper for the collapsed overview bar and `actorOf()` for the
 * avatar next to it.
 */
export function useActivityText() {
  const { t } = useI18n()
  const formatQuantity = useQuantityText()
  const auth = useAuthStore()
  const groups = useGroupsStore()
  const lists = useListsStore()

  /**
   * Who did it, with the current name and picture of a member (ADR 0015,
   * D8): someone who renamed themselves shows the new name in old entries too.
   */
  function actorOf(entry: ActivityEntry): ActivityActor {
    return activityActor(entry, groups.byId(entry.groupId)?.members ?? [])
  }

  function resolveChanged(entry: ActivityEntry): { variant: KindVariant; quantity?: string } {
    const fields = entry.detail?.fields ?? []
    if (fields.length === 0) {
      return { variant: 'changed' }
    }
    const onlyQuantityOrUnit = fields.every((f) => f === 'quantity' || f === 'unit')
    if (onlyQuantityOrUnit) {
      const formatted = formatQuantity({
        quantity: entry.detail?.quantity ?? null,
        unit: entry.detail?.unit ?? null,
      })
      if (formatted !== null) {
        return { variant: 'changedQuantity', quantity: formatted }
      }
      return { variant: 'changedQuantityCleared' }
    }
    if (fields.length === 1 && fields[0] === 'name') {
      return { variant: 'changedName' }
    }
    if (fields.length === 1 && fields[0] === 'note') {
      const note = entry.detail?.note
      return { variant: note ? 'changedNote' : 'changedNoteCleared' }
    }
    return { variant: 'changed' }
  }

  function format(entry: ActivityEntry): ActivityText {
    const isSelf = entry.actorId !== null && entry.actorId === (auth.user?.id ?? null)
    const actor = isSelf ? 'self' : 'other'
    const who = actorOf(entry)
    const name = isSelf
      ? t('list.context.activity.you')
      : who.kind === 'deleted'
        ? t('list.context.activity.deletedAccount')
        : who.name

    let variant: KindVariant
    let item = entry.itemName ?? ''
    let quantity: string | undefined
    let list: string | undefined
    let from: string | undefined
    let recipe: string | undefined

    switch (entry.kind) {
      case 'added':
      case 'checked':
      case 'unchecked':
      case 'deleted':
        variant = entry.kind
        break
      case 'changed': {
        const resolved = resolveChanged(entry)
        variant = resolved.variant
        quantity = resolved.quantity
        break
      }
      case 'moved': {
        const targetList = lists.byId(entry.listId)
        if (targetList) {
          variant = 'moved'
          list = targetList.name
        } else {
          variant = 'movedUnknown'
        }
        break
      }
      case 'checkedRemoved': {
        variant = 'checkedRemoved'
        item = t('list.context.activity.items', entry.detail?.count ?? 0)
        break
      }
      case 'recipeAdded': {
        const count = entry.detail?.count
        if (!count) {
          variant = 'unknown'
          break
        }
        item = t('list.context.activity.ingredients', count)
        // The server names the recipe only if the whole household may read it
        // (ADR 0017). Without a name it stays "a recipe", also where this
        // device could look the name up by recipeId.
        recipe = entry.detail?.recipeName || undefined
        variant = recipe === undefined ? 'recipeAddedUnnamed' : 'recipeAdded'
        break
      }
      case 'listCreated':
      case 'listArchived':
      case 'listUnarchived':
      case 'listDeleted': {
        variant = entry.kind
        item = entry.listName ?? ''
        break
      }
      case 'listRenamed': {
        variant = 'listRenamed'
        item = entry.listName ?? ''
        from = entry.detail?.fromName
        break
      }
      default: {
        // Fallback so future server kinds never render raw i18n keys after a frontend rollback.
        variant = 'unknown'
        break
      }
    }

    const params: ActivityTextParams = { name, item }
    if (quantity !== undefined) params.quantity = quantity
    if (list !== undefined) params.list = list
    if (from !== undefined) params.from = from
    if (recipe !== undefined) params.recipe = recipe

    return {
      keypath: `list.context.activity.kinds.${variant}.${actor}`,
      params,
    }
  }

  function plain(entry: ActivityEntry): string {
    const { keypath, params } = format(entry)
    return t(keypath, { ...params })
  }

  return { format, plain, actorOf }
}
