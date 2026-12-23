import { computed, nextTick, ref, shallowRef, watch } from 'vue'

import { sameImage, type ImageChangeKind } from '@/services/recipeImageChange'
import { isSameChange, type ImageResult, type ImageStatus } from '@/stores/recipeImages'
import { useRecipeImageNewsStore } from '@/stores/recipeImageNews'
import { useRecipesStore } from '@/stores/recipes'

/**
 * What the card says: the change is being sent, waits, was refused by the
 * server for good, or the image was changed on another device as well.
 */
export type WaitingState = 'sending' | 'waiting' | 'refused' | 'conflict'

/**
 * How long a window takes no answer after it opened. Longer than a double
 * tap, whose second tap may land on a button of the window, and than a tap
 * that was on its way to the page when the question opened by itself.
 */
const UNREAD_MS = 500

/** The two windows: the question between two images, and before throwing one away. */
type WindowName = 'question' | 'discard'

/**
 * The image of an own recipe that is not on the server yet, for the page of
 * the recipe (#285, design "rezepte-bild2-*"): what the mark on the picture
 * and the card say, and what the user can do. The question between two
 * images opens by itself only for the outcome of a sending the user asked
 * for (saving, "Erneut versuchen"); otherwise the card leads to it.
 */
export function useWaitingImage(id: () => string) {
  const recipes = useRecipesStore()
  const news = useRecipeImageNewsStore()

  const status = computed(() => recipes.imageStatus(id()))
  const kind = computed<ImageChangeKind>(() => status.value?.kind ?? 'new')
  /** A crop whose image was replaced or removed elsewhere: nothing of it is shown. */
  const pointless = computed(
    () =>
      kind.value === 'crop' &&
      sameImage(recipes.shownImage(id()).image, recipes.get(id())?.image ?? null),
  )

  // The open window and what it is about. Another tab may save another image
  // or settle this one meanwhile: the window closes then, as its words, and
  // the answer the user is about to give, are not about that one.
  const opened = shallowRef<{ name: WindowName; about: ImageStatus } | null>(null)
  watch(status, (now) => {
    if (opened.value && !isSameChange(opened.value.about, now)) opened.value = null
  })

  // Counted from when the window is on the page (post), which can take a
  // moment on a slow phone. Closing it is not held up.
  let openedAt = 0
  watch(
    opened,
    (now) => {
      if (now) openedAt = performance.now()
    },
    { flush: 'post' },
  )

  function openWindow(name: WindowName) {
    if (status.value) opened.value = { name, about: status.value }
  }
  const windowModel = (name: WindowName) =>
    computed({
      get: () => opened.value?.name === name,
      set(open) {
        if (open) openWindow(name)
        else if (opened.value?.name === name) opened.value = null
      },
    })
  /** Whether the question between two images is open. */
  const asking = windowModel('question')
  /** Whether the question before throwing it away is open. */
  const discarding = windowModel('discard')

  // An answer in the open window, with what the user saw there.
  function answer(act: (about: ImageStatus) => void) {
    if (!opened.value || performance.now() - openedAt < UNREAD_MS) return
    const { about } = opened.value
    clear()
    act(about)
  }

  /** Sent from the card: it stays while it is sent, so the page does not jump. */
  const fromCard = ref(false)
  /** The outcome of the last try on this page, or what the user chose in a window. */
  const outcome = ref<ImageResult['kind'] | 'discarded' | 'theirs' | null>(null)
  /** The error code of the last try, while the change waits because of it. */
  const failure = ref<string | null>(null)

  function clear() {
    opened.value = null
    fromCard.value = false
    outcome.value = null
    failure.value = null
  }

  /** null: no card. Straight after saving the mark is enough while it is sent. */
  const state = computed<WaitingState | null>(() => {
    const now = status.value
    if (!now) return null
    if (now.mark === 'sending') return fromCard.value ? 'sending' : null
    if (now.mark === 'refused') return 'refused'
    return now.conflict ? 'conflict' : 'waiting'
  })

  watch(id, clear)
  watch(
    [id, () => news.news],
    () => {
      const result = news.take(id())
      if (!result) return
      clear()
      outcome.value = result.kind
      if (result.kind === 'waiting') failure.value = result.code
      if (result.kind === 'conflict') openWindow('question')
    },
    { immediate: true },
  )

  // The outcome comes back as news (useRecipeImageResults).
  function send(start: () => unknown) {
    clear()
    fromCard.value = true
    start()
  }

  return {
    status,
    kind,
    pointless,
    state,
    asking,
    discarding,
    outcome,
    failure,
    /** "Erneut versuchen". */
    retry: () => send(() => recipes.sendImage(id())),
    /** Stops sending; the change waits as before. */
    cancel: () => recipes.cancelImage(id()),
    /** Throws the change away: the image of the server shows again. */
    discard: () =>
      answer((about) => {
        recipes.discardImage(id(), about)
        outcome.value = 'discarded'
      }),
    /** The answers to the question between two images. */
    takeMine: () => answer((about) => send(() => recipes.takeMyImage(id(), about))),
    takeTheirs: () =>
      answer((about) => {
        recipes.takeOtherImage(id(), about)
        outcome.value = 'theirs'
      }),
  }
}

/** The waiting image of the page of a recipe (useWaitingImage). */
export type WaitingImage = ReturnType<typeof useWaitingImage>

// A closed sheet that could not give its focus back keeps it for a moment,
// until the browser draws the next frame: that counts as lost.
function isFocusSet(): boolean {
  const { activeElement, body } = document
  if (!activeElement || activeElement === body) return false
  return activeElement.closest('dialog:not([open])') === null
}

/**
 * Every step takes away the button that led to it (on the mark, on the card
 * or in a sheet), and the focus with it: it then goes to `place`. Called by
 * the page that shows all of them, so that this looks where the focus is
 * before any of them is drawn again.
 */
export function useWaitingImageFocus(waiting: WaitingImage, place: () => HTMLElement | null) {
  const { status, state, asking, discarding } = waiting
  watch([state, () => status.value?.mark, asking, discarding], async () => {
    if (!isFocusSet()) return
    // After the page was drawn and a sheet has given its focus back.
    await nextTick()
    if (!isFocusSet()) place()?.focus({ preventScroll: true })
  })
}
