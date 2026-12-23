import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { formatWhen, savedAt } from '@/services/relativeTime'
import { useRecipesStore } from '@/stores/recipes'

import { useOnlineStatus } from './useOnlineStatus'
import type { RecipeDraftControl } from './useRecipeDraft'

/**
 * The status line of the recipe editor, under its title: offline, how the
 * draft of a new recipe is kept ("Entwurf gesichert · 18:46"), and for a
 * change whether there is anything to save and when the recipe was saved
 * ("Zuletzt gespeichert heute, 18:20"; after a reload, or once it followed
 * the version saved elsewhere, that version, "Fassung von 18:42 geladen",
 * when `reloaded`: also next to an image changed before, as the text is
 * another one than before; the next change of the image is one to save). A
 * recipe deleted elsewhere says so ("Anderswo gelöscht", #409), changed or
 * not.
 *
 * Called by the editor's root component, below provideRecipeDraft.
 */
export function useEditorStatus(draft: RecipeDraftControl, reloaded: () => boolean) {
  const { t, locale } = useI18n()
  const recipes = useRecipesStore()
  const { online } = useOnlineStatus()
  const imageChange = () => recipes.draft(draft.id)?.imageChange
  const imageChangeAtOpen = imageChange()

  const editStatus = computed(() => {
    // Deleted elsewhere, an unchanged draft still says what its base says (#401).
    const recipe = recipes.get(draft.id) ?? draft.base
    if (!recipe) return t('recipes.editor.status.changed')
    const at = new Date(recipe.updatedAt)
    if (reloaded() && draft.textUnchanged.value && imageChange() === imageChangeAtOpen) {
      return t('recipes.editor.status.reloaded', { when: savedAt(at, new Date(), locale.value) })
    }
    if (!draft.unchanged.value) return t('recipes.editor.status.changed')
    return t('recipes.editor.status.lastSaved', { when: formatWhen(at, new Date(), locale.value) })
  })

  return computed(() => {
    if (!online.value) return t('recipes.editor.status.offline')
    if (draft.gone.value) return t('recipes.editor.status.gone')
    if (draft.edit) return editStatus.value
    const stored = recipes.draft(draft.id)
    // A new draft is stored with its first change (updatedAt moves on), a
    // copy at once.
    const fresh = stored?.updatedAt === stored?.createdAt && !stored?.copiedFromId
    if (!stored || fresh) return t('recipes.editor.status.nothing')
    return t('recipes.editor.status.saved', {
      when: savedAt(new Date(stored.updatedAt), new Date(), locale.value),
    })
  })
}
