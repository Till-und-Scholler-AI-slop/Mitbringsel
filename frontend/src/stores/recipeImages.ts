import { shallowRef } from 'vue'

import {
  ApiError,
  apiErrorCode,
  ERROR_CODE_UNKNOWN,
  HTTP_STATUS_UNAUTHORIZED,
} from '@/services/api/client'
import type { RecipesService } from '@/services/api/recipes'
import type { ImageSource } from '@/services/recipeContent'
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
  /**
   * Where the server has the picture, if not at the recipe itself: a copy
   * that is not saved yet shows the image of the original.
   */
  source?: ImageSource
}

/** The image as the editor shows it. */
export interface DraftImage extends ShownImage {
  /** As in ImageStatus: the device could not store what the editor shows. */
  onlyInThisTab: boolean
}

/** "Bild wartet", "Änderung wartet" (crop, removal), "Wird gesendet", "Nicht gesendet". */
export type ImageMark = 'imageWaits' | 'changeWaits' | 'sending' | 'refused'

export interface ImageStatus {
  /** The change that waits: another one has another key. */
  key: string
  /** What the user did here. */
  kind: ImageChangeKind
  mark: ImageMark
  /** The device could not store the change (it is full): closing this tab loses it. */
  onlyInThisTab: boolean
  /** 0 to 100 while files are being sent; null otherwise. */
  progress: number | null
  /** The error code with `refused`. */
  code: string | null
  conflict: ImageConflict | null
}

/**
 * Whether the user still has the same before them: the same change waits,
 * and next to it, if there is a question, the same image of the server. What
 * they answer only counts then: another tab may have saved another image.
 */
export function isSameChange(a: ImageStatus | null, b: ImageStatus | null): boolean {
  if (!a || !b) return a === b
  if (a.key !== b.key || a.kind !== b.kind) return false
  if (!a.conflict || !b.conflict) return a.conflict === b.conflict
  return sameImage(a.conflict.theirs.picture.image, b.conflict.theirs.picture.image)
}

export type RecipeImagesLocal = Pick<LocalData, 'readRecipeImages' | 'updateRecipeImage'>

/** What the images need from the recipes store they belong to. */
export interface RecipeImagesHost {
  currentUserId(): string | null
  /**
   * The image of a recipe as the server had it last. For the draft of a copy
   * never saved, the one it takes along: the server will store it with it.
   */
  serverImage(id: string): RecipeImageState
  /** Where the image of such a draft is until then. */
  copySource(id: string): ImageSource | undefined
  /**
   * Takes over an answer of the server. `heldSeq` is the imageSeq held when
   * it was asked for: a lower one in the answer means the server went back
   * (its database was restored), so it counts all the same.
   */
  adoptImage(id: string, now: RecipeImageState, heldSeq: number): void
  /** The server says that the recipe is gone. */
  recipeGone(id: string): Promise<void>
  /**
   * Sending ended, once per send() that did something: whoever asked for it
   * may be gone from the screen by then. Not after a reset (another user).
   */
  sendingEnded(id: string, result: ImageResult): void
  /** The draft of a recipe has another change of the image now, or none (draftChange). */
  draftImageChanged(id: string): void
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

// `late`: the device could not store it when it was made.
type EntryChange = (entry: ImageEntry, late: boolean) => ImageEntry

// `entry` after `changes`, one after the other.
function applied(changes: EntryChange[], id: string, entry: ImageEntry | undefined, late: boolean) {
  return changes.reduce((e, fn) => pruned(fn(e ?? { id, attempts: [] }, late)), entry)
}

// Whether `found` is a change of another tab made after `at`. `replaced` is
// the one that was in its place here. Only for a change that reaches the
// device late (it was full, or did not open): then the last one the user made
// wins. Otherwise that is the one being written, whatever the clock says.
function isNewer(
  found: ImageChange | undefined,
  replaced: ImageChange | undefined,
  foundAt: string | undefined,
  at: string,
): boolean {
  return found !== undefined && found.key !== replaced?.key && (foundAt ?? '') > at
}

/** Sending one change; `previous` is the one it waits for. */
interface SendJob {
  key: string
  controller: AbortController
  promise: Promise<ImageResult>
  previous?: SendJob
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
 *
 * What is held here is always the state of the device plus the changes it
 * does not have yet (`unwritten`), also if it cannot store them: then they
 * are tried again with the next change and the next time it is read.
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
  const sending = new Map<string, SendJob>()

