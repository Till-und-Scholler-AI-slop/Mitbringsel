import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, type DOMWrapper } from '@vue/test-utils'

import { ApiError } from '@/services/api/client'
import { ITEM_NOTE_MAX_LENGTH } from '@/services/itemForm'
import { rememberTarget } from '@/services/recentTargets'
import { makeGroup, makeItem, makeList, makeRecipe } from '@/test/fixtures'
import { createTestRouter, deferred, openDialog, type DialogWrapper } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { AddItemsBatchRequest, Item, List, Recipe, RecipeIngredient } from '@/types/api'

import AddToListSheet from '../AddToListSheet.vue'

let fake: FakeStoresContext

const home = makeGroup({ id: 'g1', name: 'WG Kaiserstraße' })
const market = makeList({ id: 'l1', groupId: 'g1', name: 'Supermarkt' })
const drugstore = makeList({ id: 'l2', groupId: 'g1', name: 'Drogerie' })

const ingredient = (name: string, overrides: Partial<RecipeIngredient> = {}): RecipeIngredient => ({
  name,
  quantity: null,
  unit: null,
  note: null,
  optional: false,
  section: null,
  step: null,
  ...overrides,
})
const grams = (name: string, quantity: number) => ingredient(name, { quantity, unit: 'g' })
const lasagne = (...ingredients: RecipeIngredient[]): Recipe =>
  makeRecipe({ id: 'r1', title: 'Lasagne', servings: 4, ingredients })

const flourItem = (overrides: Partial<Item> = {}) =>
  makeItem({ id: 'i1', listId: 'l1', name: 'Mehl', quantity: 500, unit: 'g', ...overrides })

/** The server: one household with these lists, and these items on them. */
function serve(items: Item[] = [], lists: List[] = [market, drugstore]) {
  fake.services.groups.list.mockResolvedValue([home])
  fake.services.lists.list.mockResolvedValue(lists)
  fake.services.items.list.mockImplementation((listId) =>
    Promise.resolve(items.filter((item) => item.listId === listId)),
  )
}

function serverIsGone() {
  fake.services.groups.list.mockRejectedValue(new ApiError('NETWORK'))
  fake.services.lists.list.mockRejectedValue(new ApiError('NETWORK'))
  fake.services.items.list.mockRejectedValue(new ApiError('NETWORK'))
}

function goOffline() {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
}

async function openSheet(
  recipe: Recipe = lasagne(grams('Mehl', 200)),
  { servings = recipe.servings, locale = 'de' as 'de' | 'en', router = createTestRouter() } = {},
) {
  const onAdded = vi.fn()
  const wrapper = await openDialog(AddToListSheet, {
    locale,
    router,
    props: { recipe, servings, onAdded },
  })
  await flushPromises()
  return { wrapper, onAdded, router }
}

const clean = (text: string) => text.replace(/\s+/g, ' ').trim()
const submitButton = (wrapper: DialogWrapper) => wrapper.get('.submit')
const isLocked = (wrapper: DialogWrapper) =>
  submitButton(wrapper).attributes('aria-disabled') === 'true'
const row = (wrapper: DialogWrapper, name: string): DOMWrapper<Element> =>
  wrapper.findAll('.need').find((need) => need.get('.name').text() === name)!
const box = (need: DOMWrapper<Element>) => need.get<HTMLInputElement>('input[type="checkbox"]')
/** What one sees below the name. */
const hints = (need: DOMWrapper<Element>) =>
  need.findAll('.hints > :not(.sr-only)').map((hint) => clean(hint.text()))
const field = (need: DOMWrapper<Element>) => need.get<HTMLInputElement>('.editor input')

async function editAmount(wrapper: DialogWrapper, name: string) {
  await row(wrapper, name).get('.amount').trigger('click')
}

/** Single key strokes at the end of the field, as someone types them. */
async function typeKeys(input: ReturnType<typeof field>, ...keys: string[]) {
  for (const key of keys) {
    const { value } = input.element
    await input.setValue(key === 'Backspace' ? value.slice(0, -1) : value + key)
  }
}
/** Empties a field with three digits. */
const CLEAR = ['Backspace', 'Backspace', 'Backspace']

function deleteMarket() {
  fake.events.emit({
    type: 'listDeleted',
    payload: { groupId: 'g1', listId: 'l1', actorId: 'u-ben' },
  })
}

function batches(): AddItemsBatchRequest[] {
  return fake.outbox
    .changes()
    .flatMap((change) => (change.kind === 'addBatch' ? [change.batch] : []))
}

