/** The longest group name the backend accepts (after trimming whitespace). */
export const GROUP_NAME_MAX_LENGTH = 30
/** The longest list name the backend accepts (after trimming whitespace). */
export const LIST_NAME_MAX_LENGTH = 50

export type NameProblem = 'empty' | 'tooLong'

/**
 * The length of a text after trimming, counted in characters, not UTF-16
 * units, so an emoji counts once (like on the server).
 */
export function nameLength(text: string): number {
  return Array.from(text.trim()).length
}

/**
 * Checks a name like the backend does (1 to `max` characters after trimming)
 * so a form can say so before sending. The backend still validates; this
 * only saves the round trip.
 */
export function validateName(name: string, max: number): NameProblem | null {
  const length = nameLength(name)
  if (length === 0) return 'empty'
  if (length > max) return 'tooLong'
  return null
}
