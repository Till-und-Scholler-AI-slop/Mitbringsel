import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'

import { provideModalStack, useModalStack } from '../useModalStack'

function dialogChild(onSetup: (stack: ReturnType<typeof useModalStack>) => void) {
  return defineComponent({
    setup() {
      onSetup(useModalStack())
      return () => h('dialog')
    },
  })
}

describe('useModalStack', () => {
  it('tracks open dialogs in LIFO order and ignores duplicate registrations', () => {
    const outer = document.createElement('dialog')
    const inner = document.createElement('dialog')

    let provided!: ReturnType<typeof provideModalStack>
    let stack!: ReturnType<typeof useModalStack>

    mount(
      defineComponent({
        setup() {
          provided = provideModalStack()
          const Child = dialogChild((s) => {
            stack = s
          })
          return () => h(Child)
        },
      }),
    )

    expect(provided.topDialog.value).toBeNull()

    stack.register(outer)
    expect(provided.topDialog.value).toBe(outer)

    stack.register(inner)
    expect(provided.topDialog.value).toBe(inner)

    // Re-registering outer moves it to the top without duplicating entries.
    stack.register(outer)
    expect(provided.topDialog.value).toBe(outer)

    // Unregistering a non-top dialog leaves the topmost dialog unchanged.
    stack.unregister(inner)
    expect(provided.topDialog.value).toBe(outer)

    // Re-register inner on top, then unwind LIFO.
    stack.register(inner)
    expect(provided.topDialog.value).toBe(inner)

    stack.unregister(inner)
    expect(provided.topDialog.value).toBe(outer)

    stack.unregister(outer)
    expect(provided.topDialog.value).toBeNull()
  })

  it('cleans up registered dialogs automatically on scope dispose', async () => {
    const dialog = document.createElement('dialog')
    const showChild = ref(true)
    let provided!: ReturnType<typeof provideModalStack>

    const Child = dialogChild((stack) => {
      stack.register(dialog)
    })

    mount(
      defineComponent({
        setup() {
          provided = provideModalStack()
          return () => (showChild.value ? h(Child) : null)
        },
      }),
    )

    expect(provided.topDialog.value).toBe(dialog)

    showChild.value = false
    await Promise.resolve()
    expect(provided.topDialog.value).toBeNull()
  })

  it('returns safe no-ops when mounted without provideModalStack', () => {
    const dialog = document.createElement('dialog')
    let stack!: ReturnType<typeof useModalStack>

    mount(
      dialogChild((s) => {
        stack = s
      }),
    )

    expect(() => {
      stack.register(dialog)
      stack.unregister(dialog)
    }).not.toThrow()
  })
})
