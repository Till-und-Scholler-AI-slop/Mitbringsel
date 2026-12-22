import type { CategoryAssignment } from '@/services/itemCategory/categories'
import { optionalText } from '@/services/recipeContent'
import { suggestionHistoryKey } from '@/services/suggestions'
import type { OutboxChange } from '@/services/sync/outbox'
import type { AddItemsBatchRequest, BatchItemUpdate, BatchNewItem, Item } from '@/types/api'

/**
 * The changes in the outbox that the server has not answered yet, laid over
 * the state of the server. The stores keep only what the server confirmed
 * (docs/sync.md); what the user sees is that state plus these changes. The
 * functions only read what they are given: no store, no storage, no clock, so
 * the rules for what a pending change shows can be tested alone.
 */

/** An outbox change with the time it was made (an OutboxEntry fits). */
export interface QueuedChange {
  change: OutboxChange
  // Date.now() when the change was made.
  queuedAt: number
}

/**
 * The fields of an item that a change can set. A listId moves the item: the
 * store shows it in that list (stores/items.ts). A sortKey moves it within
 * its list: the store sorts the list again.
 */
export type PendingFields = Partial<
  Pick<
    Item,
    | 'name'
    | 'quantity'
    | 'unit'
    | 'note'
    | 'checked'
    | 'checkedBy'
    | 'checkedAt'
    | 'listId'
    | 'sortKey'
  >
>

/** What the pending changes of one item amount to. */
export interface PendingItem {
  // The item as a pending create or batch shows it, until the server knows it.
  created: Item | null
  // The fields that pending updates and batches set, the latest change per
  // field.
  fields: PendingFields
  // A pending remove hides the item.
  removed: boolean
  // A pending removeChecked hides the item as long as it is checked.
  removedIfChecked: boolean
}

export interface ApplyOptions {
  // The item has a tombstone: the server deleted it. Only the store knows
  // that, the server state it passes in has no item then.
  tombstoned?: boolean
}

/**
 * The state of the server as the store holds it. Only a batch needs it for
 * folding: what it does to an item depends on that item.
 */
export interface ServerItems {
  // The item, or undefined if the store does not hold it.
  get(itemId: string): Item | undefined
  // The item has a tombstone: the server deleted it.
  isTombstoned(itemId: string): boolean
}

function emptyPending(): PendingItem {
  return { created: null, fields: {}, removed: false, removedIfChecked: false }
}

// The item that a create or a new item of a batch shows. The server has not answered, so there is
// nothing to take from it: unset fields are null, the item is not checked,
// it has no server sequence yet (0, like an item that no event has told
// about), and every field carries the clock of the create.
function synthesize(
  listId: string,
  request: Extract<OutboxChange, { kind: 'create' }>['item'],
  userId: string | null,
  queuedAt: number,
  recipeId?: string,
): Item {
  // A create from the store always carries a clock. Without one the server
  // stamps the change, and an empty clock is older than any real one.
  const clock = request.clock ?? ''
  const createdAt = new Date(queuedAt).toISOString()
  return {
    id: request.id,
    listId,
    name: request.name,
    quantity: request.quantity ?? null,
    unit: request.unit ?? null,
    note: request.note ?? null,
    checked: false,
    checkedBy: null,
    checkedAt: null,
    createdBy: userId,
    createdAt,
    updatedBy: userId,
    updatedAt: createdAt,
    serverSeq: 0,
    // The server appends an item created without a key (an outbox entry
    // from before the client made keys) and answers with it. Until then the
    // placeholder '' sorts at the end (compareOrder, services/sortOrder.ts).
    sortKey: request.sortKey ?? '',
    // The server leaves it out if the user may not read the recipe any more.
    ...(recipeId !== undefined && { recipeId }),
    clocks: {
      name: clock,
      quantity: clock,
      unit: clock,
      note: clock,
      checked: clock,
      ...(request.clock !== undefined && { sortKey: request.clock }),
    },
  }
}

