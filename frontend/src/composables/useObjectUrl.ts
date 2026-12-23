import { onScopeDispose, readonly, shallowRef, watch, type Ref } from 'vue'

/** A file in memory and what tells it from another one. */
export interface MemoryFile {
  /**
   * The same key is the same file, also in another buffer: reading the
   * device again makes new ones, and the picture must not load again.
   */
  key: string
  data: ArrayBuffer
  type: string
}

/**
 * An address (`blob:…`) for a file that is only in memory, for an <img>. It
 * is released once the file changes or the component goes away: until then
 * the browser keeps its own copy of the file.
 */
export function useObjectUrl(file: () => MemoryFile | null): Readonly<Ref<string | null>> {
  const url = shallowRef<string | null>(null)

  function release() {
    if (url.value) URL.revokeObjectURL(url.value)
    url.value = null
  }

  watch(
    () => file()?.key,
    () => {
      release()
      const now = file()
      if (now) url.value = URL.createObjectURL(new Blob([now.data], { type: now.type }))
    },
    { immediate: true },
  )
  onScopeDispose(release)

  return readonly(url)
}
