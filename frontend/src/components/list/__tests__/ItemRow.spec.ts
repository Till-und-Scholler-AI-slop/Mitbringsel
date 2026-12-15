import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import { makeItem } from '@/test/fixtures'
import type { Item } from '@/types/api'

import ItemRow from '../ItemRow.vue'

function item(overrides: Partial<Item> = {}): Item {
  return makeItem({ name: 'Milch', ...overrides })
}

const JONAS = { name: 'Jonas', avatarUrl: null }

function mountRow(
  i: Item,
  person: { name: string; avatarUrl: string | null } | null = JONAS,
  extra: Record<string, unknown> = {},
) {
  return mount(ItemRow, {
    props: { item: i, person, ...extra },
    global: { plugins: [createAppI18n(['en'], null)] },
  })
}

describe('ItemRow: open item', () => {
  it('shows the name, and no pill, note or checkmark without them', () => {
    const wrapper = mountRow(item())

    expect(wrapper.get('.name').text()).toBe('Milch')
    expect(wrapper.find('.quantity').exists()).toBe(false)
    expect(wrapper.find('.note').exists()).toBe(false)
    expect(wrapper.find('.box svg').exists()).toBe(false)
  })

  it('shows quantity with unit as a pill and the note below the name', () => {
    const wrapper = mountRow(item({ quantity: 2, unit: 'l', note: 'Hafer' }))

    expect(wrapper.get('.quantity').text()).toBe('2 l')
    expect(wrapper.get('.note').text()).toBe('Hafer')
  })

  it('puts the quantity under the name, before the note, and keeps the side column', () => {
    const wrapper = mountRow(item({ quantity: 2, unit: 'pack', note: 'Hafer' }))

    // Under the name in a narrow row; CSS (a container query on the row)
    // shows the side column instead when the row is wide.
    const sub = wrapper.get('.text .sub')
    expect(sub.findAll(':scope > span').map((s) => s.classes()[0])).toEqual(['quantity', 'note'])
    expect(sub.get('.quantity--below').text()).toBe('2 packs')
    expect(wrapper.get('.quantity--side').text()).toBe('2 packs')
  })

  it('shows the quantity under the name without a note', () => {
    const wrapper = mountRow(item({ quantity: 500, unit: 'g' }))

    expect(wrapper.get('.sub').text()).toBe('500 g')
    expect(wrapper.find('.note').exists()).toBe(false)
  })

  it('has no second line without quantity and note', () => {
    const wrapper = mountRow(item())

    expect(wrapper.find('.sub').exists()).toBe(false)
  })

  it('names everything in the label of the button and says who added it', () => {
    const wrapper = mountRow(item({ quantity: 2, unit: 'l', note: 'Hafer' }))

    expect(wrapper.get('button').attributes('aria-label')).toBe(
      'Milch, 2 l, Hafer, by Jonas – check off',
    )
  })

  it('leaves out the person when unknown', () => {
    const wrapper = mountRow(item(), null)

    expect(wrapper.get('button').attributes('aria-label')).toBe('Milch – check off')
    expect(wrapper.find('.quantity').exists()).toBe(false)
  })

  it('asks the parent to toggle on a click on the row', async () => {
    const wrapper = mountRow(item())

    await wrapper.get('button').trigger('click')

    expect(wrapper.emitted('toggle')).toHaveLength(1)
  })
})

describe('ItemRow: checked item', () => {
  const done = item({ checked: true, checkedBy: 'u2', note: 'Hafer', quantity: 2, unit: 'l' })

  it('keeps the quantity on the right, not under the name', () => {
    const wrapper = mountRow(done)

    expect(wrapper.find('.quantity--below').exists()).toBe(false)
    expect(wrapper.find('.sub').exists()).toBe(false)
    expect(wrapper.get('.quantity--side').text()).toBe('2 l')
  })

  it('shows a checkmark and hides the note', () => {
    const wrapper = mountRow(done)

    expect(wrapper.classes()).toContain('row--done')
    expect(wrapper.find('.box svg').exists()).toBe(true)
    expect(wrapper.find('.note').exists()).toBe(false)
  })

  it('says who checked it and offers to bring it back', () => {
    const wrapper = mountRow(done)

    expect(wrapper.get('button').attributes('aria-label')).toBe(
      'Milch, 2 l, checked by Jonas – bring back',
    )
  })
})

