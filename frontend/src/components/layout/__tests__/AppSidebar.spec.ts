import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import { ApiError } from '@/services/api/client'
import { emptyRecipeContent, type RecipeDraft } from '@/services/recipeContent'
import { localData } from '@/services/storage/localData'
import type { FakeOutbox } from '@/services/sync/__tests__/fakeOutbox'
import { useAuthStore } from '@/stores/auth'
import { useGroupsStore } from '@/stores/groups'
import { useItemsStore } from '@/stores/items'
import { useListsStore } from '@/stores/lists'
import { useToastsStore } from '@/stores/toasts'
import { STICKERS } from '@/components/base/stickers'
import { makeGroup, makeItem, makeList, makeMember, makeUser } from '@/test/fixtures'
import { createTestRouter } from '@/test/helpers'
import { createFakeStores, type FakeServices, type FakeStoresContext } from '@/test/stores'
import type { Group, Item, List } from '@/types/api'

import AppSidebar from '../AppSidebar.vue'

let fakeStores: FakeStoresContext
let authService: FakeServices['auth']
let groupsService: FakeServices['groups']
let listsService: FakeServices['lists']
let itemsService: FakeServices['items']
let outbox: FakeOutbox

// A recipe never saved: its draft always changes something.
function newDraft(id: string): RecipeDraft {
  return {
    id,
    baseSeq: null,
    content: { ...emptyRecipeContent(), title: 'Linsensuppe' },
    editor: null,
    createdAt: '2026-01-02T10:00:00Z',
    updatedAt: '2026-01-02T10:00:00Z',
  }
}

function group(id: string, name: string, memberCount: number): Group {
  return makeGroup({
    id,
    name,
    role: 'member',
    members: Array.from({ length: memberCount }, (_, i) =>
      makeMember({ userId: `u${i}`, displayName: `Member ${i}` }),
    ),
  })
}

function list(id: string, name: string, groupId = 'g1', archivedAt: string | null = null): List {
  return makeList({ id, name, groupId, archivedAt })
}

function item(id: string, listId: string, checked = false): Item {
  return makeItem({
    id,
    listId,
    name: id,
    checked,
    checkedBy: checked ? 'u1' : null,
    checkedAt: checked ? '2026-01-02T10:00:00Z' : null,
  })
}

beforeEach(async () => {
  vi.clearAllMocks()
  fakeStores = createFakeStores()
  authService = fakeStores.services.auth
  groupsService = fakeStores.services.groups
  listsService = fakeStores.services.lists
  itemsService = fakeStores.services.items
  outbox = fakeStores.outbox
  authService.getMe.mockResolvedValue(makeUser({ locale: 'en' }))
  authService.logout.mockResolvedValue()
  groupsService.list.mockResolvedValue([group('g1', 'WG Kaiserstraße', 4), group('g2', 'Home', 2)])
  listsService.list.mockImplementation(async (groupId) => {
    if (groupId === 'g1') {
      return [
        { ...list('l1', 'Supermarkt', 'g1'), icon: 'supermarket' },
        { ...list('l2', 'Baumarkt', 'g1'), icon: 'hardware' },
        list('l3', 'Alt', 'g1', '2026-01-02T10:00:00Z'),
      ]
    }
    return [list('l4', 'Wochenmarkt', 'g2')]
  })
  itemsService.listGroup.mockImplementation(async (groupId) => {
    if (groupId === 'g1') {
      return {
        listIds: ['l1', 'l2'],
        items: [
          item('i1', 'l1', false),
          item('i2', 'l1', false),
          item('i3', 'l1', true),
          item('i4', 'l2', false),
        ],
      }
    }
    return {
      listIds: ['l4'],
      items: [
        item('i5', 'l4', false),
        item('i6', 'l4', false),
        item('i7', 'l4', false),
        item('i8', 'l4', false),
        item('i9', 'l4', false),
      ],
    }
  })
  await useAuthStore().load()
  await useGroupsStore().load()
  await Promise.all([
    useListsStore().load('g1'),
    useListsStore().load('g2'),
    useItemsStore().loadGroup('g1'),
    useItemsStore().loadGroup('g2'),
  ])
})

afterEach(() => {
  vi.restoreAllMocks()
})

