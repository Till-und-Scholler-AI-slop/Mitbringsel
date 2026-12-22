import { describe, expect, it } from 'vitest'

import { makeGroup, makeMember, makeRecipe } from '@/test/fixtures'
import type { RecipeVisibility } from '@/types/api'

import { readableByAll } from '../recipeAudience'

describe('readableByAll', () => {
  // The author of the recipe is u1.
  it.each<{ name: string; visibility: RecipeVisibility; members: string[]; want: boolean }>([
    { name: 'private', visibility: 'private', members: ['u1', 'u2'], want: false },
    { name: 'private, author alone', visibility: 'private', members: ['u1'], want: true },
    { name: 'private, someone else alone', visibility: 'private', members: ['u2'], want: false },
    { name: 'households', visibility: 'households', members: ['u2', 'u1'], want: true },
    { name: 'households, author alone', visibility: 'households', members: ['u1'], want: true },
    { name: 'author elsewhere', visibility: 'households', members: ['u2', 'u3'], want: false },
    { name: 'someone else alone', visibility: 'households', members: ['u2'], want: false },
    { name: 'public', visibility: 'public', members: ['u1', 'u2'], want: true },
    // Too careful, but it gives nothing away.
    { name: 'public, author elsewhere', visibility: 'public', members: ['u2'], want: false },
    { name: 'no members known', visibility: 'households', members: [], want: false },
  ])('$name', ({ visibility, members, want }) => {
    const recipe = makeRecipe({ visibility })
    const group = makeGroup({ members: members.map((userId) => makeMember({ userId })) })
    expect(readableByAll(recipe, group)).toBe(want)
  })
})
