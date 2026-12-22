import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent } from 'vue'

import { createAppI18n } from '@/i18n'
import { ApiError } from '@/services/api/client'
import type { ItemCategory } from '@/services/itemCategory/categories'
import { formatHLC, hlcParts, type HLC } from '@/services/sync/hlc'
import type { OutboxChange } from '@/services/sync/outbox'
import { useToastsStore } from '@/stores/toasts'
import { makeSuggestion } from '@/test/fixtures'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'

import { useCategoryChange } from '../useCategoryChange'
import { useItemCategories } from '../useItemCategories'

const GROUP = 'g1'
let ctx: FakeStoresContext

// The composable needs a component to find the i18n instance.
function setup() {
  let change!: ReturnType<typeof useCategoryChange>
  const Probe = defineComponent({
    setup() {
      change = useCategoryChange()
      return () => null
    },
  })
  mount(Probe, { global: { plugins: [ctx.pinia, createAppI18n(['de'], null)] } })
  const { categoryOf } = useItemCategories(() => GROUP)
  return { ...change, categoryOf, toasts: useToastsStore() }
}

/** Someone else, or the server, says what is assigned to "Eier" now. */
function arrives(category: ItemCategory | undefined, clock: string) {
  ctx.events.emit({
    type: 'itemCategoryChanged',
    payload: {
      groupId: GROUP,
      actorId: 'ben',
      suggestion: makeSuggestion({
        id: 's-eggs',
        name: 'Eier',
        categoryClock: clock,
        ...(category && { category }),
      }),
    },
  })
}

const requests = () =>
  ctx.outbox
    .changes()
    .filter((c): c is Extract<OutboxChange, { kind: 'setCategory' }> => c.kind === 'setCategory')
    .map((c) => c.request)
const chosen = () => requests().map(({ name, category }) => [name, category])

const MINUTE = 60_000

/** The clock of the oldest change as a server puts it that finds it too far ahead. */
function lowered(byMs: number): HLC {
  const { wallMs, node } = hlcParts(requests()[0]!.clock as HLC)
  return formatHLC(wallMs - byMs, 0, node)
}

/** The server confirms the oldest change, with this clock instead of the sent one. */
async function confirm(clock?: string) {
  const { category, clock: sent } = requests()[0]!
  ctx.outbox.answer({
    kind: 'setCategory',
    suggestion: makeSuggestion({
      id: 's-eggs',
      name: 'Eier',
      categoryClock: clock ?? sent,
      ...(category && { category }),
    }),
  })
  await flushPromises()
}

async function undo(toasts: ReturnType<typeof useToastsStore>, index = 0) {
  toasts.runAction(toasts.toasts[index]!.id)
  await flushPromises()
}

beforeEach(() => {
  ctx = createFakeStores({ userId: 'u1' })
})

