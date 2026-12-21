import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import RecipeTitleTag from '../RecipeTitleTag.vue'

describe('RecipeTitleTag', () => {
  it.each([
    [1, 'title--short'],
    [24, 'title--short'],
    [25, 'title--long'],
    [60, 'title--long'],
    [61, 'title--very-long'],
    [100, 'title--very-long'],
  ])('writes a title of %i characters as %s', (length, size) => {
    // An emoji counts as one character, as for the server.
    const title = '🍲'.repeat(length)
    const h1 = mount(RecipeTitleTag, { props: { title, lang: 'de' } }).get('h1')

    expect(h1.text()).toBe(title)
    expect(h1.attributes('lang')).toBe('de')
    expect(h1.classes()).toContain(size)
  })
})
