import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { flushPromises } from '@vue/test-utils'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { ref, watch } from 'vue'

import { useItemCategories } from '@/composables/useItemCategories'
import { ApiError, ERROR_CODE_NETWORK } from '@/services/api/client'
import type { SuggestionsService } from '@/services/api/suggestions'
import { createLocalData } from '@/services/storage/localData'
import { createFakeServerEvents } from '@/services/sync/__tests__/fakeServerEvents'
import { fakeLocks } from '@/services/sync/__tests__/fakeOutbox'
import { formatHLC } from '@/services/sync/hlc'
import { createOutbox, ERROR_CODE_OUTBOX_EXPIRED, type OutboxEntry } from '@/services/sync/outbox'
import { defineItemsStore, type ItemRejection } from '@/stores/items'
import { createSuggestionRecorder, defineSuggestionsStore } from '@/stores/suggestions'
import { makeItem, makeList, makeSuggestion, makeUser } from '@/test/fixtures'
import { deferred } from '@/test/helpers'
import { createFakeStores } from '@/test/stores'
import type { ItemSuggestion, ServerMessage } from '@/types/api'

// The categories of item names across the items store (what waits in the
// outbox), the suggestions store (what the server confirmed) and
// useItemCategories, which puts them together (ADR 0020).

const GROUP = 'g1'
const NOW = Date.parse('2026-12-22T12:00:00Z')
const MINUTE = 60_000

// A clock of someone else, so many minutes from now.
const at = (minutes: number, node = 'ben') => formatHLC(NOW + minutes * MINUTE, 0, node)

// The word list says "chilled" for eggs, so an assignment is seen to matter.
const eggs = (overrides: Partial<ItemSuggestion> = {}) =>
  makeSuggestion({ id: 's-eggs', name: 'Eier', quantity: 10, unit: 'piece', ...overrides })

const categoryChanged = (suggestion: ItemSuggestion, groupId = GROUP): ServerMessage => ({
  type: 'itemCategoryChanged',
  payload: { groupId, actorId: 'ben', suggestion },
})

function setup() {
  const user = ref<string | null>('u1')
  const fake = createFakeStores({ userId: () => user.value })
  onTestFinished(() => disposePinia(fake.pinia))
  const { categoryOf } = useItemCategories(() => GROUP)
  const rejections: ItemRejection[] = []
  fake.stores.items.onRejected((rejection) => rejections.push(rejection))
  return { ...fake, user, categoryOf, rejections }
}

