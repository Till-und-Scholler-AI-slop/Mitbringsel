import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import { createPinia, setActivePinia } from 'pinia'

import { emptyFilter } from '@/services/recipeFilter'
import type { AuthStatus } from '@/stores/auth'
import { useRecipesStore } from '@/stores/recipes'

import { createAppRouter, type AuthGuardStore } from '../index'
import { closeOverlay } from '../overlayReturn'

// StartView, InviteView and LoginView are imported by the router but never rendered here.
beforeEach(() => {
  setActivePinia(createPinia())
})

/** A fake auth store whose load() ends in the given status. */
function fakeAuth(
  statusAfterLoad: AuthStatus,
  sessionExpired = false,
  recipesEnabled = false,
): AuthGuardStore {
  const auth: AuthGuardStore = {
    status: 'unknown',
    sessionExpired,
    recipesEnabled,
    load: vi.fn(() => {
      auth.status = statusAfterLoad
      return Promise.resolve()
    }),
  }
  return auth
}

async function navigate(auth: AuthGuardStore, path: string, isDesktop = false) {
  const router = createAppRouter(
    () => auth,
    createMemoryHistory(),
    () => isDesktop,
  )
  await router.push(path)
  return router.currentRoute.value.name
}

describe('auth guard', () => {
  it.each([
    { status: 'authenticated', path: '/', want: 'home' },
    { status: 'anonymous', path: '/', want: 'login' },
    { status: 'authenticated', path: '/groups/g1', want: 'group' },
    { status: 'anonymous', path: '/groups/g1', want: 'login' },
    { status: 'authenticated', path: '/groups/g1/lists/l1', want: 'list' },
    { status: 'anonymous', path: '/groups/g1/lists/l1', want: 'login' },
    { status: 'authenticated', path: '/groups/g1/settings', want: 'group-settings' },
    { status: 'anonymous', path: '/groups/g1/settings', want: 'login' },
    { status: 'authenticated', path: '/settings', want: 'settings' },
    { status: 'anonymous', path: '/settings', want: 'login' },
    { status: 'authenticated', path: '/settings/general', want: 'settings-general' },
    { status: 'anonymous', path: '/settings/general', want: 'login' },
    { status: 'authenticated', path: '/settings/account', want: 'settings-account' },
    { status: 'anonymous', path: '/settings/account', want: 'login' },
    { status: 'authenticated', path: '/settings/unknown', want: 'settings' },
    { status: 'anonymous', path: '/settings/unknown', want: 'login' },
    { status: 'authenticated', path: '/invite/abc', want: 'invite' },
    // The invite page is open to everyone; it asks anonymous visitors to sign in.
    { status: 'anonymous', path: '/invite/abc', want: 'invite' },
    // A server error must not look like a logout.
    { status: 'error', path: '/', want: 'home' },
    { status: 'anonymous', path: '/login', want: 'login' },
    { status: 'authenticated', path: '/login', want: 'home' },
    { status: 'error', path: '/login', want: 'login' },
  ] as const)('$status user opening $path ends on $want', async ({ status, path, want }) => {
    expect(await navigate(fakeAuth(status), path)).toBe(want)
  })

  it('asks the server only on the first navigation', async () => {
    const auth = fakeAuth('authenticated')
    const router = createAppRouter(() => auth, createMemoryHistory())

    await router.push('/')
    await router.push('/login')

    expect(auth.load).toHaveBeenCalledTimes(1)
  })

  it('explains an expired session on the login page', async () => {
    const router = createAppRouter(() => fakeAuth('anonymous', true), createMemoryHistory())

    await router.push('/')

    expect(router.currentRoute.value.name).toBe('login')
    expect(router.currentRoute.value.query).toEqual({ reason: 'session_expired' })
  })

  it('remembers the page that needs the login', async () => {
    const router = createAppRouter(() => fakeAuth('anonymous'), createMemoryHistory())
    router.addRoute({
      path: '/lists/:id',
      name: 'list',
      component: { template: '<p />' },
      meta: { requiresAuth: true },
    })

    await router.push('/lists/7?sort=name')

    expect(router.currentRoute.value.name).toBe('login')
    expect(router.currentRoute.value.query).toEqual({ next: '/lists/7?sort=name' })
  })

  it('sends a signed-in user from the login page to where the login was meant to lead', async () => {
    const router = createAppRouter(() => fakeAuth('authenticated'), createMemoryHistory())

    await router.push('/login?next=/invite/abc')

    expect(router.currentRoute.value.fullPath).toBe('/invite/abc')
  })

  it('ignores a next path that leads to another site', async () => {
    const router = createAppRouter(() => fakeAuth('authenticated'), createMemoryHistory())

    await router.push('/login?next=//evil.example')

    expect(router.currentRoute.value.name).toBe('home')
  })

  it('adds no reason for someone who was never signed in', async () => {
    const router = createAppRouter(() => fakeAuth('anonymous'), createMemoryHistory())

    await router.push('/')

    expect(router.currentRoute.value.query).toEqual({})
  })
})

