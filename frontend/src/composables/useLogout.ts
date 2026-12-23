import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'

import { useErrorMessage, useErrorText } from '@/composables/useErrorMessage'
import { useOnlineStatus } from '@/composables/useOnlineStatus'
import { apiErrorCode } from '@/services/api/client'
import { localData } from '@/services/storage/localData'
import { readUnsentData, type UnsentData, type UnsentReader } from '@/services/unsentData'
import { useAuthStore } from '@/stores/auth'
import { useRecipesStore } from '@/stores/recipes'
import { useToastsStore } from '@/stores/toasts'

/**
 * Signs out and goes to the login page; shared by the header and the sidebar.
 * Signing out deletes everything stored on this device. If that would lose
 * something the server does not have (unsent changes, recipe drafts or
 * recipe images, see readUnsentData), it opens a confirmation dialog first
 * instead of dropping it right away.
 *
 * Signing out requires a connection so the server ends the session and clears
 * the HttpOnly cookie. If the request fails despite navigator.onLine, the user
 * stays signed in with local data intact and sees the error in the open dialog
 * or as a persistent error toast.
 */
export function useLogout(storage: UnsentReader = localData) {
  const { t } = useI18n()
  const auth = useAuthStore()
  const recipeStore = useRecipesStore()
  const router = useRouter()
  const toasts = useToastsStore()
  const { online } = useOnlineStatus()
  const errorText = useErrorText()

  const confirmOpen = ref(false)
  const pendingCount = ref(0)
  const unsavedDrafts = ref(0)
  const unsentImages = ref(0)
  const unsentRecipes = ref<string[]>([])
  const busy = ref(false)
  const errorCode = ref<string | null>(null)
  const errorMessage = useErrorMessage(errorCode)
  const error = computed(() => (errorCode.value ? errorMessage.value : null))
  let checking = false

  watch(confirmOpen, (open) => {
    if (!open) {
      errorCode.value = null
    }
  })

  async function signOut() {
    if (busy.value || !online.value) return
    busy.value = true
    errorCode.value = null
    try {
      await auth.logout()
      confirmOpen.value = false
      await router.push({ name: 'login' })
    } catch (err) {
      const code = apiErrorCode(err)
      if (confirmOpen.value) {
        errorCode.value = code
      } else {
        toasts.show({
          kind: 'error',
          text: t('logout.failed'),
          detail: errorText(code),
        })
      }
    } finally {
      busy.value = false
    }
  }

  /** Signs out immediately, or asks for confirmation when something would be lost. */
  async function logout() {
    if (checking || busy.value || !online.value) return
    errorCode.value = null
    const userId = auth.user?.id
    if (!userId) {
      await signOut()
      return
    }
    checking = true
    let unsent: UnsentData
    try {
      unsent = await readUnsentData(storage, userId, recipeStore.imagesOnlyInThisTab())
    } finally {
      checking = false
    }
    if (auth.user?.id !== userId || !online.value) return
    if (unsent.pending > 0 || unsent.drafts > 0 || unsent.images > 0) {
      pendingCount.value = unsent.pending
      unsavedDrafts.value = unsent.drafts
      unsentImages.value = unsent.images
      unsentRecipes.value = unsent.recipes
      confirmOpen.value = true
      return
    }
    await signOut()
  }

  /** Confirms signing out despite what will be lost. */
  function confirmLogout() {
    return signOut()
  }

  return {
    logout,
    confirmOpen,
    pendingCount,
    unsavedDrafts,
    unsentImages,
    unsentRecipes,
    busy,
    error,
    confirmLogout,
  }
}
