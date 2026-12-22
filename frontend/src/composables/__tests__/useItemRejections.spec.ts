import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent } from 'vue'

import { createAppI18n } from '@/i18n'
import { ApiError } from '@/services/api/client'
import { mergeNeeds, needsOf, type MergeText } from '@/services/recipeMerge'
import { ERROR_CODE_OUTBOX_EXPIRED } from '@/services/sync/outbox'
import type { FakeOutbox } from '@/services/sync/__tests__/fakeOutbox'
import { useItemsStore } from '@/stores/items'
import { useToastsStore } from '@/stores/toasts'
import { makeItem } from '@/test/fixtures'
import { createFakeStores, type FakeServices } from '@/test/stores'
import type { Item } from '@/types/api'

import { useItemRejections } from '../useItemRejections'

let itemsService: FakeServices['items']
let outbox: FakeOutbox

function item(id: string, name: string, checked = false): Item {
  return makeItem({
    id,
    name,
    checked,
    checkedBy: checked ? 'user-1' : null,
    checkedAt: checked ? '2026-02-01T10:00:00Z' : null,
    createdBy: 'user-1',
    updatedBy: 'user-1',
  })
}

const LASAGNE = { id: 'r1', title: 'Lasagne' }
const TEXT: MergeText = {
  decimalSeparator: ',',
  unitWord: (unit) => unit,
  share: (amount) => amount,
}

// Two ingredients, but one message if they are refused.
function addLasagne(items: ReturnType<typeof useItemsStore>) {
  const rows = mergeNeeds(
    needsOf([{ name: 'Nudeln' }, { name: 'Tomaten' }], { from: 1, to: 1 }, TEXT, 'de'),
    [],
    LASAGNE,
    TEXT,
  ).filter((row) => row.kind !== 'tooLarge')
  return items.addBatch('l1', LASAGNE, rows)
}

function setup(locale: 'de' | 'en' = 'de') {
  const Probe = defineComponent({
    setup() {
      useItemRejections()
      return () => null
    },
  })
  const wrapper = mount(Probe, { global: { plugins: [createAppI18n([locale], null)] } })
  return { wrapper, items: useItemsStore(), toasts: useToastsStore() }
}

beforeEach(() => {
  vi.clearAllMocks()
  const fake = createFakeStores({ userId: 'user-1' })
  itemsService = fake.services.items
  outbox = fake.outbox
  itemsService.list.mockResolvedValue([item('i1', 'Milch'), item('i2', 'Brot', true)])
})

describe('useItemRejections', () => {
  it.each([
    [
      'create',
      async (items: ReturnType<typeof useItemsStore>) => items.create('l1', { name: 'Käse' }),
      new ApiError(ERROR_CODE_OUTBOX_EXPIRED),
      '„Käse“ konnte nicht hinzugefügt werden.',
      'Diese Änderung lag über 30 Tage ungesendet und wurde verworfen.',
    ],
    [
      'update',
      async (items: ReturnType<typeof useItemsStore>) => items.update('i1', { name: 'Hafermilch' }),
      new ApiError('ITEM_NAME_INVALID', 400),
      'Die Änderung an „Milch“ wurde nicht gespeichert.',
      'Der Name des Artikels muss 1 bis 100 Zeichen lang sein.',
    ],
    [
      'check',
      async (items: ReturnType<typeof useItemsStore>) => items.setChecked('i1', true),
      new ApiError('FORBIDDEN', 403),
      'Der Haken bei „Milch“ wurde nicht gespeichert.',
      'Dafür fehlt dir die Berechtigung.',
    ],
    [
      'move',
      async (items: ReturnType<typeof useItemsStore>) => items.update('i1', { listId: 'l2' }),
      new ApiError('LIST_ARCHIVED', 409),
      '„Milch“ konnte nicht verschoben werden.',
      'Diese Liste ist archiviert. Stelle sie wieder her, um Artikel hineinzuverschieben.',
    ],
    [
      'reorder',
      // An update with only a sortKey, as reorder() sends it.
      async (items: ReturnType<typeof useItemsStore>) => items.update('i1', { sortKey: 'Zz' }),
      new ApiError('LIST_ORDER_FULL', 409),
      'Die neue Reihenfolge konnte nicht gespeichert werden.',
      'Ans Ende dieser Liste passt kein Artikel mehr. Sortiere die letzten Artikel um und versuch es noch einmal.',
    ],
    [
      'remove',
      async (items: ReturnType<typeof useItemsStore>) => items.startRemovingItem('i1')?.commit(),
      new ApiError('FORBIDDEN', 403),
      '„Milch“ konnte nicht gelöscht werden.',
      'Dafür fehlt dir die Berechtigung.',
    ],
    [
      'removeChecked',
      async (items: ReturnType<typeof useItemsStore>) => items.startRemovingChecked('l1')?.commit(),
      new ApiError('FORBIDDEN', 403),
      'Die erledigten Artikel konnten nicht entfernt werden.',
      'Dafür fehlt dir die Berechtigung.',
    ],
    [
      'addBatch',
      addLasagne,
      new ApiError('LIST_NOT_FOUND', 404),
      'Die Zutaten aus „Lasagne“ konnten nicht hinzugefügt werden.',
      'Diese Liste gibt es nicht, oder du bist kein Mitglied des Haushalts.',
    ],
    [
      'setCategory',
      async (items: ReturnType<typeof useItemsStore>) => items.setCategory('g1', 'Eier', 'pantry'),
      new ApiError(ERROR_CODE_OUTBOX_EXPIRED),
      'Die Kategorie für „Eier“ wurde nicht gespeichert.',
      'Diese Änderung lag über 30 Tage ungesendet und wurde verworfen.',
    ],
  ] as const)(
    'shows a translated error toast for a refused %s',
    async (_kind, act, error, text, detail) => {
      const { items, toasts } = setup('de')
      await items.load('l1')

      await act(items)
      outbox.reject(error)
      await flushPromises()

      expect(toasts.toasts).toMatchObject([{ kind: 'error', text, detail }])
    },
  )

  it('shows English rejection messages when the locale is English', async () => {
    const { items, toasts } = setup('en')
    await items.load('l1')

    await items.setChecked('i1', true)
    outbox.reject(new ApiError('FORBIDDEN', 403))
    await items.startRemovingChecked('l1')?.commit()
    outbox.reject(new ApiError(ERROR_CODE_OUTBOX_EXPIRED))
    await addLasagne(items)
    outbox.reject(new ApiError('LIST_NOT_FOUND', 404))
    await flushPromises()

    expect(toasts.toasts).toMatchObject([
      {
        kind: 'error',
        text: 'The check mark on “Milch” was not saved.',
        detail: 'You are not allowed to do this.',
      },
      {
        kind: 'error',
        text: 'The checked items could not be removed.',
        detail: 'This change waited more than 30 days unsent and was dropped.',
      },
      {
        kind: 'error',
        text: 'The ingredients of “Lasagne” could not be added.',
        detail: 'This list does not exist, or you are not a member of its household.',
      },
    ])
  })

  it('stops showing toasts after unmount', async () => {
    const { wrapper, items, toasts } = setup()
    await items.load('l1')
    wrapper.unmount()

    await items.setChecked('i1', true)
    outbox.reject(new ApiError('FORBIDDEN', 403))
    await flushPromises()

    expect(toasts.toasts).toEqual([])
  })
})
