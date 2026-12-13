import { ref } from 'vue'

/**
 * Number of anchored popovers currently in the top layer. The top layer is
 * ordered by `showPopover()` calls, so whatever must stay above them (the
 * toast stack) watches this and shows itself again whenever it grows.
 */
export const openAnchoredPopovers = ref(0)
