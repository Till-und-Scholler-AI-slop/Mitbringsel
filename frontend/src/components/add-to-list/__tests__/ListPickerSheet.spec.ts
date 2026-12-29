import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import { ApiError } from '@/services/api/client'
import { rememberTarget } from '@/services/recentTargets'
import { makeGroup, makeItem, makeList } from '@/test/fixtures'
import { createTestRouter, deferred, openDialog, type DialogWrapper } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { Group, List } from '@/types/api'

import ListPickerSheet from '../ListPickerSheet.vue'

let fake: FakeStoresContext

const home = makeGroup({ id: 'g1', name: 'WG Kaiserstraße' })
const family = makeGroup({ id: 'g2', name: 'Familie Müller' })

/** `count` lists of a household: "g1-1", named "Liste 1" and so on. */
function listsOf(group: Group, count: number): List[] {
  return Array.from({ length: count }, (_, i) =>
    makeList({
      id: `${group.id}-${i + 1}`,
      groupId: group.id,
      name: `Liste ${i + 1}`,
      createdAt: new Date(Date.UTC(2026, 0, 1, 10, i)).toISOString(),
    }),
  )
}

function serve(served: [Group, List[] | null][]) {
  fake.services.groups.list.mockResolvedValue(served.map(([group]) => group))
  fake.services.lists.list.mockImplementation((groupId) => {
    const lists = served.find(([group]) => group.id === groupId)?.[1]
    return lists ? Promise.resolve(lists) : Promise.reject(new ApiError('NETWORK'))
  })
}

async function openPicker(listId: string | null = null, router = createTestRouter()) {
  const onListId = vi.fn()
  const wrapper = await openDialog(ListPickerSheet, {
    locale: 'de',
    router,
    props: { listId, 'onUpdate:listId': onListId },
  })
  await flushPromises()
  return { wrapper, onListId, router }
}

/** The rows as read, section by section. */
function sections(wrapper: DialogWrapper) {
  return wrapper.findAll('section').map((section) => ({
    title: section.get('h3').text(),
    rows: section.findAll('.row').map((row) => row.text().replace(/\s+/g, ' ')),
  }))
}

async function search(wrapper: DialogWrapper, text: string) {
  await wrapper.get('input[type="search"]').setValue(text)
}

