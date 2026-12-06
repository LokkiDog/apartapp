<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

defineOptions({ inheritAttrs: false })
defineProps<{ src: string; alt: string }>()

const { t } = useI18n()
const open = ref(false)
const failed = ref(false)
let swipeStart: { pointerId: number; x: number; y: number } | undefined

watch(open, (isOpen) => {
  swipeStart = undefined
  if (isOpen) failed.value = false
})

function startSwipe(event: PointerEvent) {
  if (event.pointerType !== 'touch' || !event.isPrimary) return
  swipeStart = { pointerId: event.pointerId, x: event.clientX, y: event.clientY }
}

function endSwipe(event: PointerEvent) {
  if (swipeStart?.pointerId !== event.pointerId) return
  const dx = event.clientX - swipeStart.x
  const dy = event.clientY - swipeStart.y
  swipeStart = undefined
  if (dy >= 80 && dy > Math.abs(dx)) open.value = false
}

function cancelSwipe(event: PointerEvent) {
  if (swipeStart?.pointerId === event.pointerId) swipeStart = undefined
}
</script>

<template>
  <UModal
    v-model:open="open"
    fullscreen
    :transition="false"
    :title="t('common.openPhoto', { name: alt })"
    :ui="{ content: 'z-[70] rounded-none bg-[var(--color-canvas)] ring-0', overlay: 'z-[69]' }"
  >
    <button
      v-bind="$attrs"
      type="button"
      class="photo-viewer-trigger"
      :aria-label="t('common.openPhoto', { name: alt })"
    >
      <slot />
    </button>

    <template #content="{ close }">
      <div class="photo-viewer">
        <UButton
          type="button"
          icon="i-lucide-x"
          color="neutral"
          variant="soft"
          class="photo-viewer__close size-11 justify-center"
          :aria-label="t('common.close')"
          @click="close"
        />
        <div
          class="photo-viewer__stage"
          @pointerdown="startSwipe"
          @pointerup="endSwipe"
          @pointercancel="cancelSwipe"
          @lostpointercapture="cancelSwipe"
        >
          <p v-if="failed" role="status" class="text-center text-[var(--color-muted)]">{{ t('common.photoLoadError') }}</p>
          <img v-else :src="src" :alt="alt" class="photo-viewer__image" draggable="false" @error="failed = true">
        </div>
      </div>
    </template>
  </UModal>
</template>

<style scoped>
.photo-viewer-trigger {
  cursor: pointer;
  min-height: 44px;
  text-align: start;
  transition: background-color 150ms ease;
}

@media (hover: hover) {
  .photo-viewer-trigger:hover {
    background-color: var(--color-surface);
  }
}

.photo-viewer-trigger:active {
  background-color: var(--color-primary-soft);
}

.photo-viewer-trigger:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.photo-viewer {
  position: relative;
  display: grid;
  grid-template-rows: minmax(0, 1fr);
  height: 100dvh;
  padding: calc(56px + env(safe-area-inset-top)) max(12px, env(safe-area-inset-right))
    max(12px, env(safe-area-inset-bottom)) max(12px, env(safe-area-inset-left));
}

.photo-viewer__close {
  position: absolute;
  top: max(8px, env(safe-area-inset-top));
  right: max(12px, env(safe-area-inset-right));
  cursor: pointer;
}

.photo-viewer__stage {
  display: grid;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  place-items: center;
  touch-action: none;
}

.photo-viewer__image {
  width: 100%;
  height: 100%;
  min-height: 0;
  object-fit: contain;
  user-select: none;
}

@media (prefers-reduced-motion: reduce) {
  .photo-viewer-trigger {
    transition: none;
  }
}
</style>
