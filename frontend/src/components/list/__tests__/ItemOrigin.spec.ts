import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import type { RecipeOrigin } from '@/services/recipeOrigin'
import { makeItem, makeRecipe } from '@/test/fixtures'
import { createTestRouter } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { Item } from '@/types/api'

import CompactItemRow from '../CompactItemRow.vue'
import ItemForm from '../ItemForm.vue'
import ItemRow from '../ItemRow.vue'

// "Aus Rezept" on an item (issue #527): in its row, in the row of the second
// list and in its form.

const JONAS = { name: 'Jonas', avatarUrl: null }
const LASAGNE: RecipeOrigin = { recipeId: 'r1', title: 'Lasagne' }
const UNKNOWN: RecipeOrigin = { recipeId: 'r2', title: null }
const PENDING: RecipeOrigin = { ...UNKNOWN, pending: true }

function mountRow(
  item: Partial<Item>,
  origin: RecipeOrigin | null,
  extra: Record<string, unknown> = {},
) {
  return mount(ItemRow, {
    props: { item: makeItem({ name: 'Hackfleisch', ...item }), person: JONAS, origin, ...extra },
    global: { plugins: [createAppI18n([extra.locale === 'en' ? 'en' : 'de'], null)] },
  })
}

/** What the second line shows, part by part, in the order of the DOM. */
function secondLine(wrapper: ReturnType<typeof mountRow>) {
  return wrapper
    .findAll('.sub .quantity--below, .sub .note, .sub .origin')
    .map((part) => part.text())
}

describe('ItemRow with a recipe', () => {
  it.each<[string, Partial<Item>, RecipeOrigin, string[]]>([
    ['with an amount', { quantity: 500, unit: 'g' }, LASAGNE, ['500 g', 'Lasagne']],
    ['alone', {}, LASAGNE, ['Lasagne']],
    ['unknown', { quantity: 800, unit: 'g' }, UNKNOWN, ['800 g', 'Ein Rezept']],
    [
      'after a short note',
      { quantity: 200, unit: 'g', note: '+ 1 EL' },
      LASAGNE,
      ['200 g', '+ 1 EL', 'Lasagne'],
    ],
    ['after a short note alone', { note: '2 Dosen' }, LASAGNE, ['2 Dosen', 'Lasagne']],
    [
      'before a longer note, as of a second recipe',
      { quantity: 5, unit: 'piece', note: '2 Stück für Quiche' },
      LASAGNE,
      ['5 Stück', 'Lasagne', '2 Stück für Quiche'],
    ],
  ])('names it in the second line: %s', (_, item, origin, expected) => {
    expect(secondLine(mountRow(item, origin))).toEqual(expected)
  })

  it('names it in the label of the button, before the person', () => {
    expect(
      mountRow({ quantity: 500, unit: 'g' }, LASAGNE).get('button').attributes('aria-label'),
    ).toBe('Hackfleisch, 500 g, aus Rezept Lasagne, von Jonas – abhaken')
    expect(mountRow({}, UNKNOWN).get('button').attributes('aria-label')).toBe(
      'Hackfleisch, aus einem Rezept, von Jonas – abhaken',
    )
    expect(mountRow({}, LASAGNE, { locale: 'en' }).get('button').attributes('aria-label')).toBe(
      'Hackfleisch, from recipe Lasagne, by Jonas – check off',
    )
    expect(mountRow({}, LASAGNE, { selectable: true }).get('.open').attributes('aria-label')).toBe(
      'Bearbeiten: Hackfleisch, aus Rezept Lasagne, von Jonas',
    )
  })

  it('keeps its place while the name may still come, but says nothing', () => {
    const wrapper = mountRow({ quantity: 500, unit: 'g' }, PENDING)

    // Unseen (visibility), so the row is as high as with a name.
    expect(wrapper.get('.sub .origin').classes()).toContain('origin--pending')
    expect(wrapper.get('button').attributes('aria-label')).toBe(
      'Hackfleisch, 500 g, von Jonas – abhaken',
    )
    expect(mountRow({}, UNKNOWN).find('.origin--pending').exists()).toBe(false)
  })

  it('has no link: the whole row checks the item off', () => {
    expect(mountRow({}, LASAGNE).find('a').exists()).toBe(false)
  })

  it('shows a long name in full on hover', () => {
    expect(mountRow({}, LASAGNE).get('.origin').attributes('title')).toBe('Lasagne')
  })

  it('says nothing on a done item', () => {
    const wrapper = mountRow({ checked: true, checkedBy: 'u1' }, LASAGNE)

    expect(wrapper.text()).not.toContain('Lasagne')
    expect(wrapper.get('button').attributes('aria-label')).not.toContain('Rezept')
  })
})

