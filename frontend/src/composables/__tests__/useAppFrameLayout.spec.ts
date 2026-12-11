import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'

import { provideAppFrameLayout, useAppFrameLayout } from '../useAppFrameLayout'

function frameChild(bottomBar: boolean) {
  return defineComponent({
    props: { bottomBar: { type: Boolean, default: bottomBar } },
    setup(props) {
      useAppFrameLayout(() => props.bottomBar)
      return () => h('div')
    },
  })
}

describe('useAppFrameLayout', () => {
  it('tracks whether an AppFrame and a bottom bar are mounted', async () => {
    const showFirst = ref(false)
    const firstBottomBar = ref(false)
    const showSecond = ref(false)
    const secondBottomBar = ref(true)

    const First = frameChild(false)
    const Second = frameChild(true)

    let layout!: ReturnType<typeof provideAppFrameLayout>
    mount(
      defineComponent({
        setup() {
          layout = provideAppFrameLayout()
          return () => [
            showFirst.value ? h(First, { bottomBar: firstBottomBar.value }) : null,
            showSecond.value ? h(Second, { bottomBar: secondBottomBar.value }) : null,
          ]
        },
      }),
    )

    expect(layout.hasSidebar.value).toBe(false)
    expect(layout.hasBottomBar.value).toBe(false)

    showFirst.value = true
    await Promise.resolve()
    expect(layout.hasSidebar.value).toBe(true)
    expect(layout.hasBottomBar.value).toBe(false)

    firstBottomBar.value = true
    await Promise.resolve()
    expect(layout.hasBottomBar.value).toBe(true)

    // Overlapping mount/unmount during route switches keeps the incoming frame active.
    showSecond.value = true
    await Promise.resolve()
    showFirst.value = false
    await Promise.resolve()
    expect(layout.hasSidebar.value).toBe(true)
    expect(layout.hasBottomBar.value).toBe(true)

    secondBottomBar.value = false
    await Promise.resolve()
    expect(layout.hasSidebar.value).toBe(true)
    expect(layout.hasBottomBar.value).toBe(false)

    showSecond.value = false
    await Promise.resolve()
    expect(layout.hasSidebar.value).toBe(false)
    expect(layout.hasBottomBar.value).toBe(false)
  })

  it('does nothing when mounted without provideAppFrameLayout', () => {
    const Standalone = frameChild(true)
    expect(() => mount(Standalone)).not.toThrow()
  })
})
