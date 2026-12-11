import { afterEach, describe, expect, it } from 'vitest'

import { applyTheme, THEME_COLOR_DARK, THEME_COLOR_LIGHT } from '../theme'

function createDocWithThemeColorMetas(): Document {
  const doc = document.implementation.createHTMLDocument()
  const light = doc.createElement('meta')
  light.setAttribute('name', 'theme-color')
  light.setAttribute('content', THEME_COLOR_LIGHT)
  light.setAttribute('media', '(prefers-color-scheme: light)')

  const dark = doc.createElement('meta')
  dark.setAttribute('name', 'theme-color')
  dark.setAttribute('content', THEME_COLOR_DARK)
  dark.setAttribute('media', '(prefers-color-scheme: dark)')

  doc.head.append(light, dark)
  return doc
}

function metaContents(doc: Document): (string | null)[] {
  return [...doc.querySelectorAll('meta[name="theme-color"]')].map((m) => m.getAttribute('content'))
}

afterEach(() => {
  document.documentElement.removeAttribute('data-theme')
})

describe('applyTheme', () => {
  it('sets data-theme for light and dark and removes it for system', () => {
    const doc = createDocWithThemeColorMetas()

    applyTheme('dark', doc)
    expect(doc.documentElement.getAttribute('data-theme')).toBe('dark')

    applyTheme('light', doc)
    expect(doc.documentElement.getAttribute('data-theme')).toBe('light')

    applyTheme('system', doc)
    expect(doc.documentElement.hasAttribute('data-theme')).toBe(false)
  })

  it('updates theme-color meta tags for forced themes and restores them for system', () => {
    const doc = createDocWithThemeColorMetas()

    applyTheme('dark', doc)
    expect(metaContents(doc)).toEqual([THEME_COLOR_DARK, THEME_COLOR_DARK])

    applyTheme('light', doc)
    expect(metaContents(doc)).toEqual([THEME_COLOR_LIGHT, THEME_COLOR_LIGHT])

    applyTheme('system', doc)
    expect(metaContents(doc)).toEqual([THEME_COLOR_LIGHT, THEME_COLOR_DARK])
  })
})
