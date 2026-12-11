import type { Theme } from '@/types/api'

// Must stay in sync with the <meta name="theme-color"> tags in index.html.
export const THEME_COLOR_LIGHT = '#1F7A3A'
export const THEME_COLOR_DARK = '#1A5A32'

const MEDIA_LIGHT = '(prefers-color-scheme: light)'
const MEDIA_DARK = '(prefers-color-scheme: dark)'

/**
 * Applies the theme to the document: sets or removes `data-theme` on <html>
 * (when absent, CSS follows `prefers-color-scheme`) and keeps the
 * `<meta name="theme-color">` tags in sync for browser chrome.
 */
export function applyTheme(theme: Theme, root: Document = document): void {
  if (theme === 'system') {
    root.documentElement.removeAttribute('data-theme')
  } else {
    root.documentElement.setAttribute('data-theme', theme)
  }

  const metas = root.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')
  for (const meta of metas) {
    if (theme === 'light') {
      meta.setAttribute('content', THEME_COLOR_LIGHT)
    } else if (theme === 'dark') {
      meta.setAttribute('content', THEME_COLOR_DARK)
    } else {
      const media = meta.getAttribute('media')
      if (media === MEDIA_LIGHT) {
        meta.setAttribute('content', THEME_COLOR_LIGHT)
      } else if (media === MEDIA_DARK) {
        meta.setAttribute('content', THEME_COLOR_DARK)
      }
    }
  }
}
