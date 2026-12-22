import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'

import { createAppI18n } from '@/i18n'
import type { NamedCategory } from '@/composables/useItemForm'
import type { ItemChange } from '@/stores/items'
import { makeItem, makeList } from '@/test/fixtures'
import { createFakeStores } from '@/test/stores'
import type { Item, List } from '@/types/api'

import ItemFormCard from '../ItemFormCard.vue'

const list: List = makeList({ icon: 'supermarket' })
const tomatoes: Item = makeItem({ name: 'Tomaten' })
const garden: List = makeList({ id: 'l2', name: 'Gartenmarkt', icon: 'garden' })
const pharmacy: List = makeList({ id: 'l3', name: 'Apotheke', icon: 'pharmacy' })

// What the stub's editChanges() returns: null for an invalid form.
let formChanges: ItemChange | null = {}
let formCategory: NamedCategory | undefined

// The form inside is not under test here; the stub renders the slot and lets
// a test report a change like the real form does.
const ItemFormStub = defineComponent({
  emits: ['dirty'],
  setup(_, { slots, emit, expose }) {
    expose({ editChanges: () => formChanges, changedCategory: formCategory })
    return () =>
      h('div', { class: 'form-stub' }, [
        h('button', { class: 'make-dirty', onClick: () => emit('dirty', true) }),
        slots.details?.(),
      ])
  },
})

function mountCard(props: Record<string, unknown>, locale: 'de' | 'en' = 'de') {
  const { pinia } = createFakeStores({ overrides: { preferences: { locale } } })
  return mount(ItemFormCard, {
    props: { list, ...props },
    global: {
      plugins: [pinia, createAppI18n([locale], null)],
      stubs: { ItemForm: ItemFormStub },
    },
  })
}

const created = { who: { kind: 'member', name: 'Sophie' }, at: '2026-12-09T09:12:00Z' } as const

describe('ItemFormCard', () => {
  beforeEach(() => {
    formChanges = {}
    formCategory = undefined
  })

  it('shows the bar of a new item collapsed', async () => {
    const wrapper = mountCard({ collapsed: true })

    expect(wrapper.get('section').attributes('aria-label')).toBe('Erstellen')
    expect(wrapper.get('.bar-title').text()).toBe('Neuer Artikel')
    expect(wrapper.get('.bar-summary').text()).toBe('In Supermarkt · mit Menge, Einheit und Notiz')

    await wrapper.get('.bar').trigger('click')

    expect(wrapper.emitted('expand')).toHaveLength(1)
  })

  it('shows the bar of an edited item collapsed', () => {
    const wrapper = mountCard({ collapsed: true, item: tomatoes })

    expect(wrapper.get('section').attributes('aria-label')).toBe('Bearbeiten')
    expect(wrapper.get('.bar-title').text()).toBe('Tomaten bearbeiten')
    expect(wrapper.get('.bar-summary').text()).toBe('In Supermarkt')
  })

  it('has a collapse button named after what it collapses when collapsible', async () => {
    const wrapper = mountCard({ collapsible: true })

    expect(wrapper.get('h2').text()).toBe('Neuer Artikel')
    expect(wrapper.get('.collapse').attributes('aria-label')).toBe(
      'Erstellen einklappen und Überblick öffnen',
    )

    await wrapper.get('.collapse').trigger('click')
    expect(wrapper.emitted('collapse')).toHaveLength(1)

    await wrapper.setProps({ item: tomatoes })
    expect(wrapper.get('.collapse').attributes('aria-label')).toBe(
      'Bearbeiten einklappen und Überblick öffnen',
    )
  })

  it('has no collapse button without an overview', () => {
    expect(mountCard({}).find('.collapse').exists()).toBe(false)
  })

  it('shows "not saved yet" in the bar only after the form was changed', async () => {
    const wrapper = mountCard({ item: tomatoes })
    expect(wrapper.find('.bar-summary').exists()).toBe(false)

    await wrapper.get('.make-dirty').trigger('click')
    await wrapper.setProps({ collapsed: true })

    expect(wrapper.get('.bar-summary').text()).toBe('Noch nicht gespeichert · in Supermarkt')
  })

  it('shows the box and the link to a new item only when editing', async () => {
    const wrapper = mountCard({ item: tomatoes, created })

    expect(wrapper.text()).toContain('Eingetragen von Sophie')
    expect(wrapper.get('.tag').text()).toBe('In Supermarkt')

    await wrapper.get('.to-new').trigger('click')
    expect(wrapper.emitted('new')).toHaveLength(1)

    const fresh = mountCard({})
    expect(fresh.find('.to-new').exists()).toBe(false)
    expect(fresh.text()).not.toContain('Eingetragen von')
  })

  it('offers the move only when editing with lists to move to', () => {
    expect(mountCard({ item: tomatoes, created }).find('[role="group"]').exists()).toBe(false)
    expect(
      mountCard({ moveTargets: [garden] })
        .find('[role="group"]')
        .exists(),
    ).toBe(false)

    const wrapper = mountCard({ item: tomatoes, moveTargets: [garden, pharmacy] })
    expect(wrapper.text()).toContain('In andere Liste verschieben')
    expect(wrapper.findAll('[role="group"] button').map((b) => b.text())).toEqual([
      'Gartenmarkt',
      'Apotheke',
    ])
  })

  it('emits a move with the list and the changed fields of the form', async () => {
    formChanges = { name: 'Cherrytomaten' }
    const wrapper = mountCard({ item: tomatoes, created, moveTargets: [garden, pharmacy] })

    await wrapper.findAll('[role="group"] button')[1]!.trigger('click')

    expect(wrapper.emitted('move')).toEqual([[pharmacy, { name: 'Cherrytomaten' }, undefined]])
  })

  it('sends a picked category along with a move', async () => {
    formCategory = { name: 'Tomaten', category: 'pantry' }
    const wrapper = mountCard({ item: tomatoes, moveTargets: [garden] })

    await wrapper.get('[role="group"] button').trigger('click')

    expect(wrapper.emitted('move')).toEqual([[garden, {}, formCategory]])
  })

  it('does not move while the form is invalid', async () => {
    formChanges = null
    const wrapper = mountCard({ item: tomatoes, moveTargets: [garden] })

    await wrapper.get('[role="group"] button').trigger('click')

    expect(wrapper.emitted('move')).toBeUndefined()
  })
})
