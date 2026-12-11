import { ref } from 'vue'

import { useErrorMessage } from '@/composables/useErrorMessage'
import { apiErrorCode } from '@/services/api/client'

/**
 * State of a user action that calls the server: busy while it runs, the
 * error code of the last failure (null while there is none) and its text.
 * run() never throws; it returns whether the action succeeded, so the
 * caller can close a dialog or navigate only then. Steps that should report
 * their failure like the call itself (closing, navigating) belong inside the
 * action.
 */
export function useAsyncAction() {
  const busy = ref(false)
  const errorCode = ref<string | null>(null)
  const errorMessage = useErrorMessage(errorCode)

  async function run(action: () => Promise<void>): Promise<boolean> {
    busy.value = true
    errorCode.value = null
    try {
      await action()
      return true
    } catch (err) {
      errorCode.value = apiErrorCode(err)
      return false
    } finally {
      busy.value = false
    }
  }

  return { busy, errorCode, errorMessage, run }
}
