import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'

import type { CategoryChoice } from '@/composables/useItemForm'
import { createAppI18n } from '@/i18n'
import type { ItemCategory } from '@/services/itemCategory/categories'
import { useItemsStore } from '@/stores/items'
import { makeSuggestion } from '@/test/fixtures'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'

import CategoryField from '../CategoryField.vue'

let ctx: FakeStoresContext
let wrapper: VueWrapper

// Keeps the choice like the form does.
function mountField(name: string, choice?: CategoryChoice) {
  const mounted = mount(CategoryField, {
    props: {
      name,
      groupId: 'g1',
      modelValue: choice,
      'onUpdate:modelValue': (value: CategoryChoice) => mounted.setProps({ modelValue: value }),
    },
    attachTo: document.body,
    global: { plugins: [ctx.pinia, createAppI18n(['de'], null)] },
  })
  wrapper = mounted
  return mounted
}

function assigned(name: string, category: ItemCategory, clock = '0000019a2b3c4d5e-0000-ben') {
  ctx.events.emit({
    type: 'itemCategoryChanged',
    payload: {
      groupId: 'g1',
      actorId: 'ben',
      suggestion: makeSuggestion({ name, category, categoryClock: clock }),
    },
  })
}

const button = () => wrapper.get('button[aria-expanded]')
const choices = () => wrapper.findAll('[role="group"] button')
const pressed = () =>
  choices()
    .filter((b) => b.attributes('aria-pressed') === 'true')
    .map((b) => b.text())
const pick = async (name: string) => {
  await button().trigger('click')
  await choices()
    .find((b) => b.text() === name)!
    .trigger('click')
}

beforeEach(() => {
  ctx = createFakeStores({ userId: 'u1' })
})
afterEach(() => wrapper.unmount())

