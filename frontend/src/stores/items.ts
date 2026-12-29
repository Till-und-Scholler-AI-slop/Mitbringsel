import { computed, onScopeDispose, reactive, ref, shallowRef, toRaw, watch } from 'vue'
import { defineStore } from 'pinia'

import { apiErrorCode, type ApiError } from '@/services/api/client'
import {
  itemsService,
  MAX_BATCH_ITEMS,
  MAX_REMOVE_CHECKED,
  type ItemsService,
} from '@/services/api/items'
import type { CategoryAssignment, ItemCategory } from '@/services/itemCategory/categories'
import type { AddableRow, MergeRecipe, NewItemFields } from '@/services/recipeMerge'
import { isAcceptedClientKey, keyBetween, SortKeyError } from '@/services/sortKey'
import { compareOrder, endKey, type KeyChange, keysForMove } from '@/services/sortOrder'
import { localData, type LocalData } from '@/services/storage/localData'
import { createPersistQueue } from '@/services/storage/persistQueue'
import { suggestionHistoryKey } from '@/services/suggestions'
import { createClock, type HLC, type HLCClock } from '@/services/sync/hlc'
import {
  createOutbox,
  type Outbox,
  type OutboxAnswer,
  type OutboxChange,
  type OutboxEntry,
  type OutboxOptions,
} from '@/services/sync/outbox'
import {
  applyPending,
  foldCategories,
  foldPending,
  newIdsOf,
  type QueuedChange,
} from '@/services/sync/pending'
import { liveSocket, type ServerEvents } from '@/services/sync/socket'
import { uuidv7 } from '@/services/sync/uuidv7'
import { useAuthStore } from '@/stores/auth'
import { useListsStore } from '@/stores/lists'
import { createSuggestionRecorder, useSuggestionsStore } from '@/stores/suggestions'
import {
  claimNewestLoad,
  insertSorted,
  isOutdated,
  newerByServerSeq,
  unsubscribeOnDispose,
  type LoadStatus,
} from '@/stores/storeHelpers'
import type {
  BatchNewItem,
  CreateItemRequest,
  GroupItemList,
  Item,
  ItemSuggestion,
  Unit,
  UpdateItemRequest,
} from '@/types/api'

// The error code of the API for an item that does not exist (anymore). Also its
// answer to a create or removeChecked in a list that is gone (a batch gets
// LIST_NOT_FOUND).
const ITEM_NOT_FOUND = 'ITEM_NOT_FOUND'
// The error code of the API for a create whose ID belongs to another item,
// e.g. one deleted since: sending a create again after a delete.
const ITEM_ID_TAKEN = 'ITEM_ID_TAKEN'
// The error code of the API for a list that does not exist (anymore) or is
// no longer accessible to the user.
const LIST_NOT_FOUND = 'LIST_NOT_FOUND'
// The same for a household.
const GROUP_NOT_FOUND = 'GROUP_NOT_FOUND'

/** A new item as the caller gives it; the store adds the ID, the clock and the sort key. */
export type NewItem = Omit<CreateItemRequest, 'id' | 'clock' | 'sortKey'>

/** The fields an edit changes; the store adds the clock. */
export type ItemChange = Omit<UpdateItemRequest, 'clock'>

/** An item that was moved in the order, and the way back. */
export interface ItemMove {
  /**
   * Puts the item back where it was, as a new change. An item that someone else
   * moved since, or that is gone, stays as it is.
   */
  undo: () => Promise<void>
}

/** Which kind of own change the server refused. */
export type ItemRejectionKind =
  | 'create'
  | 'update'
  | 'check'
  | 'move'
  | 'reorder'
  | 'remove'
  | 'removeChecked'
  | 'addBatch'
  | 'setCategory'

/** An own change the server refused: the items show their state again. */
export type ItemRejection =
  | {
      kind: Exclude<ItemRejectionKind, 'removeChecked'>
      /** The name of the item, as the user knows it; of an addBatch the title of the recipe. */
      name: string
      /** The error code of the API, or OUTBOX_EXPIRED. */
      code: string
    }
  | {
      kind: 'removeChecked'
      /** The error code of the API, or OUTBOX_EXPIRED. */
      code: string
    }

/** What the store passes when it opens the outbox of a user. */
export type OutboxCallbacks = Required<Pick<OutboxOptions, 'userId' | 'onSent' | 'onRejected'>>

/** The parts of offline writing that tests replace. */
export interface ItemsOffline {
  openOutbox: (options: OutboxCallbacks) => Outbox
  // The HLC of this tab, which stamps every change.
  clock: HLCClock
  // The ID of a new item.
  newId: () => string
}

/**
 * Items hidden by startRemovingChecked() or startRemovingItem() until the
 * removal is sent or undone.
 */
export interface PendingRemoval {
  /** The hidden items as they were when hidden, oldest first. */
  items: Item[]
  /**
   * Releases the hold on the outbox entries so they can be sent. The items
   * stay hidden as a pending change, and a refusal of the server reaches
   * onRejected(), not the caller. Never throws. Only the first call of
   * commit() or undo() counts.
   */
  commit(): Promise<void>
  /** Takes the held entries out of the outbox unsent and shows the items again. */
  undo(): void
}

/** The part of the local storage the items store uses. */
export type ItemsLocal = Pick<LocalData, 'readItems' | 'writeItems' | 'removeItems'>

// A new item of a batch. Copies the fields one by one: the rows may come out
// of a ref, and IndexedDB cannot store the reactive proxies around them.
function newBatchItem(
  fields: NewItemFields,
  id: string,
  sortKey: string | undefined,
): BatchNewItem {
  const { name, quantity, unit, note } = fields
  return {
    id,
    name,
    quantity,
    unit,
    ...(note !== null && { note }),
    ...(sortKey !== undefined && { sortKey }),
  }
}

/**
 * Optional hooks invoked on optimistic item creates and quantity/unit edits so
 * the suggestions store stays up to date without coupling unit tests to it.
 * Also what setCategory() needs of that store, which keeps the categories the
 * server confirmed.
 */
export interface ItemsSuggestionRecorder {
  recordCreate(
    listId: string,
    item: { itemId: string; name: string; quantity?: number | null; unit?: Unit | null },
  ): void
  recordQuantityUpdate(
    listId: string,
    item: { name: string; quantity: number | null; unit?: Unit | null },
  ): void
  /** The confirmed assignment of a name, or undefined if there never was one. */
  assignmentOf(groupId: string, name: string): CategoryAssignment | undefined
  /** Takes the category from the answer of the server. */
  takeCategory(groupId: string, suggestion: ItemSuggestion): void
}

/** The items of one list and how loading them went. */
interface ListItems {
  items: Item[]
  status: LoadStatus
  errorCode: string | null
}

