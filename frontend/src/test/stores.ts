import { isRef, ref, type Ref } from 'vue'
import { createPinia, defineStore, disposePinia, setActivePinia, type Pinia } from 'pinia'
import { vi, type Mock } from 'vitest'

import type { Locale } from '@/i18n'
import type { ActivityService } from '@/services/api/activity'
import type { AuthService } from '@/services/api/auth'
import type { GroupInvitesService } from '@/services/api/groupInvites'
import type { GroupsService } from '@/services/api/groups'
import type { InvitesService } from '@/services/api/invites'
import type { ItemsService } from '@/services/api/items'
import type { ListsService } from '@/services/api/lists'
import type { RecipesService } from '@/services/api/recipes'
import type { SuggestionsService } from '@/services/api/suggestions'
import type { PendingPreferences, PreferencesStorage, Theme } from '@/services/preferences'
import type { SignedInMarker } from '@/services/signedInMarker'
import type { LocalData } from '@/services/storage/localData'
import { createFakeOutbox, type FakeOutbox } from '@/services/sync/__tests__/fakeOutbox'
import {
  createFakeServerEvents,
  type FakeServerEvents,
} from '@/services/sync/__tests__/fakeServerEvents'
import type { SyncStatus as SocketStatus } from '@/services/sync/socket'
import { defineActivityStore } from '@/stores/activity'
import { defineAuthStore } from '@/stores/auth'
import { defineGroupInvitesStore } from '@/stores/groupInvites'
import { defineGroupsStore } from '@/stores/groups'
import { defineInvitesStore } from '@/stores/invites'
import { defineItemsStore } from '@/stores/items'
import { defineListsStore } from '@/stores/lists'
import { definePreferencesStore } from '@/stores/preferences'
import { defineRecentChangesStore } from '@/stores/recentChanges'
import { defineRecipesStore } from '@/stores/recipes'
import { createSuggestionRecorder, defineSuggestionsStore } from '@/stores/suggestions'
import type { SyncIndicator } from '@/stores/sync'

/** Maps every method of a service interface to a typed Vitest `Mock`. */
export type MockedService<T> = {
  [K in keyof T]: T[K] extends (...args: infer Args) => infer Return
    ? Mock<(...args: Args) => Return>
    : T[K]
}

export interface FakeServices {
  auth: MockedService<AuthService>
  groups: MockedService<GroupsService>
  groupInvites: MockedService<GroupInvitesService>
  invites: MockedService<InvitesService>
  lists: MockedService<ListsService>
  items: MockedService<ItemsService>
  activity: MockedService<ActivityService>
  suggestions: MockedService<SuggestionsService>
  recipes: MockedService<RecipesService>
}

export type AuthStore = ReturnType<ReturnType<typeof defineAuthStore>>
export type GroupsStore = ReturnType<ReturnType<typeof defineGroupsStore>>
export type GroupInvitesStore = ReturnType<ReturnType<typeof defineGroupInvitesStore>>
export type InvitesStore = ReturnType<ReturnType<typeof defineInvitesStore>>
export type ListsStore = ReturnType<ReturnType<typeof defineListsStore>>
export type ItemsStore = ReturnType<ReturnType<typeof defineItemsStore>>
export type ActivityStore = ReturnType<ReturnType<typeof defineActivityStore>>
export type PreferencesStore = ReturnType<ReturnType<typeof definePreferencesStore>>
export type RecentChangesStore = ReturnType<ReturnType<typeof defineRecentChangesStore>>
export type SuggestionsStore = ReturnType<ReturnType<typeof defineSuggestionsStore>>
export type RecipesStore = ReturnType<ReturnType<typeof defineRecipesStore>>

export interface FakeSyncStore {
  status: SocketStatus
  indicator: SyncIndicator
}

type StoreExports<S> = {
  [K in Exclude<keyof S, `$${string}`>]: S[K]
}

/** Partial state/action stub for overriding a store in Pinia without `vi.mock`. */
export type StoreStub<S> = {
  -readonly [K in keyof StoreExports<S>]?: StoreExports<S>[K] extends (...args: infer A) => infer R
    ? (...args: A) => R
    : StoreExports<S>[K] | Readonly<Ref<StoreExports<S>[K]>>
}

export interface StoreOverrides {
  auth?: StoreStub<AuthStore>
  sync?: StoreStub<FakeSyncStore>
  groups?: StoreStub<GroupsStore>
  groupInvites?: StoreStub<GroupInvitesStore>
  invites?: StoreStub<InvitesStore>
  lists?: StoreStub<ListsStore>
  items?: StoreStub<ItemsStore>
  activity?: StoreStub<ActivityStore>
  preferences?: StoreStub<PreferencesStore>
  recentChanges?: StoreStub<RecentChangesStore>
  suggestions?: StoreStub<SuggestionsStore>
  recipes?: StoreStub<RecipesStore>
}

