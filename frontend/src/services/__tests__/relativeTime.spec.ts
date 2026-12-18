import { describe, expect, it } from 'vitest'

import {
  dayDiff,
  dayLabel,
  entryTime,
  formatWhen,
  savedAt,
  timeAgo,
  timeLeft,
} from '../relativeTime'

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

describe('savedAt', () => {
  const now = new Date(2026, 11, 9, 14, 30)

  it('says only the time for today, else the day as well', () => {
    expect(savedAt(new Date(2026, 11, 9, 9, 12), now, 'de')).toBe('09:12')
    expect(savedAt(new Date(2026, 11, 8, 18, 42), now, 'de')).toBe('gestern, 18:42')
  })
})

describe('dayDiff', () => {
  it('counts calendar days, not 24-hour spans', () => {
    const now = new Date(2026, 11, 9, 0, 30)
    expect(dayDiff(new Date(2026, 11, 9, 0, 5), now)).toBe(0)
    expect(dayDiff(new Date(2026, 11, 8, 23, 50), now)).toBe(1)
    expect(dayDiff(new Date(2026, 11, 3, 9, 0), now)).toBe(6)
  })

  it('stays whole over a change to daylight saving time', () => {
    expect(dayDiff(new Date(2026, 2, 28, 12, 0), new Date(2026, 2, 30, 12, 0))).toBe(2)
    expect(dayDiff(new Date(2026, 9, 24, 12, 0), new Date(2026, 9, 26, 12, 0))).toBe(2)
  })
})

describe('dayLabel', () => {
  const now = new Date(2026, 11, 9, 14, 30)

  it('says today and yesterday for 0 and 1 day ago', () => {
    expect(dayLabel(new Date(2026, 11, 9, 9, 12), now, 'de')).toBe('heute')
    expect(dayLabel(new Date(2026, 11, 8, 23, 59), now, 'de')).toBe('gestern')
    expect(dayLabel(new Date(2026, 11, 9, 9, 12), now, 'en')).toBe('today')
    expect(dayLabel(new Date(2026, 11, 8, 23, 59), now, 'en')).toBe('yesterday')
  })

  it('formats older days with weekday, day and month, plus year for another calendar year', () => {
    expect(dayLabel(new Date(2026, 11, 3, 9, 12), now, 'de')).toBe('Do., 3. Dez.')
    expect(dayLabel(new Date(2025, 11, 3, 9, 12), now, 'de')).toBe('Mi., 3. Dez. 2025')
    expect(dayLabel(new Date(2026, 11, 3, 9, 12), now, 'en')).toMatch(/Thu.*Dec.*3/)
    expect(dayLabel(new Date(2025, 11, 3, 9, 12), now, 'en')).toMatch(/Wed.*Dec.*3.*2025/)
  })

  it('counts days across a daylight-saving transition', () => {
    // 2026-03-29 is spring DST in Europe; 2026-03-30 minus 2026-03-29 is 23h at midnight-to-midnight.
    const afterDst = new Date(2026, 2, 30, 8, 0)
    expect(dayLabel(new Date(2026, 2, 29, 9, 0), afterDst, 'de')).toBe('gestern')
  })
})

describe('entryTime', () => {
  const now = new Date(2026, 11, 9, 14, 30)

  it('uses short relative time under 1 hour', () => {
    expect(entryTime(new Date(2026, 11, 9, 14, 29, 40), now, 'de')).toBe('jetzt')
    expect(entryTime(new Date(2026, 11, 9, 14, 26), now, 'de')).toBe('vor 4 Min.')
    expect(entryTime(new Date(2026, 11, 9, 14, 26), now, 'en')).toBe('4 min. ago')
  })

  it('formats as HH:MM at 1 hour or older', () => {
    expect(entryTime(new Date(2026, 11, 9, 13, 30), now, 'de')).toBe('13:30')
    expect(entryTime(new Date(2026, 11, 8, 9, 5), now, 'de')).toBe('09:05')
  })
})