// The fields an update sets. Only the keys that the request has: null is a
// value (clears the quantity), a missing key leaves the field alone. Who
// checked and when is not part of the request; the server sets it from the
// session and its time, so the client shows the same until the answer comes.
function fieldsOf(
  change: Extract<OutboxChange, { kind: 'update' }>['change'],
  userId: string | null,
  queuedAt: number,
): PendingFields {
  const fields: PendingFields = {}
  if (change.name !== undefined) fields.name = change.name
  if (change.quantity !== undefined) fields.quantity = change.quantity
  if (change.unit !== undefined) fields.unit = change.unit
  if (change.note !== undefined) fields.note = change.note
  if (change.listId !== undefined) fields.listId = change.listId
  if (change.sortKey !== undefined) fields.sortKey = change.sortKey
  if (change.checked !== undefined) {
    fields.checked = change.checked
    fields.checkedBy = change.checked ? userId : null
    fields.checkedAt = change.checked ? new Date(queuedAt).toISOString() : null
  }
  // change.clock is not a field to show: it only orders the change.
  return fields
}

/** The IDs a batch brings along: those of its new items and of the fallbacks. */
export function newIdsOf(batch: AddItemsBatchRequest): string[] {
  return [...batch.creates, ...batch.updates.map((update) => update.fallback)].map(({ id }) => id)
}

// Whether the server has stored the batch already: it stores all of it or
// nothing, so one of the new IDs is enough, also if that item was deleted
// since. The server recognises a repeat the same way.
function isStored(batch: AddItemsBatchRequest, server: ServerItems): boolean {
  return newIdsOf(batch).some((id) => server.get(id) !== undefined || server.isTombstoned(id))
}

// What a batch does to an item that is on the list, by the rules of the
// server (batchRun.update in backend/internal/item/batch.go):
// - 'nothing': someone changed the amount later, and theirs stays. Or the
//   server has raised the item already: then it has the clock of the batch.
// - 'fallback': the item is not open on this list (deleted, checked, moved or
//   unknown), so the ingredient becomes an item of its own.
// - otherwise the fields it sets. The note only if it is still the one the
//   user saw.
//
// `before` are the pending changes made before the batch.
function effectOf(
  update: BatchItemUpdate,
  listId: string,
  clock: string,
  before: PendingItem,
  server: ServerItems,
): PendingFields | 'fallback' | 'nothing' {
  const stored = server.get(update.itemId)
  // Comparing the strings is comparing the clocks (hlc.ts).
  const clocks = (stored ?? before.created)?.clocks
  if (clocks && (clocks.quantity >= clock || clocks.unit >= clock)) return 'nothing'

  const item = applyPending(stored, before, { tombstoned: server.isTombstoned(update.itemId) })
  if (!item || item.checked || item.listId !== listId) return 'fallback'

  const fields: PendingFields = { quantity: update.quantity, unit: update.unit ?? null }
  const { note } = update
  if (note && item.clocks.note < clock && optionalText(item.note) === optionalText(note.from)) {
    fields.note = optionalText(note.to)
  }
  return fields
}

/**
 * Folds the changes per item, oldest first, so a later change wins per
 * field. `userId` is the signed-in user, who made the changes: the creator
 * of a created item and the one who checked.
 *
 * Whether a batch raises an item or shows the fallback depends on the item at
 * the moment of the batch: the state of the server plus the changes made
 * before it. That is what is folded when the loop reaches the batch, so it is
 * decided right there, and what the user does afterwards (checks off the item
 * just raised) cannot turn it into the fallback any more.
 *
 * Folding the same change again gives the same result (a create is taken
 * once per ID, an update sets the same fields again), because the outbox
 * sends a change again when its answer got lost, and an entry may be in the
 * list while the answer of the server is already stored. What a batch does is
 * decided only the first time (by its clock, which no other batch has): the
 * second time would see the changes made after it.
 */