describe('useCategoryChange', () => {
  it('assigns the category and offers undo, which goes back to automatic', async () => {
    const { changeCategory, categoryOf, toasts } = setup()

    await changeCategory(GROUP, 'Eier', 'pantry')

    expect(categoryOf('Eier')).toEqual({ category: 'pantry', source: 'hand' })
    expect(toasts.toasts).toMatchObject([
      {
        kind: 'success',
        text: '„Eier“ ist jetzt in Vorrat',
        detail: 'Für alle im Haushalt, auch beim nächsten Einkauf',
        actionLabel: 'Rückgängig',
      },
    ])

    await undo(toasts)

    expect(chosen()).toEqual([
      ['Eier', 'pantry'],
      ['Eier', null],
    ])
    expect(categoryOf('Eier')).toEqual({ category: 'chilled', source: 'words' })
    expect(toasts.toasts).toEqual([])
  })

  it('goes back to the category that was assigned by hand before', async () => {
    const { changeCategory, categoryOf, toasts } = setup()
    arrives('snacks', formatHLC(Date.now() - 1000, 0, 'ben'))

    await changeCategory(GROUP, 'Eier', null)
    expect(toasts.toasts[0]!.text).toBe('„Eier“ ist jetzt in Kühlregal')

    await undo(toasts)
    expect(categoryOf('Eier')).toEqual({ category: 'snacks', source: 'hand' })
  })

  it('takes back a change the server confirmed', async () => {
    const { changeCategory, categoryOf, toasts } = setup()
    await changeCategory(GROUP, 'Eier', 'pantry')
    await confirm()

    await undo(toasts)
    expect(categoryOf('Eier').category).toBe('chilled')
  })

  it('takes back a change whose clock the server lowered', async () => {
    const { changeCategory, categoryOf, toasts } = setup()
    await changeCategory(GROUP, 'Eier', 'pantry')
    await confirm(lowered(10 * MINUTE))

    await undo(toasts)
    expect(categoryOf('Eier').category).toBe('chilled')
  })

  it.each<[string, ItemCategory]>([
    ['another category', 'snacks'],
    ['the same category', 'pantry'],
  ])('keeps %s that someone else assigned since', async (_, theirs) => {
    const { changeCategory, categoryOf, toasts } = setup()
    await changeCategory(GROUP, 'Eier', 'pantry')
    await confirm()
    arrives(theirs, formatHLC(Date.now() + 1000, 0, 'ben'))

    await undo(toasts)

    expect(chosen()).toEqual([])
    expect(categoryOf('Eier')).toEqual({ category: theirs, source: 'hand' })
  })

  // The clock of the device runs 10 minutes ahead: what others choose
  // afterwards has a clock below the one this tab sent.
  it.each<[string, ItemCategory]>([
    ['another category', 'snacks'],
    ['the same category', 'pantry'],
  ])('keeps %s that someone else assigned after a lowered clock', async (_, theirs) => {
    const { changeCategory, categoryOf, toasts } = setup()
    await changeCategory(GROUP, 'Eier', 'pantry')
    await confirm(lowered(10 * MINUTE))
    arrives(theirs, formatHLC(Date.now() - 9 * MINUTE, 0, 'ben'))

    await undo(toasts)

    expect(requests()).toEqual([])
    expect(categoryOf('Eier')).toEqual({ category: theirs, source: 'hand' })
  })

  it('keeps a later choice of the same tab when the server lowers the clocks', async () => {
    const { changeCategory, categoryOf, toasts } = setup()
    await changeCategory(GROUP, 'Eier', 'pantry')
    await confirm(lowered(10 * MINUTE))
    await changeCategory(GROUP, 'Eier', 'snacks')
    await confirm(lowered(9 * MINUTE))
    await changeCategory(GROUP, 'Eier', 'pantry')
    await confirm(lowered(8 * MINUTE))

    // The first toast says "pantry" too, but that was another choice.
    await undo(toasts, 0)
    await undo(toasts, 0)
    expect(requests()).toEqual([])
    expect(categoryOf('Eier').category).toBe('pantry')

    await undo(toasts, 0)
    expect(categoryOf('Eier').category).toBe('snacks')
  })

  it('keeps the earlier choice of the tab when the server refused the later one', async () => {
    const { changeCategory, categoryOf, toasts } = setup()
    await changeCategory(GROUP, 'Eier', 'pantry')
    await confirm(lowered(10 * MINUTE))
    await changeCategory(GROUP, 'Eier', 'snacks')
    ctx.outbox.reject(new ApiError('NOT_FOUND', 404))
    await flushPromises()

    await undo(toasts, 1)

    expect(requests()).toEqual([])
    expect(categoryOf('Eier').category).toBe('pantry')
  })

  it('keeps what someone else assigned while the own change still waits', async () => {
    const { changeCategory, toasts } = setup()
    await changeCategory(GROUP, 'Eier', 'pantry')
    arrives('snacks', formatHLC(Date.now() + 1000, 0, 'ben'))

    await undo(toasts)

    // Only the change itself, which the server will refuse as the older one.
    expect(chosen()).toEqual([['Eier', 'pantry']])
  })

  it('goes back to an assignment the device only learned of after the choice', async () => {
    const { changeCategory, categoryOf, toasts } = setup()
    await changeCategory(GROUP, 'Eier', 'pantry')
    arrives('snacks', formatHLC(Date.now() - MINUTE, 0, 'ben'))

    await undo(toasts)

    expect(categoryOf('Eier')).toEqual({ category: 'snacks', source: 'hand' })
  })

  it('goes back to an earlier own choice, not to what it replaced', async () => {
    const { changeCategory, categoryOf, toasts } = setup()
    await changeCategory(GROUP, 'Eier', 'snacks')
    await changeCategory(GROUP, 'Eier', 'pantry')
    arrives('drinks', formatHLC(Date.now() - MINUTE, 0, 'ben'))

    await undo(toasts, 1)

    expect(categoryOf('Eier').category).toBe('snacks')
  })

  it('does not go back to its own change that arrived before the answer', async () => {
    const { changeCategory, categoryOf, toasts } = setup()
    await changeCategory(GROUP, 'Eier', 'pantry')
    arrives('pantry', lowered(10 * MINUTE))

    await undo(toasts)

    expect(chosen()).toEqual([
      ['Eier', 'pantry'],
      ['Eier', null],
    ])
    expect(categoryOf('Eier').category).toBe('chilled')
  })

  it('takes back only its own change when the same tab chose again', async () => {
    const { changeCategory, categoryOf, toasts } = setup()
    await changeCategory(GROUP, 'Eier', 'pantry')
    await changeCategory(GROUP, 'Eier', 'snacks')
    await changeCategory(GROUP, 'Eier', 'pantry')

    // The first and the second toast: their changes no longer count.
    await undo(toasts, 0)
    await undo(toasts, 0)
    expect(categoryOf('Eier').category).toBe('pantry')
    expect(requests()).toHaveLength(3)

    await undo(toasts, 0)
    expect(categoryOf('Eier').category).toBe('snacks')
  })

  it('does nothing when the server refused the change meanwhile', async () => {
    const { changeCategory, toasts } = setup()
    await changeCategory(GROUP, 'Eier', 'pantry')
    ctx.outbox.reject(new ApiError('NOT_FOUND', 404))
    await flushPromises()

    await undo(toasts)
    expect(requests()).toEqual([])
  })

  it('writes nothing when the category is assigned already', async () => {
    const { changeCategory, wouldChange, toasts } = setup()
    expect(wouldChange(GROUP, 'Eier', null)).toBe(false)
    expect(wouldChange(GROUP, 'Eier', 'chilled')).toBe(true)

    await changeCategory(GROUP, 'Eier', null)

    expect(requests()).toEqual([])
    expect(toasts.toasts).toEqual([])
  })

  it('stores a confirmation of the automatic category without a toast', async () => {
    const { changeCategory, categoryOf, toasts } = setup()

    await changeCategory(GROUP, 'Eier', 'chilled')

    expect(categoryOf('Eier')).toEqual({ category: 'chilled', source: 'hand' })
    expect(toasts.toasts).toEqual([])
  })

  it('puts the place back too, even if the category is no longer ours', async () => {
    const { changeCategory, toasts } = setup()
    const place = vi.fn().mockResolvedValue(undefined)
    await changeCategory(GROUP, 'Eier', 'pantry', { place })
    await confirm()
    arrives('snacks', formatHLC(Date.now() + 1000, 0, 'ben'))

    await undo(toasts)
    expect(place).toHaveBeenCalledOnce()
  })

  it('leaves everything when the toast runs out', async () => {
    const { changeCategory, toasts } = setup()
    const place = vi.fn().mockResolvedValue(undefined)
    await changeCategory(GROUP, 'Eier', 'pantry', { place })

    toasts.close(toasts.toasts[0]!.id)

    expect(place).not.toHaveBeenCalled()
    expect(requests()).toHaveLength(1)
  })

  it('assigns without a toast for a caller with its own message', async () => {
    const { assignCategory, categoryOf, toasts } = setup()

    const change = await assignCategory(GROUP, 'Eier', 'pantry')
    expect(change?.moved).toBe(true)
    expect(toasts.toasts).toEqual([])

    await change!.undo()
    expect(categoryOf('Eier').category).toBe('chilled')
  })
})
