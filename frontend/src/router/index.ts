import { createRouter, createWebHistory, type RouterHistory } from 'vue-router'

import { DESKTOP_SETTINGS_QUERY } from '@/components/app-settings/sections'
import SettingsSectionList from '@/components/app-settings/SettingsSectionList.vue'
import { recipesViewProps } from '@/components/recipes/recipeAreas'
import { useAuthStore, type AuthStatus } from '@/stores/auth'
import { useRecipesStore } from '@/stores/recipes'

import AccountSettingsView from '../views/AccountSettingsView.vue'
import GeneralSettingsView from '../views/GeneralSettingsView.vue'
import GroupSettingsView from '../views/GroupSettingsView.vue'
import InviteView from '../views/InviteView.vue'
import ListView from '../views/ListView.vue'
import RecipeEditorView from '../views/RecipeEditorView.vue'
import RecipeReadView from '../views/RecipeReadView.vue'
import RecipesView from '../views/RecipesView.vue'
import SettingsView from '../views/SettingsView.vue'
import StartView from '../views/StartView.vue'
import LoginView from '../views/LoginView.vue'
import { loginNext, loginRoute } from './loginQuery'
import {
  HOUSEHOLD_BEHIND,
  installOverlayReturn,
  START_BEHIND,
  type OverlayFallback,
} from './overlayReturn'
import { installRecipesReturn } from './recipesReturn'
import { scrollBehavior } from './scroll'

declare module 'vue-router' {
  interface RouteMeta {
    /** Only logged-in users may open the route; others are sent to the login. */
    requiresAuth?: boolean
    /**
     * Shown as a window over the page the user came from on desktop; gives the
     * page behind it on direct entry. See overlayReturn.ts.
     */
    overlay?: OverlayFallback
    /**
     * Only where the server serves recipes (features.recipes in GET /me,
     * #285); elsewhere the route leads to the start page.
     */
    requiresRecipes?: boolean
  }
}

/** The part of the auth store the guard needs; tests pass a fake. */
export interface AuthGuardStore {
  status: AuthStatus
  /** The user was signed in and the session ran out; the login page says so. */
  sessionExpired: boolean
  /** The server serves recipes to this user (features.recipes). */
  recipesEnabled: boolean
  load(): Promise<void>
}

function defaultIsDesktop(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia(DESKTOP_SETTINGS_QUERY).matches
  )
}

export function createAppRouter(
  useAuth: () => AuthGuardStore = useAuthStore,
  history: RouterHistory = createWebHistory(import.meta.env.BASE_URL),
  isDesktop: () => boolean = defaultIsDesktop,
) {
  const router = createRouter({
    history,
    scrollBehavior,
    routes: [
      { path: '/', name: 'home', component: StartView, meta: { requiresAuth: true } },
      {
        path: '/invite/:token',
        name: 'invite',
        component: InviteView,
        props: true,
        // Open to everyone: the page shows the invite and asks to sign in.
      },
      {
        // The household itself has no screen: the list view opens its last
        // or first list, or offers to create one.
        path: '/groups/:groupId',
        name: 'group',
        component: ListView,
        props: true,
        meta: { requiresAuth: true },
      },
      {
        path: '/groups/:groupId/lists/:listId',
        name: 'list',
        component: ListView,
        props: true,
        meta: { requiresAuth: true },
      },
      {
        path: '/groups/:groupId/settings',
        name: 'group-settings',
        component: GroupSettingsView,
        props: true,
        meta: { requiresAuth: true, overlay: HOUSEHOLD_BEHIND },
      },
      {
        path: '/settings',
        component: SettingsView,
        meta: { requiresAuth: true, overlay: START_BEHIND },
        children: [
          { path: '', name: 'settings', component: SettingsSectionList },
          { path: 'general', name: 'settings-general', component: GeneralSettingsView },
          { path: 'account', name: 'settings-account', component: AccountSettingsView },
          { path: ':pathMatch(.*)*', redirect: '/settings' },
        ],
      },
      {
        path: '/recipes',
        name: 'recipes',
        component: RecipesView,
        // The area (later search and filters) as props, not useRoute():
        // the view stays behind the desktop windows.
        props: recipesViewProps,
        meta: { requiresAuth: true, requiresRecipes: true },
      },
      {
        // The recipe view (A7 of #285).
        path: '/recipes/:id',
        name: 'recipe',
        component: RecipeReadView,
        props: true,
        meta: { requiresAuth: true, requiresRecipes: true },
      },
      {
        // Starts the draft of a new recipe and opens it in the editor
        // instead (a redirect: /recipes/new gets no history entry), so a
        // reload opens the same draft.
        path: '/recipes/new',
        name: 'recipe-new',
        component: RecipeEditorView,
        meta: { requiresAuth: true, requiresRecipes: true },
        beforeEnter: () => ({
          name: 'recipe-edit',
          params: { id: useRecipesStore().startNew().id },
        }),
      },
      {
        path: '/recipes/:id/edit',
        name: 'recipe-edit',
        component: RecipeEditorView,
        props: true,
        meta: { requiresAuth: true, requiresRecipes: true },
      },
      { path: '/login', name: 'login', component: LoginView },
    ],
  })

  router.beforeEach(async (to) => {
    const auth = useAuth()
    // Only the first navigation asks the server; later ones use the result.
    if (auth.status === 'unknown') {
      await auth.load()
    }

    // 'error' passes on purpose: if the server is briefly unreachable, the
    // page shows the error instead of pretending the user is logged out.
    if (to.meta.requiresAuth && auth.status === 'anonymous') {
      return loginRoute(auth.sessionExpired, to.fullPath)
    }
    // Also without a profile (server not reachable, nothing stored): the
    // start page shows that error instead.
    if (to.meta.requiresRecipes && !auth.recipesEnabled) {
      return { name: 'home' }
    }
    if (to.name === 'login' && auth.status === 'authenticated') {
      return loginNext(to.query) ?? { name: 'home' }
    }
    if (to.name === 'settings' && isDesktop()) {
      // No replace: true — Vue Router's guard redirect skips /settings in
      // history without overwriting the previous entry the user came from.
      return { name: 'settings-general' }
    }
    return true
  })

  installOverlayReturn(router)
  installRecipesReturn(router)

  return router
}

export default createAppRouter()
