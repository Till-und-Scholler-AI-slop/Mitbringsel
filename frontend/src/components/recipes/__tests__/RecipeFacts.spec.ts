import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import { createAppI18n, type Locale } from '@/i18n'
import { makeRecipe } from '@/test/fixtures'
import type { Recipe, RecipeDiet } from '@/types/api'

import RecipeFacts from '../RecipeFacts.vue'

function mountFacts(recipe: Partial<Recipe>, own: boolean, locale: Locale = 'de') {
  return mount(RecipeFacts, {
    props: { recipe: makeRecipe(recipe), own },
    global: { plugins: [createAppI18n([locale], null)] },
  })
}

const copiedFrom = { recipeId: 'r0', authorName: 'Sophie' }

describe('RecipeFacts', () => {
  it('says of an own recipe who sees it and whose it is a copy of', () => {
    const wrapper = mountFacts({ visibility: 'households', copiedFrom, durationMinutes: 65 }, true)

    expect(wrapper.get('.visibility').text()).toBe('Meine Haushalte')
    expect(wrapper.get('.copied').text()).toBe('nach Sophie')
    expect(wrapper.get('.duration').text().replace(/\s+/g, ' ')).toBe('Dauer: 1 Std. 5 Min.')
    expect(wrapper.find('.author').exists()).toBe(false)
  })

  it('says of the recipe of someone else only who wrote it', () => {
    const wrapper = mountFacts(
      { author: { id: 'u2', displayName: 'Tom', avatarUrl: null }, copiedFrom },
      false,
    )

    expect(wrapper.get('.author-name').text()).toBe('Tom')
    expect(wrapper.find('.visibility').exists()).toBe(false)
    expect(wrapper.find('.copied').exists()).toBe(false)
    // Neither a duration nor tags: nothing in their place.
    expect(wrapper.find('.duration').exists()).toBe(false)
    expect(wrapper.find('ul').exists()).toBe(false)
  })

  it('lists the tags under a name, in English', () => {
    const wrapper = mountFacts({ diets: ['vegan'], course: 'main', difficulty: 'easy' }, true, 'en')

    expect(wrapper.get('ul').attributes('aria-label')).toBe('Categories')
    expect(wrapper.findAll('li').map((li) => li.text())).toEqual(['Vegan', 'Main course', 'Easy'])
    expect(wrapper.get('.visibility').text()).toBe('Private')
  })

  it.each([true, false])('links to the site a recipe comes from, own: %s', (own) => {
    const wrapper = mountFacts({ sourceUrl: 'https://good.example@evil.example/linsen' }, own)
    const link = wrapper.get('a')

    // The site the browser goes to, not the one in front of the @.
    expect(link.text().replace(/\s+/g, ' ')).toBe('Quelle: evil.example (öffnet einen neuen Tab)')
    expect(link.attributes()).toMatchObject({
      href: 'https://good.example@evil.example/linsen',
      target: '_blank',
      rel: 'noopener noreferrer',
    })
  })

  it.each([null, 'javascript:alert(1)', 'data:text/html,x', 'ftp://example.com', 'Kochbuch'])(
    'shows no link for %j, also if it is stored',
    (sourceUrl) => {
      const wrapper = mountFacts({ sourceUrl }, true)

      expect(wrapper.find('a').exists()).toBe(false)
      expect(wrapper.text()).not.toContain('Quelle')
    },
  )

  it.each([
    { diets: ['vegetarian', 'vegan', 'glutenFree'], want: ['Vegan', 'Glutenfrei'] },
    { diets: ['vegetarian', 'glutenFree'], want: ['Vegetarisch', 'Glutenfrei'] },
  ] satisfies { diets: RecipeDiet[]; want: string[] }[])(
    'shows $diets as $want: vegan says vegetarian too',
    ({ diets, want }) => {
      const wrapper = mountFacts({ diets }, true)

      expect(wrapper.findAll('li').map((li) => li.text())).toEqual(want)
    },
  )
})
