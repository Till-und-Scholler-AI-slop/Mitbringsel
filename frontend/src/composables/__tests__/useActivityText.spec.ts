import { defineComponent } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it } from 'vitest'

import { createAppI18n } from '@/i18n'
import { useAuthStore } from '@/stores/auth'
import { useListsStore } from '@/stores/lists'
import { makeActivityEntry, makeList, makeUser } from '@/test/fixtures'
import type { ActivityEntry, List } from '@/types/api'

import { useActivityText } from '../useActivityText'

function entry(overrides: Partial<ActivityEntry> = {}): ActivityEntry {
  return makeActivityEntry({
    id: 'a1',
    actorName: 'Ben',
    itemName: 'Milch',
    createdAt: '2026-04-10T10:00:00Z',
    ...overrides,
  })
}

function list(id: string, name: string): List {
  return makeList({ id, name })
}

function setupText(locale: 'de' | 'en' = 'de', userId: string | null = 'u1') {
  const pinia = createPinia()
  setActivePinia(pinia)
  const auth = useAuthStore()
  auth.user = userId
    ? makeUser({ id: userId, displayName: 'Anna', email: 'anna@example.com' })
    : null

  const lists = useListsStore()

  let result!: ReturnType<typeof useActivityText>
  const Host = defineComponent({
    setup() {
      result = useActivityText()
      return () => null
    },
  })
  const i18n = createAppI18n([locale], locale)
  mount(Host, { global: { plugins: [pinia, i18n] } })
  return { ...result, lists }
}

