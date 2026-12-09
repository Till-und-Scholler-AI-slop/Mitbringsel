import { describe, expect, it } from 'vitest'

import { formatWhen, timeAgo, timeLeft } from '../relativeTime'

const NOW = new Date('2026-11-04T12:00:00Z')

function minutesFromNow(minutes: number) {
  return new Date(NOW.getTime() + minutes * 60_000)
}

describe('timeAgo', () => {
  it.each([
    [0, 'now'],
    [-0.5, 'now'],
    [-5, '5 minutes ago'],
    [-60, '1 hour ago'],
    [-150, '2 hours ago'],
    [-24 * 60, 'yesterday'],
    [-2 * 24 * 60, '2 days ago'],
  ])('says %f minutes from now as "%s"', (minutes, text) => {
    expect(timeAgo(minutesFromNow(minutes), NOW, 'en')).toBe(text)
  })

  it('speaks German', () => {
    expect(timeAgo(minutesFromNow(-2 * 24 * 60), NOW, 'de')).toBe('vorgestern')
    expect(timeAgo(minutesFromNow(-3 * 24 * 60), NOW, 'de')).toBe('vor 3 Tagen')
  })

  it('does not say "in the future" for a clock that is slightly off', () => {
    expect(timeAgo(minutesFromNow(3), NOW, 'en')).toBe('now')
  })
})

describe('timeLeft', () => {
  it.each([
    [7 * 24 * 60, { unit: 'day', count: 7 }],
    [4.2 * 24 * 60, { unit: 'day', count: 5 }],
    [24 * 60, { unit: 'day', count: 1 }],
    [23 * 60, { unit: 'hour', count: 23 }],
    [90, { unit: 'hour', count: 2 }],
    [59, { unit: 'minute', count: 59 }],
    [0.2, { unit: 'minute', count: 1 }],
    [-5, { unit: 'minute', count: 1 }],
  ])('%f minutes left is %j', (minutes, expected) => {
    expect(timeLeft(minutesFromNow(minutes), NOW)).toEqual(expected)
  })
})

describe('timeAgo short', () => {
  it('abbreviates the unit', () => {
    expect(timeAgo(minutesFromNow(-4), NOW, 'de', 'short')).toBe('vor 4 Min.')
  })
})

describe('formatWhen', () => {
  // Local dates, as the days count in the local time zone.
  const now = new Date(2026, 11, 9, 14, 30)

  it('says today and yesterday with the time', () => {
    expect(formatWhen(new Date(2026, 11, 9, 9, 12), now, 'de')).toBe('heute, 09:12')
    expect(formatWhen(new Date(2026, 11, 8, 23, 59), now, 'de')).toBe('gestern, 23:59')
    expect(formatWhen(new Date(2026, 11, 9, 9, 12), now, 'en')).toMatch(/^today, 09:12/)
  })

  it('names the date of older ones', () => {
    expect(formatWhen(new Date(2026, 11, 3, 9, 12), now, 'de')).toBe('3. Dez., 09:12')
    expect(formatWhen(new Date(2026, 11, 7, 9, 12), now, 'de')).toBe('7. Dez., 09:12')
  })

  it('adds the year for another calendar year', () => {
    // Yesterday across New Year stays "yesterday": only older dates get a year.
    expect(formatWhen(new Date(2025, 11, 3, 9, 12), now, 'de')).toBe('3. Dez. 2025, 09:12')
    expect(formatWhen(new Date(2025, 11, 3, 9, 12), now, 'en')).toMatch(/^Dec 3, 2025, 09:12/)
    expect(formatWhen(new Date(2026, 11, 3, 9, 12), now, 'en')).toMatch(/^Dec 3, 09:12/)
    expect(formatWhen(new Date(2025, 11, 31, 9, 12), new Date(2026, 0, 1, 8, 0), 'de')).toBe(
      'gestern, 09:12',
    )
  })
})
