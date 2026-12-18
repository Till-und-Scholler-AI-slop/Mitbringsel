<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import type { IconName } from '@/components/base/icons'

/** From here on the badge says "99+", so it stays a small circle. */
const MAX_BADGE_COUNT = 99

/**
 * Online, sending is only announced when it takes this long; most changes
 * arrive within a moment and would otherwise be announced twice.
 */
const SLOW_SEND_ANNOUNCE_MS = 2000

/**
 * The sync cloud of the list header: only an icon, white while online and
 * dark while offline, with a yellow badge for the changes still in the
 * outbox. A press opens a small non-modal pop-up that says what the state
 * means. It only shows what its props say, so it can be tested without the
 * stores (SyncCloud wires it to them).
 *
 * `open` is a model, so a parent may control it (e.g. to close the pop-up
 * when another menu opens); without v-model:open the button keeps it itself.
 */
const props = withDefaults(
  defineProps<{
    state: 'synced' | 'offline'
    pendingCount: number
    /** How many of pendingCount wait for an undo and are not being sent yet. */
    heldCount?: number
  }>(),
  { heldCount: 0 },
)

const open = defineModel<boolean>('open', { default: false })

const { t } = useI18n()
const root = useTemplateRef<HTMLElement>('root')
const button = useTemplateRef<HTMLButtonElement>('button')
const popupId = useId()
const titleId = useId()

const pending = computed(() => Math.max(0, props.pendingCount))
const hasPending = computed(() => pending.value > 0)
const offline = computed(() => props.state === 'offline')
// The changes really on their way: without removals whose undo is open.
const sending = computed(() => Math.max(0, pending.value - Math.max(0, props.heldCount)))

// One key per state for both the title and the text below it.
const stateKey = computed(() => {
  if (offline.value) return hasPending.value ? 'offlinePending' : 'offline'
  return hasPending.value ? 'pending' : 'synced'
})

const icon = computed<IconName>(() => {
  if (offline.value) return 'cloudOff'
  return hasPending.value ? 'cloudUpload' : 'cloudCheck'
})

// t(key, n) picks the singular or plural form and fills in {n}.
const title = computed(() => t(`sync.title.${stateKey.value}`, pending.value))
const text = computed(() => t(`sync.text.${stateKey.value}`, pending.value))
const ariaLabel = computed(() => t('sync.aria', { title: title.value }))
const badge = computed(() =>
  pending.value > MAX_BADGE_COUNT ? `${MAX_BADGE_COUNT}+` : String(pending.value),
)

// Text of the hidden status line. It starts empty, so inserting the cloud
// (opening the list page, signing in) announces nothing; the aria-label
// still names the state. Then it only says what matters (#334):
// - going offline, at once (the sync store already waits 2 s);
// - sending online, once, if it still runs after SLOW_SEND_ANNOUNCE_MS;
// - "All synced", if the last thing said was not (offline or slow sending).
// A new count alone stays quiet: the badge and the aria-label have it. It
// watches the state, not the title, as the title also changes with the
// language.
const announcement = ref('')
// Whether the user last heard (or, when inserted, met) a state other than
// "All synced", so the return to it is worth saying.
let toldUnsynced = offline.value
let slowSendTimer: ReturnType<typeof setTimeout> | undefined

function announce() {
  announcement.value = title.value
  toldUnsynced = stateKey.value !== 'synced'
}

function stopSlowSendTimer() {
  clearTimeout(slowSendTimer)
  slowSendTimer = undefined
}

watch([offline, sending, hasPending], ([isOffline, nowSending], [wasOffline, wasSending]) => {
  if (isOffline) {
    stopSlowSendTimer()
    if (!wasOffline) announce()
    return
  }
  if (nowSending === 0) {
    stopSlowSendTimer()
    if (!hasPending.value && toldUnsynced) announce()
    return
  }
  // Starts when sending starts (also back online), not with every new
  // count, so a burst of changes is announced at most once.
  if (wasOffline || wasSending === 0) {
    stopSlowSendTimer()
    slowSendTimer = setTimeout(() => {
      slowSendTimer = undefined
      announce()
    }, SLOW_SEND_ANNOUNCE_MS)
  }
})

function close() {
  open.value = false
}

// Escape anywhere closes the pop-up, as focus may not be on the button
// (Safari does not focus a button on click). An Escape another component
// already handled (defaultPrevented) is left alone. Focus only goes back to
// the cloud when it was in here or nowhere (body), so an Escape meant for
// e.g. an input elsewhere does not take its focus away.
function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented) return
  const active = document.activeElement
  const focusHere = !active || active === document.body || !!root.value?.contains(active)
  close()
  if (focusHere) button.value?.focus()
}

// Like a disclosure: when focus leaves the cloud for an element outside
// (e.g. by Tab), the pop-up closes. Focus going nowhere (relatedTarget null,
// e.g. a press on the pop-up text) keeps it open.
function onFocusOut(event: FocusEvent) {
  const next = event.relatedTarget
  if (next instanceof Node && !root.value?.contains(next)) close()
}

// A press anywhere outside closes the pop-up, without a scrim: the press
// still reaches what is below, like in ProfileMenu.
function onPointerDown(event: PointerEvent) {
  if (event.target instanceof Node && !root.value?.contains(event.target)) {
    close()
  }
}

