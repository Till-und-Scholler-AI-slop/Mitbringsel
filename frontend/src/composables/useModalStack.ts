import {
  computed,
  inject,
  onScopeDispose,
  provide,
  shallowRef,
  type ComputedRef,
  type InjectionKey,
} from 'vue'

interface ModalStack {
  register(dialog: HTMLDialogElement): void
  unregister(dialog: HTMLDialogElement): void
}

const MODAL_STACK: InjectionKey<ModalStack> = Symbol('modalStack')

/**
 * Tracks the stack of open modal <dialog> elements from App.vue so AppToasts
 * can teleport into the topmost dialog in the browser's top layer.
 *
 * Uses shallowRef so stored HTMLDialogElement instances stay raw DOM nodes
 * rather than Vue reactive proxies.
 */
export function provideModalStack(): { topDialog: ComputedRef<HTMLDialogElement | null> } {
  const dialogs = shallowRef<HTMLDialogElement[]>([])

  const topDialog = computed<HTMLDialogElement | null>(
    () => dialogs.value[dialogs.value.length - 1] ?? null,
  )

  provide(MODAL_STACK, {
    register(dialog) {
      if (dialogs.value[dialogs.value.length - 1] === dialog) return
      const next = dialogs.value.filter((entry) => entry !== dialog)
      next.push(dialog)
      dialogs.value = next
    },
    unregister(dialog) {
      const next = dialogs.value.filter((entry) => entry !== dialog)
      if (next.length !== dialogs.value.length) {
        dialogs.value = next
      }
    },
  })

  return { topDialog }
}

/**
 * Registers an open modal <dialog> with the surrounding App.vue modal stack,
 * if present (isolated component tests without App.vue are a no-op).
 */
export function useModalStack(): ModalStack {
  const stack = inject(MODAL_STACK, null)
  if (!stack) {
    return { register() {}, unregister() {} }
  }

  const owned = new Set<HTMLDialogElement>()
  onScopeDispose(() => {
    for (const dialog of owned) {
      stack.unregister(dialog)
    }
    owned.clear()
  })

  return {
    register(dialog) {
      owned.add(dialog)
      stack.register(dialog)
    },
    unregister(dialog) {
      owned.delete(dialog)
      stack.unregister(dialog)
    },
  }
}
