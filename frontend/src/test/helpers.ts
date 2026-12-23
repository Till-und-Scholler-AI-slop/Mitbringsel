import { expect, vi } from 'vitest'
import type { ComponentPublicInstance } from 'vue'
import {
  flushPromises,
  mount,
  type ComponentMountingOptions,
  type VueWrapper,
} from '@vue/test-utils'
import {
  createMemoryHistory,
  createRouter,
  type RouteRecordRaw,
  type Router,
  type RouterHistory,
} from 'vue-router'

import { UNREAD_MS } from '@/composables/useUnreadPause'
import { createAppI18n, type Locale } from '@/i18n'
import { HOUSEHOLD_BEHIND, START_BEHIND } from '@/router/overlayReturn'

const STUB = { template: '<p />' }

const DEFAULT_ROUTES: RouteRecordRaw[] = [
  { path: '/', name: 'home', component: STUB },
  { path: '/login', name: 'login', component: STUB },
  { path: '/invite/:token', name: 'invite', component: STUB },
  { path: '/groups/:groupId', name: 'group', component: STUB },
  {
    path: '/groups/:groupId/settings',
    name: 'group-settings',
    component: STUB,
    meta: { overlay: HOUSEHOLD_BEHIND },
  },
  { path: '/groups/:groupId/lists/:listId', name: 'list', component: STUB },
  { path: '/recipes', name: 'recipes', component: STUB, meta: { requiresRecipes: true } },
  { path: '/recipes/new', name: 'recipe-new', component: STUB, meta: { requiresRecipes: true } },
  { path: '/recipes/:id', name: 'recipe', component: STUB, meta: { requiresRecipes: true } },
  {
    path: '/recipes/:id/edit',
    name: 'recipe-edit',
    component: STUB,
    meta: { requiresRecipes: true },
  },
  { path: '/settings', name: 'settings', component: STUB, meta: { overlay: START_BEHIND } },
  {
    path: '/settings/general',
    name: 'settings-general',
    component: STUB,
    meta: { overlay: START_BEHIND },
  },
  {
    path: '/settings/account',
    name: 'settings-account',
    component: STUB,
    meta: { overlay: START_BEHIND },
  },
]

/** Create a router with stub app routes (or custom routes) for unit tests. */
export function createTestRouter(
  routes: RouteRecordRaw[] = DEFAULT_ROUTES,
  history: RouterHistory = createMemoryHistory(),
): Router {
  return createRouter({
    history,
    routes,
  })
}

export interface MountDialogOptions<T> {
  props?: Record<string, unknown>
  slots?: ComponentMountingOptions<T>['slots']
  locale?: Locale
  router?: Router
}

export type DialogWrapper = VueWrapper<
  unknown,
  ComponentPublicInstance<{ open?: boolean } & Record<string, unknown>>
>

/**
 * Mount a dialog attached to `document.body` with i18n, optional router, and
 * automatic `update:open` -> `setProps({ open })` wiring (defaulting `open: true`).
 */
export function mountDialog<T>(component: T, options: MountDialogOptions<T> = {}): DialogWrapper {
  const { props = {}, slots, locale = 'en', router } = options
  const plugins = router ? [createAppI18n([locale], null), router] : [createAppI18n([locale], null)]
  const wrapper: DialogWrapper = mount(component, {
    props: {
      open: true,
      'onUpdate:open': (value: boolean) => wrapper.setProps({ open: value }),
      ...props,
    },
    slots,
    global: { plugins },
    attachTo: document.body,
  } as unknown as ComponentMountingOptions<T>) as unknown as DialogWrapper
  return wrapper
}

/**
 * Mount a dialog closed (`open: false`) and then open it via `setProps({ open: true })`
 * so `watch(open)` hooks run as they do in the app.
 */
