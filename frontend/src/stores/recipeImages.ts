import { shallowRef } from 'vue'

import {
  ApiError,
  apiErrorCode,
  ERROR_CODE_UNKNOWN,
  HTTP_STATUS_UNAUTHORIZED,
} from '@/services/api/client'
import type { RecipesService } from '@/services/api/recipes'
import {
  CENTERED,
  changedElsewhere,
  judge,
  pruned,
  rebased,
  sameImage,
  type ImageChange,
  type ImageChangeKind,
  type ImageCrop,
  type ImageEntry,
} from '@/services/recipeImageChange'
import type { ShrunkPhoto } from '@/services/shrinkPhoto'
import type { LocalData } from '@/services/storage/localData'
import { uuidv7, uuidv7Time } from '@/services/sync/uuidv7'
import type { ApiErrorCode, RecipeImage, RecipeImageState } from '@/types/api'

/**
 * How sending the image of a recipe went. In every case but `sent`,
 * `pointless` and `gone` the change stays on the device.
 */
export type ImageResult =
  | { kind: 'sent' }
  /** Nothing waits (any more): discarded, replaced by a newer change, or sent by another tab. */
  | { kind: 'nothing' }
  /** No network, a busy server or a session that ended: "Erneut versuchen" can work. */
  | { kind: 'waiting'; code: string; retryAfterSeconds?: number }
  /** Stopped with cancelImage(). It may have arrived all the same. */
  | { kind: 'canceled' }
  /** Refused by the server for good; sending it again cannot work. */
  | { kind: 'refused'; code: string }
  /** Changed elsewhere: takeMyImage() or takeOtherImage(). */
  | { kind: 'conflict'; conflict: ImageConflict }
  /** Only a crop waited, and its image was replaced or removed elsewhere: it is dropped. */
  | { kind: 'pointless'; image: 'new' | 'removed' }
  /** The recipe was deleted elsewhere. */
  | { kind: 'gone' }

/** One side of the question which image stays. */
export interface ConflictSide {
  change: ImageChangeKind
  picture: ShownImage
  /** null if unknown: only the ID of a new image tells the time, by the clock of its device. */
  at: string | null
}

export interface ImageConflict {
  mine: ConflictSide
  theirs: ConflictSide
}

/** An image to show, from the server or from this device. */
export interface ShownImage {
  /** Another picture has another key, also the same one once it is uploaded. */
  key: string
  /** null: no image. */
  image: RecipeImage | null
  /** The JPEG files, if it is not on the server yet; otherwise it has an address (recipeImageUrl). */
  files: { large: ArrayBuffer; preview: ArrayBuffer } | null
}

/** "Bild wartet", "Änderung wartet" (crop, removal), "Wird gesendet", "Nicht gesendet". */
export type ImageMark = 'imageWaits' | 'changeWaits' | 'sending' | 'refused'

export interface ImageStatus {
  mark: ImageMark
  /** 0 to 100 while files are being sent; null otherwise. */
  progress: number | null
  /** The error code with `refused`. */
  code: string | null
  conflict: ImageConflict | null
}

export type RecipeImagesLocal = Pick<LocalData, 'readRecipeImages' | 'updateRecipeImage'>

/** What the images need from the recipes store they belong to. */
export interface RecipeImagesHost {
  currentUserId(): string | null
  /** The image of a recipe as the server had it last. */
  serverImage(id: string): RecipeImageState
  /**
   * Takes over an answer of the server. `heldSeq` is the imageSeq held when
   * it was asked for: a lower one in the answer means the server went back
   * (its database was restored), so it counts all the same.
   */
  adoptImage(id: string, now: RecipeImageState, heldSeq: number): void
  /** The server says that the recipe is gone. */
  recipeGone(id: string): void
}

const RECIPE_IMAGE_OUTDATED: ApiErrorCode = 'RECIPE_IMAGE_OUTDATED'
const RECIPE_NOT_FOUND: ApiErrorCode = 'RECIPE_NOT_FOUND'
const NOT_FOUND: ApiErrorCode = 'NOT_FOUND'

// Each round answers one change made elsewhere or one own try whose answer
// was lost. More in a row means something is wrong: stop and wait.
const MAX_ROUNDS = 5

type Failure = 'waiting' | 'outdated' | 'gone' | 'refused'

