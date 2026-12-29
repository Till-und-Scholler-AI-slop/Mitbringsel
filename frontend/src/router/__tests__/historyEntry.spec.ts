import { beforeEach, describe, expect, it } from 'vitest'

import { currentHistoryEntry } from '../historyEntry'

beforeEach(() => {
  window.history.replaceState({ position: 3, back: '/' }, '')
})

describe('currentHistoryEntry', () => {
  it('keeps a value beside what already stands there', () => {
    const entry = currentHistoryEntry()
    entry.write('answer', 42)

    expect(entry.read('answer')).toBe(42)
    expect(window.history.state).toEqual({ position: 3, back: '/', answer: 42 })
  })

  it('writes nothing once the browser is at another entry', () => {
    const entry = currentHistoryEntry()
    window.history.replaceState({ position: 2 }, '')
    entry.write('answer', 42)

    expect(window.history.state).toEqual({ position: 2 })
  })

  it('does nothing without a state', () => {
    window.history.replaceState(null, '')
    const entry = currentHistoryEntry()
    entry.write('answer', 42)

    expect(entry.read('answer')).toBeUndefined()
    expect(window.history.state).toBeNull()
  })
})
