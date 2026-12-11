import { isRef, ref, type Ref } from 'vue'
import { createPinia, defineStore, setActivePinia, type Pinia } from 'pinia'
import { vi, type Mock } from 'vitest'

import type { ActivityService } from '@/services/api/activity'
import type { AuthService } from '@/services/api/auth'
import type { GroupInvitesService } from '@/services/api/groupInvites'
import type { GroupsService } from '@/services/api/groups'
import type { InvitesService } from '@/services/api/invites'
import type { ItemsService } from '@/services/api/items'
import type { ListsService } from '@/services/api/lists'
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
import { defineRecentChangesStore } from '@/stores/recentChanges'
import type { SyncIndicator } from '@/stores/sync'
import type { DevLoginRequest } from '@/types/api'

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
}

export type AuthStore = ReturnType<ReturnType<typeof defineAuthStore>>
export type GroupsStore = ReturnType<ReturnType<typeof defineGroupsStore>>
export type GroupInvitesStore = ReturnType<ReturnType<typeof defineGroupInvitesStore>>
export type InvitesStore = ReturnType<ReturnType<typeof defineInvitesStore>>
export type ListsStore = ReturnType<ReturnType<typeof defineListsStore>>
export type ItemsStore = ReturnType<ReturnType<typeof defineItemsStore>>
export type ActivityStore = ReturnType<ReturnType<typeof defineActivityStore>>
export type RecentChangesStore = ReturnType<ReturnType<typeof defineRecentChangesStore>>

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
    : StoreExports<S>[K] | Ref<StoreExports<S>[K]>
}

export type StoreOverride<S> = StoreStub<S> | (() => Record<string, unknown>)

export interface StoreOverrides {
  auth?: StoreOverride<AuthStore>
  sync?: StoreOverride<FakeSyncStore>
  groups?: StoreOverride<GroupsStore>
  groupInvites?: StoreOverride<GroupInvitesStore>
  invites?: StoreOverride<InvitesStore>
  lists?: StoreOverride<ListsStore>
  items?: StoreOverride<ItemsStore>
  activity?: StoreOverride<ActivityStore>
  recentChanges?: StoreOverride<RecentChangesStore>
}

export interface FakeStoresOptions {
  /** Existing Pinia instance to register stores on; defaults to a fresh `createPinia()`. */
  pinia?: Pinia
  /** Signed-in user ID (or getter) passed to user-scoped stores; defaults to `'u1'`. */
  userId?: string | null | (() => string | null)
  /** Development auto-login user passed to `defineAuthStore`; defaults to `null`. */
  devUser?: DevLoginRequest | null
  /** Automatically send outbox entries through `services.items`; defaults to `false`. */
  autoOutbox?: boolean
  /** Overrides for the default in-memory `LocalData` spy object. */
  storage?: Partial<LocalData>
  /** Custom `SignedInMarker` passed to `defineAuthStore`; defaults to an in-memory marker. */
  marker?: SignedInMarker
  /** Per-store Pinia setup/stub overrides registered instead of the default fake-backed store. */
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
  recentChanges: RecentChangesStore
}

export interface FakeStoresContext {
  pinia: Pinia
  services: FakeServices
  stores: FakeStores
  events: FakeServerEvents
  outbox: FakeOutbox
  storage: MockedService<LocalData>
  marker: SignedInMarker
  /** Replace the active Pinia with a fresh one and re-register all fake stores, keeping `services`. */
  reset: () => void
}

