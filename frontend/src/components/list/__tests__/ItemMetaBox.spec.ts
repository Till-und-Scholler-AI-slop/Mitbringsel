import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import { createFakeStores } from '@/test/stores'

import ItemMetaBox from '../ItemMetaBox.vue'

// The box reads the clock itself: 9 Dec 2026, 09:16 local time.
const NOW = new Date(2026, 11, 9, 9, 16)
const at = (h: number, m: number, day = 9) => new Date(2026, 11, day, h, m).toISOString()

function mountBox(props: InstanceType<typeof ItemMetaBox>['$props'], locale: 'de' | 'en' = 'de') {
  const { pinia } = createFakeStores({ overrides: { preferences: { locale } } })
  return mount(ItemMetaBox, {
    props,
    global: { plugins: [pinia, createAppI18n([locale], null)] },
  })
}

describe('ItemMetaBox', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })
  afterEach(() => vi.useRealTimers())

  it('shows who added and last changed the item, and when', () => {
    const lines = mountBox({
      created: { who: { kind: 'member', name: 'Sophie' }, at: at(9, 12) },
      updated: { who: { kind: 'member', name: 'Mehmet' }, at: at(9, 12) },
    }).findAll('span')

    expect(lines.map((l) => l.text())).toEqual([
      'Eingetragen von Sophie · heute, 09:12',
      'Zuletzt geändert von Mehmet · vor 4 Min.',
    ])
  })

  it('shows only the first line for an item nobody changed', () => {
    const wrapper = mountBox({
      created: { who: { kind: 'member', name: 'Sophie' }, at: at(9, 12) },
    })

    expect(wrapper.findAll('span')).toHaveLength(1)
    expect(wrapper.text()).not.toContain('Zuletzt')
  })

  it('names a former member and a deleted account in the dative', () => {
    const de = mountBox({
      created: { who: { kind: 'deleted' }, at: at(8, 0, 8) },
      updated: { who: { kind: 'former' }, at: at(9, 15) },
    })
    expect(de.text()).toContain('Eingetragen von einem gelöschten Konto · gestern, 08:00')
    expect(de.text()).toContain('Zuletzt geändert von einem ehemaligen Mitglied')

    const en = mountBox(
      {
        created: { who: { kind: 'deleted' }, at: at(8, 0) },
        updated: { who: { kind: 'former' }, at: at(9, 15) },
      },
      'en',
    )
    expect(en.text()).toContain('Added by a deleted account')
    expect(en.text()).toContain('Last changed by a former member')
  })

  it('moves "min. ago" on while the card stays open', async () => {
    const wrapper = mountBox({
      created: { who: { kind: 'deleted' }, at: at(9, 0) },
      updated: { who: { kind: 'deleted' }, at: at(9, 12) },
    })
    expect(wrapper.text()).toContain('vor 4 Min.')

    await vi.advanceTimersByTimeAsync(2 * 60_000)

    expect(wrapper.text()).toContain('vor 6 Min.')
  })
})
