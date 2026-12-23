import type { ImageChange } from '@/services/recipeImageChange'
import type {
  ActivityEntry,
  Group,
  GroupMember,
  Invite,
  InviteCreated,
  InvitePreview,
  Item,
  ItemSuggestion,
  List,
  MeResponse,
  Recipe,
  RecipeImage,
} from '@/types/api'

const DEFAULT_TIMESTAMP = '2026-01-01T10:00:00Z'

/** Build a `MeResponse` fixture with sensible defaults for unit tests. */
export function makeUser(overrides: Partial<MeResponse> = {}): MeResponse {
  return {
    id: 'u1',
    email: 'lena@example.com',
    displayName: 'Lena',
    displayNameSet: false,
    avatarUrl: null,
    locale: 'de',
    theme: 'system',
    preferencesSet: true,
    features: { recipes: false },
    ...overrides,
  }
}

/** Build a `GroupMember` fixture with sensible defaults for unit tests. */
export function makeMember(overrides: Partial<GroupMember> = {}): GroupMember {
  return {
    userId: 'u1',
    displayName: 'Lena',
    avatarUrl: null,
    role: 'member',
    joinedAt: DEFAULT_TIMESTAMP,
    ...overrides,
  }
}

/** Build a `Group` fixture with sensible defaults for unit tests. */
export function makeGroup(overrides: Partial<Group> = {}): Group {
  return {
    id: 'g1',
    name: 'WG Kaiserstraße',
    role: 'owner',
    members: [makeMember({ role: 'owner' })],
    createdAt: DEFAULT_TIMESTAMP,
    updatedAt: DEFAULT_TIMESTAMP,
    ...overrides,
  }
}

/** Build a `List` fixture with sensible defaults for unit tests. */
export function makeList(overrides: Partial<List> = {}): List {
  return {
    id: 'l1',
    groupId: 'g1',
    name: 'Supermarkt',
    icon: 'general',
    archivedAt: null,
    createdAt: DEFAULT_TIMESTAMP,
    updatedAt: DEFAULT_TIMESTAMP,
    serverSeq: 1,
    ...overrides,
  }
}

/** Build an `Item` fixture with sensible defaults for unit tests. */
export function makeItem(overrides: Partial<Item> = {}): Item {
  return {
    id: 'i1',
    listId: 'l1',
    name: 'Hafermilch',
    quantity: null,
    unit: null,
    note: null,
    checked: false,
    checkedBy: null,
    checkedAt: null,
    createdBy: 'u1',
    createdAt: DEFAULT_TIMESTAMP,
    updatedBy: 'u1',
    updatedAt: DEFAULT_TIMESTAMP,
    serverSeq: 1,
    sortKey: 'a0',
    clocks: { name: 'c', quantity: 'c', unit: 'c', note: 'c', checked: 'c' },
    ...overrides,
  }
}

/** Build an `Invite` fixture with sensible defaults for unit tests. */
export function makeInvite(overrides: Partial<Invite> = {}): Invite {
  return {
    id: 'inv1',
    createdAt: '2026-11-04T10:00:00Z',
    expiresAt: '2026-11-11T10:00:00Z',
    createdBy: 'u-lena',
    createdByName: 'Lena',
    ...overrides,
  }
}

/** Build an `InviteCreated` fixture with sensible defaults for unit tests. */
export function makeInviteCreated(overrides: Partial<InviteCreated> = {}): InviteCreated {
  return {
    ...makeInvite(),
    token: 'secret-token',
    ...overrides,
  }
}

/** Build an `InvitePreview` fixture with sensible defaults for unit tests. */
export function makeInvitePreview(overrides: Partial<InvitePreview> = {}): InvitePreview {
  return {
    groupName: 'WG Kaiserstraße',
    invitedByName: 'Lena',
    invitedByAvatarUrl: null,
    expiresAt: '2026-12-01T10:00:00Z',
    memberCount: 2,
    members: [
      { firstName: 'Lena', avatarUrl: null },
      { firstName: 'Jonas', avatarUrl: null },
    ],
    ...overrides,
  }
}

/** Build an `ActivityEntry` fixture with sensible defaults for unit tests. */
export function makeActivityEntry(overrides: Partial<ActivityEntry> = {}): ActivityEntry {
  return {
    id: 'e1',
    groupId: 'g1',
    listId: 'l1',
    actorId: 'u2',
    actorName: 'Mehmet',
    actorAvatarUrl: null,
    kind: 'added',
    itemName: 'Hafermilch',
    listName: null,
    detail: null,
    createdAt: DEFAULT_TIMESTAMP,
    ...overrides,
  }
}

/** Build an `ItemSuggestion` fixture with sensible defaults for unit tests. */
export function makeSuggestion(overrides: Partial<ItemSuggestion> = {}): ItemSuggestion {
  return {
    id: 's1',
    name: 'Hafermilch',
    quantity: 2,
    unit: 'l',
    useCount: 3,
    lastUsedAt: DEFAULT_TIMESTAMP,
    ...overrides,
  }
}

/** Build a `Recipe` fixture with sensible defaults for unit tests: an own, private recipe. */
export function makeRecipe(overrides: Partial<Recipe> = {}): Recipe {
  return {
    id: 'r1',
    author: { id: 'u1', displayName: 'Lena', avatarUrl: null },
    visibility: 'private',
    title: 'Pfannkuchen',
    servings: 4,
    description: null,
    durationMinutes: null,
    sourceUrl: null,
    course: null,
    diets: [],
    difficulty: null,
    seasons: [],
    cuisine: null,
    ingredients: [],
    steps: [],
    locale: 'de',
    saved: false,
    copiedFrom: null,
    createdAt: DEFAULT_TIMESTAMP,
    updatedAt: DEFAULT_TIMESTAMP,
    serverSeq: 1,
    image: null,
    imageSeq: 0,
    ...overrides,
  }
}

/** A photo chosen on this device that is not on the server yet. */
export function makeNewImage(
  overrides: Partial<Extract<ImageChange, { kind: 'new' }>> = {},
): Extract<ImageChange, { kind: 'new' }> {
  return {
    kind: 'new',
    key: 'change1',
    changedAt: '2026-01-02T10:00:00Z',
    base: { image: null, imageSeq: 0 },
    image: makeRecipeImage({ id: 'local1' }),
    large: new Uint8Array([1, 2, 3]).buffer,
    preview: new Uint8Array([4]).buffer,
    ...overrides,
  }
}

/** Build a `RecipeImage` fixture: the middle of a landscape picture. */
export function makeRecipeImage(overrides: Partial<RecipeImage> = {}): RecipeImage {
  return {
    id: 'img1',
    width: 1600,
    height: 1067,
    focusX: 0.5,
    focusY: 0.5,
    zoom: 1,
    ...overrides,
  }
}
