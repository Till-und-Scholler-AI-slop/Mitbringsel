import { draftChanges } from '@/services/recipeEditor'
import type { ImageChange } from '@/services/recipeImageChange'
import type { LocalData, ReadOptions } from '@/services/storage/localData'

// Signing out also deletes what a newer app version stored (localData.clear),
// so that counts too.
const ANY_VERSION: ReadOptions = { anyVersion: true }

/** The parts of local data that hold what the server does not have yet. */
export type UnsentReader = Pick<
  LocalData,
  'readOutbox' | 'readRecipes' | 'readRecipeDrafts' | 'readRecipeImages'
>

/** How much would be lost if this device forgot everything now. */
export interface UnsentData {
  /** Item changes still in the outbox, and crops and removals of recipe images that wait. */
  pending: number
  /** Recipe drafts that change something, their images included. */
  drafts: number
  /** Photos of saved recipes that are not sent yet, or were refused. */
  images: number
  /**
   * The recipes whose ingredients are among `pending`: one title per recipe,
   * oldest first, however often it went on a list.
   */
  recipes: string[]
}

/**
 * Counts what only this device holds and what signing out or deleting the
 * account would delete. Reads local data and not the stores, so what other
 * tabs stored counts too. A new object store with unsent data has to be
 * counted here as well, or signing out deletes it without asking.
 *
 * Never rejects: a part that cannot be read counts as nothing and is logged,
 * because it must not block signing out or deleting the account.
 */
export async function readUnsentData(storage: UnsentReader, userId: string): Promise<UnsentData> {
  const [{ pending, recipes }, drafts, waiting] = await Promise.all([
    readPending(storage, userId),
    countDrafts(storage, userId),
    readWaitingImages(storage, userId),
  ])
  const images = waiting.filter(({ kind }) => kind === 'new').length
  return { pending: pending + waiting.length - images, drafts, images, recipes }
}

async function readWaitingImages(storage: UnsentReader, userId: string): Promise<ImageChange[]> {
  try {
    const entries = (await storage.readRecipeImages(userId, ANY_VERSION)) ?? []
    return entries.flatMap(({ waiting }) => (waiting ? [waiting] : []))
  } catch (err) {
    console.warn('unsent data: could not read recipe images', err)
    return []
  }
}

async function readPending(
  storage: UnsentReader,
  userId: string,
): Promise<Pick<UnsentData, 'pending' | 'recipes'>> {
  try {
    const entries = (await storage.readOutbox(userId, ANY_VERSION)) ?? []
    // By ID: a recipe renamed in between is still one, with its last title.
    const titles = new Map<string, string>()
    for (const { change } of entries) {
      if (change.kind === 'addBatch') titles.set(change.batch.recipeId, change.recipeTitle)
    }
    return { pending: entries.length, recipes: [...titles.values()] }
  } catch (err) {
    console.warn('unsent data: could not read outbox', err)
    return { pending: 0, recipes: [] }
  }
}

// Drafts that change something, as the recipe collection counts them
// (draftChanges): a new recipe never saved, or a saved one with edits.
// A draft opened and left as it was is none.
async function countDrafts(storage: UnsentReader, userId: string): Promise<number> {
  try {
    const [drafts, recipes] = await Promise.all([
      storage.readRecipeDrafts(userId, ANY_VERSION),
      storage.readRecipes(userId, ANY_VERSION),
    ])
    const saved = new Map((recipes ?? []).map((recipe) => [recipe.id, recipe]))
    return (drafts ?? []).filter((draft) => draftChanges(draft, saved.get(draft.id) ?? null)).length
  } catch (err) {
    console.warn('unsent data: could not read recipe drafts', err)
    return 0
  }
}