  // Bumped on reset: answers of an older generation are dropped.
  let generation = 0
  // The changes per recipe the device does not have yet, in order.
  const unwritten = new Map<string, EntryChange[]>()
  // The recipes whose last write failed (no IndexedDB, no space), with the
  // keys of the changes the device has: any other one is only in this tab.
  const unstored = shallowRef<Record<string, { draft?: string; waiting?: string }>>({})
  // Reading and writing the device, one after the other: so what is read
  // plus `unwritten` is never missing a change nor has it twice.
  let queue: Promise<void> = Promise.resolve()

  function reset() {
    generation++
    for (const id of sending.keys()) stop(id)
    sending.clear()
    entries.value = {}
    progress.value = {}
    unwritten.clear()
    unstored.value = {}
    queue = Promise.resolve()
  }

  // ---- State ----

  function put(id: string, entry: ImageEntry | undefined) {
    const before = draftChange(id)
    const next = { ...entries.value }
    if (entry) next[id] = entry
    else delete next[id]
    entries.value = next
    if (draftChange(id) !== before) host.draftImageChanged(id)
  }

  /** The key of the change the draft of this recipe has; undefined for none. */
  function draftChange(id: string): string | undefined {
    return entries.value[id]?.draft?.key
  }

  function inTurn(task: (userId: string) => Promise<void>): Promise<void> {
    const started = generation
    queue = queue
      .then(async () => {
        const userId = host.currentUserId()
        if (userId && started === generation) await task(userId)
      })
      .catch((err: unknown) => console.warn('recipe image: storage failed', err))
    return queue
  }

  // Changes the entry of a recipe, here and on the device. Resolves when the
  // device has it (or could not store it).
  async function change(id: string, fn: EntryChange): Promise<void> {
    put(id, applied([fn], id, entries.value[id], false))
    if (!host.currentUserId()) return
    unwritten.set(id, [...(unwritten.get(id) ?? []), fn])
    await inTurn((userId) => write(userId, id))
  }

  // Brings what is unwritten for this recipe to the device. Only in turn.
  async function write(userId: string, id: string) {
    const changes = unwritten.get(id)
    // Written already, together with an earlier change.
    if (!changes) return
    const started = generation
    let device: { draft?: string; waiting?: string } = {}
    const stored = await storage.updateRecipeImage(userId, id, (entry) => {
      device = { draft: entry?.draft?.key, waiting: entry?.waiting?.key }
      return applied(changes, id, entry, id in unstored.value)
    })
    if (started !== generation) return
    const others = { ...unstored.value }
    delete others[id]
    unstored.value = stored ? others : { ...others, [id]: device }
    if (!stored) return
    const since = unwritten.get(id)?.slice(changes.length) ?? []
    if (since.length > 0) unwritten.set(id, since)
    else unwritten.delete(id)
  }

  /** Reads what the device stores: another tab may have changed it. */
  function refresh(): Promise<void> {
    return inTurn(async (userId) => {
      const started = generation
      const stored = await storage.readRecipeImages(userId)
      if (!stored || started !== generation) return
      const byId = new Map(stored.map((entry) => [entry.id, entry]))
      const ids = [...Object.keys(entries.value), ...byId.keys(), ...unwritten.keys()]
      for (const id of new Set(ids)) {
        const late = id in unstored.value
        put(id, applied(unwritten.get(id) ?? [], id, byId.get(id), late))
      }
      // It could not store these before; by now there may be space.
      for (const id of Object.keys(unstored.value)) await write(userId, id)
    })
  }

  // Whether the change in this place is only in this tab, not on the device.
  function onlyHere(id: string, place: 'draft' | 'waiting'): boolean {
    const device = unstored.value[id]
    const key = entries.value[id]?.[place]?.key
    return device !== undefined && key !== undefined && device[place] !== key
  }

  /** The entries the device could not store as they are here. */
  function onlyInThisTab(): ImageEntry[] {
    return Object.keys(unstored.value).flatMap((id) => entries.value[id] ?? [])
  }