describe('useActivityText', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('formats added, checked, unchecked and deleted for other, self and deleted account', () => {
    const { plain, format } = setupText('de', 'u1')

    expect(plain(entry({ kind: 'added' }))).toBe('Ben hat Milch eingetragen')
    expect(plain(entry({ kind: 'added', actorId: 'u1', actorName: 'Anna' }))).toBe(
      'Du hast Milch eingetragen',
    )
    expect(plain(entry({ kind: 'added', actorId: null, actorName: null }))).toBe(
      'Gelöschtes Konto hat Milch eingetragen',
    )

    expect(plain(entry({ kind: 'checked' }))).toBe('Ben hat Milch abgehakt')
    expect(plain(entry({ kind: 'unchecked' }))).toBe('Ben hat Milch wieder auf die Liste gesetzt')
    expect(plain(entry({ kind: 'deleted' }))).toBe('Ben hat Milch gelöscht')

    expect(format(entry({ kind: 'added' }))).toEqual({
      keypath: 'list.context.activity.kinds.added.other',
      params: { name: 'Ben', item: 'Milch' },
    })
  })

  it('formats all changed variants including cleared fields omitted from detail', () => {
    const { plain } = setupText('de', 'u1')

    // Quantity set (with unit)
    expect(
      plain(
        entry({
          kind: 'changed',
          detail: { fields: ['quantity', 'unit'], quantity: 2, unit: 'l' },
        }),
      ),
    ).toBe('Ben hat Milch auf 2 l geändert')

    // Quantity cleared (omitted from detail)
    expect(
      plain(
        entry({
          kind: 'changed',
          detail: { fields: ['quantity', 'unit'] },
        }),
      ),
    ).toBe('Ben hat bei Milch die Menge entfernt')

    // Name only
    expect(
      plain(
        entry({
          kind: 'changed',
          itemName: 'Hafermilch',
          detail: { fields: ['name'], name: 'Hafermilch' },
        }),
      ),
    ).toBe('Ben hat einen Artikel in Hafermilch umbenannt')

    // Note set
    expect(
      plain(
        entry({
          kind: 'changed',
          detail: { fields: ['note'], note: 'Bio' },
        }),
      ),
    ).toBe('Ben hat die Notiz zu Milch geändert')

    // Note cleared (omitted from detail)
    expect(
      plain(
        entry({
          kind: 'changed',
          detail: { fields: ['note'] },
        }),
      ),
    ).toBe('Ben hat die Notiz zu Milch entfernt')

    // Multiple fields
    expect(
      plain(
        entry({
          kind: 'changed',
          detail: { fields: ['name', 'note'], name: 'Milch', note: 'Bio' },
        }),
      ),
    ).toBe('Ben hat Milch geändert')
  })

  it('formats moved with known and unknown destination list', async () => {
    const { plain, lists } = setupText('de', 'u1')

    expect(plain(entry({ kind: 'moved', listId: 'l2', detail: { fromListId: 'l1' } }))).toBe(
      'Ben hat Milch verschoben',
    )

    // Load a list into the store via stubbed fetch
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async () =>
      Response.json({ lists: [list('l2', 'Drogerie')] })) as typeof fetch
    try {
      await lists.load('g1')
    } finally {
      globalThis.fetch = originalFetch
    }

    expect(plain(entry({ kind: 'moved', listId: 'l2', detail: { fromListId: 'l1' } }))).toBe(
      'Ben hat Milch nach Drogerie verschoben',
    )
  })

  it('formats checkedRemoved with pluralization in de and en', () => {
    const de = setupText('de', 'u1')
    expect(de.plain(entry({ kind: 'checkedRemoved', itemName: null, detail: { count: 1 } }))).toBe(
      'Ben hat 1 Artikel aus Erledigt entfernt',
    )
    expect(de.plain(entry({ kind: 'checkedRemoved', itemName: null, detail: { count: 5 } }))).toBe(
      'Ben hat 5 Artikel aus Erledigt entfernt',
    )

    const en = setupText('en', 'u1')
    expect(en.plain(entry({ kind: 'checkedRemoved', itemName: null, detail: { count: 1 } }))).toBe(
      'Ben removed 1 item from Done',
    )
    expect(en.plain(entry({ kind: 'checkedRemoved', itemName: null, detail: { count: 5 } }))).toBe(
      'Ben removed 5 items from Done',
    )
    expect(en.plain(entry({ kind: 'unchecked', actorId: 'u1', actorName: 'Anna' }))).toBe(
      'You put Milch back on the list',
    )
  })

  it('formats all list actions for self and other in de and en', () => {
    const de = setupText('de', 'u1')
    expect(de.plain(entry({ kind: 'listCreated', itemName: null, listName: 'Getränke' }))).toBe(
      'Ben hat die Liste Getränke angelegt',
    )
    expect(
      de.plain(
        entry({
          kind: 'listCreated',
          actorId: 'u1',
          actorName: 'Anna',
          itemName: null,
          listName: 'Getränke',
        }),
      ),
    ).toBe('Du hast die Liste Getränke angelegt')
    expect(
      de.plain(
        entry({
          kind: 'listRenamed',
          itemName: null,
          listName: 'Getränke',
          detail: { fromName: 'Supermarkt' },
        }),
      ),
    ).toBe('Ben hat die Liste Supermarkt in Getränke umbenannt')
    expect(
      de.format(
        entry({
          kind: 'listRenamed',
          itemName: null,
          listName: 'Getränke',
          detail: { fromName: 'Supermarkt' },
        }),
      ),
    ).toEqual({
      keypath: 'list.context.activity.kinds.listRenamed.other',
      params: { name: 'Ben', item: 'Getränke', from: 'Supermarkt' },
    })
    expect(de.plain(entry({ kind: 'listArchived', itemName: null, listName: 'Grillparty' }))).toBe(
      'Ben hat die Liste Grillparty archiviert',
    )
    expect(
      de.plain(entry({ kind: 'listUnarchived', itemName: null, listName: 'Grillparty' })),
    ).toBe('Ben hat die Liste Grillparty wiederhergestellt')
    expect(
      de.plain(
        entry({
          kind: 'listDeleted',
          actorId: 'u1',
          actorName: 'Anna',
          itemName: null,
          listName: 'Alte Liste',
        }),
      ),
    ).toBe('Du hast die Liste Alte Liste gelöscht')

    const en = setupText('en', 'u1')
    expect(en.plain(entry({ kind: 'listCreated', itemName: null, listName: 'Drinks' }))).toBe(
      'Ben created the list Drinks',
    )
    expect(
      en.plain(
        entry({
          kind: 'listRenamed',
          actorId: 'u1',
          actorName: 'Anna',
          itemName: null,
          listName: 'Drinks',
          detail: { fromName: 'Groceries' },
        }),
      ),
    ).toBe('You renamed the list Groceries to Drinks')
    expect(en.plain(entry({ kind: 'listArchived', itemName: null, listName: 'Party' }))).toBe(
      'Ben archived the list Party',
    )
    expect(en.plain(entry({ kind: 'listUnarchived', itemName: null, listName: 'Party' }))).toBe(
      'Ben restored the list Party',
    )
    expect(en.plain(entry({ kind: 'listDeleted', itemName: null, listName: 'Old List' }))).toBe(
      'Ben deleted the list Old List',
    )
  })

  describe('recipeAdded', () => {
    const added = (detail: ActivityEntry['detail'], overrides: Partial<ActivityEntry> = {}) =>
      entry({ kind: 'recipeAdded', itemName: null, detail, ...overrides })
    const self = { actorId: 'u1', actorName: 'Anna' }

    it.each<{ name: string; detail: ActivityEntry['detail']; de: string; en: string }>([
      {
        name: 'the recipe name',
        detail: { count: 9, recipeId: 'r1', recipeName: 'Lasagne' },
        de: '9 Zutaten aus „Lasagne“ auf die Liste gesetzt',
        en: 'added 9 ingredients from “Lasagne”',
      },
      {
        name: 'one ingredient',
        detail: { count: 1, recipeId: 'r1', recipeName: 'Lasagne' },
        de: '1 Zutat aus „Lasagne“ auf die Liste gesetzt',
        en: 'added 1 ingredient from “Lasagne”',
      },
      {
        // Not everyone in the household may read it.
        name: 'no name',
        detail: { count: 9, recipeId: 'r1' },
        de: '9 Zutaten aus einem Rezept auf die Liste gesetzt',
        en: 'added 9 ingredients from a recipe',
      },
      {
        // The recipe was gone before the batch arrived.
        name: 'neither name nor ID',
        detail: { count: 1 },
        de: '1 Zutat aus einem Rezept auf die Liste gesetzt',
        en: 'added 1 ingredient from a recipe',
      },
    ])('says what happened with $name', ({ detail, de, en }) => {
      const german = setupText('de', 'u1')
      expect(german.plain(added(detail))).toBe(`Ben hat ${de}`)
      expect(german.plain(added(detail, self))).toBe(`Du hast ${de}`)

      const english = setupText('en', 'u1')
      expect(english.plain(added(detail))).toBe(`Ben ${en}`)
      expect(english.plain(added(detail, self))).toBe(`You ${en}`)
    })

    it('passes the name on only if the server sent one', () => {
      const { format } = setupText('de', 'u1')

      expect(format(added({ count: 9, recipeId: 'r1', recipeName: 'Lasagne' }))).toEqual({
        keypath: 'list.context.activity.kinds.recipeAdded.other',
        params: { name: 'Ben', item: '9 Zutaten', recipe: 'Lasagne' },
      })
      expect(format(added({ count: 9, recipeId: 'r1' }))).toEqual({
        keypath: 'list.context.activity.kinds.recipeAddedUnnamed.other',
        params: { name: 'Ben', item: '9 Zutaten' },
      })
    })

    it('stays neutral without a number', () => {
      const { plain } = setupText('de', 'u1')

      expect(plain(added(null))).toBe('Ben hat etwas geändert')
      expect(plain(added({ recipeName: 'Lasagne' }))).toBe('Ben hat etwas geändert')
    })
  })

  it('falls back to a neutral text for unknown future kinds', () => {
    const unknownKind = 'futureKind' as ActivityEntry['kind']

    const de = setupText('de', 'u1')
    expect(de.plain(entry({ kind: unknownKind }))).toBe('Ben hat etwas geändert')
    expect(de.plain(entry({ kind: unknownKind, actorId: 'u1', actorName: 'Anna' }))).toBe(
      'Du hast etwas geändert',
    )

    const en = setupText('en', 'u1')
    expect(en.plain(entry({ kind: unknownKind }))).toBe('Ben changed something')
    expect(en.plain(entry({ kind: unknownKind, actorId: 'u1', actorName: 'Anna' }))).toBe(
      'You changed something',
    )
  })
})
