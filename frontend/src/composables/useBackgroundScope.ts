import { computed, inject, provide, type InjectionKey, type Ref } from 'vue'

const IN_BACKGROUND: InjectionKey<Readonly<Ref<boolean>>> = Symbol('inBackground')

/**
 * Called by `BackgroundScope`: tells every page below that it is rendered as
 * the background of the desktop settings window (#264). Such a page is mounted
 * and keeps reacting to store changes, but must not navigate the router: that
 * would act on the settings route.
 */
export function provideBackgroundScope(active: Readonly<Ref<boolean>>) {
  provide(IN_BACKGROUND, active)
}

/** True while the calling component is part of the page behind the settings window. */
export function useInBackground(): Readonly<Ref<boolean>> {
  return inject(
    IN_BACKGROUND,
    computed(() => false),
  )
}
