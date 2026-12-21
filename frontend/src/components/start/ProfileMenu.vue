<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'

import BaseAvatar from '@/components/base/BaseAvatar.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseOfflineNotice from '@/components/base/BaseOfflineNotice.vue'
import { useOnlineStatus } from '@/composables/useOnlineStatus'

const AVATAR_SIZE = 40
const ROW_AVATAR_SIZE = 34
const PANEL_AVATAR_SIZE = 48

// row: the profile at the bottom of the desktop sidebar, with the name next
// to the avatar; its panel opens upwards.
withDefaults(
  defineProps<{ name: string; email: string; avatarUrl: string | null; row?: boolean }>(),
  { row: false },
)
const emit = defineEmits<{ logout: [] }>()

const { t } = useI18n()
const { online } = useOnlineStatus()
const root = useTemplateRef<HTMLElement>('root')
const toggle = useTemplateRef<HTMLButtonElement>('toggle')
const panelId = useId()
const open = ref(false)

function close() {
  open.value = false
}

// Move focus back to the toggle before the panel link unmounts, so the desktop
// settings dialog remembers the toggle as its return target on close.
function openSettings() {
  close()
  toggle.value?.focus()
}

// A disclosure, not role="menu": a menu promises arrow-key navigation,
// which two entries do not need.
function onEscape() {
  if (open.value) {
    close()
    toggle.value?.focus()
  }
}

// A press anywhere outside closes the panel.
function onPointerDown(event: PointerEvent) {
  if (open.value && event.target instanceof Node && !root.value?.contains(event.target)) {
    close()
  }
}

function logout() {
  if (!online.value) return
  close()
  emit('logout')
}

onMounted(() => document.addEventListener('pointerdown', onPointerDown))
onBeforeUnmount(() => document.removeEventListener('pointerdown', onPointerDown))
</script>

<template>
  <div
    ref="root"
    :class="['profile', { 'profile--row': row, 'profile--open': open }]"
    @keydown.esc="onEscape"
  >
    <!-- The row shows the name, so it is the button's name too. -->
    <button
      ref="toggle"
      type="button"
      class="toggle"
      :aria-label="row ? undefined : t('start.profile.label', { name })"
      :aria-expanded="open"
      :aria-controls="panelId"
      @click="open = !open"
    >
      <BaseAvatar
        class="avatar"
        :name="name"
        :src="avatarUrl"
        :size="row ? ROW_AVATAR_SIZE : AVATAR_SIZE"
      />
      <span v-if="row" class="row-text">
        <span class="row-name">{{ name }}</span>
        <span class="row-you">{{ t('start.profile.you') }}</span>
      </span>
    </button>

    <div v-if="open" :id="panelId" class="panel">
      <div class="head">
        <BaseAvatar :name="name" :src="avatarUrl" :size="PANEL_AVATAR_SIZE" />
        <div class="head-copy">
          <p class="name">{{ name }}</p>
          <p class="email">{{ email }}</p>
        </div>
      </div>

      <RouterLink :to="{ name: 'settings' }" class="menu-row press-inset" @click="openSettings">
        <span class="menu-icon menu-icon--settings" aria-hidden="true">
          <BaseIcon name="settings" :size="19" />
        </span>
        <span class="menu-label">{{ t('start.profile.settings') }}</span>
        <BaseIcon class="menu-chevron" name="chevronRight" :size="18" :stroke-width="2.75" />
      </RouterLink>

      <button type="button" class="menu-row press-inset" :disabled="!online" @click="logout">
        <span class="menu-icon menu-icon--logout" aria-hidden="true">
          <BaseIcon name="logOut" :size="19" />
        </span>
        <span class="menu-label">{{ t('start.profile.logout') }}</span>
      </button>

      <BaseOfflineNotice
        v-if="!online"
        class="offline-hint"
        variant="inline"
        :text="t('offline.logoutHint')"
      />
    </div>
  </div>
</template>

<style scoped>
.profile {
  position: relative;
}