describe('ItemRow: just changed by another member', () => {
  function mountRecent(i: Item, recent: { name: string | null } | null) {
    return mount(ItemRow, {
      props: { item: i, person: JONAS, recent },
      global: { plugins: [createAppI18n(['en'], null)] },
    })
  }

  it('is highlighted with the name of the member, also in the label', () => {
    const wrapper = mountRecent(item(), { name: 'Ben' })

    expect(wrapper.get('li').classes()).toContain('row--recent')
    expect(wrapper.get('.recent').text()).toBe('Ben · just changed')
    expect(wrapper.get('button').attributes('aria-label')).toBe(
      'Milch, by Jonas, just changed by Ben – check off',
    )
  })

  it('puts the name apart, so only the name gets cut off when it is long', () => {
    const name = 'Benedikt „Ben“ Müller-Lüdenscheidt'
    const recent = mountRecent(item(), { name }).get('.recent')

    expect(recent.get('.recent-name').text()).toBe(name)
    expect(recent.attributes('title')).toBe(`${name} · just changed`)
  })

  it('says only "just changed" when the member is unknown', () => {
    const wrapper = mountRecent(item(), { name: null })

    expect(wrapper.get('.recent').text()).toBe('Just changed')
  })

  it('is not highlighted without a recent change or once checked off', () => {
    expect(mountRecent(item(), null).find('.recent').exists()).toBe(false)

    const done = mountRecent(item({ checked: true }), { name: 'Ben' })
    expect(done.find('.recent').exists()).toBe(false)
    expect(done.get('li').classes()).not.toContain('row--recent')
  })
})

describe('ItemRow: edit button', () => {
  it('lets an open item be edited', async () => {
    const wrapper = mountRow(item())

    const edit = wrapper.get('.edit')
    expect(edit.attributes('aria-label')).toBe('Edit Milch')
    await edit.trigger('click')

    expect(wrapper.emitted('edit')).toHaveLength(1)
    expect(wrapper.emitted('toggle')).toBeUndefined()
  })

  it('offers no edit button for a done item', () => {
    const wrapper = mountRow(
      item({ checked: true, checkedBy: 'u1', checkedAt: '2026-02-01T10:00:00Z' }),
    )

    expect(wrapper.find('.edit').exists()).toBe(false)
  })
})

describe('ItemRow: form open in the card', () => {
  it('says that the item is being edited in the label and the ring, not with a tag', () => {
    const wrapper = mountRow(item(), JONAS, { editing: true })

    expect(wrapper.classes()).toContain('row--editing')
    expect(wrapper.find('.editing').exists()).toBe(false)
    expect(wrapper.get('button').attributes('aria-label')).toBe(
      'Milch, by Jonas, being edited – check off',
    )
  })

  it('keeps the recent change next to it', () => {
    const wrapper = mountRow(item(), JONAS, { editing: true, recent: { name: 'Lena' } })

    expect(wrapper.classes()).toEqual(expect.arrayContaining(['row--editing', 'row--recent']))
    expect(wrapper.findAll('.tags > span').map((s) => s.text())).toEqual(['Lena · just changed'])
  })

  it('shows nothing for a done item', () => {
    const wrapper = mountRow(item({ checked: true }), JONAS, { editing: true })

    expect(wrapper.classes()).not.toContain('row--editing')
  })

  it('announces a dialog only when the edit button opens one', () => {
    expect(mountRow(item()).get('.edit').attributes('aria-haspopup')).toBe('dialog')
    expect(
      mountRow(item(), JONAS, { opensDialog: false }).get('.edit').attributes('aria-haspopup'),
    ).toBeUndefined()
  })
})

describe('ItemRow: pending sync', () => {
  it('shows the clock icon with its label only when pending', () => {
    expect(mountRow(item()).find('.pending').exists()).toBe(false)

    const wrapper = mountRow(item(), JONAS, { pending: true })
    const clock = wrapper.get('.pending')
    expect(clock.attributes('role')).toBe('img')
    expect(clock.attributes('aria-label')).toBe('Not synced yet')
    expect(wrapper.get('button').attributes('aria-label')).toBe(
      'Milch, by Jonas, not synced yet – check off',
    )
  })

  it('uses the German label for the clock icon', () => {
    const wrapper = mount(ItemRow, {
      props: { item: item(), person: JONAS, pending: true },
      global: { plugins: [createAppI18n(['de'], null)] },
    })

    expect(wrapper.get('.pending').attributes('aria-label')).toBe('Noch nicht synchronisiert')
    expect(wrapper.get('button').attributes('aria-label')).toBe(
      'Milch, von Jonas, noch nicht synchronisiert – abhaken',
    )
  })

  it('shows no clock icon for a done item', () => {
    const wrapper = mountRow(item({ checked: true }), JONAS, { pending: true })

    expect(wrapper.find('.pending').exists()).toBe(false)
    expect(wrapper.get('button').attributes('aria-label')).toBe(
      'Milch, checked by Jonas – bring back',
    )
  })
})

