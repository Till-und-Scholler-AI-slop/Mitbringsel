import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'

import { useOnlineStatus } from '@/composables/useOnlineStatus'
import { LOGIN_QUERY_REASON, LOGIN_REASON_ACCOUNT_DELETED } from '@/router/loginQuery'
import { accountDeletionService, type AccountDeletionService } from '@/services/api/accountDeletion'
import { ApiError } from '@/services/api/client'
import {
  diffPreview,
  initialSelection,
  isConfirmed,
  mergeSelection,
  toRequest,
  type PreviewChange,
  type SuccessorSelection,
} from '@/services/accountDeletion'
import { draftChanges } from '@/services/recipeEditor'
import { localData, type LocalData } from '@/services/storage/localData'
import { useAuthStore } from '@/stores/auth'
import type { AccountDeletionPreview } from '@/types/api'

/**
 * The parts of local data the dialog reads to warn about what only this
 * device holds: unsent changes (outbox) and unsaved recipe drafts.
 */
export type UnsentReader = Pick<LocalData, 'readOutbox' | 'readRecipes' | 'readRecipeDrafts'>

/** The status code and error code the server answers when the groups changed. */
const HTTP_STATUS_CONFLICT = 409
/** The error code that goes with it. */
const ERROR_CODE_OUTDATED = 'ACCOUNT_DELETION_OUTDATED'

export type AccountDeletionPhase = 'loading' | 'loadError' | 'ready' | 'sending'

/**
 * The state and steps of the "delete account" dialog: loads what deletion
 * would do to each household, holds the choice of the successors and the
 * typed confirmation, and sends the request.
 *
 * If the households changed while the dialog was open, the server answers
 * 409. The dialog then loads the fresh preview, keeps the user's choices
 * where they are still valid, lists what changed and asks for the
 * confirmation again (`changes`, `changedGroupIds`).
 *
 * Deleting needs a connection: offline, the preview is not loaded (it
 * loads by itself once the browser is back online) and deleting is blocked.
 *
 * What would be lost on this device is read from local data, so other tabs
 * count too: unsent changes (`pendingCount`) and recipe drafts that change
 * something (`unsavedDrafts`).
 */
