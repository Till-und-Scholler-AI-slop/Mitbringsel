import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'

import { ApiError } from '@/services/api/client'
import { makeList } from '@/test/fixtures'
import { mountDialog as mountWithDialog, stopReadingClock, tap } from '@/test/helpers'
import { createFakeStores, type FakeServices } from '@/test/stores'
import type { List } from '@/types/api'

import ListActionsDialog from '../ListActionsDialog.vue'

let service: FakeServices['lists']

function list(archivedAt: string | null = null): List {
  return makeList({ archivedAt })
}

beforeEach(() => {
  vi.clearAllMocks()
  service = createFakeStores({ userId: 'user-1' }).services.lists
})

function mountDialog(l: List, canDelete = true) {
  return mountWithDialog(ListActionsDialog, {
    props: { list: l, canDelete },
  })
}

const titles = (wrapper: ReturnType<typeof mountDialog>) =>
  wrapper.findAll('.action-title').map((e) => e.text())

describe('ListActionsDialog', () => {
  it('names the list in the question', () => {
    const wrapper = mountDialog(list())

    expect(wrapper.get('.question').text()).toBe('What should happen to “Supermarkt”?')
  })

  it('offers edit, archive and delete for an active list', () => {
    const wrapper = mountDialog(list())

    expect(titles(wrapper)).toEqual(['Edit', 'Archive', 'Delete'])
  })

  it('offers restore instead of archive for an archived list', () => {
    const wrapper = mountDialog(list('2026-02-01T10:00:00Z'))

    expect(titles(wrapper)).toEqual(['Edit', 'Restore', 'Delete'])
  })

  it('hides delete from members who may not delete', () => {
    const wrapper = mountDialog(list(), false)

    expect(titles(wrapper)).toEqual(['Edit', 'Archive'])
  })

  it('hands over to the name form on rename, without a request', async () => {
    const wrapper = mountDialog(list())

    await wrapper.findAll('.action')[0]!.trigger('click')

    expect(wrapper.emitted('rename')).toHaveLength(1)
    expect(service.update).not.toHaveBeenCalled()
  })

  it('archives right away and closes', async () => {
    service.setArchived.mockResolvedValue(list('2026-02-01T10:00:00Z'))
    const wrapper = mountDialog(list())

    await wrapper.findAll('.action')[1]!.trigger('click')
    await flushPromises()

    expect(service.setArchived).toHaveBeenCalledWith('l1', true)
    expect(wrapper.props('open')).toBe(false)
  })

  it('restores an archived list', async () => {
    service.setArchived.mockResolvedValue(list())
    const wrapper = mountDialog(list('2026-02-01T10:00:00Z'))

    await wrapper.findAll('.action')[1]!.trigger('click')
    await flushPromises()

    expect(service.setArchived).toHaveBeenCalledWith('l1', false)
    expect(wrapper.props('open')).toBe(false)
  })

  it('shows the error and stays open when archiving fails', async () => {
    service.setArchived.mockRejectedValue(new ApiError('NETWORK'))
    const wrapper = mountDialog(list())

    await wrapper.findAll('.action')[1]!.trigger('click')
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toContain('The server cannot be reached.')
    expect(wrapper.props('open')).toBe(true)
  })

  it('asks again before deleting, and the first click deletes nothing', async () => {
    const wrapper = mountDialog(list())

    await wrapper.findAll('.action')[2]!.trigger('click')

    expect(service.remove).not.toHaveBeenCalled()
    expect(wrapper.get('.confirm').text()).toContain('“Supermarkt” is deleted')
    expect(wrapper.findAll('.action')).toHaveLength(0)
    // The final "yes" is the filled red button, as in the household settings.
    expect(wrapper.get('.delete').classes()).toContain('base-button--danger-solid')
  })

  // On a phone the second "Delete" lies where the first one was.
  it('does not delete for a double tap on "Delete"', async () => {
    const clock = stopReadingClock()
    const wrapper = mountDialog(list())
    clock.pass()

    await tap(wrapper.findAll('.action')[2]!.element)
    await tap(wrapper.get('.delete').element)
    expect(service.remove).not.toHaveBeenCalled()

    clock.pass()
    await tap(wrapper.get('.delete').element)
    expect(service.remove).toHaveBeenCalledWith('l1')
  })

  it('goes back from the question without deleting', async () => {
    const wrapper = mountDialog(list())
    await wrapper.findAll('.action')[2]!.trigger('click')

    await wrapper.get('.back').trigger('click')

    expect(service.remove).not.toHaveBeenCalled()
    expect(titles(wrapper)).toEqual(['Edit', 'Archive', 'Delete'])
  })

  it('deletes after the confirmation and closes', async () => {
    service.remove.mockResolvedValue()
    const wrapper = mountDialog(list())
    await wrapper.findAll('.action')[2]!.trigger('click')

    await wrapper.get('.delete').trigger('click')
    await flushPromises()

    expect(service.remove).toHaveBeenCalledWith('l1')
    expect(wrapper.props('open')).toBe(false)
  })

  it('shows the error and stays on the question when deleting is refused', async () => {
    service.remove.mockRejectedValue(new ApiError('FORBIDDEN', 403))
    const wrapper = mountDialog(list())
    await wrapper.findAll('.action')[2]!.trigger('click')

    await wrapper.get('.delete').trigger('click')
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toContain('You are not allowed to do this.')
    expect(wrapper.find('.confirm').exists()).toBe(true)
    expect(wrapper.props('open')).toBe(true)
  })

  it('disables all actions with a hint while offline', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const wrapper = mountDialog(list())

    expect(wrapper.get('[role="status"]').text()).toBe(
      'Lists can only be created or changed online.',
    )
    const buttons = wrapper.findAll('.action')
    expect(buttons.map((b) => b.attributes('disabled'))).toEqual(['', '', ''])

    await buttons[0]!.trigger('click')
    await buttons[1]!.trigger('click')
    expect(wrapper.emitted('rename')).toBeUndefined()
    expect(service.setArchived).not.toHaveBeenCalled()
  })

  it('disables confirming deletion if the connection drops, keeping back active', async () => {
    const wrapper = mountDialog(list())
    await wrapper.findAll('.action')[2]!.trigger('click')

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    window.dispatchEvent(new Event('offline'))
    await flushPromises()

    expect(wrapper.get('[role="status"]').text()).toBe(
      'Lists can only be created or changed online.',
    )
    expect(wrapper.get('.delete').attributes('disabled')).toBeDefined()
    expect(wrapper.get('.back').attributes('disabled')).toBeUndefined()
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})