// Listen on the document only while the pop-up is open.
function listen(on: boolean) {
  if (on) {
    document.addEventListener('keydown', onKeydown)
    document.addEventListener('pointerdown', onPointerDown)
  } else {
    document.removeEventListener('keydown', onKeydown)
    document.removeEventListener('pointerdown', onPointerDown)
  }
}

watch(open, listen, { immediate: true })
onBeforeUnmount(() => {
  listen(false)
  stopSlowSendTimer()
})
</script>

<template>
  <div
    ref="root"
    :class="['sync', offline ? 'sync--offline' : 'sync--online']"
    @focusout="onFocusOut"
  >
    <button
      ref="button"
      type="button"
      class="cloud"
      :aria-label="ariaLabel"
      :aria-expanded="open"
      :aria-controls="open ? popupId : undefined"
      @click="open = !open"
    >
      <BaseIcon :name="icon" :size="20" :stroke-width="2.5" />
      <span v-if="hasPending" class="badge" aria-hidden="true">{{ badge }}</span>
    </button>

    <!-- Replaces the role="status" of the old chip: screen readers hear the
         changes of state that matter, whether the pop-up is open or not,
         but not the insertion of the cloud itself (see announcement). -->
    <span class="sr-only" role="status">{{ announcement }}</span>

    <div v-if="open" :id="popupId" class="popup" role="dialog" :aria-labelledby="titleId">
      <span class="arrow" aria-hidden="true" />
      <div class="head">
        <span class="head-icon" aria-hidden="true">
          <BaseIcon :name="icon" :size="17" :stroke-width="2.5" />
        </span>
        <h2 :id="titleId" class="title">{{ title }}</h2>
      </div>
      <p class="text">{{ text }}</p>
    </div>
  </div>
</template>

<style scoped>
.sync {
  /* 44px as in the design: the head row of the list view is 44px high, and
     44px is still a full tap target. */
  --sync-size: 2.75rem;

  position: relative;
  flex: none;
}

/* White sticker while online, dark while offline, in both themes; the
   colors are shared by the button and the icon circle of the pop-up. */
.sync--online {
  --sync-bg: var(--color-accent-white);
  --sync-fg: var(--color-on-accent);
  --sync-border: var(--color-on-accent);
}

.sync--offline {
  --sync-bg: var(--color-offline-bg);
  --sync-fg: var(--color-offline-text);
  --sync-border: var(--color-offline-border);
}

.cloud {
  position: relative;
  display: grid;
  place-items: center;
  width: var(--sync-size);
  height: var(--sync-size);
  padding: 0;
  box-sizing: border-box;
  border: var(--border-width-sm) solid var(--sync-border);
  border-radius: var(--radius-full);
  background: var(--sync-bg);
  color: var(--sync-fg);
  cursor: pointer;
}

/* The only yellow left: the number of changes still waiting. */
.badge {
  position: absolute;
  top: -6px;
  right: -7px;
  display: grid;
  place-items: center;
  min-width: 22px;
  height: 22px;
  padding: 0 5px;
  box-sizing: border-box;
  border: var(--border-width-sm) solid var(--color-on-accent);
  border-radius: var(--radius-full);
  background: var(--color-accent-sun);
  color: var(--color-on-accent);
  font-size: 0.75rem;
  line-height: 1;
  font-weight: var(--font-weight-black);
}

/* Right-aligned below the cloud, 6px past its right edge. Above the list;
   the household popover (13) closes when this opens. */
.popup {
  position: absolute;
  top: calc(100% + 6px);
  right: -6px;
  z-index: 12;
  width: 18rem;
  max-width: calc(100vw - 2 * var(--space-3));
  box-sizing: border-box;
  padding: 0.875rem var(--space-4) var(--space-4);
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  color: var(--color-text);
  box-shadow: var(--shadow-menu);
  text-align: left;
}

/* A square turned by 45° with two borders: the tip points at the middle of
   the cloud (22px from its right edge, plus the 6px overhang). */
.arrow {
  position: absolute;
  top: -9px;
  right: calc(var(--sync-size) / 2 + 6px - 7px);
  width: 14px;
  height: 14px;
  box-sizing: border-box;
  border-top: var(--border-width-md) solid var(--color-border);
  border-left: var(--border-width-md) solid var(--color-border);
  border-radius: 3px 0 0 0;
  background: var(--color-surface);
  transform: rotate(45deg);
}

.head {
  display: flex;
  align-items: center;
  gap: 0.625rem;
}

.head-icon {
  flex: none;
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  box-sizing: border-box;
  border: var(--border-width-sm) solid var(--sync-border);
  border-radius: var(--radius-full);
  background: var(--sync-bg);
  color: var(--sync-fg);
}

/* The light edge of the offline button suits the green header; on the
   white pop-up of the light theme it would vanish, so it takes the border
   color here. */
.sync--offline .head-icon {
  border-color: var(--color-border);
}

.title {
  margin: 0;
  font-size: 1.0625rem;
  line-height: 1.375rem;
  font-weight: var(--font-weight-black);
  letter-spacing: -0.01em;
}

.text {
  margin: var(--space-2) 0 0;
  color: var(--color-text-muted);
  font-size: 0.9375rem;
  line-height: 1.3125rem;
  font-weight: var(--font-weight-medium);
}
</style>