export function useAccountDeletion(
  service: AccountDeletionService = accountDeletionService,
  storage: UnsentReader = localData,
) {
  const { t } = useI18n()
  const auth = useAuthStore()
  const router = useRouter()
  const { online } = useOnlineStatus()

  const phase = ref<AccountDeletionPhase>('loading')
  const preview = ref<AccountDeletionPreview | null>(null)
  const selection = reactive<SuccessorSelection>({})
  const confirmText = ref('')
  const changes = ref<PreviewChange[]>([])
  // True after a 409 until the dialog closes: the notice shows even if the
  // comparison found nothing specific.
  const outdated = ref(false)
  const changedGroupIds = ref<ReadonlySet<string>>(new Set())
  const pendingCount = ref(0)
  const unsavedDrafts = ref(0)
  const sendFailed = ref(false)
  const isOpen = ref(false)

  // One text for every failure: it says what is still true (nothing was
  // deleted), which the server's code would not.
  const sendError = computed(() => (sendFailed.value ? t('accountDeletion.sendFailed') : null))

  const confirmed = computed(() => isConfirmed(confirmText.value, t('accountDeletion.confirmWord')))
  const canDelete = computed(() => phase.value === 'ready' && confirmed.value && online.value)

  // Counts loads, so the answer of an older one (or one that ended after the
  // dialog was closed) is thrown away.
  let loadRun = 0

  // What the user saw when the server said 409, kept until a fresh preview
  // arrives (the reload can fail and be retried) to tell what changed.
  let stale: { preview: AccountDeletionPreview; selection: SuccessorSelection } | null = null

  async function readPending(): Promise<number> {
    const userId = auth.user?.id
    if (!userId) return 0
    try {
      return (await storage.readOutbox(userId))?.length ?? 0
    } catch (err) {
      // An unreadable outbox must never block deleting.
      console.warn('account deletion: could not read outbox', err)
      return 0
    }
  }

  // Drafts that change something, as the recipe collection counts them
  // (draftChanges): a new recipe never saved, or a saved one with edits.
  // A draft opened and left as it was is none.
  async function readUnsavedDrafts(): Promise<number> {
    const userId = auth.user?.id
    if (!userId) return 0
    try {
      const [drafts, recipes] = await Promise.all([
        storage.readRecipeDrafts(userId),
        storage.readRecipes(userId),
      ])
      const saved = new Map((recipes ?? []).map((recipe) => [recipe.id, recipe]))
      return (drafts ?? []).filter((draft) => draftChanges(draft, saved.get(draft.id) ?? null))
        .length
    } catch (err) {
      // Unreadable drafts must never block deleting either.
      console.warn('account deletion: could not read recipe drafts', err)
      return 0
    }
  }

  /** Loads the preview (again). Resolves with whether it worked. */
  async function load(): Promise<boolean> {
    const run = ++loadRun
    phase.value = 'loading'
    if (!online.value) {
      phase.value = 'loadError'
      return false
    }
    try {
      const [fresh, pending, drafts] = await Promise.all([
        service.getPreview(),
        readPending(),
        readUnsavedDrafts(),
      ])
      if (run !== loadRun) return false
      if (stale) {
        changes.value = diffPreview(stale.preview, fresh, stale.selection)
        changedGroupIds.value = new Set(
          changes.value.flatMap((change) => ('groupId' in change ? [change.groupId] : [])),
        )
        stale = null
      }
      const merged = preview.value ? mergeSelection(selection, fresh) : initialSelection(fresh)
      for (const groupId of Object.keys(selection)) delete selection[groupId]
      Object.assign(selection, merged)
      preview.value = fresh
      pendingCount.value = pending
      unsavedDrafts.value = drafts
      phase.value = 'ready'
      return true
    } catch (err) {
      if (run !== loadRun) return false
      console.warn('account deletion: could not load preview', err)
      phase.value = 'loadError'
      return false
    }
  }

  function reset() {
    loadRun++
    isOpen.value = false
    preview.value = null
    for (const groupId of Object.keys(selection)) delete selection[groupId]
    confirmText.value = ''
    changes.value = []
    outdated.value = false
    changedGroupIds.value = new Set()
    pendingCount.value = 0
    unsavedDrafts.value = 0
    sendFailed.value = false
    stale = null
    phase.value = 'loading'
  }

  /** Call when the dialog opens. */
  function open() {
    reset()
    isOpen.value = true
    void load()
  }

  /** Call when the dialog closes: forgets everything. */
  function close() {
    reset()
  }

  // Back online while the dialog waits for the preview: load it now.
  watch(online, (isOnline) => {
    if (isOnline && isOpen.value && phase.value === 'loadError' && preview.value === null) {
      void load()
    }
  })

  /** Deletes the account. Does nothing unless everything is confirmed. */
  async function submit() {
    const current = preview.value
    if (!canDelete.value || !current) return
    phase.value = 'sending'
    sendFailed.value = false
    try {
      await auth.deleteAccount(toRequest(current, selection))
    } catch (err) {
      if (
        err instanceof ApiError &&
        err.status === HTTP_STATUS_CONFLICT &&
        err.code === ERROR_CODE_OUTDATED
      ) {
        stale = { preview: current, selection: { ...selection } }
        outdated.value = true
        changes.value = []
        changedGroupIds.value = new Set()
        confirmText.value = ''
        await load()
        return
      }
      // 401 needs nothing here: the central handler shows "signed out".
      sendFailed.value = true
      phase.value = 'ready'
      return
    }
    await router.replace({
      name: 'login',
      query: { [LOGIN_QUERY_REASON]: LOGIN_REASON_ACCOUNT_DELETED },
    })
  }

  return {
    phase,
    preview,
    selection,
    confirmText,
    confirmed,
    canDelete,
    changes,
    outdated,
    changedGroupIds,
    pendingCount,
    unsavedDrafts,
    online,
    sendError,
    open,
    close,
    load,
    submit,
  }
}