.toggle {
  display: grid;
  place-items: center;
  width: var(--size-touch);
  height: var(--size-touch);
  padding: 0;
  border: 0;
  border-radius: var(--radius-full);
  background: transparent;
}

.profile--open:not(.profile--row) .toggle {
  background: color-mix(in srgb, var(--color-on-brand) 30%, transparent);
}

.avatar {
  box-shadow: 0 0 0 var(--border-width-md) var(--color-on-brand);
}

.panel {
  container-type: inline-size;
  position: absolute;
  top: calc(100% + var(--space-2));
  right: 0;
  z-index: 10;
  display: flex;
  flex-direction: column;
  gap: var(--space-1-5);
  width: 18.75rem;
  max-width: calc(100vw - 2 * var(--space-3));
  padding: 0.875rem 0.625rem 0.625rem;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  color: var(--color-text);
  box-shadow: var(--shadow-sticker);
}

.profile--row .toggle {
  width: 100%;
  height: auto;
  min-height: var(--size-touch);
  display: flex;
  align-items: center;
  gap: 0.625rem;
  padding: var(--space-1) var(--space-2) var(--space-1) var(--space-1);
  border-radius: var(--radius-md);
  color: var(--color-on-brand);
  text-align: left;
}

.profile--row .toggle:hover,
.profile--row.profile--open .toggle {
  background: var(--color-sidebar-current-bg);
}

.profile--row .avatar {
  flex: none;
  box-shadow: none;
}

.row-text {
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.row-name {
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-heavy);
  overflow-wrap: anywhere;
}

.row-you {
  font-size: 0.8125rem;
  font-weight: var(--font-weight-medium);
}

.profile--row .panel {
  top: auto;
  right: 0;
  bottom: calc(100% + var(--space-2));
  left: 0;
  width: auto;
  max-width: none;
  max-height: calc(100dvh - 6rem);
  overflow-y: auto;
}

.head {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
  padding: 0 var(--space-1) var(--space-3);
  margin-bottom: 2px;
  border-bottom: 1.5px solid var(--color-divider);
}

.head-copy {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.name {
  margin: 0;
  font-size: 1.0625rem;
  line-height: 1.375rem;
  font-weight: var(--font-weight-black);
  overflow-wrap: break-word;
}

.email {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  line-height: 1.1875rem;
  font-weight: var(--font-weight-semibold);
  overflow-wrap: anywhere;
}

.menu-row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  width: 100%;
  min-height: var(--size-touch);
  padding: var(--space-1) 0.625rem var(--space-1) var(--space-1);
  border: 0;
  border-radius: var(--radius-full);
  background: transparent;
  color: var(--color-text);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-heavy);
  text-align: left;
  text-decoration: none;
}

.menu-row:hover:not(:disabled) {
  background: var(--color-bg);
}

.menu-icon {
  flex: none;
  display: grid;
  place-items: center;
  width: 2.375rem;
  height: 2.375rem;
  border-radius: var(--radius-full);
  color: var(--color-text);
}

.menu-icon--settings {
  background: var(--color-muted-bg);
}

.menu-icon--logout {
  background: var(--color-bg);
}

/* "Einstellungen" at a large font is wider than the panel: it breaks (with a
   hyphen where the browser can) instead of running out of the panel and
   widening the page. */
.menu-label {
  flex: 1;
  min-width: 0;
  overflow-wrap: break-word;
  hyphens: auto;
}

.menu-chevron {
  flex: none;
}

/* A very narrow panel (a small phone at 200 %): the icon and the chevron keep
   the first line, the label gets the whole width below them, so it does not
   break after every few letters. */
@container (width < 9rem) {
  .menu-row {
    flex-wrap: wrap;
    border-radius: var(--radius-lg);
  }

  .menu-label {
    order: 1;
    flex-basis: 100%;
  }

  .menu-chevron {
    margin-left: auto;
  }
}

.offline-hint {
  padding: 2px var(--space-1-5) var(--space-1);
}
</style>
