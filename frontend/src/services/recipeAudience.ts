import type { Group, Recipe } from '@/types/api'

/**
 * Whether everyone in the household may read the recipe, as far as this
 * device knows. Only then may its name stand where all of them read it, such
 * as the note of an item. Rather too careful: a recipe whose author is not
 * in the household counts as not readable, because the device cannot know
 * who else shares a household with them.
 */
export function readableByAll(
  recipe: Pick<Recipe, 'visibility' | 'author'>,
  group: Pick<Group, 'members'>,
): boolean {
  if (!group.members.some((member) => member.userId === recipe.author.id)) return false
  return recipe.visibility !== 'private' || group.members.length === 1
}