/**
 * Builds the store around a service, a getter for the ID of the signed-in
 * user and the source of server events (the live socket; tests pass a fake),
 * like defineListsStore. The store forgets everything when that ID
 * changes (logout, expired session, another user).
 *
 * The store keeps the items of each list apart, in the shared order of the
 * list (services/sortOrder.ts, ADR 0014): by sortKey, then ID, as the server
 * sorts. Open and checked items are told apart locally. A new item, and an
 * item moved in from another list, gets the key after the last one if the
 * store holds the list; reorder() changes only the keys it must.
 *
 * Reading never throws: load() sets the status and error code of the list.
 *
 * Writing goes through the outbox (services/sync/outbox.ts, ADR 0006): the
 * store stamps the change with the HLC of the tab (a new item also gets a
 * UUIDv7), puts it into the outbox and shows it at once, whatever the
 * network does. The writing actions never reject with an ApiError: the
 * outbox sends later, maybe after a reload. If the server refuses a change,
 * the item shows the state of the server again and onRejected() tells the
 * listeners (the toasts, useItemRejections). The store owns the outbox of
 * the signed-in user: it opens one at the sign-in, triggers it again on
 * every `ready` of the socket (reconnect, end of a 401 pause) and stops it
 * when the user changes.
 *
 * What the user sees is the state of the server with the pending changes
 * on top (services/sync/pending.ts): the changes in the outbox, including
 * those of other tabs, and those of this tab that are on their way into
 * it. The store itself keeps only what the server confirmed; an answer
 * replaces the item and its change leaves the overlay.
 *
 * Answers of the server arrive in any order and from several places (load,
 * the answer to a write). Each carries a serverSeq, which only grows, so the
 * store applies a state only if it is not older than what it has. A deleted
 * item stays deleted: the store remembers its ID and ignores every later
 * state of it.
 *
 * Removing waits the other way round so "undo" never has to bring items back
 * on the server (deleting wins, docs/adr/0004-lww-pro-feld.md): both
 * startRemovingChecked() and startRemovingItem() put held entries into the
 * outbox at once, so closing or crashing the tab during the undo toast still
 * lets them go out. The pending overlay hides the items (for removeChecked
 * only while checked); commit() releases the hold, undo() takes them out
 * unsent.
 *
 * An item ID is in at most one list of the store: the state with the
 * greatest serverSeq, in the list of its own listId. Moving an item (an
 * update with listId) shows it at once in the target list; the answer or an
 * event takes it out of the list it was in. Loading the old list does not
 * count a moved item as deleted (docs/sync/client-items.md).
 *
 * Changes of other members arrive as events and go the same way as answers.
 * Events are best effort, so after every (re)connect of the socket the
 * preload (services/sync/preload.ts) loads the items of every household
 * with loadGroup() and the rest of what the store has loaded with
 * reloadLoaded(); see docs/sync.md.
 *
 * The items of each list are kept on the device (`storage`, ADR 0006), as in
 * the lists store: the first load of a list reads them next to the request,
 * they only fill what the store does not hold, the status stays `loading`
 * until the server answers, and the store writes the items of a list it
 * knows() back whenever a state from the server changed them. Only what the
 * server confirmed is stored; pending changes live in the outbox alone.
 * Items hidden by a pending removal are stored, as they still exist on the
 * server.
 */