export interface FakeStoresOptions {
  /** Signed-in user ID (or getter) passed to user-scoped stores; defaults to `'u1'`. */
  userId?: string | null | (() => string | null)
  /** Browser languages passed to the preferences store; defaults to `['de']`. */
  languages?: readonly string[] | (() => readonly string[])
  /** Automatically send outbox entries through `services.items`; defaults to `false`. */
  autoOutbox?: boolean
  /** Per-store Pinia stub overrides registered instead of the default fake-backed store. */
  overrides?: StoreOverrides
}

export interface FakeStores {
  auth: AuthStore
  sync: FakeSyncStore
  groups: GroupsStore
  groupInvites: GroupInvitesStore
  invites: InvitesStore
  lists: ListsStore
  items: ItemsStore
  activity: ActivityStore
  preferences: PreferencesStore
  recentChanges: RecentChangesStore
  suggestions: SuggestionsStore
  recipes: RecipesStore
}

export interface FakeStoresContext {
  pinia: Pinia
  services: FakeServices
  stores: FakeStores
  events: FakeServerEvents
  outbox: FakeOutbox
  storage: MockedService<LocalData>
  marker: SignedInMarker
  /** Dispose the active Pinia, reset `marker`, `events`, and `outbox`, and re-register all fake stores. */
  reset: () => void
}

function createFakeSignedInMarker(initiallySet = false): SignedInMarker {
  let set = initiallySet
  return {
    isSet: () => set,
    set: () => {
      set = true
    },
    clear: () => {
      set = false
    },
  }
}

function createFakeLocalData(): MockedService<LocalData> {
  return {
    readMe: vi.fn<LocalData['readMe']>().mockResolvedValue(null),
    claim: vi.fn<LocalData['claim']>().mockResolvedValue(undefined),
    readGroups: vi.fn<LocalData['readGroups']>().mockResolvedValue(null),
    writeGroups: vi.fn<LocalData['writeGroups']>().mockResolvedValue(undefined),
    readLists: vi.fn<LocalData['readLists']>().mockResolvedValue(null),
    writeLists: vi.fn<LocalData['writeLists']>().mockResolvedValue(undefined),
    updateLists: vi.fn<LocalData['updateLists']>().mockResolvedValue(undefined),
    removeLists: vi.fn<LocalData['removeLists']>().mockResolvedValue(undefined),
    readItems: vi.fn<LocalData['readItems']>().mockResolvedValue(null),
    writeItems: vi.fn<LocalData['writeItems']>().mockResolvedValue(undefined),
    removeItems: vi.fn<LocalData['removeItems']>().mockResolvedValue(undefined),
    readSuggestions: vi.fn<LocalData['readSuggestions']>().mockResolvedValue(null),
    writeSuggestions: vi.fn<LocalData['writeSuggestions']>().mockResolvedValue(undefined),
    removeSuggestions: vi.fn<LocalData['removeSuggestions']>().mockResolvedValue(undefined),
    addOutbox: vi.fn<LocalData['addOutbox']>().mockResolvedValue(null),
    readOutbox: vi.fn<LocalData['readOutbox']>().mockResolvedValue(null),
    removeOutbox: vi.fn<LocalData['removeOutbox']>().mockResolvedValue(undefined),
    readRecipes: vi.fn<LocalData['readRecipes']>().mockResolvedValue(null),
    writeRecipes: vi.fn<LocalData['writeRecipes']>().mockResolvedValue(undefined),
    readRecipeDrafts: vi.fn<LocalData['readRecipeDrafts']>().mockResolvedValue(null),
    writeRecipeDraft: vi.fn<LocalData['writeRecipeDraft']>().mockResolvedValue(undefined),
    removeRecipeDraft: vi.fn<LocalData['removeRecipeDraft']>().mockResolvedValue(undefined),
    readRecipeTitles: vi.fn<LocalData['readRecipeTitles']>().mockResolvedValue(null),
    writeRecipeTitles: vi.fn<LocalData['writeRecipeTitles']>().mockResolvedValue(undefined),
    readSavedRecipes: vi.fn<LocalData['readSavedRecipes']>().mockResolvedValue(null),
    syncSavedRecipes: vi.fn<LocalData['syncSavedRecipes']>().mockResolvedValue(null),
    addSavedRecipe: vi.fn<LocalData['addSavedRecipe']>().mockResolvedValue(undefined),
    renewSavedRecipes: vi.fn<LocalData['renewSavedRecipes']>().mockResolvedValue(null),
    removeSavedRecipes: vi.fn<LocalData['removeSavedRecipes']>().mockResolvedValue(undefined),
    readRecipeImages: vi.fn<LocalData['readRecipeImages']>().mockResolvedValue(null),
    updateRecipeImage: vi.fn<LocalData['updateRecipeImage']>().mockResolvedValue(true),
    clear: vi.fn<LocalData['clear']>().mockResolvedValue(undefined),
    onOpenedLate: vi.fn<LocalData['onOpenedLate']>(() => () => {}),
  }
}