beforeEach(() => {
  localStorage.clear()
  fake = createFakeStores()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('ListPickerSheet', () => {
  it('shows the lists by household, with the open items it knows', async () => {
    serve([
      [home, listsOf(home, 2)],
      [family, listsOf(family, 1)],
    ])
    fake.services.items.list.mockImplementation((listId) =>
      Promise.resolve(listId === 'g1-1' ? [makeItem({ listId })] : []),
    )
    await Promise.all([fake.stores.items.load('g1-1'), fake.stores.items.load('g1-2')])
    const { wrapper } = await openPicker('g1-2')

    expect(sections(wrapper)).toEqual([
      {
        title: 'WG Kaiserstraße',
        rows: ['Liste 1, WG Kaiserstraße, 1 offen', 'Liste 2, WG Kaiserstraße, leer'],
      },
      { title: 'Familie Müller', rows: ['Liste 1, Familie Müller'] },
    ])
    const current = wrapper.findAll('[aria-current="true"]')
    expect(current.map((row) => row.get('.name').text())).toEqual(['Liste 2'])
    expect(current[0]!.find('.tick').exists()).toBe(true)
  })

  it('chooses with one tap and closes', async () => {
    serve([
      [home, listsOf(home, 1)],
      [family, listsOf(family, 1)],
    ])
    const { wrapper, onListId } = await openPicker('g1-1')

    // The same name in two households: the ID decides.
    await wrapper.findAll('.row')[1]!.trigger('click')
    expect(onListId).toHaveBeenCalledExactlyOnceWith('g2-1')
    expect(wrapper.props('open')).toBe(false)
  })

  it('keeps two households of the same name apart', async () => {
    const twin = makeGroup({ id: 'g3', name: home.name })
    serve([
      [home, listsOf(home, 1)],
      [twin, listsOf(twin, 1)],
    ])
    const { wrapper, onListId } = await openPicker()
    expect(sections(wrapper).map(({ title, rows }) => [title, rows.length])).toEqual([
      [home.name, 1],
      [home.name, 1],
    ])
    await wrapper.findAll('.row')[1]!.trigger('click')
    expect(onListId).toHaveBeenCalledExactlyOnceWith('g3-1')
  })

  it('changes nothing when it is closed', async () => {
    serve([[home, listsOf(home, 1)]])
    const { wrapper, onListId } = await openPicker()
    const close = wrapper.get('.close')
    expect(close.attributes('aria-label')).toBe('Auswahl schließen')
    await close.trigger('click')
    expect(wrapper.props('open')).toBe(false)
    expect(onListId).not.toHaveBeenCalled()
  })

  it('has a search and the last used lists only from 6 lists on', async () => {
    rememberTarget('g1-2')
    rememberTarget('g2-1')
    serve([
      [home, listsOf(home, 4)],
      [family, listsOf(family, 1)],
    ])
    const { wrapper } = await openPicker()
    expect(wrapper.find('input').exists()).toBe(false)
    expect(sections(wrapper).map(({ title }) => title)).toEqual([home.name, family.name])

    fake.services.lists.create.mockResolvedValue(
      makeList({ id: 'g2-2', groupId: 'g2', name: 'Liste 2' }),
    )
    await fake.stores.lists.create('g2', 'Liste 2', 'general')
    await nextTick()
    expect(wrapper.get('input').attributes('aria-label')).toBe('Liste oder Haushalt')
    expect(sections(wrapper)[0]).toEqual({
      title: 'Zuletzt benutzt',
      rows: ['Liste 1, Familie Müller', 'Liste 2, WG Kaiserstraße'],
    })
    expect(wrapper.findAll('.group').map((group) => group.text())).toEqual([family.name, home.name])
  })

  it('finds lists and households, without "Zuletzt benutzt"', async () => {
    rememberTarget('g1-2')
    serve([
      [home, listsOf(home, 4)],
      [family, listsOf(family, 3)],
    ])
    const { wrapper } = await openPicker()

    await search(wrapper, 'müller')
    expect(sections(wrapper).map(({ title, rows }) => [title, rows.length])).toEqual([
      [family.name, 3],
    ])
    await search(wrapper, 'liste 3')
    expect(sections(wrapper).map(({ title, rows }) => [title, rows.length])).toEqual([
      [home.name, 1],
      [family.name, 1],
    ])
    await search(wrapper, 'Drogerie')
    expect(sections(wrapper)).toEqual([])
    expect(wrapper.get('.no-hits').text()).toBe('Keine Liste und kein Haushalt mit diesem Namen.')
  })

  it('says the result of the search 1 s after the last letter', async () => {
    serve([[home, listsOf(home, 6)]])
    const { wrapper } = await openPicker()
    const status = wrapper.get('[role="status"]')
    vi.useFakeTimers()

    await search(wrapper, 'liste')
    await vi.advanceTimersByTimeAsync(900)
    await search(wrapper, 'liste 1')
    await vi.advanceTimersByTimeAsync(900)
    expect(status.text()).toBe('')
    await vi.advanceTimersByTimeAsync(100)
    expect(status.text()).toBe('1 Liste')

    await search(wrapper, 'x')
    expect(status.text()).toBe('')
    await vi.advanceTimersByTimeAsync(1000)
    expect(status.text()).toBe('Keine Liste und kein Haushalt mit diesem Namen.')

    await search(wrapper, '')
    await vi.advanceTimersByTimeAsync(1000)
    expect(status.text()).toBe('')
  })

  it('starts with an empty search each time', async () => {
    serve([[home, listsOf(home, 6)]])
    const { wrapper } = await openPicker()
    await search(wrapper, 'liste 1')
    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    expect((wrapper.get('input').element as HTMLInputElement).value).toBe('')
    expect(wrapper.findAll('.row')).toHaveLength(6)
  })

  it('keeps the field while someone types and lists go', async () => {
    serve([[home, listsOf(home, 6)]])
    fake.services.lists.remove.mockResolvedValue(undefined)
    const { wrapper } = await openPicker()
    await search(wrapper, 'liste')
    await fake.stores.lists.remove('g1-6')
    await nextTick()
    expect(wrapper.find('input').exists()).toBe(true)
    await search(wrapper, '')
    expect(wrapper.find('input').exists()).toBe(false)
  })

  it('drops a deleted list without choosing another, and keeps the focus', async () => {
    serve([[home, listsOf(home, 2)]])
    fake.services.lists.remove.mockResolvedValue(undefined)
    const { wrapper, onListId } = await openPicker('g1-1')
    wrapper.findAll<HTMLButtonElement>('.row')[0]!.element.focus()

    await fake.stores.lists.remove('g1-1')
    await flushPromises()
    expect(wrapper.findAll('.row').map((row) => row.get('.name').text())).toEqual(['Liste 2'])
    expect(wrapper.find('[aria-current]').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('.content').element)
    expect(onListId).not.toHaveBeenCalled()

    await fake.stores.lists.remove('g1-2')
    await flushPromises()
    expect(wrapper.get('h2.title').text()).toBe('Liste wählen')
    expect(wrapper.text()).toContain('Noch keine Liste')
    expect(document.activeElement).toBe(wrapper.get('.content').element)
  })

  it('leaves the focus alone when it is somewhere else', async () => {
    serve([[home, listsOf(home, 2)]])
    fake.services.lists.remove.mockResolvedValue(undefined)
    const { wrapper } = await openPicker()
    const close = wrapper.get<HTMLButtonElement>('.close').element
    close.focus()
    await fake.stores.lists.remove('g1-1')
    await flushPromises()
    expect(document.activeElement).toBe(close)

    close.blur()
    await fake.stores.lists.remove('g1-2')
    await flushPromises()
    expect(document.activeElement).toBe(document.body)
  })

  it('names a household whose lists did not load, and tries again', async () => {
    serve([
      [home, listsOf(home, 1)],
      [family, null],
    ])
    const { wrapper } = await openPicker()
    expect(sections(wrapper).map(({ title }) => title)).toEqual([home.name, family.name])
    expect(wrapper.get('[role="alert"]').text()).toBe('Die Listen konnten nicht geladen werden.')

    const answer = deferred<List[]>()
    fake.services.lists.list.mockReturnValue(answer.promise)
    await wrapper.get('.retry').trigger('click')
    expect(sections(wrapper)[1]!.title).toBe(family.name)
    expect(wrapper.text()).toContain('Listen werden geladen …')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)

    answer.resolve(listsOf(family, 1))
    await flushPromises()
    expect(wrapper.findAll('.row')).toHaveLength(2)
  })

  describe('offline, with a household stored without lists (#610)', () => {
    function stored(lists: Record<string, List[]>) {
      serve([
        [home, null],
        [family, null],
      ])
      fake.storage.readLists.mockImplementation((_, groupId) =>
        Promise.resolve(lists[groupId] ?? null),
      )
    }

    it('shows only the household with lists, without an error', async () => {
      stored({ g1: [], g2: listsOf(family, 1) })
      const { wrapper } = await openPicker()
      expect(sections(wrapper)).toEqual([{ title: family.name, rows: ['Liste 1, Familie Müller'] }])
      expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    })

    it('says that there is no list yet when no household has one', async () => {
      stored({ g1: [], g2: [] })
      const { wrapper } = await openPicker()
      expect(wrapper.find('[role="alert"]').exists()).toBe(false)
      expect(wrapper.get('.empty-state h2').text()).toBe('Noch keine Liste')
      expect(wrapper.get('.base-button').text()).toBe('Zu „WG Kaiserstraße“')
    })

    it('names the reason of the household that is missing, not of the empty one', async () => {
      stored({ g1: [] })
      fake.services.lists.list.mockImplementation((groupId) =>
        Promise.reject(
          groupId === 'g1' ? new ApiError('NETWORK') : new ApiError('GROUP_NOT_FOUND', 404),
        ),
      )
      const { wrapper } = await openPicker()
      const { t } = createAppI18n(['de'], null).global
      expect(wrapper.get('[role="alert"]').text()).toContain(t('errors.GROUP_NOT_FOUND'))
      expect(wrapper.get('[role="alert"]').text()).not.toContain(t('errors.NETWORK'))
    })
  })

  it('leads to the start page without a household', async () => {
    serve([])
    const { wrapper, router } = await openPicker()
    const push = vi.spyOn(router, 'push')
    expect(wrapper.text()).toContain('Einkaufslisten gehören zu einem Haushalt.')
    await wrapper.get('.base-button').trigger('click')
    expect(push).toHaveBeenCalledExactlyOnceWith({ name: 'home' })
  })

  it('leads to the first household without a list', async () => {
    serve([
      [home, []],
      [family, []],
    ])
    const { wrapper, router } = await openPicker()
    const push = vi.spyOn(router, 'push')
    const button = wrapper.get('.base-button')
    expect(button.text()).toBe('Zu „WG Kaiserstraße“')
    await button.trigger('click')
    expect(push).toHaveBeenCalledExactlyOnceWith({ name: 'group', params: { groupId: 'g1' } })
  })

  it('says when nothing could be loaded, and tries again', async () => {
    fake.services.groups.list.mockRejectedValue(new ApiError('NETWORK'))
    const { wrapper } = await openPicker()
    expect(wrapper.get('[role="alert"]').text()).toContain(
      'Die Listen konnten nicht geladen werden.',
    )
    serve([[home, listsOf(home, 1)]])
    await wrapper.get('[role="alert"] button').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.row')).toHaveLength(1)
  })
})