describe('recipe routes', () => {
  it.each([
    { path: '/recipes', recipes: true, want: 'recipes' },
    { path: '/recipes', recipes: false, want: 'home' },
    { path: '/recipes/r1', recipes: true, want: 'recipe' },
    { path: '/recipes/r1', recipes: false, want: 'home' },
    { path: '/recipes/r1/edit', recipes: true, want: 'recipe-edit' },
    { path: '/recipes/r1/edit', recipes: false, want: 'home' },
    { path: '/recipes/new', recipes: false, want: 'home' },
  ])('$path with recipes $recipes ends on $want', async ({ path, recipes, want }) => {
    expect(await navigate(fakeAuth('authenticated', false, recipes), path)).toBe(want)
  })

  it('starts a new draft for /recipes/new and opens it in the editor in its place', async () => {
    const history = createMemoryHistory()
    const router = createAppRouter(() => fakeAuth('authenticated', false, true), history)
    await router.push('/recipes')

    await router.push('/recipes/new')

    const recipes = useRecipesStore()
    const [entry] = recipes.mine
    expect(recipes.mine).toHaveLength(1)
    expect(entry!.draft?.baseSeq).toBeNull()
    expect(router.currentRoute.value.name).toBe('recipe-edit')
    expect(router.currentRoute.value.params.id).toBe(entry!.id)
    // No entry of /recipes/new: back leads to the list.
    const back = new Promise<void>((resolve) => router.afterEach(() => resolve()))
    router.back()
    await back
    expect(router.currentRoute.value.name).toBe('recipes')
  })

  it.each([
    { path: '/recipes?area=saved', area: 'saved', q: '', filter: {} },
    { path: '/recipes?area=households', area: 'households', q: '', filter: {} },
    { path: '/recipes', area: 'mine', q: '', filter: {} },
    { path: '/recipes?area=discover', area: 'mine', q: '', filter: {} },
    // The search as typed; of a repeated parameter the first.
    { path: '/recipes?q=Rote%20Linsen', area: 'mine', q: 'Rote Linsen', filter: {} },
    { path: '/recipes?area=saved&q=k%C3%A4se&q=tofu', area: 'saved', q: 'käse', filter: {} },
    // The filter; unknown values drop silently.
    {
      path: '/recipes?diet=vegan,meat&time=45&excl=Eier&course=nope',
      area: 'mine',
      q: '',
      filter: { diets: ['vegan'], time: 45, exclude: ['Eier'] },
    },
  ])('hands the recipes view area, search and filter of $path as props', async (want) => {
    const router = createAppRouter(
      () => fakeAuth('authenticated', false, true),
      createMemoryHistory(),
    )
    await router.push(want.path)
    const route = router.currentRoute.value
    const props = route.matched[0]!.props.default

    expect(typeof props === 'function' && props(route)).toEqual({
      area: want.area,
      q: want.q,
      filter: { ...emptyFilter(), ...want.filter },
    })
  })

  it('sends anonymous visitors to the login first, with the recipes as next page', async () => {
    const router = createAppRouter(() => fakeAuth('anonymous'), createMemoryHistory())

    await router.push('/recipes')

    expect(router.currentRoute.value.name).toBe('login')
    expect(router.currentRoute.value.query).toEqual({ next: '/recipes' })
  })
})

describe('settings routes', () => {
  it('redirects /settings to /settings/general on desktop without overwriting the prior history entry', async () => {
    const history = createMemoryHistory()
    const router = createAppRouter(
      () => fakeAuth('authenticated'),
      history,
      () => true,
    )

    await router.push('/groups/g1/lists/l1')
    const replaceSpy = vi.spyOn(history, 'replace')
    await router.push('/settings')

    expect(router.currentRoute.value.name).toBe('settings-general')
    expect(replaceSpy).not.toHaveBeenCalled()

    await closeOverlay(router)
    expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l1')
  })

  it('keeps /settings on the index route on phone', async () => {
    const router = createAppRouter(
      () => fakeAuth('authenticated'),
      createMemoryHistory(),
      () => false,
    )

    await router.push('/settings')

    expect(router.currentRoute.value.name).toBe('settings')
  })

  it('redirects unknown /settings subpaths to /settings on phone and /settings/general on desktop', async () => {
    const phoneRouter = createAppRouter(
      () => fakeAuth('authenticated'),
      createMemoryHistory(),
      () => false,
    )
    await phoneRouter.push('/settings/foo/bar')
    expect(phoneRouter.currentRoute.value.name).toBe('settings')

    const desktopRouter = createAppRouter(
      () => fakeAuth('authenticated'),
      createMemoryHistory(),
      () => true,
    )
    await desktopRouter.push('/settings/foo/bar')
    expect(desktopRouter.currentRoute.value.name).toBe('settings-general')
  })

  it('sends anonymous visitors of unknown /settings subpaths to login with next=/settings', async () => {
    const router = createAppRouter(
      () => fakeAuth('anonymous'),
      createMemoryHistory(),
      () => true,
    )

    await router.push('/settings/foo/bar')

    expect(router.currentRoute.value.name).toBe('login')
    expect(router.currentRoute.value.query).toEqual({ next: '/settings' })
  })
})
