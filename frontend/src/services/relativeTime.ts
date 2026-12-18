const SECOND_MS = 1000
const MINUTE_MS = 60 * SECOND_MS
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

/**
 * "2 days ago", "just now": how long ago something happened, in the given
 * language. `style: 'short'` abbreviates the unit ("4 min. ago").
 */
export function timeAgo(
  from: Date,
  now: Date,
  locale: string,
  style: 'long' | 'short' = 'long',
): string {
  const formatter = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style })
  const elapsed = Math.max(0, now.getTime() - from.getTime())
  if (elapsed < MINUTE_MS) return formatter.format(0, 'second')
  if (elapsed < HOUR_MS) return formatter.format(-Math.floor(elapsed / MINUTE_MS), 'minute')
  if (elapsed < DAY_MS) return formatter.format(-Math.floor(elapsed / HOUR_MS), 'hour')
  return formatter.format(-Math.floor(elapsed / DAY_MS), 'day')
}

export interface TimeLeft {
  unit: 'day' | 'hour' | 'minute'
  count: number
}

/**
 * How much time is left until something ends, in the largest unit that fits,
 * rounded up so that a link with 4.2 days left says 5, not 4. At least one
 * minute, so an end that is just now does not say "0 minutes left".
 */
export function timeLeft(until: Date, now: Date): TimeLeft {
  const left = Math.max(0, until.getTime() - now.getTime())
  if (left >= DAY_MS) return { unit: 'day', count: Math.ceil(left / DAY_MS) }
  if (left >= HOUR_MS) return { unit: 'hour', count: Math.ceil(left / HOUR_MS) }
  return { unit: 'minute', count: Math.max(1, Math.ceil(left / MINUTE_MS)) }
}

/** Start of the local calendar day of `date` in ms since epoch. */
export function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

/** How many calendar days `at` lies before `now`, in the local time zone: 0 today, 1 yesterday. */
export function dayDiff(at: Date, now: Date): number {
  // Rounded, as a day with a daylight-saving change is 23 or 25 hours long.
  return Math.round((startOfDay(now) - startOfDay(at)) / DAY_MS)
}

/**
 * Day heading for the activity feed: "today", "yesterday" (CSS uppercases it),
 * or "Mon, 3 Dec" (with year if it is a different calendar year).
 */
export function dayLabel(at: Date, now: Date, locale: string): string {
  const days = dayDiff(at, now)
  if (days === 0 || days === 1) {
    return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-days, 'day')
  }
  const year = at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' as const }
  return new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...year,
  }).format(at)
}

/**
 * Timestamp of one activity entry: relative short form under 1 hour
 * ("just now", "4 min. ago"), otherwise HH:MM in the local time zone.
 */
export function entryTime(at: Date, now: Date, locale: string): string {
  const elapsed = Math.max(0, now.getTime() - at.getTime())
  if (elapsed < HOUR_MS) {
    return timeAgo(at, now, locale, 'short')
  }
  return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(at)
}

/**
 * When something happened, as a day and a time: "today, 09:12", "yesterday,
 * 09:12", and for older ones the short date: "3 Dec, 09:12", with the year if it is not this one. Days count in
 * the local time zone, not as 24-hour spans.
 */
export function formatWhen(at: Date, now: Date, locale: string): string {
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(at)
  const days = dayDiff(at, now)
  let day: string
  if (days === 0 || days === 1) {
    day = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-days, 'day')
  } else {
    // The year only for another calendar year, as it is obvious otherwise.
    const year = at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' as const }
    day = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', ...year }).format(at)
  }
  return `${day}, ${time}`
}

/**
 * When something was saved, as short as it stays clear: the time alone for
 * today ("18:42"), otherwise as formatWhen ("yesterday, 18:42").
 */
export function savedAt(at: Date, now: Date, locale: string): string {
  if (dayDiff(at, now) === 0) {
    return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(at)
  }
  return formatWhen(at, now, locale)
}