  // ---- Changes in a draft ----

  // The change that decides what is shown: the one of the draft (`draft`),
  // else the one that waits, else none (the image of the server). A crop of
  // an image that was replaced elsewhere has nothing to show any more.
  function topChange(id: string, { draft = false } = {}): ImageChange | undefined {
    const { draft: ofDraft, waiting: waits } = entries.value[id] ?? {}
    const server = host.serverImage(id).image
    const shows = (c: ImageChange | undefined) =>
      c !== undefined && (c.kind !== 'crop' || c.image.id === server?.id)
    if (draft && shows(ofDraft)) return ofDraft
    return shows(waits) ? waits : undefined
  }

  // Sets the change of the draft, on top of what the editor shows. null: the
  // draft leaves the image as it is.
  function setDraft(
    id: string,
    next: (key: string, changedAt: string, base: RecipeImageState) => ImageChange | null,
  ) {
    const replaced = entries.value[id]?.draft
    const base = topChange(id, { draft: true })?.base ?? host.serverImage(id)
    const changedAt = new Date().toISOString()
    const draft = next(uuidv7(), changedAt, base)
    if (!draft) return dropDraft(id)
    void change(id, (e, late) =>
      late && isNewer(e.draft, replaced, e.draft?.changedAt, changedAt) ? e : { ...e, draft },
    )
  }

  // What the image is without the change of the draft.
  function belowDraft(id: string): RecipeImage | null {
    const waits = topChange(id)
    return waits ? waits.image : host.serverImage(id).image
  }

  /** A new photo for the draft of `id`. */
  function choose(id: string, photo: ShrunkPhoto, crop: ImageCrop = CENTERED) {
    const { width, height, large, preview } = photo
    // One by one: a whole RecipeImage is an ImageCrop too, and its ID must
    // not get in here.
    const { focusX, focusY, zoom } = crop
    // The ID of the image is new with every photo, so a repeated upload is
    // recognised and another photo is another image.
    const image = { id: uuidv7(), width, height, focusX, focusY, zoom }
    setDraft(id, (key, changedAt, base) => {
      return { key, changedAt, base, kind: 'new', image, large, preview }
    })
  }

  /** Another part of the image the editor shows; nothing without an image. */
  function crop(id: string, { focusX, focusY, zoom }: ImageCrop) {
    const top = topChange(id, { draft: true })
    const below = belowDraft(id)
    const current = top ? top.image : below
    if (!current) return
    const image = { ...current, focusX, focusY, zoom }
    // A copy whose answer got lost may have arrived with another crop. Then
    // the one of the original is a change like any other (copyCreated).
    const attempts = host.copySource(id) ? (entries.value[id]?.attempts ?? []) : []
    const isBack = sameImage(image, below) && attempts.every((sent) => sameImage(sent, image))
    setDraft(id, (key, changedAt, base) => {
      if (isBack) return null
      if (top?.kind !== 'new') return { key, changedAt, base, kind: 'crop', image }
      const { large, preview } = top
      return { key, changedAt, base, kind: 'new', image, large, preview }
    })
  }

  /** Takes the image away. */
  function remove(id: string) {
    const below = belowDraft(id)
    setDraft(id, (key, changedAt, base) =>
      below ? { key, changedAt, base, kind: 'removed', image: null } : null,
    )
  }

  /**
   * The way back to the image the draft has now, for "Rückgängig" after
   * taking it away. It does nothing once the draft has an image again.
   * What was sent meanwhile has moved the base: the change goes on from
   * there. But an image that came from elsewhere after the draft was empty
   * was never seen by the change, so its old base stays and sending asks.
   */
  function undoOfRemoval(id: string): () => void {
    const before = entries.value[id]?.draft
    return () => {
      const removal = entries.value[id]?.draft
      if (removal && topChange(id, { draft: true })?.kind !== 'removed') return
      setDraft(id, (key, changedAt, base) => {
        if (!before) return null
        const back = { ...before, key, changedAt }
        if (!removal && base.image) return back
        const entry: ImageEntry = { id, draft: back, attempts: [] }
        return rebased(entry, before.base.imageSeq, base).draft ?? null
      })
    }
  }

