import { afterEach, describe, expect, it, vi } from 'vitest'

import { makeSuggestion } from '@/test/fixtures'
import { stubFetch, withSignal } from '@/test/helpers'

import { suggestionsService } from '../suggestions'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('suggestionsService', () => {
  it('sends null to go back to the computed category, as the server refuses a missing one', async () => {
    const clock = '0000019a2b3c4d5e-0000-3f2a9c'
    const stored = makeSuggestion({ name: 'Eier', categoryClock: clock })
    stubFetch(() => Response.json(stored))

    await expect(
      suggestionsService.setCategory('g1', { name: 'Eier', category: null, clock }),
    ).resolves.toEqual(stored)
    expect(fetch).toHaveBeenCalledWith(
      '/api/v1/groups/g1/item-categories',
      withSignal({
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: `{"name":"Eier","category":null,"clock":"${clock}"}`,
      }),
    )
  })
})