beforeEach(() => {
  localStorage.clear()
  fake = createFakeStores()
  serve()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('AddToListSheet: double taps', () => {
  it('adds once and says so once, however often the button is tapped', async () => {
    const { wrapper, onAdded } = await openSheet()
    const button = submitButton(wrapper)
    void button.trigger('click')
    void button.trigger('click')
    await flushPromises()
    void button.trigger('click')
    await flushPromises()
    expect(batches()).toHaveLength(1)
    expect(onAdded).toHaveBeenCalledOnce()
    expect(wrapper.props('open')).toBe(false)
  })

  it('does not open again within half a second', async () => {
    let now = 10_000
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const { wrapper } = await openSheet()
    await submitButton(wrapper).trigger('click')
    await flushPromises()

    now += 499
    await wrapper.setProps({ open: true })
    expect(wrapper.props('open')).toBe(false)
    expect(wrapper.get('dialog').attributes('open')).toBeUndefined()

    now += 1
    await wrapper.setProps({ open: true })
    expect(wrapper.props('open')).toBe(true)
    expect(wrapper.get('dialog').attributes('open')).toBeDefined()
  })
})

describe('AddToListSheet: started offline right on a recipe', () => {
  // Nobody has loaded the household, its lists or the items yet.
  it('reads the household, its lists and the items from the device', async () => {
    goOffline()
    serverIsGone()
    fake.storage.readGroups.mockResolvedValue([home])
    fake.storage.readLists.mockResolvedValue([market])
    fake.storage.readItems.mockResolvedValue([flourItem()])
    const { wrapper } = await openSheet()

    expect(wrapper.get('.target .name').text()).toContain('Supermarkt')
    expect(wrapper.get('.offline-notice').text()).toContain('Du bist offline.')
    expect(hints(row(wrapper, 'Mehl'))).toContain('+200 g → 700 g')
    await submitButton(wrapper).trigger('click')
    expect(batches()).toMatchObject([{ updates: [{ itemId: 'i1', quantity: 700 }] }])
  })

  it('adds nothing to a list this device knows nothing about', async () => {
    goOffline()
    serverIsGone()
    fake.storage.readGroups.mockResolvedValue([home])
    fake.storage.readLists.mockResolvedValue([market, drugstore])
    const { wrapper } = await openSheet()

    expect(submitButton(wrapper).text()).toBe('Liste nicht geladen')
    expect(isLocked(wrapper)).toBe(true)
    expect(wrapper.get('.unknown').text()).toContain('Diese Liste konnte nicht geladen werden.')
    // It would promise that the ingredients are on the list right away.
    expect(wrapper.find('.offline-notice--solid').exists()).toBe(false)
    // Not "neu": nobody knows.
    expect(hints(row(wrapper, 'Mehl'))).toEqual([])
    expect(row(wrapper, 'Mehl').find('.new').exists()).toBe(false)
    await submitButton(wrapper).trigger('click')
    expect(batches()).toEqual([])

    // Another list can still be chosen, or this one tried again. The button
    // for that goes away as it is pressed: the focus moves to the list.
    expect(wrapper.find('.target').exists()).toBe(true)
    serve([flourItem()])
    const retry = wrapper.get<HTMLElement>('.retry')
    retry.element.focus()
    await retry.trigger('click')
    expect(document.activeElement).toBe(wrapper.get('.target').element)
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('.target').element)
    expect(submitButton(wrapper).text()).toBe('1 Zutat hinzufügen')
    expect(wrapper.find('.unknown').exists()).toBe(false)
  })
})

describe('AddToListSheet: rows', () => {
  it('says what each ingredient does to the list, and adds just that', async () => {
    serve([
      flourItem(),
      makeItem({ id: 'i2', name: 'Eier', quantity: 6, unit: 'piece' }),
      makeItem({ id: 'i3', name: 'Kartoffeln' }),
      makeItem({ id: 'i4', name: 'Olivenöl' }),
      makeItem({ id: 'i5', name: 'Milch', quantity: 1, unit: 'l', note: 'Bio' }),
    ])
    const { wrapper, onAdded } = await openSheet(
      lasagne(
        ingredient('Salz und Pfeffer'),
        grams('Mehl', 200),
        grams('Butter', 100),
        ingredient('Eier', { quantity: 4 }),
        grams('Kartoffeln', 300),
        ingredient('Olivenöl', { quantity: 2, unit: 'tbsp' }),
        ingredient('Milch', { quantity: 100, unit: 'ml' }),
        ingredient('Thymian', { quantity: 1, unit: 'bunch', optional: true }),
      ),
    )
    const seen = wrapper.findAll('.need').map((need) => ({
      name: need
        .findAll('.words > *')
        .map((word) => word.text())
        .join(' '),
      amount: need.find('.pill, .rest').exists() ? need.get('.pill, .rest').text() : null,
      chosen: box(need).element.checked,
      hints: hints(need),
    }))
    expect(seen).toEqual([
      { name: 'Salz und Pfeffer', amount: null, chosen: false, hints: ['meist im Vorrat'] },
      {
        name: 'Mehl',
        amount: '200 g',
        chosen: true,
        hints: ['+200 g → 700 g', 'Notiz: 200 g für Lasagne'],
      },
      { name: 'Butter neu', amount: '100 g', chosen: true, hints: [] },
      // The total as the item shows it, with its unit.
      {
        name: 'Eier',
        amount: '4',
        chosen: true,
        hints: ['+4 → 10 Stück', 'Notiz: 4 für Lasagne'],
      },
      {
        name: 'Kartoffeln',
        amount: '300 g',
        chosen: true,
        hints: ['zusätzlich zu „Kartoffeln“'],
      },
      { name: 'Olivenöl', amount: '2 EL', chosen: false, hints: ['steht schon drauf'] },
      {
        name: 'Milch',
        amount: '100 ml',
        chosen: true,
        hints: ['+100 ml → 1,1 l', 'Notiz: Bio · 100 ml für Lasagne'],
      },
      { name: 'Thymian', amount: '1 Bund', chosen: false, hints: ['optional'] },
    ])
    expect(clean(wrapper.get('.all').text())).toBe('Alle 5 von 8')
    expect(clean(wrapper.get('.total').text())).toBe('Summe 5 Zutaten')
    expect(submitButton(wrapper).text()).toBe('5 Zutaten hinzufügen')

    await submitButton(wrapper).trigger('click')
    await flushPromises()
    const [batch] = batches()
    expect(batch!.creates.map(({ name, quantity }) => [name, quantity])).toEqual([
      ['Butter', 100],
      ['Kartoffeln', 300],
    ])
    expect(
      batch!.updates.map(({ itemId, quantity, note }) => [itemId, quantity, note?.to]),
    ).toEqual([
      ['i1', 700, '200 g für Lasagne'],
      ['i2', 10, '4 für Lasagne'],
      ['i5', 1.1, 'Bio · 100 ml für Lasagne'],
    ])
    expect(onAdded).toHaveBeenCalledExactlyOnceWith({
      target: expect.objectContaining({ list: market, group: home }),
      count: 5,
      raised: 3,
      servings: 4,
    })
  })

  it('says an eighth as the note on the list will, not as the recipe view (#668)', async () => {
    serve([makeItem({ id: 'i1', name: 'Milch', quantity: 1, unit: 'l' })])
    const { wrapper } = await openSheet(
      lasagne(
        ingredient('Milch', { quantity: 0.125, unit: 'l' }),
        ingredient('Milch', { quantity: 0.125, unit: 'tsp' }),
      ),
    )
    const milk = row(wrapper, 'Milch')
    expect(milk.get('.pill').text()).toBe('0,125 l')
    expect(hints(milk)).toEqual(['+0,125 l → 1,125 l', 'Notiz: 0,125 l + 0,125 TL für Lasagne'])
  })

  it('follows the list while it is open', async () => {
    const { wrapper } = await openSheet()
    expect(row(wrapper, 'Mehl').find('.new').exists()).toBe(true)
    fake.events.emit({
      type: 'itemChanged',
      payload: { groupId: 'g1', actorId: 'u-ben', item: flourItem() },
    })
    await nextTick()
    expect(hints(row(wrapper, 'Mehl'))).toContain('+200 g → 700 g')
  })

  it('names the box after the ingredient and describes it with the hints', async () => {
    serve([flourItem()])
    const { wrapper } = await openSheet(lasagne(grams('Mehl', 200), grams('Butter', 100)))
    const describedBy = (name: string) => {
      const need = row(wrapper, name)
      return clean(need.get(`[id="${box(need).attributes('aria-describedby')}"]`).text())
    }
    // Without the arrow, which is hidden from screen readers.
    expect(describedBy('Mehl')).toContain('200 g dazu, dann 700 g')
    expect(row(wrapper, 'Mehl').get('.raise').attributes('aria-hidden')).toBe('true')
    expect(describedBy('Butter')).toBe('neu')
    expect(row(wrapper, 'Butter').get('.new').attributes('aria-hidden')).toBe('true')
    expect(row(wrapper, 'Mehl').get('.name').attributes('lang')).toBe('de')
  })

  it('puts a covered ingredient next to the item when it is chosen anyway', async () => {
    serve([makeItem({ name: 'Salz' })])
    const { wrapper } = await openSheet(lasagne(ingredient('Salz')))
    // On the list counts more than "usually at home".
    expect(hints(row(wrapper, 'Salz'))).toEqual(['steht schon drauf'])
    expect(submitButton(wrapper).text()).toBe('Keine Zutat ausgewählt')
    expect(isLocked(wrapper)).toBe(true)

    await box(row(wrapper, 'Salz')).setValue(true)
    expect(hints(row(wrapper, 'Salz'))).toEqual(['zusätzlich zu „Salz“'])
    await submitButton(wrapper).trigger('click')
    expect(batches()).toMatchObject([{ creates: [{ name: 'Salz' }], updates: [] }])
  })

  it('shows spoons next to an amount until the note says them', async () => {
    const recipe = lasagne(
      grams('Butter', 150),
      ingredient('Butter', { quantity: 1, unit: 'tbsp' }),
    )
    const { wrapper } = await openSheet(recipe)
    expect(hints(row(wrapper, 'Butter'))).toEqual(['dazu 1 EL'])
    fake.events.emit({
      type: 'itemChanged',
      payload: {
        groupId: 'g1',
        actorId: 'u-ben',
        item: makeItem({ name: 'Butter', quantity: 250, unit: 'g' }),
      },
    })
    await nextTick()
    expect(hints(row(wrapper, 'Butter'))).toEqual([
      '+150 g → 400 g',
      'Notiz: 150 g + 1 EL für Lasagne',
    ])
  })

  it.each([
    ['names the recipe', { note: '150 g + 1 EL für Lasagne' }, '300 g + 2 EL für Lasagne'],
    ['is of this recipe', { note: '+ 1 EL', recipeId: 'r1' }, '+ 2 EL'],
  ])('adds up the second time, as sent: the note %s', async (_which, item, note) => {
    serve([makeItem({ id: 'i1', name: 'Butter', quantity: 150, unit: 'g', ...item })])
    const { wrapper } = await openSheet(
      lasagne(grams('Butter', 150), ingredient('Butter', { quantity: 1, unit: 'tbsp' })),
    )
    expect(hints(row(wrapper, 'Butter'))).toEqual(['+150 g → 300 g', `Notiz: ${note}`])
    await submitButton(wrapper).trigger('click')
    expect(batches()[0]!.updates).toMatchObject([
      { quantity: 300, note: { from: item.note, to: note } },
    ])
  })

  it('does not promise spoons that are not sent: the note has no room for more', async () => {
    const note = 'x'.repeat(ITEM_NOTE_MAX_LENGTH)
    serve([makeItem({ id: 'i1', name: 'Butter', quantity: 150, unit: 'g', note })])
    const { wrapper } = await openSheet(
      lasagne(grams('Butter', 150), ingredient('Butter', { quantity: 1, unit: 'tbsp' })),
    )
    expect(hints(row(wrapper, 'Butter'))).toEqual(['+150 g → 300 g'])
    await submitButton(wrapper).trigger('click')
    const [update] = batches()[0]!.updates
    expect(update).toMatchObject({ quantity: 300 })
    expect(update!.note ?? null).toBeNull()
  })

  it('locks an amount that is too large until it is lowered', async () => {
    const { wrapper } = await openSheet(
      lasagne(ingredient('Reis', { quantity: 150_000, unit: 'kg' })),
    )
    const rice = row(wrapper, 'Reis')
    expect(hints(rice)).toEqual(['Zu viel für einen Artikel. Ändere die Menge.'])
    expect(box(rice).element.disabled).toBe(true)
    expect(isLocked(wrapper)).toBe(true)

    await editAmount(wrapper, 'Reis')
    await field(rice).setValue('2')
    expect(box(rice).element.disabled).toBe(false)
    expect(box(rice).element.checked).toBe(true)
    expect(submitButton(wrapper).text()).toBe('1 Zutat hinzufügen')
  })

  it('selects all and none', async () => {
    const { wrapper } = await openSheet(lasagne(grams('Mehl', 200), ingredient('Salz')))
    const all = wrapper.get<HTMLInputElement>('.all input')
    expect(all.element.indeterminate).toBe(true)
    await all.trigger('click')
    expect(all.element.checked).toBe(false)
    expect(submitButton(wrapper).text()).toBe('Keine Zutat ausgewählt')
    await submitButton(wrapper).trigger('click')
    expect(batches()).toEqual([])
    await all.trigger('click')
    expect(all.element.checked).toBe(true)
    expect(submitButton(wrapper).text()).toBe('2 Zutaten hinzufügen')
  })

  it('speaks English', async () => {
    serve([flourItem()])
    const { wrapper } = await openSheet(undefined, { locale: 'en' })
    expect(wrapper.get('h2').text()).toBe('Add to list')
    expect(submitButton(wrapper).text()).toBe('Add 1 ingredient')
    expect(hints(row(wrapper, 'Mehl'))[0]).toBe('+200 g → 700 g')
  })
})

describe('AddToListSheet: amounts', () => {
  it('steps, shows the change and goes back to the recipe', async () => {
    const { wrapper } = await openSheet(lasagne(grams('Butter', 100)))
    const butter = row(wrapper, 'Butter')
    const amount = butter.get('.amount')
    expect(amount.attributes('aria-label')).toBe('Menge ändern: Butter, 100 g')
    expect(amount.attributes('aria-expanded')).toBe('false')
    await amount.trigger('click')
    expect(amount.attributes('aria-expanded')).toBe('true')
    expect(butter.get('.editor').text()).toContain('Im Rezept: 100 g')
    expect(butter.get('.editor').text()).not.toContain('Zurücksetzen')
    // No keyboard: − and + are often enough.
    expect(document.activeElement).not.toBe(field(butter).element)

    await butter.get('[aria-label="Mehr"]').trigger('click')
    expect(field(butter).element.value).toBe('150')
    expect(amount.text()).toBe('150 g')
    expect(butter.find('.pill--changed').exists()).toBe(true)
    expect(hints(butter)).toEqual(['angepasst, im Rezept 100 g'])
    expect(butter.get('.editor [role="status"]').text()).toBe('150 g')
    expect(butter.get('.editor .recipe').text()).toBe('Im Rezept: 100 g')

    const reset = butter.findAll('.action').find((button) => button.text() === 'Zurücksetzen')!
    ;(reset.element as HTMLElement).focus()
    await reset.trigger('click')
    expect(amount.text()).toBe('100 g')
    expect(hints(butter)).toEqual([])
    expect(document.activeElement?.textContent?.trim()).toBe('Fertig')
  })

  it('takes what is typed at once, and the amount from before without a valid one', async () => {
    const { wrapper } = await openSheet(lasagne(grams('Butter', 100)))
    const butter = row(wrapper, 'Butter')
    await editAmount(wrapper, 'Butter')
    const input = field(butter)
    await typeKeys(input, ...CLEAR, '6', '2', ',', '5')
    expect(butter.get('.pill').text()).toBe('62½ g')
    await input.trigger('blur')
    expect(input.element.value).toBe('62,5')

    // From here on 62.5 g is the amount from before.
    for (const text of ['', '0', 'abc', '200000']) {
      await typeKeys(input, ...Array(input.element.value.length).fill('Backspace'), ...text)
      expect(butter.get('.pill').text()).toBe('62½ g')
      expect(input.element.value).toBe(text)
    }
    expect(input.attributes('aria-invalid')).toBe('true')
    await input.trigger('blur')
    expect(input.element.value).toBe('62,5')
    expect(input.attributes('aria-invalid')).toBeUndefined()

    await submitButton(wrapper).trigger('click')
    expect(batches()).toMatchObject([{ creates: [{ quantity: 62.5, unit: 'g' }] }])
  })

  // On the way to the empty field stand 10 and 1, and both count at once.
  it.each<[string, (wrapper: DialogWrapper) => Promise<unknown>, number]>([
    ['the button', () => Promise.resolve(), 100],
    ['leaving the field', (w) => field(row(w, 'Butter')).trigger('blur'), 100],
    ['"Fertig"', (w) => w.get('.action--done').trigger('click'), 100],
    ['Enter', (w) => field(row(w, 'Butter')).trigger('keydown', { key: 'Enter' }), 100],
    ['Escape', (w) => w.get('dialog').trigger('cancel'), 100],
    ['−', (w) => w.get('[aria-label="Weniger"]').trigger('click'), 50],
    ['+', (w) => w.get('[aria-label="Mehr"]').trigger('click'), 150],
  ])('sends no amount from on the way after clearing and %s', async (_what, then, quantity) => {
    const { wrapper } = await openSheet(lasagne(grams('Butter', 100)))
    await editAmount(wrapper, 'Butter')
    await typeKeys(field(row(wrapper, 'Butter')), ...CLEAR)
    expect(row(wrapper, 'Butter').get('.pill').text()).toBe('100 g')
    expect(row(wrapper, 'Butter').find('.pill--changed').exists()).toBe(false)
    await then(wrapper)
    expect(row(wrapper, 'Butter').get('.pill').text()).toBe(`${quantity} g`)
    await submitButton(wrapper).trigger('click')
    expect(batches()).toMatchObject([{ creates: [{ quantity, unit: 'g' }] }])
  })

  it('leaves a deselected row deselected when nothing valid is typed', async () => {
    const { wrapper } = await openSheet(
      lasagne(grams('Mehl', 200), { ...grams('Speck', 100), optional: true }),
    )
    const bacon = row(wrapper, 'Speck')
    await editAmount(wrapper, 'Speck')
    await typeKeys(field(bacon), 'Backspace')
    expect(box(bacon).element.checked).toBe(true)
    await typeKeys(field(bacon), 'Backspace', 'Backspace')
    expect(box(bacon).element.checked).toBe(false)
    await wrapper.get('.action--done').trigger('click')
    await submitButton(wrapper).trigger('click')
    expect(batches()).toMatchObject([{ creates: [{ name: 'Mehl' }] }])
  })

  it('shows the amount after − and + also when something else was typed', async () => {
    const { wrapper } = await openSheet(lasagne(grams('Butter', 100)))
    await editAmount(wrapper, 'Butter')
    const input = field(row(wrapper, 'Butter'))
    await typeKeys(input, ...CLEAR, '7', '0')
    await wrapper.get('[aria-label="Mehr"]').trigger('click')
    expect(input.element.value).toBe('80')
    await typeKeys(input, 'x')
    await wrapper.get('[aria-label="Weniger"]').trigger('click')
    expect(input.element.value).toBe('70')
  })

  it('selects a deselected row with its amount', async () => {
    const { wrapper } = await openSheet(lasagne({ ...grams('Speck', 100), optional: true }))
    expect(box(row(wrapper, 'Speck')).element.checked).toBe(false)
    await editAmount(wrapper, 'Speck')
    await row(wrapper, 'Speck').get('[aria-label="Weniger"]').trigger('click')
    expect(box(row(wrapper, 'Speck')).element.checked).toBe(true)
  })

  it('gives no button to an amount no item can say', async () => {
    const { wrapper } = await openSheet(
      lasagne(ingredient('Tomaten', { quantity: 2, unit: 'can' })),
    )
    expect(row(wrapper, 'Tomaten').get('.rest').text()).toBe('2 Dosen')
    expect(row(wrapper, 'Tomaten').find('.amount').exists()).toBe(false)
  })

  it.each([
    [
      'Enter',
      (wrapper: DialogWrapper) =>
        field(row(wrapper, 'Butter')).trigger('keydown', { key: 'Enter' }),
    ],
    ['"Fertig"', (wrapper: DialogWrapper) => wrapper.get('.action--done').trigger('click')],
    ['Escape', (wrapper: DialogWrapper) => wrapper.get('dialog').trigger('cancel')],
  ])('closes only the editor with %s, the focus back on the amount', async (_key, press) => {
    const { wrapper } = await openSheet(lasagne(grams('Butter', 100)))
    await editAmount(wrapper, 'Butter')
    field(row(wrapper, 'Butter')).element.focus()
    await press(wrapper)
    await nextTick()
    expect(wrapper.find('.editor').exists()).toBe(false)
    expect(wrapper.props('open')).toBe(true)
    expect(document.activeElement).toBe(row(wrapper, 'Butter').get('.amount').element)
  })

  it('lets Escape close the sheet once no amount is open', async () => {
    const { wrapper } = await openSheet(lasagne(grams('Butter', 100)))
    const cancel = () => {
      const event = new Event('cancel', { cancelable: true })
      wrapper.get('dialog').element.dispatchEvent(event)
      return event.defaultPrevented
    }
    await editAmount(wrapper, 'Butter')
    expect(cancel()).toBe(true)
    await nextTick()
    expect(cancel()).toBe(false)
  })

  it('keeps a changed amount for other servings, and recalculates it', async () => {
    const { wrapper, onAdded } = await openSheet(lasagne(grams('Mehl', 200), grams('Butter', 100)))
    await editAmount(wrapper, 'Butter')
    await field(row(wrapper, 'Butter')).setValue('250')
    expect(wrapper.find('.stale').exists()).toBe(false)

    await wrapper.get('[aria-label="Eine Portion mehr"]').trigger('click')
    await wrapper.get('[aria-label="Eine Portion mehr"]').trigger('click')
    expect(wrapper.get('.servings').text()).toBe('für 6 statt 4 Portionen')
    expect(row(wrapper, 'Mehl').get('.pill').text()).toBe('300 g')
    expect(row(wrapper, 'Butter').get('.pill').text()).toBe('250 g')
    expect(hints(row(wrapper, 'Butter'))).toEqual(['angepasst, im Rezept 150 g'])
    expect(wrapper.get('.stale-text').text()).toBe('1 angepasste Menge bleibt, wie sie ist.')

    await wrapper.get('.recalculate').trigger('click')
    await nextTick()
    expect(row(wrapper, 'Butter').get('.pill').text()).toBe('150 g')
    expect(wrapper.find('.stale').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('.all input').element)

    await submitButton(wrapper).trigger('click')
    await flushPromises()
    expect(onAdded).toHaveBeenCalledWith(expect.objectContaining({ servings: 6 }))
  })
})

describe('AddToListSheet: the list', () => {
  it('waits for the household, then for what is on the list', async () => {
    const lists = deferred<List[]>()
    const items = deferred<Item[]>()
    fake.services.lists.list.mockReturnValue(lists.promise)
    fake.services.items.list.mockReturnValue(items.promise)
    const { wrapper } = await openSheet()
    expect(wrapper.get('.footer').text()).toContain('Listen werden geladen …')
    expect(wrapper.find('.target').exists()).toBe(false)
    expect(row(wrapper, 'Mehl').get('.pill').text()).toBe('200 g')
    expect(submitButton(wrapper).text()).toBe('Liste wird geladen …')

    lists.resolve([market])
    await flushPromises()
    expect(wrapper.get('.target .name').text()).toContain('Supermarkt')
    expect(submitButton(wrapper).text()).toBe('Liste wird geladen …')
    expect(isLocked(wrapper)).toBe(true)

    items.resolve([])
    await flushPromises()
    expect(submitButton(wrapper).text()).toBe('1 Zutat hinzufügen')
    expect(isLocked(wrapper)).toBe(false)
  })

  it('starts with the list the last recipe went to', async () => {
    rememberTarget('l2')
    const { wrapper } = await openSheet()
    expect(wrapper.get('.target .name').text()).toContain('Drogerie')
  })

  it('takes another list and keeps what was chosen', async () => {
    serve([flourItem({ listId: 'l2' })])
    const { wrapper } = await openSheet(lasagne(grams('Mehl', 200), grams('Butter', 100)))
    await box(row(wrapper, 'Butter')).setValue(false)
    await editAmount(wrapper, 'Mehl')
    await field(row(wrapper, 'Mehl')).setValue('300')

    await wrapper.get('.target').trigger('click')
    const picker = wrapper.findAll('dialog')[1]!
    expect(picker.attributes('open')).toBeDefined()
    await picker
      .findAll('.row')
      .find((entry) => entry.text().includes('Drogerie'))!
      .trigger('click')
    await flushPromises()

    expect(wrapper.props('open')).toBe(true)
    expect(picker.attributes('open')).toBeUndefined()
    expect(wrapper.get('.target .name').text()).toContain('Drogerie')
    expect(box(row(wrapper, 'Butter')).element.checked).toBe(false)
    expect(hints(row(wrapper, 'Mehl'))[0]).toBe('+300 g → 800 g')
    await submitButton(wrapper).trigger('click')
    expect(fake.outbox.changes()).toMatchObject([{ kind: 'addBatch', listId: 'l2' }])
  })

  it('chooses no other list when the chosen one is deleted', async () => {
    const { wrapper } = await openSheet()
    // A live region has to be there before its text, and outside the button:
    // inside it Chrome leaves the text out of the button's name.
    const region = wrapper.get('.gone[role="status"]')
    expect(region.text()).toBe('')
    deleteMarket()
    await flushPromises()
    const gone = '„Supermarkt“ ist nicht mehr da. Wähle eine andere Liste.'
    expect(wrapper.get('.target').text()).toContain(gone)
    expect(wrapper.find('.target [role="status"]').exists()).toBe(false)
    expect(wrapper.get('.gone[role="status"]').element).toBe(region.element)
    expect(region.text()).toBe(gone)
    expect(submitButton(wrapper).text()).toBe('Keine Liste gewählt')
    await submitButton(wrapper).trigger('click')
    expect(batches()).toEqual([])
  })

  it('chooses none either when there was no list for a while', async () => {
    serve([], [market])
    const { wrapper } = await openSheet()
    box(row(wrapper, 'Mehl')).element.focus()
    deleteMarket()
    await flushPromises()
    expect(wrapper.text()).toContain('Noch keine Liste')
    // The slip is gone and the focus still in the sheet.
    expect(document.activeElement).toBe(wrapper.get('.notice').element)

    fake.events.emit({
      type: 'listChanged',
      payload: { actorId: 'u-ben', list: { ...drugstore, serverSeq: 9 } },
    })
    await flushPromises()
    expect(wrapper.get('.target').text()).toContain('„Supermarkt“ ist nicht mehr da.')
    expect(submitButton(wrapper).text()).toBe('Keine Liste gewählt')
    await submitButton(wrapper).trigger('click')
    expect(batches()).toEqual([])
  })

  it('says the same of a list that was archived', async () => {
    const { wrapper } = await openSheet()
    fake.events.emit({
      type: 'listChanged',
      payload: {
        actorId: 'u-ben',
        list: { ...market, archivedAt: '2026-12-01T10:00:00Z', serverSeq: 9 },
      },
    })
    await flushPromises()
    expect(submitButton(wrapper).text()).toBe('Keine Liste gewählt')
    expect(row(wrapper, 'Mehl').find('.new').exists()).toBe(false)
  })

  it.each([
    ['no household', () => fake.services.groups.list.mockResolvedValue([]), 'Zur Startseite', '/'],
    [
      'a household without a list',
      () => fake.services.lists.list.mockResolvedValue([]),
      'Zu „WG Kaiserstraße“',
      '/groups/g1',
    ],
  ])('leads on with %s', async (_what, prepare, link, path) => {
    prepare()
    const { wrapper, router } = await openSheet()
    expect(wrapper.text()).toContain('Noch keine Liste')
    expect(wrapper.find('.submit').exists()).toBe(false)
    await wrapper
      .findAll('button')
      .find((button) => button.text() === link)!
      .trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe(path)
  })

  it('says offline that a list can only be created online, with the way to the household', async () => {
    goOffline()
    serverIsGone()
    fake.storage.readGroups.mockResolvedValue([home])
    fake.storage.readLists.mockResolvedValue([])
    const { wrapper } = await openSheet()
    expect(wrapper.text()).toContain('Noch keine Liste')
    const hint = () => wrapper.find('.empty-state .offline-notice')
    expect(hint().text()).toBe('Listen lassen sich nur online anlegen oder ändern.')
    expect(wrapper.get('.empty-state button').text()).toBe('Zu „WG Kaiserstraße“')

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    window.dispatchEvent(new Event('online'))
    await nextTick()
    expect(hint().exists()).toBe(false)
  })

  it('does not say so without a household', async () => {
    goOffline()
    fake.services.groups.list.mockResolvedValue([])
    const { wrapper } = await openSheet()
    expect(wrapper.text()).toContain('Einkaufslisten gehören zu einem Haushalt.')
    expect(wrapper.find('.offline-notice').exists()).toBe(false)
  })

  it('tries again when the households cannot be loaded', async () => {
    serverIsGone()
    const { wrapper } = await openSheet()
    expect(wrapper.text()).toContain('Die Listen konnten nicht geladen werden.')
    const retry = () =>
      wrapper.findAll<HTMLElement>('button').find((b) => b.text() === 'Nochmal versuchen')!
    // The button goes away as it is pressed: the focus stays in the sheet,
    // also when it fails again.
    retry().element.focus()
    await retry().trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('.notice').element)

    serve()
    retry().element.focus()
    await retry().trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('.body').element)
    expect(submitButton(wrapper).text()).toBe('1 Zutat hinzufügen')
  })
})

