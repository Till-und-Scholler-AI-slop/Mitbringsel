import { draftChanges } from '@/services/recipeEditor'
import type { LocalData } from '@/services/storage/localData'

/** The parts of local data that hold what the server does not have yet. */
export type UnsentReader = Pick<LocalData, 'readOutbox' | 'readRecipes' | 'readRecipeDrafts'>

/** How much would be lost if this device forgot everything now. */
export interface UnsentData {
  /** Item changes still in the outbox. */
  pending: number
  /** Recipe drafts that change something. */
  drafts: number
}

/**
 * Counts what only this device holds and what signing out or deleting the
 * account would delete. Reads local data and not the stores, so what other
 * tabs stored counts too.
 *
 * Never rejects: a part that cannot be read counts as 0 and is logged,
 * because it must not block signing out or deleting the account.
 */
export async function readUnsentData(storage: UnsentReader, userId: string): Promise<UnsentData> {
  const [pending, drafts] = await Promise.all([
    countPending(storage, userId),
    countDrafts(storage, userId),
  ])
  return { pending, drafts }
}

async function countPending(storage: UnsentReader, userId: string): Promise<number> {
  try {
    return (await storage.readOutbox(userId))?.length ?? 0
  } catch (err) {
    console.warn('unsent data: could not read outbox', err)
    return 0
  }
}

// Drafts that change something, as the recipe collection counts them
// (draftChanges): a new recipe never saved, or a saved one with edits.
// A draft opened and left as it was is none.
async function countDrafts(storage: UnsentReader, userId: string): Promise<number> {
  try {
    const [drafts, recipes] = await Promise.all([
      storage.readRecipeDrafts(userId),
      storage.readRecipes(userId),
    ])
    const saved = new Map((recipes ?? []).map((recipe) => [recipe.id, recipe]))
    return (drafts ?? []).filter((draft) => draftChanges(draft, saved.get(draft.id) ?? null)).length
  } catch (err) {
    console.warn('unsent data: could not read recipe drafts', err)
    return 0
  }
}