export async function openDialog<T>(
  component: T,
  options: MountDialogOptions<T> = {},
): Promise<DialogWrapper> {
  const wrapper = mountDialog(component, {
    ...options,
    props: { ...options.props, open: false },
  })
  await wrapper.setProps({ open: true })
  return wrapper
}

/**
 * A tap or a click with the mouse. `trigger('click')` and `element.click()`
 * have the `detail` of a key, and a new window takes that at once: only specs
 * about a tap right after something came up need this (useUnreadPause).
 */
export async function tap(element: Element, detail = 1) {
  element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }))
  await flushPromises()
}

/**
 * Stops the clock of useUnreadPause; what is new is on the screen at once.
 * `pass` lets the user look at it for a while, by default just long enough
 * for a tap to count. Ends with vi.restoreAllMocks().
 */
export function stopReadingClock() {
  let now = 10_000
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((draw) => {
    draw(now)
    return 0
  })
  return { pass: (ms = UNREAD_MS) => void (now += ms) }
}

/** A promise settled manually by a test to inspect intermediate async states. */
export function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/**
 * Stub `globalThis.fetch` with a factory returning a `Response` or
 * `Promise<Response>`. The factory gets the arguments of the call, e.g. to
 * react to `init.signal`.
 */
export function stubFetch(
  makeResponse: (input: string, init?: RequestInit) => Response | Promise<Response>,
) {
  const fn = vi.fn((input: string, init?: RequestInit) =>
    Promise.resolve(makeResponse(input, init)),
  )
  vi.stubGlobal('fetch', fn)
  return fn
}

/** A request made with XMLHttpRequest, answered by hand (stubXhr). */
export class FakeXhr {
  status = 0
  responseText = ''
  timeout = 0
  onload?: () => void
  onerror?: () => void
  ontimeout?: () => void
  onabort?: () => void
  upload: { onprogress?: (event: Partial<ProgressEvent>) => void } = {}
  method = ''
  url = ''
  body: FormData | undefined
  headers: Record<string, string> = {}

  open(method: string, url: string) {
    Object.assign(this, { method, url })
  }
  send(body: FormData) {
    this.body = body
  }
  abort() {
    this.onabort?.()
  }
  getResponseHeader(name: string) {
    return this.headers[name] ?? null
  }
  answer(status: number, body: unknown, headers: Record<string, string> = {}) {
    Object.assign(this, { status, headers })
    this.responseText = typeof body === 'string' ? body : JSON.stringify(body)
    this.onload?.()
  }
}

/** Stub `XMLHttpRequest`; the requests made land in the returned array. */
export function stubXhr(): FakeXhr[] {
  const requests: FakeXhr[] = []
  vi.stubGlobal(
    'XMLHttpRequest',
    class extends FakeXhr {
      constructor() {
        super()
        requests.push(this)
      }
    },
  )
  return requests
}

/**
 * The `init` the API client passes to `fetch` for `init`: the same options
 * plus the abort signal of its request timeout.
 */
export function withSignal(init?: RequestInit) {
  return { ...init, signal: expect.any(AbortSignal) as AbortSignal }
}

/**
 * Stub `window.matchMedia` with one switchable query list. `change` flips it
 * and notifies the registered listeners like a resize would. Undo with
 * `vi.unstubAllGlobals()`.
 */
export function stubMatchMedia(matches: boolean) {
  const listeners = new Set<(event: MediaQueryListEvent) => void>()
  const media = {
    matches,
    addEventListener: (_: string, listener: (event: MediaQueryListEvent) => void) =>
      listeners.add(listener),
    removeEventListener: (_: string, listener: (event: MediaQueryListEvent) => void) =>
      listeners.delete(listener),
  }
  const matchMedia = vi.fn(() => media)
  vi.stubGlobal('matchMedia', matchMedia)
  return {
    matchMedia,
    listeners,
    change(now: boolean) {
      media.matches = now
      for (const listener of listeners) listener({ matches: now } as MediaQueryListEvent)
    },
  }
}