  // ---- Drafts and recipes come and go ----

  /**
   * The draft is gone, and its image with it. By its key: an image another
   * tab has chosen for the draft since was never shown here.
   */
  function dropDraft(id: string) {
    const key = draftChange(id)
    if (key) void change(id, (e) => (e.draft?.key === key ? { ...e, draft: undefined } : e))
  }

  /**
   * The draft with this change was saved: the change waits now, in place of
   * one that waited before.
   */
  function promote(id: string, key: string) {
    const { draft: saved, waiting: replaced } = entries.value[id] ?? {}
    if (saved?.key !== key) return
    // Not worth finishing, unless only the crop is another one.
    if (replaced?.image?.id !== saved.image?.id) stop(id)
    const savedAt = new Date().toISOString()
    const waits: ImageChange = { ...saved, savedAt }
    void change(id, (e, late) => ({
      ...e,
      waiting:
        late && isNewer(e.waiting, replaced, e.waiting?.savedAt, savedAt) ? e.waiting : waits,
      // Another tab may have chosen another image for the draft since.
      draft: e.draft?.key === key ? undefined : e.draft,
    }))
  }

  /**
   * The recipe is gone, and what waited with it. With `keepPhoto` (a draft
   * of it stays) a photo that waited moves to the draft, for a new recipe.
   */
  function dropRecipe(id: string, keepPhoto: boolean) {
    const entry = entries.value[id]
    if (!entry) return
    stop(id)
    const waits = entry.waiting
    // What the server said about it was about the old recipe.
    const photo =
      keepPhoto && waits?.kind === 'new'
        ? { ...waits, savedAt: undefined, refused: undefined, conflict: undefined }
        : undefined
    void change(id, (e) => ({ id, draft: e.draft ?? photo, attempts: [] }))
  }

  /**
   * The draft of `id` goes on as the draft of a new recipe. Only a photo can
   * come along: the image of the old recipe is gone from the server. Unless
   * the draft is a copy that still takes along `copied`: then so can what
   * was changed about that.
   */
  function moveDraft(id: string, newId: string, copied: RecipeImage | null = null) {
    const draft = entries.value[id]?.draft
    if (!draft || (draft.kind !== 'new' && !copied)) return
    const base = { image: copied, imageSeq: 0 }
    void change(newId, (e) => ({ ...e, draft: { ...draft, base } }))
  }

  /** What the image is once the draft of `id` is saved; undefined: the draft leaves it as it is. */
  function wantedByDraft(id: string): RecipeImage | null | undefined {
    return entries.value[id]?.draft?.image
  }

  /**
   * A copy is about to be created with this image: remembered before, like
   * any other try (run), as the answer may get lost. Reads the device first:
   * another tab may have tried it too.
   */
  async function noteCopy(id: string, image: RecipeImage): Promise<void> {
    await refresh()
    await change(id, (e) =>
      e.attempts.some((sent) => sameImage(sent, image))
        ? e
        : { ...e, attempts: [...e.attempts, image] },
    )
  }