// As in the outbox (verdictOf): only a 4xx with a code of the API is the
// last word. One without comes from a proxy, NOT_FOUND from a backend
// without the route, after a rollback.
function failureOf(err: unknown): Failure {
  if (!(err instanceof ApiError) || err.status === undefined) return 'waiting'
  if (err.code === RECIPE_IMAGE_OUTDATED) return 'outdated'
  if (err.code === RECIPE_NOT_FOUND) return 'gone'
  const again: number[] = [HTTP_STATUS_UNAUTHORIZED, 408, 429]
  if (again.includes(err.status) || err.status >= 500) return 'waiting'
  return err.code === ERROR_CODE_UNKNOWN || err.code === NOT_FOUND ? 'waiting' : 'refused'
}

function waiting(err: unknown): ImageResult {
  const retryAfterSeconds = err instanceof ApiError ? err.retryAfterSeconds : undefined
  return { kind: 'waiting', code: apiErrorCode(err), retryAfterSeconds }
}

const LOCAL_KEY = 'local/'

function shownFrom(change: ImageChange): ShownImage {
  if (change.kind !== 'new') return shownFromServer(change.image)
  const { image, large, preview } = change
  return { key: LOCAL_KEY + image.id, image, files: { large, preview } }
}

function shownFromServer(image: RecipeImage | null): ShownImage {
  return { key: image?.id ?? '', image, files: null }
}

function conflictOf({ waiting: mine, attempts }: ImageEntry): ImageConflict | null {
  const now = mine?.conflict
  if (!mine || !now) return null
  const theirs = changedElsewhere(mine, now, attempts)
  // My image arrived, only its crop is open.
  const onlyCrop = mine.kind === 'new' && mine.image.id === now.image?.id
  const madeAt = theirs === 'new' && now.image ? uuidv7Time(now.image.id) : null
  return {
    mine: { change: onlyCrop ? 'crop' : mine.kind, picture: shownFrom(mine), at: mine.changedAt },
    theirs: {
      change: theirs,
      picture: shownFromServer(now.image),
      at: madeAt?.toISOString() ?? null,
    },
  }
}

/**
 * The part of the recipes store that keeps the changes of recipe images not
 * on the server yet and sends them (docs/sync/client-recipes.md). The
 * recipes store calls it wherever a draft or a recipe comes or goes.
 *
 * A change is made in a draft and waits from the moment the draft is saved.
 * It is sent then or when the user asks for it, never on its own (ADR 0006).
 *
 * Every change of the state is a function on the entry of one recipe, done
 * here at once and on the device in one transaction. So two tabs cannot
 * undo each other's changes, and a function that names a `key` does nothing
 * if another tab has put another change there.
 */