/** Build an in-memory `SignedInMarker` that does not touch `localStorage`. */
export function createFakeSignedInMarker(initiallySet = false): SignedInMarker {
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

/** Build a `LocalData` spy whose reads resolve to `null` and writes succeed immediately. */
export function createFakeLocalData(): MockedService<LocalData> {
  return {
    readMe: vi.fn<LocalData['readMe']>().mockResolvedValue(null),
    claim: vi.fn<LocalData['claim']>().mockResolvedValue(undefined),
    readGroups: vi.fn<LocalData['readGroups']>().mockResolvedValue(null),
    writeGroups: vi.fn<LocalData['writeGroups']>().mockResolvedValue(undefined),
    readLists: vi.fn<LocalData['readLists']>().mockResolvedValue(null),
    writeLists: vi.fn<LocalData['writeLists']>().mockResolvedValue(undefined),
    removeLists: vi.fn<LocalData['removeLists']>().mockResolvedValue(undefined),
    readItems: vi.fn<LocalData['readItems']>().mockResolvedValue(null),
    writeItems: vi.fn<LocalData['writeItems']>().mockResolvedValue(undefined),
    removeItems: vi.fn<LocalData['removeItems']>().mockResolvedValue(undefined),
    addOutbox: vi.fn<LocalData['addOutbox']>().mockResolvedValue(null),
    readOutbox: vi.fn<LocalData['readOutbox']>().mockResolvedValue(null),
    removeOutbox: vi.fn<LocalData['removeOutbox']>().mockResolvedValue(undefined),
    clear: vi.fn<LocalData['clear']>().mockResolvedValue(undefined),
  }
}

function createFakeServices(): FakeServices {
  return {
    auth: {
      getMe: vi.fn<AuthService['getMe']>(),
      devLogin: vi.fn<AuthService['devLogin']>(),
      logout: vi.fn<AuthService['logout']>(),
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
    },
    activity: {
      list: vi.fn<ActivityService['list']>(),
    },
  }
}

function registerOverride<S>(pinia: Pinia, id: string, override: StoreOverride<S>): S {
  if (typeof override === 'function') {
    return defineStore(id, override)(pinia) as unknown as S
  }
  const setupObj: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(override)) {
    setupObj[key] = typeof value === 'function' || isRef(value) ? value : ref(value)
  }
  return defineStore(id, () => setupObj)(pinia) as unknown as S
}

function registerOrOverride<S>(
  pinia: Pinia,
  id: string,
  override: StoreOverride<S> | undefined,
  createDefault: () => S,
): S {
  return override ? registerOverride(pinia, id, override) : createDefault()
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
    outbox.auto(services.items)
  }

  const storage = createFakeLocalData()
  const effectiveStorage: LocalData = options.storage ? { ...storage, ...options.storage } : storage
  const marker = options.marker ?? createFakeSignedInMarker()
  const userIdOption = options.userId === undefined ? 'u1' : options.userId
  const currentUserId = typeof userIdOption === 'function' ? userIdOption : () => userIdOption
  const overrides = options.overrides ?? {}

  function registerAll(targetPinia: Pinia): FakeStores {
    return {
      auth: registerOrOverride(targetPinia, 'auth', overrides.auth, () =>
        defineAuthStore(
          services.auth,
          options.devUser ?? null,
          marker,
          effectiveStorage,
          events,
        )(targetPinia),
      ),
      sync: registerOrOverride<FakeSyncStore>(targetPinia, 'sync', overrides.sync, () =>
        defineStore('sync', () => ({
          status: ref<SocketStatus>('idle'),
          indicator: ref<SyncIndicator>('hidden'),
        }))(targetPinia),
      ),
      groups: registerOrOverride(targetPinia, 'groups', overrides.groups, () =>
        defineGroupsStore(
          services.groups,
          currentUserId,
          events,
          undefined,
          effectiveStorage,
        )(targetPinia),
      ),
      groupInvites: registerOrOverride(targetPinia, 'groupInvites', overrides.groupInvites, () =>
        defineGroupInvitesStore(services.groupInvites, currentUserId)(targetPinia),
      ),
      invites: registerOrOverride(targetPinia, 'invites', overrides.invites, () =>
        defineInvitesStore(services.invites)(targetPinia),
      ),
      lists: registerOrOverride(targetPinia, 'lists', overrides.lists, () =>
        defineListsStore(
          services.lists,
          currentUserId,
          events,
          undefined,
          effectiveStorage,
        )(targetPinia),
      ),
      items: registerOrOverride(targetPinia, 'items', overrides.items, () =>
        defineItemsStore(services.items, currentUserId, events, effectiveStorage, {
          openOutbox: outbox.open,
        })(targetPinia),
      ),
      activity: registerOrOverride(targetPinia, 'activity', overrides.activity, () =>
        defineActivityStore(services.activity, currentUserId, events)(targetPinia),
      ),
      recentChanges: registerOrOverride(targetPinia, 'recentChanges', overrides.recentChanges, () =>
        defineRecentChangesStore(currentUserId, events)(targetPinia),
      ),
    }
  }

  const initialPinia = options.pinia ?? createPinia()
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
      const nextPinia = createPinia()
      setActivePinia(nextPinia)
      events.clear()
      outbox.clear()
      context.pinia = nextPinia
      Object.assign(context.stores, registerAll(nextPinia))
    },
  }

  return context
}