  /**
   * The copy of a recipe was saved, and its image is `now`. If that is the
   * one taken along (`copiedId`), its crop came with this try or an earlier
   * one whose answer got lost (`attempts`), or from another device since.
   * The change of the draft (`key`) is done if
   * - the server has what it wants,
   * - there is no image to crop, or
   * - another device chose a newer crop, and nothing was changed here since
   *   the first try (as in judge()).
   * Any other one goes on from what is known to come from here: the image
   * there now, or else the first try. Then sending it asks.
   */
  function copyCreated(
    id: string,
    key: string | undefined,
    copiedId: string,
    { image, imageSeq }: RecipeImageState,
  ) {
    if (!entries.value[id]) return
    const now = { image: image && { ...image }, imageSeq }
    void change(id, (e) => {
      const isCopied = image?.id === copiedId
      const isOwn = e.attempts.some((sent) => sameImage(sent, image))
      const first = e.attempts.find((sent) => sent?.id === copiedId)
      const isDone = (c: ImageChange) =>
        sameImage(c.image, image) ||
        (c.kind === 'crop' && imageSeq === 0) ||
        (isCopied && !isOwn && first !== undefined && sameImage(c.image, first))
      const draft = e.draft?.key === key && e.draft && isDone(e.draft) ? undefined : e.draft
      // The tries stay as long as something is to be sent: they tell then,
      // here or in another tab, what came from this device.
      if (!draft) return { ...e, draft, attempts: e.waiting ? e.attempts : [] }
      const from = isOwn ? now : first && { image: first, imageSeq: 0 }
      return isCopied && from ? rebased({ ...e, draft }, 0, from) : { ...e, draft }
    })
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

  // Notes what sending the change `key` led to: `waits` in the change, if it
  // still waits, and `attempts` in any case. What was sent was sent, also if
  // another tab has put another change there since.
  function noteAttempt(
    id: string,
    key: string,
    attempts: (before: ImageEntry['attempts']) => ImageEntry['attempts'],
    waits: Pick<ImageChange, 'refused' | 'conflict'> = {},
  ) {
    return change(id, (e) => {
      const next = { ...e, attempts: attempts(e.attempts) }
      return e.waiting?.key === key ? { ...next, waiting: { ...e.waiting, ...waits } } : next
    })
  }

  function request(id: string, sent: ImageChange, signal: AbortSignal): Promise<RecipeImageState> {
    const baseSeq = sent.base.imageSeq
    if (sent.kind === 'removed') return service.removeImage(id, baseSeq, { signal })
    const { id: imageId, focusX, focusY, zoom } = sent.image
    const crop = { baseSeq, focusX, focusY, zoom }
    if (sent.kind === 'crop') return service.setImageCrop(id, { imageId, ...crop }, { signal })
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
    const previous = sending.get(id)
    if (previous?.key === key && !previous.controller.signal.aborted) return previous.promise
    const started = generation
    const controller = new AbortController()
    const promise = (async () => {
      // One request per recipe at a time: the next one starts from its answer.
      await previous?.promise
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
    sending.set(id, { key, controller, promise, previous })
    progress.value = { ...progress.value, [id]: null }
    void promise.then((result) => {
      if (started === generation) host.sendingEnded(id, result)
    })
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
      if (signal.aborted) return { kind: 'canceled' }
      // Whether something else came in its place while this waited.
      const replaced = () => started !== generation || entries.value[id]?.waiting?.key !== sent.key

      // Remembered before it is sent: the tab may be closed on the way.
      const earlier = entry.attempts
      const isSent = (image: RecipeImage | null) => sameImage(image, sent.image)
      const known = earlier.some(isSent)
      await noteAttempt(id, sent.key, (a) => (a.some(isSent) ? a : [...a, sent.image]))
      // For an answer that says it did not arrive.
      const withoutThis = (a: ImageEntry['attempts']) => (known ? a : a.filter((i) => !isSent(i)))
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
          const { image, imageSeq } = await service.get(id, { signal })
          now = { image, imageSeq }
          await refresh()
        }
      } catch (err) {
        // Another tab may have sent a newer change meanwhile.
        await refresh()
        if (replaced()) return { kind: 'nothing' }
        const failure = failureOf(err)
        if (failure === 'gone') {
          await host.recipeGone(id)
          return { kind: 'gone' }
        }
        if (failure === 'refused') {
          const code = apiErrorCode(err)
          await noteAttempt(id, sent.key, withoutThis, { refused: code })
          return { kind: 'refused', code }
        }
        return signal.aborted ? { kind: 'canceled' } : waiting(err)
      }

      if (started !== generation) return { kind: 'nothing' }
      host.adoptImage(id, now, heldSeq)
      // An answer to an upload can be the one to an earlier try of it, with
      // the crop of that try or a newer one. The try can be one of another
      // tab, which leaves no trace here once it arrived. Any other success is
      // the change.
      const verdict = outdated || sent.kind === 'new' ? judge(sent, now, earlier) : 'done'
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
        await noteAttempt(id, sent.key, withoutThis, { conflict: now })
        const conflict = conflictOf(entries.value[id] ?? { id, attempts: [] })
        return conflict ? { kind: 'conflict', conflict } : { kind: 'nothing' }
      }
      await change(id, (e) =>
        rebased({ ...e, attempts: withoutThis(e.attempts) }, sent.base.imageSeq, now),
      )
    }
    return { kind: 'waiting', code: RECIPE_IMAGE_OUTDATED }
  }