describe('AddToListSheet: open and close', () => {
  it('stays as it is when the recipe changes meanwhile', async () => {
    const { wrapper } = await openSheet()
    const changed = { ...lasagne(grams('Zucker', 50)), title: 'Kuchen', servings: 2 }
    await wrapper.setProps({ recipe: changed, servings: 2 })
    expect(wrapper.get('.tag-title').text()).toBe('Lasagne')
    expect(wrapper.get('.servings').text()).toBe('für 4 Portionen')
    await submitButton(wrapper).trigger('click')
    expect(batches()).toMatchObject([{ creates: [{ name: 'Mehl', quantity: 200 }] }])
  })

  it('starts over with the servings of the page', async () => {
    let now = 10_000
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const { wrapper } = await openSheet(undefined, { servings: 8 })
    expect(row(wrapper, 'Mehl').get('.pill').text()).toBe('400 g')
    await editAmount(wrapper, 'Mehl')
    await field(row(wrapper, 'Mehl')).setValue('10')
    await box(row(wrapper, 'Mehl')).setValue(false)
    await wrapper.get('.close').trigger('click')
    expect(wrapper.props('open')).toBe(false)
    expect(batches()).toEqual([])

    now += 1000
    await wrapper.setProps({ open: true, servings: 2 })
    await flushPromises()
    expect(row(wrapper, 'Mehl').get('.pill').text()).toBe('100 g')
    expect(box(row(wrapper, 'Mehl')).element.checked).toBe(true)
    expect(wrapper.find('.editor').exists()).toBe(false)
  })

  it('stays open and says so when adding fails', async () => {
    const { wrapper, onAdded } = await openSheet()
    vi.spyOn(fake.stores.items, 'addBatch').mockRejectedValueOnce(new Error('quota'))
    await submitButton(wrapper).trigger('click')
    await flushPromises()
    expect(wrapper.props('open')).toBe(true)
    expect(wrapper.get('.body').attributes('inert')).toBeUndefined()
    expect(onAdded).not.toHaveBeenCalled()
    expect(wrapper.get('.footer [role="alert"]').text()).toBe(
      'Die Zutaten konnten nicht hinzugefügt werden.',
    )
    await submitButton(wrapper).trigger('click')
    await flushPromises()
    expect(onAdded).toHaveBeenCalledOnce()
  })

  it('cannot be closed or changed while it adds', async () => {
    const { wrapper, onAdded } = await openSheet()
    const stored = deferred<void>()
    vi.spyOn(fake.stores.items, 'addBatch').mockReturnValueOnce(stored.promise)
    await submitButton(wrapper).trigger('click')

    expect(wrapper.get('.close').attributes('disabled')).toBeDefined()
    const cancel = new Event('cancel', { cancelable: true })
    wrapper.get('dialog').element.dispatchEvent(cancel)
    expect(cancel.defaultPrevented).toBe(true)
    expect(wrapper.get('.body').attributes('inert')).toBeDefined()

    // jsdom knows no inert. Whatever changes meanwhile: 4 were sent.
    await wrapper.get('[aria-label="Eine Portion mehr"]').trigger('click')
    stored.resolve()
    await flushPromises()
    expect(onAdded).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ servings: 4 }))
    expect(wrapper.props('open')).toBe(false)
  })

  it('reads out nothing just because it opens, also a second time', async () => {
    let now = 10_000
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { wrapper } = await openSheet()
    await vi.advanceTimersByTimeAsync(2000)
    expect(wrapper.get('.announced').text()).toBe('')

    await box(row(wrapper, 'Mehl')).setValue(false)
    await wrapper.get('.close').trigger('click')
    now += 1000
    await wrapper.setProps({ open: true })
    await vi.advanceTimersByTimeAsync(2000)
    expect(wrapper.get('.announced').text()).toBe('')
  })

  it('reads out the new number a second after a tap, but not changes of others', async () => {
    const { wrapper } = await openSheet(lasagne(grams('Mehl', 200), grams('Butter', 100)))
    vi.useFakeTimers()
    const announced = () => wrapper.get('.announced').text()

    fake.events.emit({
      type: 'itemChanged',
      payload: { groupId: 'g1', actorId: 'u-ben', item: flourItem() },
    })
    await vi.advanceTimersByTimeAsync(2000)
    expect(announced()).toBe('')

    await box(row(wrapper, 'Butter')).setValue(false)
    await vi.advanceTimersByTimeAsync(999)
    expect(announced()).toBe('')
    await vi.advanceTimersByTimeAsync(1)
    expect(announced()).toBe('1 Zutat hinzufügen')
  })

  it('gives the room above the keyboard to the ingredient', async () => {
    const { wrapper } = await openSheet()
    await editAmount(wrapper, 'Mehl')
    document.documentElement.style.setProperty('--keyboard-inset', '300px')
    await flushPromises()
    expect(wrapper.find('.footer').exists()).toBe(false)
    document.documentElement.style.removeProperty('--keyboard-inset')
    await flushPromises()
    expect(wrapper.find('.footer').exists()).toBe(true)
  })

  // The focus goes back to the button that opened "Liste wählen".
  it.each([
    ['no amount', false],
    ['an amount', true],
  ])('keeps the footer above the keyboard of the search, with %s open', async (_what, amount) => {
    const { wrapper } = await openSheet()
    if (amount) await editAmount(wrapper, 'Mehl')
    const target = wrapper.get('.target')
    await target.trigger('click')
    document.documentElement.style.setProperty('--keyboard-inset', '300px')
    await flushPromises()
    expect(wrapper.get('.target').element).toBe(target.element)
    document.documentElement.style.removeProperty('--keyboard-inset')
  })
})