async function mountSidebar(
  props: { groupId?: string; listId?: string; section?: 'recipes'; pinnedListId?: string } = {},
  locale: 'en' | 'de' = 'en',
  path = '/',
) {
  const router = createTestRouter()
  await router.push(path)
  const wrapper = mount(AppSidebar, {
    props,
    global: { plugins: [createAppI18n([locale], null), router] },
    attachTo: document.body,
  })
  return { wrapper, router }
}

type Mounted = Awaited<ReturnType<typeof mountSidebar>>['wrapper']
const entries = (w: Mounted) => w.findAll('.entry')

describe('AppSidebar', () => {
  it('marks start as the current page on the start page and shows no lists', async () => {
    const { wrapper } = await mountSidebar()

    expect(wrapper.get('nav').attributes('aria-label')).toBe('Navigation')
    const [start, ...households] = entries(wrapper)
    expect(start!.text()).toBe('Start')
    expect(start!.attributes('aria-current')).toBe('page')
    expect(
      households.map((h) => [h.get('.entry-name').text(), h.get('.entry-count').text()]),
    ).toEqual([
      ['WG Kaiserstraße', '3'],
      ['Home', '5'],
    ])
    expect(households.map((h) => h.attributes('href'))).toEqual(['/groups/g1', '/groups/g2'])
    expect(wrapper.find('.lists').exists()).toBe(false)
  })

  it('shows no recipes entry while the server does not serve recipes', async () => {
    const { wrapper } = await mountSidebar()

    expect(wrapper.find('a[href="/recipes"]').exists()).toBe(false)
  })

  describe('with recipes', () => {
    // A fresh auth store that loads a profile with recipes on.
    beforeEach(async () => {
      authService.getMe.mockResolvedValue(makeUser({ locale: 'en', features: { recipes: true } }))
      fakeStores.reset()
      await useAuthStore().load()
    })

    it('shows the recipes entry below start, not current on the start page', async () => {
      const { wrapper } = await mountSidebar()

      const [start, recipes] = entries(wrapper)
      expect(start!.text()).toBe('Start')
      expect(start!.attributes('aria-current')).toBe('page')
      expect(recipes!.text()).toBe('Recipes')
      expect(recipes!.attributes('href')).toBe('/recipes')
      expect(recipes!.attributes('aria-current')).toBeUndefined()
    })

    it('marks recipes as current in the recipes section, and start not', async () => {
      const { wrapper } = await mountSidebar({ section: 'recipes' }, 'en', '/recipes')

      const [start, recipes] = entries(wrapper)
      expect(start!.attributes('aria-current')).toBeUndefined()
      expect(start!.classes()).not.toContain('entry--current')
      expect(recipes!.attributes('aria-current')).toBe('page')
      expect(recipes!.classes()).toContain('entry--current')
    })

    // Behind the desktop settings window the route is the settings route;
    // the marks follow the props of the page behind it, not the route.
    it.each([
      ['start', {}, ['page', undefined]],
      ['recipes', { section: 'recipes' as const }, [undefined, 'page']],
    ])('keeps %s current on the settings route', async (_, props, marks) => {
      const { wrapper } = await mountSidebar(props, 'en', '/settings/general')

      const [start, recipes] = entries(wrapper)
      expect([start!.attributes('aria-current'), recipes!.attributes('aria-current')]).toEqual(
        marks,
      )
    })
  })

  it('shows the active lists of the open household and marks the open list', async () => {
    const { wrapper } = await mountSidebar({ groupId: 'g1', listId: 'l2' })

    const [start, kaiser, home] = entries(wrapper)
    expect(start!.attributes('aria-current')).toBeUndefined()
    expect(kaiser!.attributes('aria-current')).toBe('true')
    expect(kaiser!.classes()).toContain('entry--current')
    expect(home!.attributes('aria-current')).toBeUndefined()

    const lists = wrapper.get('.lists')
    expect(lists.attributes('aria-label')).toBe('Lists of WG Kaiserstraße')
    const links = lists.findAll('a')
    expect(
      links.map((l) => [
        l.get('.list-name').text(),
        l.get('.list-count').text(),
        l.attributes('href'),
      ]),
    ).toEqual([
      ['Supermarkt', '2', '/groups/g1/lists/l1'],
      ['Baumarkt', '1', '/groups/g1/lists/l2'],
    ])
    expect(links.map((l) => l.attributes('aria-current'))).toEqual([undefined, 'page'])
  })

  it('marks the pinned list with a pin the screen reader announces', async () => {
    const { wrapper } = await mountSidebar({ groupId: 'g1', listId: 'l2', pinnedListId: 'l1' })

    const [supermarket, hardware] = wrapper.get('.lists').findAll('a')
    const pin = supermarket!.get('[role="img"]')
    expect(pin.attributes('aria-label')).toBe('pinned')
    expect(hardware!.find('[role="img"]').exists()).toBe(false)
    wrapper.unmount()

    const german = await mountSidebar({ groupId: 'g1', listId: 'l2', pinnedListId: 'l1' }, 'de')
    expect(german.wrapper.get('.lists [role="img"]').attributes('aria-label')).toBe('angepinnt')
  })

  it('shows no pin without a pinned list', async () => {
    const { wrapper } = await mountSidebar({ groupId: 'g1', listId: 'l2' })

    expect(wrapper.find('.lists [role="img"]').exists()).toBe(false)
  })

  it('shows open item counts for households and lists with screen reader text', async () => {
    const { wrapper } = await mountSidebar({ groupId: 'g1', listId: 'l2' })

    const [, kaiser, home] = entries(wrapper)
    expect(kaiser!.get('.entry-count').attributes('aria-hidden')).toBe('true')
    expect(kaiser!.get('.entry-count').text()).toBe('3')
    expect(kaiser!.get('.sr-only').text()).toBe(', 3 open items')
    expect(home!.get('.entry-count').attributes('aria-hidden')).toBe('true')
    expect(home!.get('.entry-count').text()).toBe('5')
    expect(home!.get('.sr-only').text()).toBe(', 5 open items')

    const [supermarket, hardware] = wrapper.get('.lists').findAll('a')
    expect(supermarket!.get('.list-count').attributes('aria-hidden')).toBe('true')
    expect(supermarket!.get('.list-count').text()).toBe('2')
    expect(supermarket!.get('.sr-only').text()).toBe(', 2 open items')
    expect(hardware!.get('.list-count').attributes('aria-hidden')).toBe('true')
    expect(hardware!.get('.list-count').text()).toBe('1')
    expect(hardware!.get('.sr-only').text()).toBe(', 1 open item')
    wrapper.unmount()

    const german = await mountSidebar({ groupId: 'g1', listId: 'l2' }, 'de')
    const [deSupermarket, deHardware] = german.wrapper.get('.lists').findAll('a')
    expect(deSupermarket!.get('.sr-only').text()).toBe(', 2 offene Artikel')
    expect(deHardware!.get('.sr-only').text()).toBe(', 1 offener Artikel')
  })

  it('shows no counts while lists or items are not loaded yet', async () => {
    fakeStores.reset()
    await useAuthStore().load()
    await useGroupsStore().load()
    await useListsStore().load('g1')

    const { wrapper } = await mountSidebar({ groupId: 'g1', listId: 'l1' })

    const [, kaiser, home] = entries(wrapper)
    expect(kaiser!.find('.entry-count').exists()).toBe(false)
    expect(kaiser!.find('.sr-only').exists()).toBe(false)
    expect(home!.find('.entry-count').exists()).toBe(false)
    expect(home!.find('.sr-only').exists()).toBe(false)

    for (const link of wrapper.get('.lists').findAll('a')) {
      expect(link.find('.list-count').exists()).toBe(false)
      expect(link.find('.sr-only').exists()).toBe(false)
    }
  })

  it('shows the sticker of each list, but none for the households', async () => {
    const { wrapper } = await mountSidebar({ groupId: 'g1', listId: 'l2' })

    const rotations = wrapper
      .get('.lists')
      .findAll('a')
      .map((l) => l.get('.sticker > g').attributes('transform'))
    expect(rotations).toEqual([
      `rotate(${STICKERS.supermarket.rotate} 24 24)`,
      `rotate(${STICKERS.hardware.rotate} 24 24)`,
    ])
    expect(entries(wrapper).some((e) => e.find('.sticker').exists())).toBe(false)
  })

  it('asks the parent to found a household', async () => {
    const { wrapper } = await mountSidebar()

    await wrapper.get('button.create').trigger('click')

    expect(wrapper.emitted('create')).toHaveLength(1)
  })

  it('signs out from the profile at the bottom', async () => {
    const { wrapper, router } = await mountSidebar()

    await wrapper.get('.profile .toggle').trigger('click')
    await wrapper.get('.profile .panel button').trigger('click')
    await flushPromises()

    expect(authService.logout).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.name).toBe('login')
  })

  it('shows the user email and navigates to /settings from the profile pop-up', async () => {
    const { wrapper, router } = await mountSidebar()

    await wrapper.get('.profile .toggle').trigger('click')
    expect(wrapper.get('.profile .panel .email').text()).toBe(useAuthStore().user?.email)

    const settingsLink = wrapper.get('.profile .panel a')
    expect(settingsLink.attributes('href')).toBe('/settings')
    await settingsLink.trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('settings')
  })

  it('asks before signing out when the outbox has pending changes', async () => {
    vi.spyOn(localData, 'readOutbox').mockResolvedValue([
      { seq: 1, queuedAt: 1, change: { kind: 'remove', itemId: 'i1' } },
      { seq: 2, queuedAt: 2, change: { kind: 'remove', itemId: 'i2' } },
    ])
    const { wrapper, router } = await mountSidebar()

    await wrapper.get('.profile .toggle').trigger('click')
    await wrapper.get('.profile .panel button').trigger('click')
    await flushPromises()

    expect(authService.logout).not.toHaveBeenCalled()
    const dialog = wrapper.get('dialog[open]')
    expect(dialog.get('h2').text()).toBe('Sign out?')
    expect(dialog.get('.message-text').text()).toBe(
      '2 changes have not reached the server yet. If you sign out now, they will be lost.',
    )

    await dialog.get('.cancel').trigger('click')
    await flushPromises()
    expect(wrapper.find('dialog[open]').exists()).toBe(false)
    expect(authService.logout).not.toHaveBeenCalled()

    await wrapper.get('.profile .toggle').trigger('click')
    await wrapper.get('.profile .panel button').trigger('click')
    await flushPromises()
    await wrapper.get('dialog[open] .confirm').trigger('click')
    await flushPromises()

    expect(authService.logout).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.name).toBe('login')
  })

  it('asks before signing out when a recipe draft is not saved', async () => {
    vi.spyOn(localData, 'readRecipeDrafts').mockResolvedValue([newDraft('r9')])
    const { wrapper } = await mountSidebar()

    await wrapper.get('.profile .toggle').trigger('click')
    await wrapper.get('.profile .panel button').trigger('click')
    await flushPromises()

    expect(authService.logout).not.toHaveBeenCalled()
    expect(wrapper.get('dialog[open] .message-text').text()).toContain(
      '1 recipe draft is not saved yet',
    )
  })

  it('opens list actions on right click without navigating and suppresses the browser menu', async () => {
    const { wrapper, router } = await mountSidebar({ groupId: 'g1', listId: 'l2' })
    await router.push('/groups/g1/lists/l2')
    const firstLink = wrapper.get('.lists').findAll('a')[0]!

    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    firstLink.element.dispatchEvent(event)
    await flushPromises()

    expect(event.defaultPrevented).toBe(true)
    expect(wrapper.emitted('listActions')).toEqual([[expect.objectContaining({ id: 'l1' })]])
    expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l2')
  })

  it.each([
    { name: 'ContextMenu key', init: { key: 'ContextMenu' } },
    { name: 'Shift+F10', init: { key: 'F10', shiftKey: true } },
  ])('opens list actions via keyboard ($name) and prevents the browser menu', async ({ init }) => {
    const { wrapper, router } = await mountSidebar({ groupId: 'g1', listId: 'l2' })
    await router.push('/groups/g1/lists/l2')
    const secondLink = wrapper.get('.lists').findAll('a')[1]!

    const event = new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true })
    secondLink.element.dispatchEvent(event)
    await flushPromises()

    expect(event.defaultPrevented).toBe(true)
    expect(wrapper.emitted('listActions')).toEqual([[expect.objectContaining({ id: 'l2' })]])
    expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l2')
  })

  it('ignores other keys and navigates on normal click', async () => {
    const { wrapper, router } = await mountSidebar({ groupId: 'g1', listId: 'l2' })
    await router.push('/groups/g1/lists/l2')
    const firstLink = wrapper.get('.lists').findAll('a')[0]!

    await firstLink.trigger('keydown', { key: 'F10' })
    await firstLink.trigger('keydown', { key: 'F10', shiftKey: true, ctrlKey: true })
    await firstLink.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('listActions')).toBeUndefined()

    await firstLink.trigger('click')
    await flushPromises()

    expect(wrapper.emitted('listActions')).toBeUndefined()
    expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l1')
  })

  it('tells screen readers how to open list actions on every sidebar list entry', async () => {
    const { wrapper } = await mountSidebar({ groupId: 'g1', listId: 'l2' })
    const links = wrapper.get('.lists').findAll('a')

    const describedByIds = links.map((l) => l.attributes('aria-describedby'))
    expect(describedByIds[0]).toBeTruthy()
    expect(describedByIds[1]).toBe(describedByIds[0])
    expect(wrapper.get(`#${describedByIds[0]}`).text()).toBe(
      'Right-click or press Context Menu (Shift+F10) to edit, archive or delete',
    )
  })

  it('shows no sync status, as only the list view does (issue #318)', async () => {
    fakeStores.stores.sync.indicator = 'synced'
    outbox.fromOtherTab({ kind: 'remove', itemId: 'i1' })
    await flushPromises()

    const { wrapper } = await mountSidebar({ groupId: 'g1', listId: 'l1' })

    expect(wrapper.find('[role="status"]').exists()).toBe(false)
    expect(wrapper.find('button.cloud').exists()).toBe(false)
  })

  it('disables creating a household and signing out with offline hints when offline', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const { wrapper } = await mountSidebar({ groupId: 'g1', listId: 'l1' })

    const create = wrapper.get('button.create')
    expect(create.attributes('disabled')).toBeDefined()
    await create.trigger('click')
    expect(wrapper.emitted('create')).toBeUndefined()
    expect(wrapper.get('.create-offline').text()).toBe(
      'Creating a household requires a connection.',
    )
    expect(wrapper.findAll('.groups a').length).toBeGreaterThan(0)

    await wrapper.get('.profile .toggle').trigger('click')
    expect(wrapper.get('.profile .panel button').attributes('disabled')).toBeDefined()
    expect(wrapper.get('.profile .panel [role="status"]').text()).toBe(
      'Signing out requires an internet connection so your session actually ends.',
    )
  })

  it('shows a persistent error toast when signing out fails without pending changes', async () => {
    authService.logout.mockRejectedValue(new ApiError('NETWORK'))
    const { wrapper, router } = await mountSidebar()

    await wrapper.get('.profile .toggle').trigger('click')
    await wrapper.get('.profile .panel button').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('home')
    expect(useAuthStore().user?.id).toBe('u1')
    expect(useToastsStore().toasts).toEqual([
      expect.objectContaining({
        kind: 'error',
        timed: false,
        text: 'Signing out didn’t work. You are still signed in.',
        detail: 'The server cannot be reached.',
      }),
    ])
  })

  it('keeps the logout dialog open with an error when confirming fails', async () => {
    vi.spyOn(localData, 'readOutbox').mockResolvedValue([
      { seq: 1, queuedAt: 1, change: { kind: 'remove', itemId: 'i1' } },
    ])
    authService.logout.mockRejectedValue(new ApiError('NETWORK'))
    const { wrapper, router } = await mountSidebar()

    await wrapper.get('.profile .toggle').trigger('click')
    await wrapper.get('.profile .panel button').trigger('click')
    await flushPromises()
    await wrapper.get('dialog[open] .confirm').trigger('click')
    await flushPromises()

    const dialog = wrapper.get('dialog[open]')
    expect(dialog.get('[role="alert"]').text()).toContain('The server cannot be reached.')
    expect(useAuthStore().user?.id).toBe('u1')
    expect(router.currentRoute.value.name).toBe('home')
  })
})
