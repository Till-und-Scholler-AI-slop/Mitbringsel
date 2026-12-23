import { onScopeDispose, shallowReactive, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'

import type { ImageResult } from '@/stores/recipeImages'
import { useRecipeImageNewsStore } from '@/stores/recipeImageNews'
import { useRecipesStore } from '@/stores/recipes'
import { useToastsStore, type ToastOptions } from '@/stores/toasts'

import { useErrorText } from './useErrorMessage'

/**
 * Tells how sending the image of a recipe ended (#285). Mounted once in
 * App.vue, as the recipe does not wait for its image: the user may be
 * anywhere by then. On the page of the recipe the news goes there (its card,
 * or the question between two images). Anywhere else a failure is a toast
 * with the way to the recipe; that it worked needs no words. A crop dropped
 * because its image is gone has no card, so it is a toast everywhere.
 */
export function useRecipeImageResults(): void {
  const { t } = useI18n()
  const router = useRouter()
  const recipes = useRecipesStore()
  const news = useRecipeImageNewsStore()
  const toasts = useToastsStore()
  const errorText = useErrorText()
  // The toast per recipe that says its image is missing.
  const missing = shallowReactive(new Map<string, number>())

  function open(name: 'recipe' | 'recipe-edit', id: string) {
    void router.push({ name, params: { id } })
  }

  // Not behind a desktop window (settings): the route is the window's then,
  // and nothing may open below it.
  function isShown(id: string): boolean {
    const { name, params } = router.currentRoute.value
    if (params.id !== id) return false
    // Just saved, and the editor is about to go to the page of the recipe:
    // its draft is gone. With a draft the user is writing in it again.
    return name === 'recipe' || (name === 'recipe-edit' && recipes.draft(id) === null)
  }

  function closeMissing(id: string) {
    const toast = missing.get(id)
    if (toast !== undefined) toasts.close(toast)
  }

  // Nothing waits any more: settled in another tab, or the user signed out.
  // Such a toast has no clock and would go on saying it, to the next user too.
  watch(
    () => [...missing.keys()].filter((id) => recipes.imageStatus(id) === null),
    (settled) => settled.forEach(closeMissing),
  )

  const isNew = (id: string) => recipes.imageStatus(id)?.kind === 'new'

  function showMissing(id: string, title: string, detail: string) {
    const toast = toasts.show({
      kind: 'error',
      text: t(`recipes.waitingImage.toast.${isNew(id) ? 'imageMissing' : 'changeMissing'}`, {
        title,
      }),
      detail,
      actionLabel: t('recipes.waitingImage.toast.toRecipe'),
      onEnd: (reason) => {
        missing.delete(id)
        if (reason === 'action') open('recipe', id)
      },
    })
    missing.set(id, toast)
  }

  // Why the image is missing; null if there is nothing to say.
  function reason(id: string, result: ImageResult): string | null {
    switch (result.kind) {
      case 'waiting':
        return errorText(result.code)
      case 'refused':
        return isNew(id)
          ? t('recipes.waitingImage.toast.refusedImage')
          : t('recipes.waitingImage.toast.refused')
      case 'conflict':
        return t('recipes.waitingImage.toast.choose')
      default:
        return null
    }
  }

  const stop = recipes.onImageResult((id, result) => {
    closeMissing(id)
    if (result.kind === 'gone') {
      toasts.show({ kind: 'error', text: errorText('RECIPE_NOT_FOUND') })
      return
    }
    const title = recipes.get(id)?.title ?? ''
    if (result.kind === 'pointless') {
      const what = result.image === 'new' ? 'replaced' : 'removed'
      const toast: ToastOptions = {
        kind: 'info',
        icon: 'image',
        text: t(`recipes.waitingImage.toast.${what}`, { title }),
        detail: t(`recipes.waitingImage.toast.${what}Detail`),
      }
      if (what === 'replaced') {
        toast.actionLabel = t('recipes.waitingImage.toast.adjust')
        toast.onEnd = (end) => {
          if (end === 'action') open('recipe-edit', id)
        }
      }
      toasts.show(toast)
      return
    }
    if (isShown(id)) {
      news.put(id, result)
      return
    }
    const detail = reason(id, result)
    if (detail) showMissing(id, title, detail)
  })
  onScopeDispose(stop)

  // The page of the recipe says it itself.
  onScopeDispose(
    router.afterEach((to) => {
      if (to.name === 'recipe') closeMissing(String(to.params.id))
    }),
  )
}