describe('ItemRow: selectable (list column)', () => {
  const selectable = { selectable: true }

  it('splits the row into a checkbox button and a button that opens the form', () => {
    const wrapper = mountRow(item({ quantity: 2, unit: 'l', note: 'Hafer' }), JONAS, selectable)

    expect(wrapper.get('.check').attributes('aria-label')).toBe('Check off Milch')
    expect(wrapper.get('.open').attributes('aria-label')).toBe('Edit: Milch, 2 l, Hafer, by Jonas')
    expect(wrapper.get('.open .name').text()).toBe('Milch')
    expect(wrapper.find('.open .chevron').exists()).toBe(true)
    expect(wrapper.find('.toggle').exists()).toBe(false)
    expect(wrapper.find('.edit').exists()).toBe(false)
    expect(wrapper.get('.open').attributes('aria-haspopup')).toBeUndefined()
  })

  it('checks off with the checkbox and opens the form with the rest of the row', async () => {
    const wrapper = mountRow(item(), JONAS, selectable)

    await wrapper.get('.check').trigger('click')
    expect(wrapper.emitted('toggle')).toHaveLength(1)
    expect(wrapper.emitted('edit')).toBeUndefined()

    await wrapper.get('.open').trigger('click')
    expect(wrapper.emitted('edit')).toHaveLength(1)
    expect(wrapper.emitted('toggle')).toHaveLength(1)
  })

  it('says in the label that the form is open, and marks the row', () => {
    const wrapper = mountRow(item(), JONAS, { ...selectable, editing: true })

    expect(wrapper.classes()).toContain('row--editing')
    expect(wrapper.get('.open').attributes('aria-label')).toBe(
      'Edit: Milch, by Jonas, being edited',
    )
    expect(wrapper.find('.editing').exists()).toBe(false)
  })

  it('keeps the plain row for a done item', () => {
    const wrapper = mountRow(
      item({ checked: true, checkedBy: 'u1', checkedAt: '2026-02-01T10:00:00Z' }),
      JONAS,
      selectable,
    )

    expect(wrapper.find('.toggle').exists()).toBe(true)
    expect(wrapper.find('.check').exists()).toBe(false)
    expect(wrapper.find('.open').exists()).toBe(false)
    expect(wrapper.classes()).not.toContain('row--selectable')
  })
})

describe('ItemRow: sortable', () => {
  function mountDe(i: Item, extra: Record<string, unknown> = {}) {
    return mount(ItemRow, {
      props: { item: i, person: JONAS, ...extra },
      global: { plugins: [createAppI18n(['de'], null)] },
    })
  }

  it('has no grip without sortable', () => {
    const wrapper = mountDe(item({ name: 'Mehl' }))

    expect(wrapper.find('[data-sort-grip]').exists()).toBe(false)
    expect(wrapper.attributes('data-sort-id')).toBeUndefined()
  })

  it('puts the grip first, before the toggle, on the phone', () => {
    const wrapper = mountDe(item({ id: 'i7', name: 'Mehl' }), { sortable: true })

    const first = wrapper.element.firstElementChild as HTMLElement
    expect(first.matches('[data-sort-grip]')).toBe(true)
    expect(first.nextElementSibling?.classList.contains('toggle')).toBe(true)
    expect(first.getAttribute('aria-label')).toBe('Mehl verschieben')
    expect(first.getAttribute('type')).toBe('button')
    expect(wrapper.attributes('data-sort-id')).toBe('i7')
    expect(wrapper.classes()).toContain('row--sortable')
  })

  it('puts the grip first, before the checkbox, in the list column', () => {
    const wrapper = mountDe(item({ name: 'Mehl' }), { sortable: true, selectable: true })

    const first = wrapper.element.firstElementChild as HTMLElement
    expect(first.matches('[data-sort-grip]')).toBe(true)
    expect(first.nextElementSibling?.classList.contains('check')).toBe(true)
    expect(first.getAttribute('aria-label')).toBe('Mehl verschieben')
  })

  it('gives a done item no grip', () => {
    const wrapper = mountDe(item({ name: 'Mehl', checked: true, checkedBy: 'u2' }), {
      sortable: true,
    })

    expect(wrapper.find('[data-sort-grip]').exists()).toBe(false)
    expect(wrapper.attributes('data-sort-id')).toBeUndefined()
    expect(wrapper.classes()).not.toContain('row--sortable')
  })

  it.each([
    { name: 'held by a finger', lift: { phase: 'lift', hint: true }, hint: true },
    { name: 'moving after the hold', lift: { phase: 'move', hint: true }, hint: false },
    { name: 'lifted by the grip', lift: { phase: 'lift', hint: false }, hint: false },
  ])('is lifted and shows the hint only $name', ({ lift, hint }) => {
    const wrapper = mountDe(item({ name: 'Mehl' }), { sortable: true, lift })

    expect(wrapper.classes()).toContain('row--lifted')
    expect(wrapper.get('[data-sort-grip]').classes()).toContain('grip--lifted')
    expect(wrapper.find('.lift-hint').exists()).toBe(hint)
  })

  it('says "Zum Verschieben ziehen" in the hint, hidden from screen readers', () => {
    const wrapper = mountDe(item({ name: 'Mehl' }), {
      sortable: true,
      lift: { phase: 'lift', hint: true },
    })

    expect(wrapper.get('.lift-hint').text()).toBe('Zum Verschieben ziehen')
    expect(wrapper.get('.lift-hint').attributes('aria-hidden')).toBe('true')
  })

  it('is not lifted without lift', () => {
    const wrapper = mountDe(item({ name: 'Mehl' }), { sortable: true })

    expect(wrapper.classes()).not.toContain('row--lifted')
    expect(wrapper.find('.lift-hint').exists()).toBe(false)
  })
})