export function defineItemsStore(
  service: ItemsService,
  currentUserId: () => string | null,
  events: ServerEvents = liveSocket,
  storage: ItemsLocal = localData,
  offline: Partial<ItemsOffline> = {},
  suggestions?: ItemsSuggestionRecorder,
) {
  const openOutbox =
    offline.openOutbox ??
    ((options: OutboxCallbacks) => createOutbox({ ...options, storage: localData, items: service }))
  const newId = offline.newId ?? (() => uuidv7())

  return defineStore('items', () => {
    // One clock per tab (per store), see hlc.ts. Named hlc, as `clock`
    // below is the logical clock of the loads.
    const hlc = offline.clock ?? createClock()

    // What the server confirmed, per list.
    const byList = ref<Record<string, ListItems>>({})

    // Everything below is bookkeeping for the rules above. What the readers
    // do not depend on lives in plain Maps and Sets next to the reactive
    // state, and reset() empties it.

    // Bumped by reset(). A load that started before it is outdated when it
    // answers and must not put the old user's items back.
    let generation = 0

    // IDs of items known to be deleted (not those of a refused create, see
    // refusedIds, or of another refused change, see notFoundAt). Deleting wins
    // over every edit, so a late state of such an item is dropped whatever its
    // serverSeq or list. Reactive: an item that only a pending create shows
    // disappears when its ID gets a tombstone, without any change to byList.
    const tombstones = reactive(new Set<string>())

    // Items last seen by takeServerItem() in a list that is not loaded. Keeps
    // an older load/restore/event of the old list from bringing the item back.
    // Mutually exclusive with byList, missingFrom and tombstones.
    const seenElsewhere = new Map<string, { listId: string; serverSeq: number; seenAt: number }>()

    // Items that vanished from a load answer of `listId` (inferred absence,
    // not a confirmed deletion). Blocks late events/answers for the same list
    // and older states everywhere, but yields to a higher serverSeq in another
    // list (proving a move) or a fresh load with higher serverSeq. Reactive
    // like tombstones so shown and isDeleted stay consistent. Mutually
    // exclusive with byList, seenElsewhere and tombstones.
    const missingFrom = reactive(new Map<string, { listId: string; serverSeq: number }>())

    // New IDs of a refused create or batch: the change must not show them any
    // more. No tombstone, as a refusal does not prove that the server never
    // stored them: an earlier try may have, with its answer lost, and then
    // someone moved the item and deleted the list (#494). Often we cannot tell
    // yet, because after a reload or reconnect the refusal comes before the
    // load. So these IDs block only the pending change, never a state from
    // the server.
    const refusedIds = reactive(new Set<string>())

    // Items whose change the server refused with ITEM_NOT_FOUND, and when (on
    // the clock below). That means deleted or that we are not in the household
    // (any more); the server does not tell which. No tombstone, as we may be
    // invited again (#561): the item is hidden until a load that started later
    // lists it. Reactive like tombstones. Mutually exclusive with byList,
    // seenElsewhere, missingFrom and tombstones.
    const notFoundAt = reactive(new Map<string, number>())

    // A logical clock instead of timestamps: it only counts, so it cannot go
    // backwards or tie. touchedAt says when an item last got a state from the
    // server; a load remembers the clock at its start. An item that was
    // touched after that start may be missing from the answer only because
    // the answer is older than the item.
    let clock = 0
    const touchedAt = new Map<string, number>()
    // The start of the newest load whose answer was applied, per list. An
    // answer of a load that started before it is outdated.
    const appliedLoadStart = new Map<string, number>()
    // The reading of the stored items of a list by its first load. Every
    // load that fails waits for it, not only the first: a failure counts as
    // the newest load, and restore() would drop the stored state after it (#623).
    const restoring = new Map<string, Promise<void>>()
    // When forgetList() dropped a list. The answer of a household that
    // started before must not bring the list back: the list is gone.
    const forgottenAt = new Map<string, number>()
    // When takeServerItem() dropped a server state because its list was not
    // in byList yet. A load or loadGroup that started before may hold an
    // older snapshot, so it triggers one follow-up load(listId).
    const missedAt = new Map<string, number>()
    // The start of the newest load() of a list that is on its way and may still
    // be applied.
    const loadingSince = new Map<string, number>()

    // Writes to the local storage, coalesced (see persistQueue).
    const persistQueue = createPersistQueue()
    // Lists whose items the store holds as the device or the server knows
    // them: the stored items were read (maybe there were none), or a load
    // answer was applied. Pending batches and new sort keys wait for that.
    // Reactive, because a pending batch shows only in a list that is held.
    const holdsState = reactive(new Set<string>())
    // Lists of which the server or the device told us the items; see knows().
    // Not holdsState: that is also set when the device had nothing stored.
    // Only these are written to the device, see persist().
    const knownLists = reactive(new Set<string>())

    // The outbox of the signed-in user, null without one.
    let outbox: Outbox | null = null
    let unsubscribeOutbox: (() => void) | null = null
    // The pending changes, in three parts. The overlay is all of them; a
    // change in two parts at once counts once (foldPending).
    // - stored: the entries of the outbox at its newest read, those of other
    //   tabs too. Read again whenever the outbox changes.
    const stored = shallowRef<OutboxEntry[]>([])
    // - local: changes of this tab on their way into the outbox, so a tap
    //   shows before the outbox has stored it and been read again.
    interface LocalChange extends QueuedChange {
      hold?: string
    }
    const local = shallowRef<LocalChange[]>([])
    // - settled: entries this tab got the answer or refusal of. A read that
    //   started before may still list them; their state is the server's now.
    const settled = shallowRef<ReadonlySet<number>>(new Set())
    // Holds this tab already undid: filtered from stored so an in-flight
    // read does not make the items flicker while cancel() removes them.
    const ignoredHolds = shallowRef<ReadonlySet<string>>(new Set())
    // Holds of removals this tab started and has neither committed nor
    // undone yet: the undo toast is still open, nothing is being sent.
    const openHolds = shallowRef<ReadonlySet<string>>(new Set())
    // Holds whose refusal was already reported, so a removal in blocks or a
    // reorder with several keys produces at most one error toast.
    const reportedHolds = new Set<string>()
    // Reads of the outbox answer in any order: only the newest one counts.
    let readCounter = 0
    let appliedRead = 0

    const rejectionListeners = new Set<(rejection: ItemRejection) => void>()

    function reset() {
      generation++
      byList.value = {}
      tombstones.clear()
      seenElsewhere.clear()
      missingFrom.clear()
      refusedIds.clear()
      notFoundAt.clear()
      touchedAt.clear()
      appliedLoadStart.clear()
      restoring.clear()
      forgottenAt.clear()
      missedAt.clear()
      loadingSince.clear()
      holdsState.clear()
      knownLists.clear()
      persistQueue.clear()
      stored.value = []
      local.value = []
      settled.value = new Set()
      ignoredHolds.value = new Set()
      openHolds.value = new Set()
      reportedHolds.clear()
    }

    // The receive rule of the HLC: the next change of this tab must be
    // newer than every clock it has seen, even if the device time is
    // behind. Also for states that are dropped: the clock was real.
    function observeItem(item: Item) {
      for (const fieldClock of Object.values(item.clocks)) {
        hlc.observe(fieldClock)
      }
    }

    function observeChange(change: OutboxChange) {
      if (change.kind === 'create' && change.item.clock) hlc.observe(change.item.clock)
      if (change.kind === 'update' && change.change.clock) hlc.observe(change.change.clock)
      if (change.kind === 'addBatch') hlc.observe(change.batch.clock)
      if (change.kind === 'setCategory') hlc.observe(change.request.clock)
    }

    // Writes the items of the list to the device once the current code is
    // done. The user is taken now: the storage ignores writes for another
    // owner. The state is read when the write runs, so a list dropped
    // meanwhile is not written (forgetList removed it). byList holds only
    // what the server confirmed, so it is written as it is.
    //
    // Only a list the store knows: of any other it has just the items that
    // arrived by an event or answer, and the next start would take this part
    // for the whole list (#499). It could also replace the whole list on the
    // device: before the stored items were read, or if another tab stored
    // them since.
    function persist(listId: string) {
      const userId = currentUserId()
      if (!knownLists.has(listId) || !userId) {
        return
      }
      persistQueue.schedule(listId, () => {
        const entry = byList.value[listId]
        if (entry) {
          return storage.writeItems(userId, listId, toRaw(entry.items))
        }
      })
    }

    // Reads the stored items of the list on its first load. Skipped if the
    // user changed meanwhile, the list was dropped, or a load answer was
    // applied already: that one is newer.
    async function restore(listId: string, started: number) {
      const userId = currentUserId()
      if (!userId) {
        return
      }
      const saved = await storage.readItems(userId, listId)
      const entry = byList.value[listId]
      if (started !== generation || !entry || appliedLoadStart.has(listId)) {
        return
      }
      holdsState.add(listId)
      if (saved) {
        knownLists.add(listId)
        mergeStored(entry, saved)
      }
    }

    // Adds the stored items that no list holds. What a list holds came from
    // the server since the start and is newer, also in another list (the item
    // was moved); a deleted item stays deleted. They are not touched(): the
    // answer of the server may still drop them.
    function mergeStored(entry: ListItems, saved: Item[]) {
      saved.forEach(observeItem)
      const missing = saved.filter((item) => {
        if (locate(item.id) || isHidden(item.id)) return false
        // Stored in the list it was last seen in: it belongs here, and the load
        // answer brings the newer state. A copy in another list is outdated.
        const seen = seenElsewhere.get(item.id)
        return !seen || seen.listId === item.listId
      })
      for (const item of missing) {
        seenElsewhere.delete(item.id)
      }
      if (missing.length > 0) {
        entry.items = [...toRaw(entry.items), ...missing].sort(compareOrder)
      }
    }

    // The entry of a list, created on first use. The reading functions below
    // do not create one, so looking at a list does not change the state.
    function ensure(listId: string): ListItems {
      byList.value[listId] ??= { items: [], status: 'idle', errorCode: null }
      return byList.value[listId]
    }

    // Tells whether a change still on its way into the outbox is already among
    // the entries read from it, so pendingCount does not count it twice while
    // enqueue() and refresh() overlap.
    function matchesEntry(queued: LocalChange, entry: OutboxEntry): boolean {
      if (queued.hold !== entry.hold) return false
      const a = queued.change
      const b = entry.change
      if (a.kind !== b.kind) return false
      switch (a.kind) {
        case 'create':
          return b.kind === 'create' && a.item.id === b.item.id
        case 'update':
          return b.kind === 'update' && a.itemId === b.itemId && a.change.clock === b.change.clock
        case 'remove':
          return b.kind === 'remove' && a.itemId === b.itemId
        case 'removeChecked':
          return (
            b.kind === 'removeChecked' && queued.hold !== undefined && a.itemIds[0] === b.itemIds[0]
          )
        case 'addBatch':
          return b.kind === 'addBatch' && a.batch.clock === b.batch.clock
        case 'setCategory':
          return b.kind === 'setCategory' && a.request.clock === b.request.clock
      }
    }

    // Outbox entries this tab does not consider done or undone yet.
    const activeStored = computed(() =>
      stored.value.filter(
        (entry) =>
          !settled.value.has(entry.seq) &&
          !(entry.hold !== undefined && ignoredHolds.value.has(entry.hold)),
      ),
    )

    // Local changes not yet reflected in the latest outbox read.
    const unstoredLocal = computed(() =>
      local.value.filter((queued) => !stored.value.some((entry) => matchesEntry(queued, entry))),
    )

    // Whether the server deleted the item, as far as the store can tell.
    function isHidden(itemId: string): boolean {
      return tombstones.has(itemId) || missingFrom.has(itemId) || notFoundAt.has(itemId)
    }

    // A pending create of this ID shows nothing (any more), unless the store
    // holds the item from the server.
    function isGone(itemId: string): boolean {
      return isHidden(itemId) || refusedIds.has(itemId)
    }

    // The items of the server by ID, for foldPending. Only a pending batch
    // asks for them, so without one this is never computed. A batch names up
    // to 100 items; looking each up with locate() would be slow.
    const serverItems = computed(
      () =>
        new Map(
          Object.values(byList.value).flatMap((entry) =>
            entry.items.map((item): [string, Item] => [item.id, item]),
          ),
        ),
    )

    // The pending changes per item. Entries this tab is done with or undid
    // no longer count, even if the newest read still lists them.
    //
    // A batch waits until the store holds its list. Before that, right after
    // a reload, the items it raises are not read yet and look deleted: their
    // fallbacks would flash up.
    const pending = computed(() =>
      foldPending(
        [...activeStored.value, ...local.value].filter(
          ({ change }) => change.kind !== 'addBatch' || holdsState.has(change.listId),
        ),
        currentUserId(),
        {
          get: (itemId) => serverItems.value.get(itemId),
          isTombstoned: isGone,
        },
      ),
    )

    // The pending category per household and name, next to the pending changes
    // of the items: a category belongs to a name, so it touches no item.
    const pendingCategories = computed(() =>
      foldCategories([...activeStored.value, ...local.value]),
    )

    /**
     * The category of this name that waits in the outbox, of this or another
     * tab; undefined if none does. It counts before the confirmed one of the
     * suggestions store; useItemCategories puts the two together.
     */
    function pendingCategoryOf(groupId: string, name: string): CategoryAssignment | undefined {
      return pendingCategories.value.get(groupId)?.get(suggestionHistoryKey(name))
    }

    /**
     * Number of outbox entries still waiting to reach the server (including
     * held removal entries and changes from other tabs).
     */
    const pendingCount = computed(() => activeStored.value.length + unstoredLocal.value.length)

    /**
     * How many of pendingCount belong to removals of this tab that still
     * wait for commit() or undo(), so the sync cloud does not announce them
     * as being sent. A hold of another tab counts as sending.
     */
    const heldCount = computed(
      () =>
        [...activeStored.value, ...unstoredLocal.value].filter(
          (entry) => entry.hold !== undefined && openHolds.value.has(entry.hold),
        ).length,
    )

    /** Whether the item has an unsynced create, edit, check or removal. */
    function isPending(itemId: string): boolean {
      const entry = pending.value.get(itemId)
      if (!entry) return false
      return entry.created !== null || entry.removed || Object.keys(entry.fields).length > 0
    }

    // What the readers show: per list the items of the server with their
    // pending changes, plus the items that only a pending create knows. An
    // item without pending changes is the server's own object, so a change
    // to one item does not hand new objects for all the others to the view.
    // An item shows in the list of its listId with the pending changes on
    // top, so a pending move shows it in the target list at once. It shows
    // only in a list the store holds: a list that is not loaded would show
    // it alone, as if it had no other items.
    const shown = computed(() => {
      const changes = pending.value
      const perList: Record<string, Item[]> = {}
      for (const listId of Object.keys(byList.value)) perList[listId] = []
      // Lists that got an item from elsewhere (a move or a create) or whose
      // order a pending sortKey changes, and need sorting; the others keep
      // the order of the server.
      const unsorted = new Set<string>()
      function place(item: Item, from: string | null, rekeyed = false) {
        const items = perList[item.listId]
        if (!items) return
        items.push(item)
        if (item.listId !== from || rekeyed) unsorted.add(item.listId)
      }

      const onServer = new Set<string>()
      for (const [listId, entry] of Object.entries(byList.value)) {
        for (const server of entry.items) {
          onServer.add(server.id)
          const change = changes.get(server.id)
          const item = change ? applyPending(server, change) : server
          if (item) place(item, listId, change?.fields.sortKey !== undefined)
        }
      }
      for (const [itemId, change] of changes) {
        if (!change.created || onServer.has(itemId)) continue
        const item = applyPending(undefined, change, {
          tombstoned: isGone(itemId),
        })
        if (item) place(item, null)
      }

      const perId = new Map<string, Item>()
      for (const [listId, items] of Object.entries(perList)) {
        if (unsorted.has(listId)) items.sort(compareOrder)
        for (const item of items) perId.set(item.id, item)
      }
      return { perList, perId }
    })

    /** All items of the list, in shared order, without those being removed. */
    function itemsOf(listId: string): Item[] {
      return shown.value.perList[listId] ?? []
    }

    /** The items of the list that are not checked yet, in shared order. */
    function openItems(listId: string): Item[] {
      return itemsOf(listId).filter((item) => !item.checked)
    }

    /** The checked items of the list, in shared order. */
    function checkedItems(listId: string): Item[] {
      return itemsOf(listId).filter((item) => item.checked)
    }

    function statusOf(listId: string): LoadStatus {
      return byList.value[listId]?.status ?? 'idle'
    }

    function errorCodeOf(listId: string): string | null {
      return byList.value[listId]?.errorCode ?? null
    }

    /**
     * Whether the server or the device told us what is on the list. If not,
     * openItems() may lack items, mostly all of them: the list is not loaded
     * yet, or we are offline with nothing stored. Stays true when loading it
     * again fails.
     */
    function knows(listId: string): boolean {
      return knownLists.has(listId)
    }

    /**
     * Finds an item in any list that was loaded, as it shows: with its
     * pending changes. Change it only through the actions below.
     */
    function byId(itemId: string): Item | undefined {
      return shown.value.perId.get(itemId)
    }

    /**
     * Whether the item is deleted or on its way to be: the server deleted
     * it (tombstone), a load answer no longer listed it (missingFrom, until a
     * newer state proves a move), it was not there for a change of ours
     * (notFoundAt), its create was refused and no state from the server says
     * otherwise, or a removal of this or another tab hides it (an
     * undo toast, a pending remove, or a pending removeChecked while it is
     * checked). False for an item that only left the loaded lists, e.g.
     * moved to a list that is not loaded (seenElsewhere).
     */
    function isDeleted(itemId: string): boolean {
      if (isHidden(itemId)) return true
      if (refusedIds.has(itemId) && !wasStored(itemId)) return true
      const change = pending.value.get(itemId)
      if (!change) return false
      if (change.removed) return true
      if (!change.removedIfChecked) return false
      const base = locate(itemId)?.item ?? change.created
      return (change.fields.checked ?? base?.checked) === true
    }

    // Where the store holds the item as the server has it: an ID is in at
    // most one list. `except` leaves out one list. The lists are small, an
    // index would not pay off.
    function locate(
      itemId: string,
      except?: string,
    ): { listId: string; index: number; item: Item } | undefined {
      for (const [listId, entry] of Object.entries(byList.value)) {
        if (listId === except) continue
        const index = entry.items.findIndex((item) => item.id === itemId)
        const item = entry.items[index]
        if (item) {
          return { listId, index, item }
        }
      }
      return undefined
    }

    // Whether the server ever told us about the item, also if it is deleted or
    // in a list that is not loaded.
    function wasStored(itemId: string): boolean {
      return isHidden(itemId) || seenElsewhere.has(itemId) || locate(itemId) !== undefined
    }

    // Takes the item out of the list that holds it and writes that list back.
    function takeOut(found: { listId: string; index: number }) {
      byList.value[found.listId]?.items.splice(found.index, 1)
      persist(found.listId)
    }

    function touch(itemId: string) {
      touchedAt.set(itemId, ++clock)
    }

    /**
     * The one place where a state from the server (event or answer) enters
     * the store. An event must have a greater serverSeq than the item we
     * hold; an answer may be equal, because it can be the very state we hold
     * (e.g. the answer to create after the event of the same create). The
     * item we hold may be in another list: then the new state moved it, and
     * it leaves that list.
     */
    function takeServerItem(item: Item, mode: 'event' | 'answer') {
      observeItem(item)
      if (tombstones.has(item.id)) {
        return
      }
      if (notFoundAt.has(item.id)) {
        // An event may be from before the item was deleted: a load tells.
        if (mode === 'event') {
          loadMissed(item.listId)
          return
        }
        // The outbox sends one change after the other, so an answer is newer
        // than the refusal: the item is there.
        notFoundAt.delete(item.id)
      }
      const missing = missingFrom.get(item.id)
      if (missing) {
        // Block late events/answers for the list where it vanished, and any
        // state not newer than what was last seen there; a newer state in
        // another list proves the item was moved, not deleted.
        if (item.listId === missing.listId || item.serverSeq <= missing.serverSeq) {
          return
        }
        missingFrom.delete(item.id)
      }
      const found = locate(item.id)
      if (found && isOutdated(item, found.item, mode)) {
        return
      }
      const seen = seenElsewhere.get(item.id)
      if (seen && isOutdated(item, seen, mode)) {
        return
      }
      const moved = found !== undefined && found.listId !== item.listId
      if (moved) {
        takeOut(found)
      }
      const entry = byList.value[item.listId]
      // A list we do not show: nothing to update in byList, and loading it
      // later gets the current state anyway. Remember the target list and
      // serverSeq so an older load/restore/event of the old list cannot bring
      // the item back, and remember when this happened so a load already in
      // flight reloads the target list once more.
      if (!entry) {
        const at = ++clock
        seenElsewhere.set(item.id, { listId: item.listId, serverSeq: item.serverSeq, seenAt: at })
        missedAt.set(item.listId, at)
        return
      }
      seenElsewhere.delete(item.id)
      touch(item.id)
      if (found && !moved && found.item.sortKey === item.sortKey) {
        entry.items[found.index] = item
      } else {
        // A new key moves the item within its list: take it out and sort it
        // in again, like an item from elsewhere.
        if (found && !moved) entry.items.splice(found.index, 1)
        insertSorted(entry.items, item, compareOrder)
      }
      persist(item.listId)
    }

    // Loads a list again, if it is open, because the store dropped an event of
    // it. A load on its way may be older than the event and is followed by one
    // more (missedAt), so many events at once cost at most two loads.
    function loadMissed(listId: string) {
      missedAt.set(listId, ++clock)
      if (byList.value[listId] && !loadingSince.has(listId)) {
        void load(listId)
      }
    }

    // Forgets an item for good, until reset(), and takes it out of the list
    // that holds it.
    function forget(itemId: string) {
      tombstones.add(itemId)
      notFoundAt.delete(itemId)
      drop(itemId)
    }

    // The server knows no such item, or none that we may see; see notFoundAt.
    function hideNotFound(itemId: string) {
      if (tombstones.has(itemId)) {
        return
      }
      notFoundAt.set(itemId, ++clock)
      drop(itemId)
    }

    // Drops what the store has of an item, except why it is gone.
    function drop(itemId: string) {
      seenElsewhere.delete(itemId)
      missingFrom.delete(itemId)
      const found = locate(itemId)
      if (found) {
        takeOut(found)
      }
    }

    /**
     * A deletion announced by the server. `serverSeq` is null when we only
     * know that the item is gone, not when. The item goes from the list that
     * holds it, which may not be the list of the event: a move to it may
     * have been missed.
     */
    function takeDeletion(itemId: string, serverSeq: number | null) {
      if (tombstones.has(itemId)) {
        return
      }
      const held = locate(itemId)?.item ?? seenElsewhere.get(itemId)
      // Cannot happen with the server's numbering (a deletion has a greater
      // serverSeq than any change before it), but costs one line to be sure.
      if (held && serverSeq !== null && held.serverSeq >= serverSeq) {
        return
      }
      // Deleting wins forever, so the tombstone also keeps an in-flight
      // loadGroup() from putting an item back that no list holds.
      forget(itemId)
    }

    // False if the user changed since `started`, or if the answer of a load
    // that started later was applied already. Otherwise this load is now the
    // newest one applied.
    function isCurrentLoad(started: number, listId: string, startedAt: number): boolean {
      return started === generation && claimNewestLoad(appliedLoadStart, listId, startedAt)
    }

    // Puts the answer of a load into the list `listId`; see load(). An item
    // that only a pending create shows is not in byList, so the answer cannot
    // count it as deleted. `answered`: the IDs of the whole answer of a
    // household, whose other lists may hold an item moved away from this one.
    function mergeLoaded(
      listId: string,
      entry: ListItems,
      loaded: Item[],
      startedAt: number,
      answered: ReadonlySet<string> = new Set(),
    ) {
      loaded.forEach(observeItem)
      // Capture before skipping outdated entries so an item present in this
      // answer is not treated as absent in the seenElsewhere sweep below.
      const loadedIds = new Set(loaded.map((s) => s.id))
      // The raw array: its items are the plain objects, not the reactive
      // proxies around them, which must not end up inside the new array.
      const held = new Map(toRaw(entry.items).map((item) => [item.id, item]))
      const merged: Item[] = []

      for (const server of loaded) {
        if (tombstones.has(server.id)) {
          continue
        }
        // This answer may be older than the refusal. A later one proves that
        // the item exists: we are in the household again.
        if ((notFoundAt.get(server.id) ?? 0) > startedAt) {
          continue
        }
        notFoundAt.delete(server.id)
        const seen = seenElsewhere.get(server.id)
        if (seen) {
          if (
            seen.serverSeq > server.serverSeq ||
            (seen.listId !== listId && seen.serverSeq === server.serverSeq)
          ) {
            continue
          }
          seenElsewhere.delete(server.id)
        }
        const missing = missingFrom.get(server.id)
        if (missing) {
          if (server.serverSeq <= missing.serverSeq) {
            continue
          }
          missingFrom.delete(server.id)
        }
        // Another list holds the item: a newer state there means this answer
        // is older than the move; an older one means we missed the move here.
        const elsewhere = locate(server.id, listId)
        if (elsewhere) {
          if (elsewhere.item.serverSeq > server.serverSeq) {
            continue
          }
          takeOut(elsewhere)
        }
        const mine = held.get(server.id)
        held.delete(server.id)
        // The answer is older than what we have.
        merged.push(newerByServerSeq(mine, server))
      }

      // What the answer does not list is gone from this list on the server,
      // unless it came to us after this load started: then the answer may
      // predate it. An item that another list holds, that was seen in an
      // unloaded list, or that the answer of the household lists elsewhere,
      // was moved: it leaves without being marked missing.
      for (const [id, mine] of held) {
        if ((touchedAt.get(id) ?? 0) > startedAt) {
          merged.push(mine)
        } else if (!answered.has(id) && !locate(id, listId) && !seenElsewhere.has(id)) {
          missingFrom.set(id, { listId, serverSeq: mine.serverSeq })
        }
      }

      // Items last seen in this list while it was unloaded that are absent
      // from a load started afterwards: transition to missingFrom.
      for (const [id, seen] of seenElsewhere) {
        if (
          seen.listId === listId &&
          seen.seenAt < startedAt &&
          !loadedIds.has(id) &&
          !answered.has(id)
        ) {
          seenElsewhere.delete(id)
          missingFrom.set(id, { listId, serverSeq: seen.serverSeq })
        }
      }

      entry.items = merged.sort(compareOrder)
    }

    /**
     * Loads the items of a list and merges them into what the store has,
     * instead of replacing it: the answer may be older than a write that
     * finished while the request was on its way. A list that is loaded
     * already keeps its status `ready` meanwhile, so reloading shows no
     * spinner. If this fails, the items loaded before stay: an unreachable
     * server should not empty the screen.
     *
     * The first load of a list also reads its items stored on the device,
     * at the same time as the request.
     */
    async function load(listId: string) {
      const started = generation
      const startedAt = ++clock
      loadingSince.set(listId, startedAt)
      const entry = ensure(listId)
      if (entry.status === 'idle') {
        restoring.set(listId, restore(listId, started))
      }
      if (entry.status !== 'ready') {
        entry.status = 'loading'
      }
      entry.errorCode = null
      try {
        const loaded = await service.list(listId)
        if (!isCurrentLoad(started, listId, startedAt)) {
          return
        }
        mergeLoaded(listId, entry, loaded, startedAt)
        // Not for a list forgotten meanwhile: forgetList removed its stored
        // items, and this late answer must not bring them back.
        const current = byList.value[listId] === entry
        if (current) {
          holdsState.add(listId)
          knownLists.add(listId)
          persist(listId)
        }
        entry.status = 'ready'
        if (current) {
          const missed = (missedAt.get(listId) ?? 0) > startedAt
          missedAt.delete(listId)
          if (missed) {
            void load(listId)
          }
        }
      } catch (err) {
        // Offline the request fails at once: wait for the stored items, so
        // the screen does not show the error before they are there.
        await restoring.get(listId)
        if (!isCurrentLoad(started, listId, startedAt)) {
          return
        }
        entry.status = 'error'
        entry.errorCode = apiErrorCode(err)
      } finally {
        if (loadingSince.get(listId) === startedAt) {
          loadingSince.delete(listId)
        }
      }
    }

    /**
     * Loads the items of every active list of a household with one request
     * and merges each list as load() does. A list the answer covers without
     * items is empty: what the store or the device held of it goes. Returns
     * the IDs of the lists the answer covers, or null if the request failed
     * or the user changed meanwhile.
     *
     * It runs in the background (the preload), so a failure changes nothing:
     * no list shows an error for a request no screen asked for.
     */
    async function loadGroup(groupId: string): Promise<string[] | null> {
      const started = generation
      const startedAt = ++clock
      let answer: GroupItemList
      try {
        answer = await service.listGroup(groupId)
      } catch {
        return null
      }
      if (started !== generation) {
        return null
      }

      const loaded = new Map<string, Item[]>(answer.listIds.map((listId) => [listId, []]))
      const answered = new Set(answer.items.map((item) => item.id))
      for (const item of answer.items) {
        loaded.get(item.listId)?.push(item)
      }
      for (const [listId, items] of loaded) {
        if (
          (forgottenAt.get(listId) ?? 0) > startedAt ||
          !isCurrentLoad(started, listId, startedAt)
        ) {
          continue
        }
        // The answer of a load() that started before is outdated now.
        if ((loadingSince.get(listId) ?? 0) < startedAt) {
          loadingSince.delete(listId)
        }
        const entry = ensure(listId)
        mergeLoaded(listId, entry, items, startedAt, answered)
        holdsState.add(listId)
        knownLists.add(listId)
        persist(listId)
        entry.status = 'ready'
        entry.errorCode = null
        const missed = (missedAt.get(listId) ?? 0) > startedAt
        missedAt.delete(listId)
        if (missed) {
          void load(listId)
        }
      }
      return answer.listIds
    }

    /**
     * Loads again every list that was loaded (or is loading), except those
     * in `skip`, e.g. the lists a loadGroup() just covered. Lists never
     * loaded stay untouched; ListView loads them when opened.
     */
    function reloadLoaded(skip: ReadonlySet<string> = new Set()) {
      for (const [listId, entry] of Object.entries(byList.value)) {
        if (entry.status !== 'idle' && !skip.has(listId)) {
          void load(listId)
        }
      }
    }

    // Reads the outbox again. Every change of it calls this, in this tab or
    // another one; a read that answers after a newer one is dropped, and so
    // is one of the outbox of a previous user.
    async function refresh() {
      const box = outbox
      if (!box) return
      const id = ++readCounter
      let entries: OutboxEntry[]
      try {
        entries = await box.entries()
      } catch (err) {
        // The next change of the outbox reads it again.
        console.warn('items: reading the outbox failed', err)
        return
      }
      if (box !== outbox || id <= appliedRead) return
      appliedRead = id
      for (const entry of entries) observeChange(entry.change)
      stored.value = entries
      // Seqs are never used twice, so a settled entry that this read no
      // longer lists will not come back: no read that started earlier is
      // applied any more.
      const listed = new Set(entries.map((entry) => entry.seq))
      if ([...settled.value].some((seq) => !listed.has(seq))) {
        settled.value = new Set([...settled.value].filter((seq) => listed.has(seq)))
      }
    }

    // Puts a change into the outbox. It shows at once (local) and until the
    // read after storing it lists it (stored), so it never flickers.
    async function write(change: OutboxChange) {
      const box = outbox
      if (!box) return
      const started = generation
      const queued: QueuedChange = { change, queuedAt: Date.now() }
      local.value = [...local.value, queued]
      try {
        await box.enqueue(change)
        if (started === generation) await refresh()
      } finally {
        // After a reset, `local` belongs to the next user.
        if (started === generation) local.value = local.value.filter((q) => q !== queued)
      }
    }

    // Puts changes into the outbox under one hold. Like write(), they show at
    // once (local), all together as `local` is filled before the first await,
    // and until the read after storing lists them. The caller releases or
    // cancels the hold.
    function enqueueHeldShown(box: Outbox, changes: OutboxChange[]) {
      const started = generation
      const current = () => started === generation
      const queuedAt = Date.now()
      const held = box.enqueueHeld(changes)
      const queued: LocalChange[] = changes.map((change) => ({
        change,
        queuedAt,
        hold: held.holdId,
      }))
      const queuedSet = new Set(queued)
      local.value = [...local.value, ...queued]
      const dropLocal = () => {
        if (current()) local.value = local.value.filter((q) => !queuedSet.has(q))
      }
      const storing = (async () => {
        try {
          await held.stored
          if (current()) await refresh()
        } finally {
          dropLocal()
        }
      })()
      return { held, current, dropLocal, storing }
    }

    // Puts changes into the outbox that go out in their turn, but share one
    // hold, so a refusal of them is reported once (takeRejection). The hold
    // is released at once; the outbox lets it go as soon as they are stored.
    async function writeTogether(changes: OutboxChange[]) {
      const box = outbox
      if (!box) return
      const { held, storing } = enqueueHeldShown(box, changes)
      held.release()
      await storing
    }

    function settle(seq: number) {
      settled.value = new Set(settled.value).add(seq)
    }

    // onSent: the change left the outbox, the answer is the state of the
    // server now. Both happen in the same tick, so the item does not flash
    // back to the state before the change.
    function takeAnswer(entry: OutboxEntry, answer: OutboxAnswer) {
      settle(entry.seq)
      const change = entry.change
      if (answer.kind === 'create' || answer.kind === 'update') {
        takeServerItem(answer.item, 'answer')
      } else if (answer.kind === 'remove' && change.kind === 'remove') {
        forget(change.itemId)
      } else if (answer.kind === 'removeChecked' && change.kind === 'removeChecked') {
        for (const gone of answer.deleted) {
          takeDeletion(gone.itemId, gone.serverSeq)
        }
      } else if (answer.kind === 'addBatch') {
        // The writes to the device are coalesced: once per list, not per item.
        for (const item of answer.items) {
          takeServerItem(item, 'answer')
        }
        for (const gone of answer.deleted) {
          takeDeletion(gone.itemId, gone.serverSeq)
        }
      } else if (answer.kind === 'setCategory' && change.kind === 'setCategory') {
        // The answer, not what we sent: someone else may have won, and the
        // server stores a smaller clock for one that is too far ahead.
        suggestions?.takeCategory(change.groupId, answer.suggestion)
      }
    }

    // What a refused change was, for the message. A listId: a move (with
    // whatever else it changed, as the server refuses the whole request).
    // Only checked set: the checkbox; only sortKey: a reorder; any other
    // field: an edit.
    function rejectionKindOf(
      change: Exclude<OutboxChange, { kind: 'addBatch' | 'setCategory' }>,
    ): ItemRejectionKind {
      switch (change.kind) {
        case 'create':
          return 'create'
        case 'update': {
          if (change.change.listId !== undefined) return 'move'
          const fields = Object.keys(change.change).filter((key) => key !== 'clock')
          if (fields.length === 1 && fields[0] === 'checked') return 'check'
          if (fields.length === 1 && fields[0] === 'sortKey') return 'reorder'
          return 'update'
        }
        case 'remove':
          return 'remove'
        case 'removeChecked':
          return 'removeChecked'
      }
    }

    // The new items of a refused create or batch: the change does not show them
    // any more, also if another tab still lists it. Returns whether an earlier
    // try was stored, so that "could not be added" would be wrong. All of a
    // batch is stored or nothing, so one item is enough, as on the server.
    function refuseNew(itemIds: string[]): boolean {
      for (const itemId of itemIds) refusedIds.add(itemId)
      return itemIds.some(wasStored)
    }

    // onRejected: the change left the outbox unsent or refused, so the items
    // show the state of the server again, and the listeners say why.
    function takeRejection(entry: OutboxEntry, error: ApiError) {
      const change = entry.change
      if (change.kind === 'addBatch') {
        settle(entry.seq)
        if (refuseNew(newIdsOf(change.batch))) return
        // Also reported for a deleted list: unlike the removals, the user
        // wanted something that is not there now.
        for (const listener of [...rejectionListeners]) {
          listener({ kind: 'addBatch', name: change.recipeTitle, code: error.code })
        }
        return
      }
      if (change.kind === 'setCategory') {
        settle(entry.seq)
        // The user left the household, or it was deleted: its categories are
        // gone with it. Everything else is reported, also a server that does
        // not know the route yet (NOT_FOUND).
        if (error.code === GROUP_NOT_FOUND) return
        for (const listener of [...rejectionListeners]) {
          listener({ kind: 'setCategory', name: change.request.name, code: error.code })
        }
        return
      }
      if (change.kind === 'removeChecked') {
        settle(entry.seq)
        // The list was deleted or the user lost access; forgetList cleans up.
        // The server answers LIST_NOT_FOUND only if that happens at the same
        // moment, else ITEM_NOT_FOUND (#458). Items that are gone are no error.
        if (error.code === LIST_NOT_FOUND || error.code === ITEM_NOT_FOUND) return
        if (entry.hold) {
          if (reportedHolds.has(entry.hold)) return
          reportedHolds.add(entry.hold)
        }
        for (const listener of [...rejectionListeners]) {
          listener({ kind: 'removeChecked', code: error.code })
        }
        return
      }

      const itemId = change.kind === 'create' ? change.item.id : change.itemId
      // Looked up before settling: the server state is what shows again. A
      // refused move shows the item in its old list again, with all fields.
      const server = locate(itemId)?.item
      settle(entry.seq)

      // Someone else deleted the item meanwhile, or we are not in the household
      // any more: it goes anyway, so there is nothing to report (ADR 0006,
      // addendum #132).
      const isCreate = change.kind === 'create'
      if (isCreate && error.code === ITEM_ID_TAKEN) {
        forget(itemId)
        return
      }
      if (!isCreate && error.code === ITEM_NOT_FOUND) {
        hideNotFound(itemId)
        return
      }
      // For a create, ITEM_NOT_FOUND means that the list is gone. That is not
      // reported either, but the item may live on in another list.
      if (isCreate && (refuseNew([itemId]) || error.code === ITEM_NOT_FOUND)) return

      const kind = rejectionKindOf(change)
      const name = change.kind === 'create' ? change.item.name : server?.name
      if (kind === 'removeChecked' || name === undefined) return
      // Checked only now, so an entry dropped silently above does not keep
      // a later one of the same hold from being reported.
      if (entry.hold) {
        if (reportedHolds.has(entry.hold)) return
        reportedHolds.add(entry.hold)
      }
      for (const listener of [...rejectionListeners]) {
        listener({ kind, name, code: error.code })
      }
    }

    // `count` ascending keys that append to the list, open and checked items
    // counted, or undefined if the store does not hold the list: then the
    // server appends. Also undefined, with a warning, if the server would
    // refuse one of the keys; the server appends then, too. `local` is filled
    // at once in write(), so quick creates one after the other get ascending
    // keys. The items of the server count too: itemsOf() hides those with a
    // pending delete or a held removeChecked while the undo toast runs, but
    // the server still has them, and an undo brings them back.
    function appendKeys(listId: string, count: number): string[] | undefined {
      if (!holdsState.has(listId)) return undefined
      try {
        let key = endKey([...(byList.value[listId]?.items ?? []), ...itemsOf(listId)])
        const keys = [key]
        while (keys.length < count) {
          key = keyBetween(key, null)
          keys.push(key)
        }
        const refused = keys.find((k) => !isAcceptedClientKey(k))
        if (refused === undefined) return keys
        console.warn(`items: end key "${refused}" is outside the accepted range`)
      } catch (err) {
        if (!(err instanceof SortKeyError)) throw err
        console.warn('items: no end key for the list', err)
      }
      return undefined
    }

    function appendKey(listId: string): string | undefined {
      return appendKeys(listId, 1)?.[0]
    }

    // Tells the suggestions about a new item. Their failure must not look
    // like a failed create.
    function recordCreated(
      listId: string,
      item: Parameters<ItemsSuggestionRecorder['recordCreate']>[1],
    ) {
      try {
        suggestions?.recordCreate(listId, item)
      } catch (err) {
        console.warn('Failed to record local suggestion on create:', err)
      }
    }

    /**
     * Adds an item at the end of the list. It shows at once, with an ID, the
     * time from this device and the key after the last item, in a list the
     * store holds; the answer of the server replaces it. Returns the ID once
     * the item is in the outbox, or null if nobody is signed in.
     */
    async function create(listId: string, item: NewItem): Promise<string | null> {
      const signedIn = outbox !== null
      const id = newId()
      const sortKey = appendKey(listId)
      await write({
        kind: 'create',
        listId,
        item: { ...item, ...(sortKey !== undefined && { sortKey }), id, clock: hlc.next() },
      })
      recordCreated(listId, {
        itemId: id,
        name: item.name,
        quantity: item.quantity ?? null,
        unit: item.unit ?? null,
      })
      return signedIn ? id : null
    }

    /**
     * Puts the ingredients of a recipe on the list: `rows` are the rows of
     * mergeNeeds() that the user has chosen, in the order of the recipe. They
     * go out as one change (ADR 0017), all or nothing, and show at once: new
     * items at the end of the list, new totals for the items that are there.
     * A `covered` row that was chosen anyway becomes an item of its own.
     *
     * Nothing happens without rows. Throws a RangeError for more than
     * MAX_BATCH_ITEMS, which no recipe has. A refusal reaches onRejected()
     * once, with the title of the recipe.
     */
    async function addBatch(
      listId: string,
      recipe: MergeRecipe,
      rows: readonly AddableRow[],
    ): Promise<void> {
      if (rows.length === 0) return
      if (rows.length > MAX_BATCH_ITEMS) {
        throw new RangeError(`items: ${rows.length} rows in a batch, at most ${MAX_BATCH_ITEMS}`)
      }
      // Fallbacks have a key too, so one that is needed stands where the
      // recipe has it.
      const sortKeys = appendKeys(listId, rows.length)
      // Without keys the server appends the creates, then the fallbacks, and
      // the placeholders sort by ID. So the IDs are given out in that order;
      // sorted first, as IDs of the same millisecond are in random order.
      const ids = rows.map(() => newId()).sort()
      const creates = rows.flatMap((row, i) =>
        row.kind === 'update' ? [] : [newBatchItem(row.item, ids.shift()!, sortKeys?.[i])],
      )
      const updates = rows.flatMap((row, i) =>
        row.kind !== 'update'
          ? []
          : [
              {
                itemId: row.itemId,
                quantity: row.quantity,
                unit: row.unit,
                ...(row.note && { note: { from: row.note.from, to: row.note.to } }),
                fallback: newBatchItem(row.fallback, ids.shift()!, sortKeys?.[i]),
              },
            ],
      )
      await write({
        kind: 'addBatch',
        listId,
        batch: { recipeId: recipe.id, clock: hlc.next(), creates, updates },
        recipeTitle: recipe.title,
      })
      // Without the amounts: they come from the recipe and are not what the
      // household usually buys. Raised items count with the next load.
      for (const { id, name } of creates) recordCreated(listId, { itemId: id, name })
    }

    /**
     * Changes name, quantity, unit or note, or moves the item to another list
     * (listId); shows at once. A move without a sortKey gets the key at the
     * end of the target list if the store holds it; otherwise the server
     * appends.
     */
    async function update(itemId: string, change: ItemChange): Promise<void> {
      if (change.listId !== undefined && change.sortKey === undefined) {
        const from = byId(itemId)?.listId
        const sortKey = change.listId !== from ? appendKey(change.listId) : undefined
        if (sortKey !== undefined) change = { ...change, sortKey }
      }
      let quantityUpdate: {
        listId: string
        name: string
        quantity: number
        unit: Unit | null
      } | null = null
      if (suggestions && (change.quantity !== undefined || change.unit !== undefined)) {
        const current = byId(itemId)
        if (current) {
          const nextQuantity = change.quantity !== undefined ? change.quantity : current.quantity
          const nextUnit = change.unit !== undefined ? change.unit : current.unit
          if (nextQuantity !== null) {
            quantityUpdate = {
              listId: current.listId,
              name: change.name ?? current.name,
              quantity: nextQuantity,
              unit: nextUnit,
            }
          }
        }
      }
      await write({ kind: 'update', itemId, change: { ...change, clock: hlc.next() } })
      if (suggestions && quantityUpdate) {
        try {
          suggestions.recordQuantityUpdate(quantityUpdate.listId, {
            name: quantityUpdate.name,
            quantity: quantityUpdate.quantity,
            unit: quantityUpdate.unit,
          })
        } catch (err) {
          console.warn('Failed to update local suggestion quantity:', err)
        }
      }
    }

    /**
     * Checks or unchecks an item; shows at once, checked by the user now
     * until the answer of the server says by whom and when.
     */
    async function setChecked(itemId: string, checked: boolean): Promise<void> {
      await write({ kind: 'update', itemId, change: { checked, clock: hlc.next() } })
    }

    /**
     * Moves an open item to position `toIndex` among the open items of its
     * list, counted without the item (the index where a drag ends). Shows
     * at once. Usually one update with only sortKey and clock; after
     * concurrent moves that left equal keys, the tied neighbours get new
     * keys too (keysForMove). These updates share one hold, so a refusal
     * of them is reported once. Nothing happens if the item stays where it
     * is or no key fits; then the answer is null, else the way back.
     */
    async function reorder(
      listId: string,
      itemId: string,
      toIndex: number,
    ): Promise<ItemMove | null> {
      const moved = keysForMove(itemsOf(listId), itemId, toIndex).map((change) => ({
        ...change,
        before: byId(change.itemId)?.sortKey ?? '',
        confirmed: locate(change.itemId)?.item.sortKey,
      }))
      if (moved.length === 0) return null
      await writeKeys(moved)

      // Only keys that are still from this move. While it waits in the outbox
      // it hides what the server has, which someone else may have changed.
      const undo = () =>
        writeKeys(
          moved.flatMap(({ itemId: id, sortKey, before, confirmed }) => {
            const item = byId(id)
            if (item?.listId !== listId || item.sortKey !== sortKey) return []
            const now = locate(id)?.item.sortKey
            if (now !== confirmed && now !== sortKey && now !== before) return []
            return isAcceptedClientKey(before) ? [{ itemId: id, sortKey: before }] : []
          }),
        )
      return { undo }
    }

    // Several keys share one hold, so a refusal of them is reported once.
    async function writeKeys(keys: readonly KeyChange[]): Promise<void> {
      const changes: OutboxChange[] = keys.map(({ itemId, sortKey }) => ({
        kind: 'update',
        itemId,
        change: { sortKey, clock: hlc.next() },
      }))
      const [only] = changes
      if (changes.length > 1) {
        await writeTogether(changes)
      } else if (only) {
        await write(only)
      }
    }

    /**
     * Assigns an item name to a category for the whole household, or goes back
     * to the computed one with null (ADR 0020); shows at once. Returns the clock
     * of the change once it is in the outbox, or null if there is nothing to
     * do: no name, or nobody is signed in.
     *
     * An undo is another call with the assignment from before.
     */
    async function setCategory(
      groupId: string,
      name: string,
      category: ItemCategory | null,
    ): Promise<HLC | null> {
      if (!outbox || suggestionHistoryKey(name) === '') return null
      // The new assignment must be later than the one the user saw, also if
      // the time of this device runs behind.
      const known = suggestions?.assignmentOf(groupId, name)
      if (known) hlc.observe(known.clock)
      const clock = hlc.next()
      await write({ kind: 'setCategory', groupId, request: { name, category, clock } })
      return clock
    }

    /**
     * Calls `listener` whenever the server refuses an own change of this
     * tab, with the name of the item (or the recipe); not when the item was
     * deleted by someone else meanwhile. Returns a function that ends this.
     */
    function onRejected(listener: (rejection: ItemRejection) => void): () => void {
      rejectionListeners.add(listener)
      return () => {
        rejectionListeners.delete(listener)
      }
    }

    function startHeldRemoval(items: Item[], changes: OutboxChange[]): PendingRemoval | null {
      const box = outbox
      if (items.length === 0 || changes.length === 0 || !box) {
        return null
      }
      const { held, current, dropLocal, storing } = enqueueHeldShown(box, changes)
      openHolds.value = new Set(openHolds.value).add(held.holdId)

      let done = false

      function closeHold() {
        if (!openHolds.value.has(held.holdId)) return
        const next = new Set(openHolds.value)
        next.delete(held.holdId)
        openHolds.value = next
      }

      async function commit() {
        if (done) return
        done = true
        closeHold()
        held.release()
        await storing
      }

      function undo() {
        if (done) return
        done = true
        closeHold()
        if (!current()) return
        ignoredHolds.value = new Set(ignoredHolds.value).add(held.holdId)
        dropLocal()
        void held.cancel()
      }

      return { items, commit, undo }
    }

    /**
     * Enqueues held removal entries for the checked items of the list so they
     * disappear at once, and returns how to finish: commit() releases the
     * hold, undo() takes the entries out unsent. Null if the list has no
     * checked items. The IDs are taken now, so an item someone checks
     * meanwhile is not removed with them.
     */
    function startRemovingChecked(listId: string): PendingRemoval | null {
      const items = checkedItems(listId).map((item) => ({ ...toRaw(item) }))
      if (items.length === 0) {
        return null
      }
      const ids = items.map((item) => item.id)
      // One entry per block, as the server takes only so many IDs. All blocks
      // share one hold so undo cancels them together and a refusal reports once.
      const changes: OutboxChange[] = []
      for (let start = 0; start < ids.length; start += MAX_REMOVE_CHECKED) {
        changes.push({
          kind: 'removeChecked',
          listId,
          itemIds: ids.slice(start, start + MAX_REMOVE_CHECKED),
        })
      }
      return startHeldRemoval(items, changes)
    }

    /**
     * Enqueues a held removal entry for one item, checked or not, so it
     * disappears at once, and returns how to finish: commit() releases the
     * hold, undo() takes the entry out unsent. Null if the store does not
     * show the item (anymore).
     */
    function startRemovingItem(itemId: string): PendingRemoval | null {
      const item = byId(itemId)
      if (!item) {
        return null
      }
      const snapshot = { ...toRaw(item) }
      return startHeldRemoval([snapshot], [{ kind: 'remove', itemId }])
    }

    /**
     * Drops a list that is gone for us: deleted, or its group was left. The
     * lists store calls this, as it knows which lists belong to a group.
     * Without the entry, reloadLoaded() does not load the list again and
     * events for it are dropped. A load still on its way writes into the
     * dropped entry, which nobody sees; the answer of a household that
     * started before does not bring it back.
     */
    function forgetList(listId: string) {
      // Also when the list was never loaded: the device may still hold its
      // items from an earlier visit.
      holdsState.delete(listId)
      knownLists.delete(listId)
      const userId = currentUserId()
      if (userId) {
        persistQueue.schedule(listId, () => storage.removeItems(userId, listId))
      }
      delete byList.value[listId]
      appliedLoadStart.delete(listId)
      missedAt.delete(listId)
      loadingSince.delete(listId)
      forgottenAt.set(listId, ++clock)
    }

    function closeOutbox() {
      unsubscribeOutbox?.()
      unsubscribeOutbox = null
      outbox?.stop()
      outbox = null
    }

    // Opens the outbox of the signed-in user and stops the one of the user
    // before. Its getter answers null once the user changed, so the old
    // outbox neither sends nor reports for the next user; callbacks that
    // still arrive are dropped by the generation. Placed after everything
    // it uses, as `immediate` runs it right here.
    watch(
      currentUserId,
      (userId) => {
        reset()
        closeOutbox()
        if (userId === null) return
        const opened = generation
        const box = openOutbox({
          userId: () => (currentUserId() === userId ? userId : null),
          onSent: (entry, answer) => {
            if (opened === generation) takeAnswer(entry, answer)
          },
          onRejected: (entry, error) => {
            if (opened === generation) takeRejection(entry, error)
          },
        })
        outbox = box
        unsubscribeOutbox = box.subscribe(() => void refresh())
        void refresh()
        // What is left from before (a reload, the last session) goes out now.
        box.trigger()
      },
      { immediate: true },
    )

    unsubscribeOnDispose([
      events.on('ready', () => outbox?.trigger()),
      events.on('itemChanged', ({ payload }) => takeServerItem(payload.item, 'event')),
      events.on('itemsChanged', ({ payload }) => {
        for (const item of payload.items) {
          takeServerItem(item, 'event')
        }
      }),
      events.on('itemDeleted', ({ payload }) => takeDeletion(payload.itemId, payload.serverSeq)),
      events.on('itemsDeleted', ({ payload }) => {
        for (const deleted of payload.items) {
          takeDeletion(deleted.itemId, deleted.serverSeq)
        }
      }),
    ])
    onScopeDispose(closeOutbox)

    return {
      itemsOf,
      openItems,
      checkedItems,
      statusOf,
      errorCodeOf,
      knows,
      byId,
      isDeleted,
      pendingCount,
      heldCount,
      isPending,
      pendingCategoryOf,
      load,
      loadGroup,
      reloadLoaded,
      create,
      addBatch,
      update,
      setChecked,
      reorder,
      setCategory,
      onRejected,
      startRemovingChecked,
      startRemovingItem,
      forgetList,
    }
  })
}

export const useItemsStore = defineItemsStore(
  itemsService,
  () => useAuthStore().user?.id ?? null,
  liveSocket,
  localData,
  {},
  createSuggestionRecorder(
    () => useListsStore(),
    () => useSuggestionsStore(),
  ),
)
