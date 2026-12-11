import { computed, inject, onScopeDispose, provide, reactive, watch, type InjectionKey } from 'vue'

interface AppFrameRegistry {
  set(id: symbol, bottomBar: boolean): void
  remove(id: symbol): void
}

const APP_FRAME_LAYOUT: InjectionKey<AppFrameRegistry> = Symbol('appFrameLayout')

/**
 * Provides layout state from App.vue so AppToasts knows whether the current
 * view renders the desktop sidebar (AppFrame) or a phone bottom bar.
 *
 * Each AppFrame instance registers under its own Symbol so overlapping
 * mount/unmount during route switches never clears the incoming frame.
 */
export function provideAppFrameLayout() {
  const frames = reactive(new Map<symbol, boolean>())

  const hasSidebar = computed(() => frames.size > 0)
  const hasBottomBar = computed(() => {
    for (const bottomBar of frames.values()) {
      if (bottomBar) return true
    }
    return false
  })

  provide(APP_FRAME_LAYOUT, {
    set(id, bottomBar) {
      frames.set(id, bottomBar)
    },
    remove(id) {
      frames.delete(id)
    },
  })

  return { hasSidebar, hasBottomBar }
}

/**
 * Registers an active AppFrame with the surrounding App.vue layout, if
 * present (isolated component tests without App.vue are a no-op).
 */
export function useAppFrameLayout(bottomBar: () => boolean): void {
  const registry = inject(APP_FRAME_LAYOUT, null)
  if (!registry) return

  const id = Symbol('appFrame')
  watch(bottomBar, (hasBar) => registry.set(id, hasBar), { immediate: true })
  onScopeDispose(() => registry.remove(id))
}