  // Aborts what is being sent for this recipe, also the upload that the
  // last change waits for.
  function stop(id: string) {
    for (let job = sending.get(id); job; job = job.previous) job.controller.abort()
  }

  /** Stops sending. The change waits as before; it may have arrived already. */
  function cancel(id: string) {
    stop(id)
  }

  // What the user answers is about `seen` (status()), and only about that.

  /** Throws away what waits, without asking the server ("Verwerfen"). */
  function discard(id: string, seen: ImageStatus) {
    if (!isSameChange(status(id), seen)) return
    stop(id)
    const { key } = seen
    void change(id, (e) => {
      if (e.waiting?.key !== key) return e
      // A removal leaves no trace that tells whose it was. Thrown away here,
      // one made elsewhere later must not count as this one: better ask.
      return { ...e, waiting: undefined, attempts: e.attempts.filter((i) => i !== null) }
    })
  }

  /**
   * After a conflict: replaces the image the user saw in it. If it changed
   * again since, that is a new conflict.
   */
  function takeMine(id: string, seen: ImageStatus): Promise<ImageResult> {
    if (!isSameChange(status(id), seen)) return Promise.resolve({ kind: 'nothing' })
    const { key, conflict, base } = entries.value[id]!.waiting!
    if (conflict) {
      // Not for an image another tab has saved since: that asks on its own.
      void change(id, (e) => (e.waiting?.key === key ? rebased(e, base.imageSeq, conflict) : e))
    }
    return send(id)
  }

  /** After a conflict: throws away what waits. Works offline. */
  function takeOther(id: string, seen: ImageStatus) {
    if (!isSameChange(status(id), seen)) return
    const { key, conflict, base } = entries.value[id]!.waiting!
    if (!conflict) return
    void change(id, (e) => {
      if (e.waiting?.key !== key) return e
      const rest = rebased({ ...e, waiting: undefined }, base.imageSeq, conflict)
      return { ...rest, attempts: [] }
    })
  }

  // ---- Reading ----

  /** Whether a change waits that can be sent. */
  function canSend(id: string): boolean {
    const waits = entries.value[id]?.waiting
    return waits !== undefined && !waits.refused
  }

  /** The image of a recipe as this device shows it: with the change that waits. */
  function shown(id: string): ShownImage {
    return shownWith(topChange(id), id)
  }

  /** The image as the editor shows it: also with the change of the draft. */
  function shownInDraft(id: string): DraftImage {
    const place = entries.value[id]?.draft ? 'draft' : 'waiting'
    return {
      ...shownWith(topChange(id, { draft: true }), id),
      onlyInThisTab: onlyHere(id, place),
    }
  }

  function shownWith(top: ImageChange | undefined, id: string): ShownImage {
    const shown = top ? shownFrom(top) : shownFromServer(host.serverImage(id).image)
    const source = shown.image && !shown.files ? host.copySource(id) : undefined
    return source ? { ...shown, source } : shown
  }

  /** What the mark on the image says; null if nothing waits. */
  function status(id: string): ImageStatus | null {
    const entry = entries.value[id]
    const waits = entry?.waiting
    if (!waits) return null
    const isSending = id in progress.value
    const waitsMark = waits.kind === 'new' ? 'imageWaits' : 'changeWaits'
    return {
      key: waits.key,
      kind: waits.kind,
      mark: waits.refused ? 'refused' : isSending ? 'sending' : waitsMark,
      onlyInThisTab: onlyHere(id, 'waiting'),
      progress: progress.value[id] ?? null,
      code: waits.refused ?? null,
      conflict: conflictOf(entry),
    }
  }

  return {
    reset,
    refresh,
    ids,
    draftChange,
    onlyInThisTab,
    choose,
    crop,
    remove,
    undoOfRemoval,
    dropDraft,
    promote,
    dropRecipe,
    moveDraft,
    wantedByDraft,
    noteCopy,
    copyCreated,
    noticeServer,
    send,
    cancel,
    discard,
    takeMine,
    takeOther,
    canSend,
    shown,
    shownInDraft,
    status,
  }
}