describe('CategoryField', () => {
  it.each([
    ['Eier', 'Kühlregal · automatisch'],
    ['Muffinförmchen', 'Sonstiges · nicht erkannt'],
    ['  ', 'Automatisch · nach dem Namen'],
  ])('says for "%s": %s', (name, text) => {
    mountField(name)

    expect(button().text()).toBe(text)
    expect(wrapper.text()).not.toContain('Gilt für')
  })

  it('follows the name while typing', async () => {
    const field = mountField('Ei')
    await field.setProps({ name: 'Eis' })
    expect(button().text()).toBe('Tiefkühl · automatisch')

    await field.setProps({ name: 'Eistee' })
    expect(button().text()).toBe('Getränke · automatisch')
  })

  it('opens the choices with the current one pressed', async () => {
    mountField('Eier')
    await button().trigger('click')

    expect(button().attributes('aria-expanded')).toBe('true')
    // jsdom does not focus on click either, like Safari.
    expect(document.activeElement).toBe(button().element)
    expect(choices()).toHaveLength(12)
    expect(pressed()).toEqual(['Automatisch: Kühlregal'])
    expect(wrapper.text()).toContain('Gilt für „Eier“ bei allen im Haushalt')
  })

  it('takes a choice, closes and gives the focus back', async () => {
    const field = mountField('Eier')
    await pick('Vorrat')

    expect(field.emitted('update:modelValue')).toEqual([['pantry']])
    expect(button().text()).toBe('Vorrat · von Hand')
    expect(choices()).toHaveLength(0)
    expect(document.activeElement).toBe(button().element)
    // Nothing is saved before the form is.
    expect(ctx.outbox.changes()).toEqual([])

    await button().trigger('click')
    expect(pressed()).toEqual(['Vorrat'])
  })

  it('names the current name when it changes after the choice', async () => {
    const field = mountField('Eier', 'pantry')
    await field.setProps({ name: 'Eierkarton ' })

    expect(button().text()).toBe('Vorrat · von Hand')
    expect(wrapper.text()).toContain('Gilt für „Eierkarton“')
  })

  it('goes back to automatic, and says that this is for everyone too', async () => {
    assigned('Eier', 'pantry')
    const field = mountField('Eier')
    expect(button().text()).toBe('Vorrat · von Hand')

    await wrapper.get('.reset').trigger('click')

    expect(field.emitted('update:modelValue')).toEqual([[null]])
    expect(button().text()).toBe('Kühlregal · automatisch')
    expect(wrapper.find('.reset').exists()).toBe(false)
    expect(wrapper.text()).toContain('Gilt für „Eier“')
    expect(document.activeElement).toBe(button().element)
  })

  it('says nothing about others when going back changes nothing', async () => {
    const field = mountField('Eier', 'pantry')
    await wrapper.get('.reset').trigger('click')

    // Not null: that would delete what someone assigns until the form is saved.
    expect(field.emitted('update:modelValue')).toEqual([[undefined]])
    expect(button().text()).toBe('Kühlregal · automatisch')
    expect(wrapper.text()).not.toContain('Gilt für')
  })

  it('follows an assignment by someone else after the choice was taken back', async () => {
    mountField('Eier', 'pantry')
    await wrapper.get('.reset').trigger('click')
    assigned('Eier', 'snacks')
    await flushPromises()

    expect(button().text()).toBe('Süßes & Snacks · von Hand')
  })

  it('chooses nothing by pressing "Automatisch" without a name', async () => {
    assigned('Butter', 'snacks')
    const field = mountField('')
    await pick('Automatisch')
    expect(choices()).toHaveLength(0)

    await field.setProps({ name: 'Butter' })
    expect(button().text()).toBe('Süßes & Snacks · von Hand')
  })

  it('names no automatic category while there is no name', async () => {
    const field = mountField('Eier', 'pantry')
    expect(wrapper.get('.reset').text()).toBe('Wieder automatisch (Kühlregal)')

    await field.setProps({ name: ' ' })
    expect(wrapper.get('.reset').text()).toBe('Wieder automatisch')
  })

  it('follows an assignment by someone else, but not over an own choice', async () => {
    mountField('Eier')
    assigned('Eier', 'snacks')
    await flushPromises()
    expect(button().text()).toBe('Süßes & Snacks · von Hand')

    await pick('Vorrat')
    assigned('Eier', 'drinks', '0000019a2b3c4d5f-0000-ben')
    await flushPromises()
    expect(button().text()).toBe('Vorrat · von Hand')
  })

  it('shows an assignment that waits offline', async () => {
    await useItemsStore().setCategory('g1', 'Eier', 'snacks')
    mountField('eier')

    expect(button().text()).toBe('Süßes & Snacks · von Hand')
  })

  it('closes only the choices on Escape', async () => {
    mountField('Eier')
    const outside = vi.fn()
    document.body.addEventListener('keydown', outside)
    await button().trigger('click')

    const first = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    choices()[3]!.element.dispatchEvent(first)
    await flushPromises()

    expect(choices()).toHaveLength(0)
    expect(first.defaultPrevented).toBe(true)
    expect(outside).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(button().element)

    // With nothing open, Escape belongs to the dialog again.
    await button().trigger('keydown', { key: 'Escape' })
    expect(outside).toHaveBeenCalledOnce()
    document.body.removeEventListener('keydown', outside)
  })

  it('has the label, the category and where it comes from as its name', () => {
    mountField('Eier')
    const ids = button().attributes('aria-labelledby')!.split(' ')

    expect(ids.map((id) => document.getElementById(id)!.textContent)).toEqual([
      'Kategorie',
      'Kühlregal · automatisch',
    ])
  })

  it('has whom a choice affects as its description', async () => {
    mountField('Eier')
    expect(button().attributes('aria-describedby')).toBeUndefined()

    await pick('Vorrat')
    const description = document.getElementById(button().attributes('aria-describedby')!)
    expect(description!.textContent!.trim()).toBe(
      'Gilt für „Eier“ bei allen im Haushalt, auch beim nächsten Einkauf.',
    )
  })
})