export interface FakePreferencesStorageInitial {
  locale?: Locale | null
  theme?: Theme | null
  pending?: PendingPreferences | null
}

export interface FakePreferencesStorage extends PreferencesStorage {
  readonly storedLocale: Locale | null
  readonly storedTheme: Theme | null
  readonly pending: PendingPreferences | null
  clear(): void
}

export function createFakePreferencesStorage(
  initial?: FakePreferencesStorageInitial,
): FakePreferencesStorage {
  let locale: Locale | null = initial?.locale ?? null
  let theme: Theme | null = initial?.theme ?? null
  let pending: PendingPreferences | null = initial?.pending ? { ...initial.pending } : null
  return {
    get storedLocale() {
      return locale
    },
    get storedTheme() {
      return theme
    },
    get pending() {
      return pending
    },
    readLocale: () => locale,
    storeLocale: (value) => {
      locale = value
    },
    readTheme: () => theme,
    storeTheme: (value) => {
      theme = value
    },
    readPending: () => (pending ? { ...pending } : null),
    writePending: (value) => {
      pending = { ...value }
    },
    clearPending: () => {
      pending = null
    },
    clear: () => {
      locale = null
      theme = null
      pending = null
    },
  }
}

function createFakeServices(): FakeServices {
  return {
    auth: {
      getMe: vi.fn<AuthService['getMe']>(),
      updateMe: vi.fn<AuthService['updateMe']>(),
      setDisplayName: vi.fn<AuthService['setDisplayName']>(),
      resetDisplayName: vi.fn<AuthService['resetDisplayName']>(),
      devLogin: vi.fn<AuthService['devLogin']>(),
      logout: vi.fn<AuthService['logout']>(),
      deleteMe: vi.fn<AuthService['deleteMe']>(),
    },
    groups: {
      list: vi.fn<GroupsService['list']>(),
      create: vi.fn<GroupsService['create']>(),
      rename: vi.fn<GroupsService['rename']>(),
      remove: vi.fn<GroupsService['remove']>(),
      removeMember: vi.fn<GroupsService['removeMember']>(),
      setMemberRole: vi.fn<GroupsService['setMemberRole']>(),
    },
    groupInvites: {
      list: vi.fn<GroupInvitesService['list']>(),
      create: vi.fn<GroupInvitesService['create']>(),
      revoke: vi.fn<GroupInvitesService['revoke']>(),
    },
    invites: {
      preview: vi.fn<InvitesService['preview']>(),
      accept: vi.fn<InvitesService['accept']>(),
    },
    lists: {
      list: vi.fn<ListsService['list']>(),
      create: vi.fn<ListsService['create']>(),
      update: vi.fn<ListsService['update']>(),
      setArchived: vi.fn<ListsService['setArchived']>(),
      remove: vi.fn<ListsService['remove']>(),
    },
    items: {
      list: vi.fn<ItemsService['list']>(),
      listGroup: vi.fn<ItemsService['listGroup']>(),
      create: vi.fn<ItemsService['create']>(),
      update: vi.fn<ItemsService['update']>(),
      remove: vi.fn<ItemsService['remove']>(),
      removeChecked: vi.fn<ItemsService['removeChecked']>(),
      addBatch: vi.fn<ItemsService['addBatch']>(),
    },
    activity: {
      list: vi.fn<ActivityService['list']>(),
    },
    suggestions: {
      list: vi.fn<SuggestionsService['list']>(),
      remove: vi.fn<SuggestionsService['remove']>(),
      setCategory: vi.fn<SuggestionsService['setCategory']>(),
    },
    recipes: {
      create: vi.fn<RecipesService['create']>(),
      get: vi.fn<RecipesService['get']>(),
      getMany: vi.fn<RecipesService['getMany']>(),
      collection: vi.fn<RecipesService['collection']>(),
      replace: vi.fn<RecipesService['replace']>(),
      remove: vi.fn<RecipesService['remove']>(),
      save: vi.fn<RecipesService['save']>(),
      unsave: vi.fn<RecipesService['unsave']>(),
      putImage: vi.fn<RecipesService['putImage']>(),
      setImageCrop: vi.fn<RecipesService['setImageCrop']>(),
      removeImage: vi.fn<RecipesService['removeImage']>(),
    },
  }
}