describe('CompactItemRow with a recipe', () => {
  const mountCompact = (item: Partial<Item>, origin: RecipeOrigin | null) =>
    mount(CompactItemRow, {
      props: { item: makeItem({ name: 'Backpapier', ...item }), origin },
      global: { plugins: [createAppI18n(['de'], null)] },
    })

  it('shows it after the note, with words for a screen reader', () => {
    const wrapper = mountCompact({ note: 'braun' }, LASAGNE)

    expect(wrapper.get('.note').text()).toBe('braun')
    expect(wrapper.get('.origin').text()).toBe('Lasagne')
    expect(wrapper.get('.origin').attributes('aria-hidden')).toBe('true')
    expect(wrapper.get('.sr-only').text()).toBe('aus Rezept Lasagne')
  })

  it('keeps its place while the name may still come, but says nothing', () => {
    const wrapper = mountCompact({}, PENDING)

    expect(wrapper.get('.origin').classes()).toContain('origin--pending')
    expect(wrapper.find('.sr-only').exists()).toBe(false)
  })

  it('has no second line without both', () => {
    expect(mountCompact({}, null).find('.line').exists()).toBe(false)
  })
})

describe('ItemForm with a recipe', () => {
  let ctx: FakeStoresContext

  beforeEach(() => {
    ctx = createFakeStores({ userId: 'u1' })
  })

  function mountForm(recipeId?: string) {
    return mount(ItemForm, {
      props: { listId: 'l1', listName: 'Supermarkt', item: makeItem({ recipeId }) },
      global: { plugins: [createAppI18n(['de'], null), createTestRouter()] },
    })
  }

  it('links to a recipe it can name, above the fields', () => {
    ctx.stores.recipes.recipes.r1 = makeRecipe({ id: 'r1', title: 'Lasagne' })
    const wrapper = mountForm('r1')

    const link = wrapper.get('a')
    expect(link.text()).toBe('Aus Rezept Lasagne')
    expect(link.attributes('href')).toBe('/recipes/r1')
    const field = wrapper.get('input').element
    expect(link.element.compareDocumentPosition(field)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('only says that there is one if it cannot name it, once that is known', async () => {
    ctx.services.recipes.collection.mockResolvedValue([])
    const wrapper = mountForm('r1')
    expect(wrapper.get('p.origin').classes()).toContain('origin--pending')

    await ctx.stores.recipes.sync()

    expect(wrapper.get('p.origin').classes()).not.toContain('origin--pending')
    expect(wrapper.get('p.origin').text()).toBe('Aus einem Rezept')
    expect(wrapper.find('a').exists()).toBe(false)
  })

  it('says nothing for an item without one, or whose own recipe was deleted', async () => {
    expect(mountForm().text()).not.toContain('Rezept')

    ctx.stores.recipes.recipes.r1 = makeRecipe({ id: 'r1', title: 'Lasagne' })
    ctx.services.recipes.remove.mockResolvedValue(undefined)
    const wrapper = mountForm('r1')
    await ctx.stores.recipes.remove('r1')

    expect(wrapper.text()).not.toContain('Rezept')
  })
})
