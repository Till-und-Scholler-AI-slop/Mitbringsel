// The link to where a recipe comes from (`sourceUrl`, #648): what the user
// types into the editor becomes a link the server takes (checkSourceURL in
// backend/internal/recipe/validate.go), and a stored one becomes what the
// recipe shows. Both sides read the links in api/testdata/recipe_content.json.

import { trimSpace } from './recipeContent'

/** The longest link the server takes, in characters. */
export const SOURCE_MAX = 2000

const ANY_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i
// Only these ever become a link. With a host right after the slashes: the
// browser reads "https:///rezept" as the site "rezept", the server as none.
const WEB_LINK = /^https?:\/\/[^\s/\\?#]/i
// A site as people type it, "beispiel.de": its last part has a letter, or
// "1.5" would be the address 1.0.0.5.
const TYPED_SITE = /[^.]\.[^.]*[a-z][^.]*\.?$/i
// A "%" that starts no escape. The server refuses it, except in the query.
const BROKEN_ESCAPE = /%(?![0-9a-f]{2})/i

function parse(link: string): URL | null {
  if (!WEB_LINK.test(link)) return null
  try {
    return new URL(link)
  } catch {
    return null
  }
}

/**
 * The typed text as it is saved: trimmed, and with "https://" if it is an
 * address without it. Anything else stays as it is, for sourceProblem to say
 * so: "javascript:…" and "oma@example.com" are no addresses.
 */
export function completeSource(typed: string): string {
  const text = trimSpace(typed)
  if (text === '' || ANY_SCHEME.test(text)) return text
  const link = text.startsWith('//') ? `https:${text}` : `https://${text}`
  const url = parse(link)
  const isSite = url && !url.username && !url.password && TYPED_SITE.test(url.hostname)
  return isSite ? link : text
}

/** Why the typed text cannot be saved as the source; null if it can, also when blank. */
export function sourceProblem(typed: string | null | undefined): 'invalid' | 'tooLong' | null {
  const link = completeSource(typed ?? '')
  if (link === '') return null
  if (!parse(link) || BROKEN_ESCAPE.test(link.replace(/\?[^#]*/, ''))) return 'invalid'
  return Array.from(link).length > SOURCE_MAX ? 'tooLong' : null
}

export interface SourceLink {
  href: string
  /** The site the link leads to, as the browser reads it. */
  site: string
}

/**
 * What a recipe shows of its stored source; null if that is no web link,
 * whatever the server once took. The site is never the text as written:
 * "https://good.example@evil.example" leads to evil.example, and letters that
 * only look like others stay in their coded form ("xn--…").
 */
export function sourceLink(stored: string | null | undefined): SourceLink | null {
  const url = parse(trimSpace(stored ?? ''))
  return url && { href: url.href, site: url.host }
}
