import './styles/tokens.css'
import './styles/base.css'

import { createApp } from 'vue'
import { createPinia } from 'pinia'

import App from './App.vue'
import { createAppI18n } from './i18n'
import router from './router'
import { installSessionExpiry } from './router/sessionExpiry'
import { DEFAULT_THEME, readStoredTheme } from './services/preferences'
import { installPreload } from './services/sync/preload'
import { liveSocket } from './services/sync/socket'
import { applyTheme } from './services/theme'
import { useAuthStore } from './stores/auth'
import { useGroupsStore } from './stores/groups'
import { useItemsStore } from './stores/items'
import { useListsStore } from './stores/lists'
import { usePreferencesStore } from './stores/preferences'
import { useRecipesStore } from './stores/recipes'
import { useSuggestionsStore } from './stores/suggestions'
import { useSyncStore } from './stores/sync'

// Apply the stored theme before mount to avoid a flash of the wrong color scheme.
applyTheme(readStoredTheme() ?? DEFAULT_THEME)

const app = createApp(App)

app.use(createPinia())
app.use(router)
app.use(createAppI18n())

// After app.use(createPinia()): stores can only be created once Pinia is active.
installSessionExpiry(router, useAuthStore())

// Reconcile language and theme with /me as soon as the user is known.
usePreferencesStore()

// The sync store opens and closes the live connection by itself as the user
// signs in and out; creating it here is all it needs.
useSyncStore()

// After every `ready`, load households, lists and items again, those of
// every household, so they are on the device when the network goes away,
// and the own recipes where the server serves them. Also if the database of
// the device opened late.
const auth = useAuthStore()
const groups = useGroupsStore()
const lists = useListsStore()
const items = useItemsStore()
const suggestions = useSuggestionsStore()
const recipes = useRecipesStore()
installPreload(liveSocket, {
  userId: () => auth.user?.id ?? null,
  connected: () => liveSocket.status === 'connected',
  loadGroups: () => groups.load(),
  groupIds: () => groups.groups.map((group) => group.id),
  loadLists: (groupId) => lists.load(groupId),
  loadGroupItems: (groupId) => items.loadGroup(groupId),
  loadSuggestions: (groupId) => suggestions.load(groupId),
  reloadItems: (skip) => items.reloadLoaded(skip),
  recipesEnabled: () => auth.recipesEnabled,
  syncRecipes: () => recipes.sync(),
})

app.mount('#app')