export function foldPending(
  changes: readonly QueuedChange[],
  userId: string | null,
  server: ServerItems,
): Map<string, PendingItem> {
  const pending = new Map<string, PendingItem>()
  // What each batch raises, by its clock: decided the first time it comes.
  const batches = new Map<string, Map<string, PendingFields>>()
  const of = (itemId: string): PendingItem => {
    let entry = pending.get(itemId)
    if (!entry) {
      entry = emptyPending()
      pending.set(itemId, entry)
    }
    return entry
  }

  for (const { change, queuedAt } of changes) {
    switch (change.kind) {
      case 'create': {
        const entry = of(change.item.id)
        entry.created ??= synthesize(change.listId, change.item, userId, queuedAt)
        break
      }
      case 'update': {
        const entry = of(change.itemId)
        Object.assign(entry.fields, fieldsOf(change.change, userId, queuedAt))
        break
      }
      case 'remove':
        of(change.itemId).removed = true
        break
      case 'removeChecked':
        for (const itemId of change.itemIds) {
          of(itemId).removedIfChecked = true
        }
        break
      case 'addBatch': {
        const { listId, batch } = change
        const { clock, recipeId } = batch
        const create = (item: BatchNewItem) => {
          of(item.id).created ??= synthesize(listId, { ...item, clock }, userId, queuedAt, recipeId)
        }
        let raises = batches.get(clock)
        if (!raises) {
          raises = new Map()
          batches.set(clock, raises)
          if (isStored(batch, server)) break
          batch.creates.forEach(create)
          for (const update of batch.updates) {
            const before = pending.get(update.itemId) ?? emptyPending()
            const effect = effectOf(update, listId, clock, before, server)
            if (effect === 'fallback') create(update.fallback)
            else if (effect !== 'nothing') raises.set(update.itemId, effect)
          }
        }
        for (const [itemId, fields] of raises) Object.assign(of(itemId).fields, fields)
        break
      }
      case 'setCategory':
        // Belongs to a name, not to an item: see foldCategories().
        break
    }
  }
  return pending
}

/**
 * The pending category of each item name: by household, then by
 * suggestionHistoryKey(name). Of two changes for one name the later clock
 * counts, as on the server, which is not always the last one in the outbox:
 * two tabs of one browser have a clock each.
 */
export function foldCategories(
  changes: readonly QueuedChange[],
): Map<string, Map<string, CategoryAssignment>> {
  const pending = new Map<string, Map<string, CategoryAssignment>>()
  for (const { change } of changes) {
    if (change.kind !== 'setCategory') continue
    const { name, category, clock } = change.request
    let names = pending.get(change.groupId)
    if (!names) {
      names = new Map()
      pending.set(change.groupId, names)
    }
    const key = suggestionHistoryKey(name)
    const earlier = names.get(key)
    // Comparing the strings is comparing the clocks (hlc.ts).
    if (!earlier || earlier.clock < clock) names.set(key, { category, clock })
  }
  return pending
}

/**
 * What an item shows: the state of the server with the pending changes on
 * top, or null if it shows nothing (removed, or nothing it could be based
 * on). Returns a new object and never changes `server`.
 *
 * A pending create is the base only while the server does not know the item
 * yet. The server state wins if it has the item (the answer or an event came
 * before the entry left the outbox) or if the item has a tombstone
 * (`options.tombstoned`): then it was deleted, and a create that is sent
 * again must not bring it back. An update on its own needs a base, else
 * there is nothing to show it on.
 */
export function applyPending(
  server: Item | undefined,
  pending: PendingItem,
  options: ApplyOptions = {},
): Item | null {
  if (pending.removed) return null

  let base = server
  if (!base && !options.tombstoned) base = pending.created ?? undefined
  if (!base) return null

  const merged = { ...base, ...pending.fields }
  if (pending.removedIfChecked && merged.checked) return null
  return merged
}