export function createRecipeImages(
  service: Pick<RecipesService, 'get' | 'putImage' | 'setImageCrop' | 'removeImage'>,
  storage: RecipeImagesLocal,
  host: RecipeImagesHost,
) {
  // Shallow: the files are large, and nothing changes inside an entry.
  const entries = shallowRef<Record<string, ImageEntry>>({})
  const progress = shallowRef<Record<string, number | null>>({})
  // The keys of `progress` are the recipes being sent.
  const sending = new Map<
    string,
    { key: string; controller: AbortController; promise: Promise<ImageResult> }
  >()

  // Bumped on reset: answers of an older generation are dropped.
  let generation = 0
  // Counts the changes per recipe, so refresh() can tell which happened
  // while it read the device.
  const revisions = new Map<string, number>()
  // Not stored on the device (no IndexedDB, no space): only this tab has them.
  const unstored = new Set<string>()
  // Resolves when every write so far is done.
  let written: Promise<unknown> = Promise.resolve()

  function reset() {
    generation++
    for (const { controller } of sending.values()) controller.abort()
    sending.clear()
    entries.value = {}
    progress.value = {}
    revisions.clear()
    unstored.clear()
  }

  // ---- State ----

  function put(id: string, entry: ImageEntry | undefined) {
    const next = { ...entries.value }
    if (entry) next[id] = entry
    else delete next[id]
    entries.value = next
  }

  // Changes the entry of a recipe, here and on the device. Resolves when the
  // device has it (or could not store it).
  async function change(id: string, fn: (entry: ImageEntry) => ImageEntry): Promise<void> {
    const apply = (entry: ImageEntry | undefined) => pruned(fn(entry ?? { id, attempts: [] }))
    put(id, apply(entries.value[id]))
    revisions.set(id, (revisions.get(id) ?? 0) + 1)
    const userId = host.currentUserId()
    if (!userId) return
    const started = generation
    const write = storage.updateRecipeImage(userId, id, apply)
    written = Promise.all([written, write])
    const stored = await write
    if (started !== generation) return
    if (stored) unstored.delete(id)
    else unstored.add(id)
  }

  /** Reads what the device stores: another tab may have changed it. */
  async function refresh(): Promise<void> {
    const userId = host.currentUserId()
    if (!userId) return
    const started = generation
    await written
    const before = new Map(revisions)
    const stored = await storage.readRecipeImages(userId)
    if (!stored || started !== generation) return
    const byId = new Map(stored.map((entry) => [entry.id, entry]))
    for (const id of new Set([...Object.keys(entries.value), ...byId.keys()])) {
      if (unstored.has(id) || revisions.get(id) !== before.get(id)) continue
      put(id, byId.get(id))
    }
  }

  // ---- Changes in a draft ----

  // Sets the change of the draft, on top of the change that waits. Returns
  // its key; undefined if the draft leaves the image as it is.
  function setDraft(
    id: string,
    next: (key: string, changedAt: string, base: RecipeImageState) => ImageChange | null,
  ): string | undefined {
    const entry = entries.value[id]
    const base = entry?.draft?.base ?? entry?.waiting?.base ?? host.serverImage(id)
    const draft = next(uuidv7(), new Date().toISOString(), base) ?? undefined
    void change(id, (e) => ({ ...e, draft }))
    return draft?.key
  }

  // What the image is without the change of the draft.
  function belowDraft(id: string): RecipeImage | null {
    const waits = entries.value[id]?.waiting
    return waits ? waits.image : host.serverImage(id).image
  }

  /** A new photo for the draft of `id`. */
  function choose(id: string, photo: ShrunkPhoto, crop: ImageCrop = CENTERED) {
    const { width, height, large, preview } = photo
    // The ID of the image is new with every photo, so a repeated upload is
    // recognised and another photo is another image.
    const image = { id: uuidv7(), width, height, ...crop }
    return setDraft(id, (key, changedAt, base) => {
      return { key, changedAt, base, kind: 'new', image, large, preview }
    })
  }

  /** Another part of the image; nothing without an image. */
  function crop(id: string, { focusX, focusY, zoom }: ImageCrop) {
    const { draft, waiting: waits } = entries.value[id] ?? {}
    const top = draft ?? waits
    const below = belowDraft(id)
    const current = top ? top.image : below
    if (!current) return draft?.key
    const image = { ...current, focusX, focusY, zoom }
    return setDraft(id, (key, changedAt, base) => {
      if (sameImage(image, below)) return null
      if (top?.kind !== 'new') return { key, changedAt, base, kind: 'crop', image }
      const { large, preview } = top
      return { key, changedAt, base, kind: 'new', image, large, preview }
    })
  }

  /** Takes the image away. */
  function remove(id: string) {
    const below = belowDraft(id)
    return setDraft(id, (key, changedAt, base) =>
      below ? { key, changedAt, base, kind: 'removed', image: null } : null,
    )
  }

  // ---- Drafts and recipes come and go ----

  /** The draft is gone, and its image with it. */
  function dropDraft(id: string) {
    if (entries.value[id]?.draft) void change(id, (e) => ({ ...e, draft: undefined }))
  }

  /**
   * The draft with this change was saved: the change waits now, in place of
   * one that waited before.
   */
  function promote(id: string, key: string) {
    const saved = entries.value[id]?.draft
    if (saved?.key !== key) return
    const running = sending.get(id)
    // Not worth finishing, unless only the crop is another one.
    const held = entries.value[id]?.waiting
    if (running && held?.image?.id !== saved.image?.id) running.controller.abort()
    void change(id, (e) => ({
      ...e,
      waiting: saved,
      // Another tab may have chosen another image for the draft since.
      draft: e.draft?.key === key ? undefined : e.draft,
    }))
  }

  /**
   * The recipe is gone, and what waited with it. With `keepPhoto` (a draft
   * of it stays) a photo that waited moves to the draft, for a new recipe.
   * Returns the key of the change the draft has now.
   */
  function dropRecipe(id: string, keepPhoto: boolean): string | undefined {
    const entry = entries.value[id]
    if (!entry) return undefined
    sending.get(id)?.controller.abort()
    const photo = keepPhoto && entry.waiting?.kind === 'new' ? entry.waiting : undefined
    void change(id, (e) => ({ id, draft: e.draft ?? photo, attempts: [] }))
    return (entry.draft ?? photo)?.key
  }

  /**
   * The draft of `id` goes on as the draft of a new recipe. Only a photo can
   * come along: the image of the old recipe is gone from the server.
   */
  function moveDraft(id: string, newId: string): string | undefined {
    const draft = entries.value[id]?.draft
    if (draft?.kind !== 'new') return undefined
    void change(newId, (e) => ({ ...e, draft: { ...draft, base: { image: null, imageSeq: 0 } } }))
    return draft.key
  }

  /** The recipes with an entry. */
  function ids(): string[] {
    return Object.keys(entries.value)
  }

  /**
   * The server named the image of a recipe. If it is what waits here, an
   * answer got lost and nothing has to be sent any more.
   */
  function noticeServer(id: string, { image, imageSeq }: RecipeImageState) {
    const waits = entries.value[id]?.waiting
    if (!waits || sending.has(id) || imageSeq <= waits.base.imageSeq) return
    // A copy: the caller may pass a whole recipe, reactive even, and the
    // device stores what is kept here.
    const now = { image: image && { ...image }, imageSeq }
    if (sameImage(waits.image, image)) void settle(id, waits, now)
  }

  // ---- Sending ----

  // `sent` is done: the server answered `now`. What was changed here
  // meanwhile goes on from there.
  function settle(id: string, sent: ImageChange, now: RecipeImageState) {
    return change(id, (e) => {
      const rest = e.waiting?.key === sent.key ? { ...e, waiting: undefined } : e
      return { ...rebased(rest, sent.base.imageSeq, now), attempts: [] }
    })
  }

  // Changes the change that waits, if it is still this one.
  function changeWaiting(id: string, key: string, patch: Partial<ImageEntry>, waits = {}) {
    return change(id, (e) => {
      if (!e.waiting || e.waiting.key !== key) return e
      return { ...e, ...patch, waiting: { ...e.waiting, ...waits } }
    })
  }

  function request(id: string, sent: ImageChange, signal: AbortSignal): Promise<RecipeImageState> {
    const baseSeq = sent.base.imageSeq
    if (sent.kind === 'removed') return service.removeImage(id, baseSeq)
    const { id: imageId, focusX, focusY, zoom } = sent.image
    const crop = { baseSeq, focusX, focusY, zoom }
    if (sent.kind === 'crop') return service.setImageCrop(id, { imageId, ...crop })
    const { large, preview } = sent
    const onProgress = (percent: number) => {
      if (!signal.aborted) progress.value = { ...progress.value, [id]: percent }
    }
    return service.putImage(
      id,
      { meta: { id: imageId, ...crop }, large, preview },
      { signal, onProgress },
    )
  }

  /**
   * Sends the change that waits for this recipe, after saving it or when
   * the user asks for it again. A second call while it runs gets the same
   * result. Never rejects.
   */
  function send(id: string): Promise<ImageResult> {
    const key = entries.value[id]?.waiting?.key
    if (!key) return Promise.resolve({ kind: 'nothing' })
    const running = sending.get(id)
    if (running?.key === key && !running.controller.signal.aborted) return running.promise
    const controller = new AbortController()
    const promise = (async () => {
      // One request per recipe at a time: the next one starts from its answer.
      await running?.promise
      return run(id, controller.signal)
    })()
      .catch((err: unknown): ImageResult => {
        console.warn('recipe image: sending failed', err)
        return waiting(err)
      })
      .finally(() => {
        if (sending.get(id)?.promise !== promise) return
        sending.delete(id)
        const others = { ...progress.value }
        delete others[id]
        progress.value = others
      })
    sending.set(id, { key, controller, promise })
    progress.value = { ...progress.value, [id]: null }
    return promise
  }

  async function run(id: string, signal: AbortSignal): Promise<ImageResult> {
    const started = generation
    // Another tab may have sent it, or tried to.
    await refresh()
    for (let round = 0; round < MAX_ROUNDS; round++) {
      if (started !== generation) return { kind: 'nothing' }
      const entry = entries.value[id]
      const sent = entry?.waiting
      if (!sent) return { kind: 'nothing' }
      if (sent.refused) return { kind: 'refused', code: sent.refused }
      // Whether something else came in its place while this waited.
      const replaced = () => started !== generation || entries.value[id]?.waiting?.key !== sent.key

      // Remembered before it is sent: the tab may be closed on the way.
      const earlier = entry.attempts
      const known = earlier.some((image) => sameImage(image, sent.image))
      const attempts = known ? earlier : [...earlier, sent.image]
      await changeWaiting(id, sent.key, { attempts })
      if (replaced()) return { kind: 'nothing' }
      if (signal.aborted) return { kind: 'canceled' }

      const heldSeq = host.serverImage(id).imageSeq
      let now: RecipeImageState
      let outdated = false
      try {
        try {
          now = await request(id, sent, signal)
        } catch (err) {
          if (failureOf(err) !== 'outdated') throw err
          // The answer has no state, and the store may be ahead of a server
          // whose database was restored: ask for the number.
          outdated = true
          const { image, imageSeq } = await service.get(id)
          now = { image, imageSeq }
          await refresh()
        }
      } catch (err) {
        // Another tab may have sent a newer change meanwhile.
        await refresh()
        if (replaced()) return { kind: 'nothing' }
        const failure = failureOf(err)
        if (failure === 'gone') {
          host.recipeGone(id)
          return { kind: 'gone' }
        }
        if (failure === 'refused') {
          const code = apiErrorCode(err)
          await changeWaiting(id, sent.key, { attempts: earlier }, { refused: code })
          return { kind: 'refused', code }
        }
        return signal.aborted ? { kind: 'canceled' } : waiting(err)
      }

      if (started !== generation) return { kind: 'nothing' }
      host.adoptImage(id, now, heldSeq)
      // An answer to an upload can be the one to an earlier try of it, with
      // the crop of that try or a newer one. Any other success is the change.
      const repeated = sent.kind === 'new' && earlier.some((i) => i?.id === sent.image.id)
      const verdict = outdated || repeated ? judge(sent, now, earlier) : 'done'
      if (verdict === 'done') {
        await settle(id, sent, now)
        // Replaced meanwhile: that change is sent on its own.
        return entries.value[id]?.waiting ? { kind: 'nothing' } : { kind: 'sent' }
      }
      if (replaced()) return { kind: 'nothing' }
      if (verdict === 'pointless') {
        await settle(id, sent, now)
        return { kind: 'pointless', image: now.image ? 'new' : 'removed' }
      }
      if (verdict === 'ask') {
        await changeWaiting(id, sent.key, { attempts: earlier }, { conflict: now })
        const conflict = conflictOf(entries.value[id] ?? { id, attempts: [] })
        return conflict ? { kind: 'conflict', conflict } : { kind: 'nothing' }
      }
      await change(id, (e) => rebased({ ...e, attempts: earlier }, sent.base.imageSeq, now))
    }
    return { kind: 'waiting', code: RECIPE_IMAGE_OUTDATED }
  }

  /** Stops sending. The change waits as before; it may have arrived already. */
  function cancel(id: string) {
    sending.get(id)?.controller.abort()
  }

  /** Throws away what waits, without asking the server ("Verwerfen"). */
  function discard(id: string) {
    cancel(id)
    void change(id, (e) => ({ ...e, waiting: undefined }))
  }

  /**
   * After a conflict: replaces the image the user saw in it. If it changed
   * again since, that is a new conflict.
   */
  function takeMine(id: string): Promise<ImageResult> {
    const waits = entries.value[id]?.waiting
    if (waits?.conflict) {
      const { conflict, base } = waits
      void change(id, (e) => rebased(e, base.imageSeq, conflict))
    }
    return send(id)
  }

  /** After a conflict: throws away what waits. Works offline. */
  function takeOther(id: string) {
    const waits = entries.value[id]?.waiting
    if (!waits?.conflict) return
    void settle(id, waits, waits.conflict)
  }

  // ---- Reading ----

  /** Whether a change waits that can be sent. */
  function canSend(id: string): boolean {
    const waits = entries.value[id]?.waiting
    return waits !== undefined && !waits.refused
  }

  /**
   * The image of a recipe as this device shows it: with the change that
   * waits, and for the editor (`draft`) also with the one of the draft.
   */
  function shown(id: string, { draft = false } = {}): ShownImage {
    const entry = entries.value[id]
    const server = host.serverImage(id).image
    const top = (draft && entry?.draft) || entry?.waiting
    // A crop of an image that was replaced elsewhere has nothing to show.
    if (!top || (top.kind === 'crop' && top.image.id !== server?.id)) {
      return shownFromServer(server)
    }
    return shownFrom(top)
  }

  /** What the mark on the image says; null if nothing waits. */
  function status(id: string): ImageStatus | null {
    const entry = entries.value[id]
    const waits = entry?.waiting
    if (!waits) return null
    const isSending = id in progress.value
    const waitsMark = waits.kind === 'new' ? 'imageWaits' : 'changeWaits'
    return {
      mark: waits.refused ? 'refused' : isSending ? 'sending' : waitsMark,
      progress: progress.value[id] ?? null,
      code: waits.refused ?? null,
      conflict: conflictOf(entry),
    }
  }

  return {
    reset,
    refresh,
    ids,
    choose,
    crop,
    remove,
    dropDraft,
    promote,
    dropRecipe,
    moveDraft,
    noticeServer,
    send,
    cancel,
    discard,
    takeMine,
    takeOther,
    canSend,
    shown,
    status,
  }
}
