import { mount } from '@vue/test-utils'
import { defineComponent } from 'vue'
import { describe, expect, it } from 'vitest'

import { createAppI18n, type Locale } from '@/i18n'

import { useUnsentRecipesText } from '../useUnsentRecipesText'

function setupText(locale: Locale) {
  let result!: ReturnType<typeof useUnsentRecipesText>
  const Host = defineComponent({
    setup() {
      result = useUnsentRecipesText()
      return () => null
    },
  })
  mount(Host, { global: { plugins: [createAppI18n([locale], locale)] } })
  return result
}

describe('useUnsentRecipesText', () => {
  it.each<{ recipes: string[]; de: string | null; en: string | null }>([
    { recipes: [], de: null, en: null },
    {
      recipes: ['Lasagne'],
      de: 'Darunter sind die Zutaten aus „Lasagne“.',
      en: 'This includes the ingredients of “Lasagne”.',
    },
    {
      recipes: ['Lasagne', 'Pizza'],
      de: 'Darunter sind die Zutaten aus „Lasagne“ und „Pizza“.',
      en: 'This includes the ingredients of “Lasagne” and “Pizza”.',
    },
    {
      recipes: ['Lasagne', 'Pizza', 'Chili'],
      de: 'Darunter sind die Zutaten aus „Lasagne“, „Pizza“ und „Chili“.',
      en: 'This includes the ingredients of “Lasagne”, “Pizza”, and “Chili”.',
    },
    {
      recipes: ['Lasagne', 'Pizza', 'Chili', 'Curry'],
      de: 'Darunter sind die Zutaten aus 4 Rezepten.',
      en: 'This includes the ingredients of 4 recipes.',
    },
  ])('names $recipes.length recipes', ({ recipes, de, en }) => {
    expect(setupText('de')(recipes)).toBe(de)
    expect(setupText('en')(recipes)).toBe(en)
  })

  it('names two recipes with the same title once, but counts both', () => {
    const text = setupText('de')

    expect(text(['Lasagne', 'Lasagne'])).toBe('Darunter sind die Zutaten aus „Lasagne“.')
    expect(text(['Lasagne', 'Lasagne', 'Pizza', 'Chili'])).toBe(
      'Darunter sind die Zutaten aus 4 Rezepten.',
    )
  })

  it('shows a title as it is, also with characters the translations use', () => {
    expect(setupText('de')(['{name} | @:logout $1'])).toBe(
      'Darunter sind die Zutaten aus „{name} | @:logout $1“.',
    )
  })
})