// The clock of the oldest assignment in the outbox.
function sentClock(entries: OutboxEntry[]): string {
  const change = entries[0]?.change
  if (change?.kind !== 'setCategory') throw new Error('no category in the outbox')
  return change.request.clock
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('the category of a name', () => {
  it('comes from the outbox, else the server, else the word list, else is "other"', async () => {
    const { stores, events, categoryOf } = setup()
    expect(categoryOf('Eier')).toEqual({ category: 'chilled', source: 'words' })
    expect(categoryOf('Xyzzy')).toEqual({ category: 'other', source: 'none' })

    events.emit(categoryChanged(eggs({ category: 'pantry', categoryClock: at(-10) })))
    expect(categoryOf(' EIER ')).toEqual({ category: 'pantry', source: 'hand' })

    await stores.items.setCategory(GROUP, 'eier', 'household')
    expect(categoryOf('Eier')).toEqual({ category: 'household', source: 'hand' })
  })

  it('tells "other" chosen by hand from a name nobody knows', async () => {
    const { stores, categoryOf } = setup()
    await stores.items.setCategory(GROUP, 'Xyzzy', 'other')
    expect(categoryOf('Xyzzy')).toEqual({ category: 'other', source: 'hand' })
  })

  it('goes back to the word list with null, waiting or confirmed', async () => {
    const { stores, events, outbox, categoryOf } = setup()
    events.emit(categoryChanged(eggs({ category: 'pantry', categoryClock: at(-10) })))

    await stores.items.setCategory(GROUP, 'Eier', null)
    expect(categoryOf('Eier')).toEqual({ category: 'chilled', source: 'words' })

    // The server leaves the category out then.
    const stored = eggs({ categoryClock: sentClock(outbox.entries()) })
    outbox.answer({ kind: 'setCategory', suggestion: stored })
    await flushPromises()
    expect(categoryOf('Eier')).toEqual({ category: 'chilled', source: 'words' })
    expect(stores.suggestions.suggestionsOf(GROUP)).toEqual([stored])
  })

  it('is "other" for a category of a newer version, but not unknown', () => {
    const { events, categoryOf } = setup()
    const category = 'toys' as ItemSuggestion['category']
    events.emit(categoryChanged(eggs({ category, categoryClock: at(-1) })))
    expect(categoryOf('Eier')).toEqual({ category: 'other', source: 'hand' })
  })

  it('comes from the word list while the household is not known', () => {
    setup()
    const { categoryOf } = useItemCategories(() => undefined)
    expect(categoryOf('Eier')).toEqual({ category: 'chilled', source: 'words' })
  })

  it('keeps households apart', () => {
    const { events, categoryOf } = setup()
    events.emit(categoryChanged(eggs({ category: 'pantry', categoryClock: at(-1) }), 'g2'))
    expect(categoryOf('Eier').source).toBe('words')
  })
})

describe('assigning a category', () => {
  it('shows at once, waits in the outbox and leaves the items alone', async () => {
    const { stores, services, outbox, categoryOf } = setup()
    services.items.list.mockResolvedValueOnce([makeItem({ id: 'i1', name: 'Eier' })])
    await stores.items.load('l1')

    const writing = stores.items.setCategory(GROUP, 'Eier', 'pantry')
    expect(categoryOf('Eier').category).toBe('pantry')
    expect(stores.items.pendingCount).toBe(1)
    const clock = await writing

    expect(outbox.changes()).toEqual([
      {
        kind: 'setCategory',
        groupId: GROUP,
        request: { name: 'Eier', category: 'pantry', clock },
      },
    ])
    expect(stores.items.pendingCount).toBe(1)
    expect(stores.items.isPending('i1')).toBe(false)
  })

  it('counts once while it is being stored into the outbox', async () => {
    const { services, events, outbox, storage } = setup()
    const storing = deferred<void>()
    const pinia = createPinia()
    onTestFinished(() => disposePinia(pinia))
    const items = defineItemsStore(services.items, () => 'u1', events, storage, {
      openOutbox: (options) => {
        const box = outbox.open(options)
        const enqueue: typeof box.enqueue = async (change) => {
          await box.enqueue(change)
          await storing.promise
        }
        return { ...box, enqueue }
      },
    })(pinia)

    const writing = items.setCategory(GROUP, 'Eier', 'pantry')
    await flushPromises()
    expect(outbox.changes()).toHaveLength(1)
    expect(items.pendingCount).toBe(1)

    storing.resolve()
    await writing
    expect(items.pendingCount).toBe(1)
  })

  it('does nothing without a name or a user', async () => {
    const { stores, outbox, user } = setup()
    expect(await stores.items.setCategory(GROUP, '  ', 'pantry')).toBeNull()
    user.value = null
    await flushPromises()
    expect(await stores.items.setCategory(GROUP, 'Eier', 'pantry')).toBeNull()
    expect(outbox.changes()).toEqual([])
  })

  it.each(['answer first', 'event first'])('never flashes (%s)', async (order) => {
    const { stores, events, outbox, categoryOf } = setup()
    events.emit(categoryChanged(eggs({ category: 'drinks', categoryClock: at(-10) })))
    // Runs when a component would render, so it sees what a user would.
    const seen: string[] = []
    watch(
      () => categoryOf('Eier').category,
      (category) => seen.push(category),
    )

    await stores.items.setCategory(GROUP, 'Eier', 'pantry')
    const stored = eggs({ category: 'pantry', categoryClock: sentClock(outbox.entries()) })
    if (order === 'event first') events.emit(categoryChanged(stored))
    await flushPromises()
    outbox.answer({ kind: 'setCategory', suggestion: stored })
    await flushPromises()
    if (order === 'answer first') events.emit(categoryChanged(stored))
    await flushPromises()

    expect(seen).toEqual(['pantry'])
    expect(outbox.entries()).toEqual([])
    expect(stores.items.pendingCount).toBe(0)
  })

  it('shows the assignment of someone else if ours came too late', async () => {
    const { stores, outbox, categoryOf, rejections } = setup()
    await stores.items.setCategory(GROUP, 'Eier', 'pantry')
    outbox.answer({
      kind: 'setCategory',
      suggestion: eggs({ category: 'drinks', categoryClock: at(1) }),
    })
    await flushPromises()

    expect(categoryOf('Eier').category).toBe('drinks')
    expect(rejections).toEqual([])
  })

  it('goes by the clock of the answer, not the one it sent', async () => {
    const { stores, events, outbox, categoryOf } = setup()
    // This device is an hour ahead: the server stores its own time instead.
    vi.setSystemTime(NOW + 60 * MINUTE)
    await stores.items.setCategory(GROUP, 'Eier', 'pantry')
    outbox.answer({
      kind: 'setCategory',
      suggestion: eggs({ category: 'pantry', categoryClock: at(0, 'own') }),
    })
    await flushPromises()

    events.emit(categoryChanged(eggs({ category: 'drinks', categoryClock: at(2) })))
    expect(categoryOf('Eier').category).toBe('drinks')
  })

  it('is later than the assignment it replaces, even if the device runs behind', async () => {
    const { stores, events } = setup()
    events.emit(categoryChanged(eggs({ category: 'drinks', categoryClock: at(3) })))
    const clock = await stores.items.setCategory(GROUP, 'eier', 'pantry')
    expect(clock! > at(3)).toBe(true)
  })

  // To such a device the right clocks of the others look far ahead (#516).
  describe.each([10, 60])('on a device %i minutes behind', (minutes) => {
    type App = ReturnType<typeof setup>
    const drinks = eggs({ category: 'drinks', categoryClock: at(minutes) })

    const cases: [source: string, see: (app: App) => Promise<void> | void][] = [
      [
        'a load',
        async ({ stores, services }) => {
          services.suggestions.list.mockResolvedValueOnce([drinks])
          await stores.suggestions.load(GROUP)
        },
      ],
      ['an event', ({ events }) => events.emit(categoryChanged(drinks))],
      [
        'the device storage',
        async ({ stores, services, storage }) => {
          storage.readSuggestions.mockResolvedValueOnce([drinks])
          services.suggestions.list.mockRejectedValueOnce(new ApiError(ERROR_CODE_NETWORK))
          await stores.suggestions.load(GROUP)
        },
      ],
      [
        'the outbox of another tab',
        async ({ outbox }) => {
          outbox.fromOtherTab({
            kind: 'setCategory',
            groupId: GROUP,
            request: { name: 'Eier', category: 'drinks', clock: at(minutes) },
          })
          await flushPromises()
        },
      ],
    ]

    it.each(cases)('is later than the assignment it saw from %s', async (_, see) => {
      const app = setup()
      await see(app)
      expect(app.categoryOf('Eier').category).toBe('drinks')

      const clock = await app.stores.items.setCategory(GROUP, 'Eier', 'pantry')
      expect(clock! > at(minutes)).toBe(true)
      expect(app.categoryOf('Eier').category).toBe('pantry')
    })
  })

  it('shows what another tab assigned, and stamps later than it', async () => {
    const { stores, outbox, categoryOf } = setup()
    outbox.fromOtherTab({
      kind: 'setCategory',
      groupId: GROUP,
      request: { name: 'Eier', category: 'drinks', clock: at(3) },
    })
    await flushPromises()
    expect(categoryOf('Eier').category).toBe('drinks')

    expect((await stores.items.setCategory(GROUP, 'Eier', 'pantry'))! > at(3)).toBe(true)
    expect(categoryOf('Eier').category).toBe('pantry')
  })

  it.each([
    ['NOT_FOUND', 404], // an older server without the route
    ['ITEM_CATEGORY_INVALID', 400],
    [ERROR_CODE_OUTBOX_EXPIRED, undefined],
  ])('goes back to the state before on %s, with one message', async (code, status) => {
    const { stores, events, outbox, categoryOf, rejections } = setup()
    events.emit(categoryChanged(eggs({ category: 'drinks', categoryClock: at(-10) })))
    await stores.items.setCategory(GROUP, 'Eier', 'pantry')

    outbox.reject(new ApiError(code, status))
    await flushPromises()

    expect(categoryOf('Eier').category).toBe('drinks')
    expect(rejections).toEqual([{ kind: 'setCategory', name: 'Eier', code }])
  })

  it('says nothing if the household is gone', async () => {
    const { stores, outbox, categoryOf, rejections } = setup()
    await stores.items.setCategory(GROUP, 'Eier', 'pantry')
    outbox.reject(new ApiError('GROUP_NOT_FOUND', 404))
    await flushPromises()

    expect(categoryOf('Eier').source).toBe('words')
    expect(rejections).toEqual([])
  })
})

describe('a category from the server', () => {
  it('changes nothing but the category and the ID of a suggestion that is there', async () => {
    const { stores, services, events, storage } = setup()
    services.suggestions.list.mockResolvedValueOnce([eggs()])
    await stores.suggestions.load(GROUP)
    stores.suggestions.recordLocal(GROUP, { name: 'Eier', quantity: 6, unit: 'piece' })
    const [before] = stores.suggestions.suggestionsOf(GROUP)
    // What was stored until here must not hide that the event stores nothing.
    await flushPromises()
    storage.writeSuggestions.mockClear()

    events.emit(
      categoryChanged(
        eggs({ id: 's-eggs-2', name: 'EIER', category: 'pantry', categoryClock: at(-1) }),
      ),
    )
    await flushPromises()

    const after = [{ ...before, id: 's-eggs-2', category: 'pantry', categoryClock: at(-1) }]
    expect(stores.suggestions.suggestionsOf(GROUP)).toEqual(after)
    expect(storage.writeSuggestions).toHaveBeenLastCalledWith('u1', GROUP, after)
  })

  it('stays when the name is used again', () => {
    const { stores, events, categoryOf } = setup()
    events.emit(categoryChanged(eggs({ category: 'pantry', categoryClock: at(-1) })))
    stores.suggestions.recordLocal(GROUP, { name: 'Eier', quantity: 6, unit: 'piece' })
    expect(categoryOf('Eier').category).toBe('pantry')
  })

  it.each([
    ['an older', at(-5)],
    ['the same', at(-1)],
  ])('is ignored with %s clock', (_name, categoryClock) => {
    const { events, categoryOf } = setup()
    events.emit(categoryChanged(eggs({ category: 'pantry', categoryClock: at(-1) })))
    events.emit(categoryChanged(eggs({ category: 'drinks', categoryClock })))
    expect(categoryOf('Eier').category).toBe('pantry')
  })

  it('does not bring back a forgotten suggestion', async () => {
    const { stores, services, events } = setup()
    services.suggestions.list.mockResolvedValueOnce([eggs()])
    services.suggestions.remove.mockResolvedValueOnce(undefined)
    await stores.suggestions.load(GROUP)
    await stores.suggestions.remove(GROUP, 's-eggs')

    events.emit(categoryChanged(eggs({ category: 'pantry', categoryClock: at(-1) })))
    expect(stores.suggestions.suggestionsOf(GROUP)).toEqual([])
  })

  // Someone forgot the eggs and assigned them again: a new entry on the server.
  // Its ID is later, but its clock may be older (assigned offline before).
  it.each(['event', 'answer'])('of a new entry wins over the forgotten one (%s)', async (from) => {
    const { stores, services, events, outbox, categoryOf } = setup()
    const renewed = eggs({ id: 's-eggs-2', category: 'pantry', categoryClock: at(-5) })
    events.emit(categoryChanged(eggs({ category: 'drinks', categoryClock: at(-1) })))

    if (from === 'event') {
      events.emit(categoryChanged(renewed))
    } else {
      await stores.items.setCategory(GROUP, 'Eier', 'pantry')
      outbox.answer({ kind: 'setCategory', suggestion: renewed })
      await flushPromises()
    }
    expect(categoryOf('Eier').category).toBe('pantry')

    // "Forget" names the entry the server has.
    services.suggestions.remove.mockResolvedValueOnce(undefined)
    await stores.suggestions.remove(GROUP, stores.suggestions.suggestionsOf(GROUP)[0]!.id)
    expect(services.suggestions.remove).toHaveBeenCalledWith(GROUP, 's-eggs-2')
    expect(stores.suggestions.suggestionsOf(GROUP)).toEqual([])
  })

  it('of a forgotten entry is ignored, even with a later clock', () => {
    const { stores, events } = setup()
    const renewed = eggs({ id: 's-eggs-2', category: 'pantry', categoryClock: at(-5) })
    events.emit(categoryChanged(renewed))
    events.emit(categoryChanged(eggs({ category: 'drinks', categoryClock: at(-1) })))
    expect(stores.suggestions.suggestionsOf(GROUP)).toEqual([renewed])
  })

  it('makes a suggestion recorded on this device one of the server', () => {
    const { stores, events } = setup()
    stores.suggestions.recordLocal(GROUP, { name: 'eier', quantity: 6, unit: 'piece' })
    const local = stores.suggestions.suggestionsOf(GROUP)[0]!
    const stored = eggs({ useCount: 4, category: 'pantry', categoryClock: at(-1) })
    events.emit(categoryChanged(stored))

    // The server may have counted the use already.
    expect(stores.suggestions.suggestionsOf(GROUP)).toEqual([
      { ...stored, name: 'eier', quantity: 6, lastUsedAt: local.lastUsedAt },
    ])
    expect(stores.suggestions.canForget('s-eggs')).toBe(true)
    expect(stores.suggestions.isLocalOnly(local.id)).toBe(false)
  })

  it('goes with the household and with the user', async () => {
    const { events, user, categoryOf } = setup()
    const pantry = categoryChanged(eggs({ category: 'pantry', categoryClock: at(-1) }))
    events.emit(pantry)
    events.emit({ type: 'groupRemoved', payload: { groupId: GROUP } } as ServerMessage)
    expect(categoryOf('Eier').source).toBe('words')

    events.emit(pantry)
    user.value = 'u2'
    await flushPromises()
    expect(categoryOf('Eier').source).toBe('words')
  })
})

describe('loading the suggestions', () => {
  // Starts a load whose answer the test gives later.
  function loading({ stores, services }: ReturnType<typeof setup>) {
    const answer = deferred<ItemSuggestion[]>()
    services.suggestions.list.mockReturnValueOnce(answer.promise)
    const done = stores.suggestions.load(GROUP)
    return async (suggestions: ItemSuggestion[]) => {
      answer.resolve(suggestions)
      await done
    }
  }

  it('keeps a category that arrived meanwhile, and all else from the answer', async () => {
    const fake = setup()
    const answer = loading(fake)
    fake.events.emit(categoryChanged(eggs({ category: 'pantry', categoryClock: at(-1) })))
    const milk = makeSuggestion({ id: 's-milk' })
    await answer([milk, eggs({ useCount: 9, category: 'drinks', categoryClock: at(-9) })])

    expect(fake.stores.suggestions.suggestionsOf(GROUP)).toEqual([
      milk,
      eggs({ useCount: 9, category: 'pantry', categoryClock: at(-1) }),
    ])
  })

  it('keeps going back to automatic that arrived meanwhile', async () => {
    const fake = setup()
    const answer = loading(fake)
    fake.events.emit(categoryChanged(eggs({ categoryClock: at(-1) })))
    await answer([eggs({ category: 'drinks', categoryClock: at(-9) })])
    expect(fake.stores.suggestions.suggestionsOf(GROUP)).toEqual([eggs({ categoryClock: at(-1) })])
  })

  it('keeps an own assignment whose answer came meanwhile, for a new name', async () => {
    const fake = setup()
    const answer = loading(fake)
    await fake.stores.items.setCategory(GROUP, 'Eier', 'pantry')
    const stored = eggs({ category: 'pantry', categoryClock: sentClock(fake.outbox.entries()) })
    fake.outbox.answer({ kind: 'setCategory', suggestion: stored })
    await answer([])
    await flushPromises()

    expect(fake.stores.suggestions.suggestionsOf(GROUP)).toEqual([stored])
    expect(fake.storage.writeSuggestions).toHaveBeenLastCalledWith('u1', GROUP, [stored])
  })

  it('keeps a category from another load that an event confirmed meanwhile', async () => {
    const fake = setup()
    const first = loading(fake)
    const second = loading(fake)
    const stored = eggs({ category: 'pantry', categoryClock: at(-1) })
    await first([stored])
    fake.events.emit(categoryChanged(stored))
    // The server read this answer before the assignment.
    await second([eggs()])
    expect(fake.stores.suggestions.suggestionsOf(GROUP)).toEqual([stored])
  })

  it('takes a later category from the answer', async () => {
    const fake = setup()
    const answer = loading(fake)
    fake.events.emit(categoryChanged(eggs({ category: 'pantry', categoryClock: at(-5) })))
    await answer([eggs({ category: 'drinks', categoryClock: at(-1) })])
    expect(fake.categoryOf('Eier').category).toBe('drinks')
  })

  it('drops a category from before that the server no longer has', async () => {
    const fake = setup()
    fake.events.emit(categoryChanged(eggs({ category: 'pantry', categoryClock: at(-1) })))
    // Someone forgot the eggs, and they were bought again since.
    await loading(fake)([eggs({ id: 'new-id' })])
    expect(fake.stores.suggestions.suggestionsOf(GROUP)).toEqual([eggs({ id: 'new-id' })])
  })

  it('drops a category that arrived meanwhile if the answer has a new entry', async () => {
    const fake = setup()
    const answer = loading(fake)
    fake.events.emit(categoryChanged(eggs({ category: 'pantry', categoryClock: at(-1) })))
    // Forgotten and bought again before the server read its answer.
    await answer([eggs({ id: 's-eggs-2' })])
    expect(fake.stores.suggestions.suggestionsOf(GROUP)).toEqual([eggs({ id: 's-eggs-2' })])
  })

  it('keeps a new entry that arrived meanwhile over the forgotten one', async () => {
    const fake = setup()
    const answer = loading(fake)
    const renewed = eggs({ id: 's-eggs-2', category: 'pantry', categoryClock: at(-5) })
    fake.events.emit(categoryChanged(renewed))
    await answer([eggs({ category: 'drinks', categoryClock: at(-1) })])
    expect(fake.stores.suggestions.suggestionsOf(GROUP)).toEqual([renewed])
  })

  it('keeps no ID of this device, also of a suggestion it keeps', async () => {
    const fake = setup()
    const answer = loading(fake)
    const { suggestions } = fake.stores
    suggestions.recordLocal(GROUP, { name: 'Eier' })
    suggestions.recordLocal(GROUP, { name: 'Milch' })
    const [milk, local] = suggestions.suggestionsOf(GROUP).map((s) => s.id)
    fake.events.emit(categoryChanged(eggs({ category: 'pantry', categoryClock: at(-1) })))
    await answer([])

    expect(suggestions.suggestionsOf(GROUP).map((s) => s.id)).toEqual(['s-eggs'])
    expect(suggestions.canForget('s-eggs')).toBe(true)
    expect(suggestions.isLocalOnly(local!)).toBe(false)
    expect(suggestions.isLocalOnly(milk!)).toBe(false)
  })

  it('replaces suggestions without a category as before', async () => {
    const fake = setup()
    const answer = loading(fake)
    fake.stores.suggestions.recordLocal(GROUP, { name: 'Eier' })
    await answer([makeSuggestion()])
    expect(fake.stores.suggestions.suggestionsOf(GROUP)).toEqual([makeSuggestion()])
  })
})

describe('the suggestions stored on the device', () => {
  async function restored(cached: ItemSuggestion[], before: (f: ReturnType<typeof setup>) => void) {
    const fake = setup()
    fake.storage.readSuggestions.mockResolvedValueOnce(cached)
    fake.services.suggestions.list.mockRejectedValueOnce(new ApiError(ERROR_CODE_NETWORK))
    before(fake)
    await fake.stores.suggestions.load(GROUP)
    return fake
  }

  it('tell the category offline, also of a name used just before', async () => {
    const cached = eggs({ category: 'pantry', categoryClock: at(-9), useCount: 3 })
    const { stores, categoryOf } = await restored([cached], (fake) =>
      fake.stores.suggestions.recordLocal(GROUP, { name: 'Eier' }),
    )
    expect(categoryOf('Eier').category).toBe('pantry')
    expect(stores.suggestions.suggestionsOf(GROUP)[0]?.useCount).toBe(4)
  })

  it('do not replace or count again what an event brought just before', async () => {
    const cached = eggs({ category: 'pantry', categoryClock: at(-9), useCount: 3 })
    const live = eggs({ category: 'drinks', categoryClock: at(-1), useCount: 5 })
    const { stores } = await restored([cached], (fake) => fake.events.emit(categoryChanged(live)))
    expect(stores.suggestions.suggestionsOf(GROUP)).toEqual([live])
  })
})

// The real outbox on the real storage (fake-indexeddb), as after a reload.
describe('assigning offline', () => {
  it('survives a reload and goes out once the network is back', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory())
    onTestFinished(() => void vi.unstubAllGlobals())
    const data = createLocalData()
    await data.claim(makeUser())
    const offline = new ApiError(ERROR_CODE_NETWORK)
    const setCategory = vi.fn<SuggestionsService['setCategory']>().mockRejectedValue(offline)
    const list = vi.fn<SuggestionsService['list']>().mockRejectedValue(offline)
    const locks = fakeLocks()

    // One start of the app: its stores on what the device holds.
    function start() {
      const pinia = createPinia()
      setActivePinia(pinia)
      const events = createFakeServerEvents()
      const service = { list, setCategory, remove: vi.fn() }
      const useSuggestions = defineSuggestionsStore(service, () => 'u1', events, data)
      const items = createFakeStores().services.items
      setActivePinia(pinia)
      const store = defineItemsStore(
        items,
        () => 'u1',
        events,
        data,
        {
          openOutbox: (options) =>
            createOutbox({ ...options, storage: data, items, suggestions: { setCategory }, locks }),
        },
        createSuggestionRecorder(
          () => ({ byId: () => makeList() }),
          () => useSuggestions(),
        ),
      )()
      const suggestions = useSuggestions()
      const { categoryOf } = useItemCategories(() => GROUP)
      return { store, suggestions, events, categoryOf, stop: () => disposePinia(pinia) }
    }

    const before = start()
    await before.store.setCategory(GROUP, 'Eier', 'pantry')
    await vi.waitFor(() => expect(setCategory).toHaveBeenCalledTimes(1))
    before.stop()

    const after = start()
    onTestFinished(after.stop)
    await vi.waitFor(() => expect(after.categoryOf('Eier').category).toBe('pantry'))
    expect(after.store.pendingCount).toBe(1)
    // From here on it must not flash back to what the word list says.
    const seen: string[] = []
    onTestFinished(
      watch(
        () => after.categoryOf('Eier').category,
        (category) => seen.push(category),
      ),
    )

    setCategory.mockImplementation((_groupId, { name, category, clock }) =>
      Promise.resolve(eggs({ name, category: category!, categoryClock: clock })),
    )
    after.events.emit({ type: 'ready' } as ServerMessage)
    await vi.waitFor(() => expect(after.store.pendingCount).toBe(0))

    expect(setCategory.mock.calls.at(-1)).toEqual(setCategory.mock.calls[0])
    expect(after.categoryOf('Eier')).toEqual({ category: 'pantry', source: 'hand' })
    expect(seen).toEqual([])
    expect(await data.readOutbox('u1')).toEqual([])
  })
})