function registerStub<S>(pinia: Pinia, id: string, stub: StoreStub<S>): S {
  const setupObj: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(stub)) {
    setupObj[key] = typeof value === 'function' || isRef(value) ? value : ref(value)
  }
  return defineStore(id, () => setupObj)(pinia) as unknown as S
}

function registerOrOverride<S>(
  pinia: Pinia,
  id: string,
  override: StoreStub<S> | undefined,
  createDefault: () => S,
): S {
  return override ? registerStub(pinia, id, override) : createDefault()
}

/**
 * Create fake services, server events, outbox, and storage, and pre-register all
 * app stores in Pinia so components and composables receive fake-backed stores
 * without `vi.mock('@/stores/...')`.
 */
export function createFakeStores(options: FakeStoresOptions = {}): FakeStoresContext {
  const services = createFakeServices()
  const events = createFakeServerEvents()
  const outbox = createFakeOutbox()
  if (options.autoOutbox) {
    outbox.auto(services.items, services.suggestions)
  }

  const storage = createFakeLocalData()
  const marker = createFakeSignedInMarker()
  const preferencesStorage = createFakePreferencesStorage()
  const userIdOption = options.userId === undefined ? 'u1' : options.userId
  const currentUserId = typeof userIdOption === 'function' ? userIdOption : () => userIdOption
  const languagesOption = options.languages ?? ['de']
  const currentLanguages =
    typeof languagesOption === 'function' ? languagesOption : () => languagesOption
  const overrides = options.overrides ?? {}

  function registerAll(targetPinia: Pinia): FakeStores {
    const lists = registerOrOverride(targetPinia, 'lists', overrides.lists, () =>
      defineListsStore(services.lists, currentUserId, events, undefined, storage)(targetPinia),
    )
    const suggestions = registerOrOverride(targetPinia, 'suggestions', overrides.suggestions, () =>
      defineSuggestionsStore(services.suggestions, currentUserId, events, storage)(targetPinia),
    )
    return {
      auth: registerOrOverride(targetPinia, 'auth', overrides.auth, () =>
        defineAuthStore(services.auth, null, marker, storage, events)(targetPinia),
      ),
      sync: registerOrOverride<FakeSyncStore>(targetPinia, 'sync', overrides.sync, () =>
        defineStore('sync', () => ({
          status: ref<SocketStatus>('idle'),
          indicator: ref<SyncIndicator>('hidden'),
        }))(targetPinia),
      ),
      groups: registerOrOverride(targetPinia, 'groups', overrides.groups, () =>
        defineGroupsStore(services.groups, currentUserId, events, undefined, storage)(targetPinia),
      ),
      groupInvites: registerOrOverride(targetPinia, 'groupInvites', overrides.groupInvites, () =>
        defineGroupInvitesStore(services.groupInvites, currentUserId)(targetPinia),
      ),
      invites: registerOrOverride(targetPinia, 'invites', overrides.invites, () =>
        defineInvitesStore(services.invites)(targetPinia),
      ),
      lists,
      items: registerOrOverride(targetPinia, 'items', overrides.items, () =>
        defineItemsStore(
          services.items,
          currentUserId,
          events,
          storage,
          { openOutbox: outbox.open },
          createSuggestionRecorder(
            () => lists,
            () => suggestions,
          ),
        )(targetPinia),
      ),
      activity: registerOrOverride(targetPinia, 'activity', overrides.activity, () =>
        defineActivityStore(services.activity, currentUserId, events)(targetPinia),
      ),
      preferences: registerOrOverride(targetPinia, 'preferences', overrides.preferences, () =>
        definePreferencesStore(
          services.auth,
          preferencesStorage,
          events,
          currentLanguages,
        )(targetPinia),
      ),
      recentChanges: registerOrOverride(targetPinia, 'recentChanges', overrides.recentChanges, () =>
        defineRecentChangesStore(currentUserId, events)(targetPinia),
      ),
      suggestions,
      recipes: registerOrOverride(targetPinia, 'recipes', overrides.recipes, () =>
        defineRecipesStore(services.recipes, currentUserId, storage, events)(targetPinia),
      ),
    }
  }

  const initialPinia = createPinia()
  setActivePinia(initialPinia)

  const context: FakeStoresContext = {
    pinia: initialPinia,
    services,
    stores: registerAll(initialPinia),
    events,
    outbox,
    storage,
    marker,
    reset() {
      disposePinia(context.pinia)
      marker.clear()
      preferencesStorage.clear()
      events.clear()
      outbox.clear()
      const nextPinia = createPinia()
      setActivePinia(nextPinia)
      context.pinia = nextPinia
      Object.assign(context.stores, registerAll(nextPinia))
    },
  }

  return context
}
