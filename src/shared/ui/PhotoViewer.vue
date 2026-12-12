<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

defineOptions({ inheritAttrs: false })
type Photo = { src: string; alt: string }
type Gallery = {
  photos: Array<Photo & { thumbnailSrc: string }>
  apartmentName?: string
  status: 'idle' | 'pending' | 'success' | 'error'
  emptyLabel: string
}
type Point = { x: number; y: number }

const props = defineProps<{ src?: string; alt: string; gallery?: Gallery }>()
const emit = defineEmits<{ retry: [] }>()
const open = defineModel<boolean>('open', { default: false })

const { t } = useI18n()
const activeIndex = ref<number | null>(null)
const grid = ref<HTMLElement | null>(null)
const viewer = ref<HTMLElement | null>(null)
const stage = ref<HTMLElement | null>(null)
const image = ref<HTMLImageElement | null>(null)
const failedThumbnails = ref(new Set<string>())
const loaded = ref(false)
const failed = ref(false)
const attempt = ref(0)
const scale = ref(1)
const offset = ref<Point>({ x: 0, y: 0 })
const photoCount = computed(() => props.gallery?.photos.length ?? 0)
const showViewer = computed(() => !props.gallery || activeIndex.value !== null)
const activePhoto = computed(() => props.gallery
  ? activeIndex.value === null ? undefined : props.gallery.photos[activeIndex.value]
  : props.src ? { src: props.src, alt: props.alt } : undefined)
const modalUi = computed(() => ({
  content: showViewer.value
    ? 'z-[70] rounded-none bg-[var(--color-canvas)] ring-0'
    : 'z-[70] max-h-[calc(100dvh-1rem)] w-[calc(100vw-1rem)] max-w-4xl rounded-2xl bg-[var(--color-surface)] shadow-[var(--shadow-overlay)] sm:max-h-[calc(100dvh-2rem)] sm:w-[calc(100vw-2rem)]',
  overlay: 'z-[69]'
}))
const imageTransform = computed(() => props.gallery && scale.value > 1
  ? `translate(${offset.value.x}px, ${offset.value.y}px) scale(${scale.value})`
  : undefined)
const pointers = new Map<number, Point>()
let swipeStart: { pointerId: number; x: number; y: number } | undefined

function resetGestures() {
  pointers.clear()
  swipeStart = undefined
}

function resetPhoto() {
  resetGestures()
  scale.value = 1
  offset.value = { x: 0, y: 0 }
  failed.value = false
  loaded.value = false
}

watch(open, () => {
  activeIndex.value = null
  failedThumbnails.value.clear()
  resetPhoto()
})
watch(() => activePhoto.value?.src, resetPhoto)

async function openPhoto(index: number) {
  activeIndex.value = index
  await nextTick()
  viewer.value?.querySelector<HTMLButtonElement>('[data-photo-back]')?.focus({ preventScroll: true })
}

async function backToGrid() {
  const index = activeIndex.value
  if (index === null) return
  activeIndex.value = null
  await nextTick()
  grid.value?.querySelectorAll<HTMLButtonElement>('button')[index]?.focus()
}

function selectPhoto(direction: number) {
  if (activeIndex.value === null || photoCount.value < 2) return
  activeIndex.value = (activeIndex.value + direction + photoCount.value) % photoCount.value
}

function retryPhoto() {
  resetPhoto()
  attempt.value++
}

function boundOffset(point: Point, zoom: number) {
  const viewport = stage.value
  const photo = image.value
  if (!viewport || !photo?.naturalWidth) return { x: 0, y: 0 }

  const { clientWidth: width, clientHeight: height } = viewport
  const fit = Math.min(width / photo.naturalWidth, height / photo.naturalHeight)
  const maxX = Math.max(0, (photo.naturalWidth * fit * zoom - width) / 2)
  const maxY = Math.max(0, (photo.naturalHeight * fit * zoom - height) / 2)
  return {
    x: Math.max(-maxX, Math.min(maxX, point.x)),
    y: Math.max(-maxY, Math.min(maxY, point.y))
  }
}

function changeZoom(value: number, anchor: Point = { x: 0, y: 0 }, movement: Point = { x: 0, y: 0 }) {
  if (!loaded.value) return
  const zoom = Math.max(1, Math.min(4, value))
  const ratio = zoom / scale.value
  offset.value = boundOffset({
    x: anchor.x + (offset.value.x - anchor.x) * ratio + movement.x,
    y: anchor.y + (offset.value.y - anchor.y) * ratio + movement.y
  }, zoom)
  scale.value = zoom
}

function handleKeys(event: KeyboardEvent) {
  if (activeIndex.value === null) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    void backToGrid()
    return
  }
  if (photoCount.value < 2 || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
  event.preventDefault()
  event.stopPropagation()
  selectPhoto(event.key === 'ArrowLeft' ? -1 : 1)
}

function startSwipe(event: PointerEvent) {
  if (props.gallery && activePhoto.value && (event.pointerType === 'touch' || (scale.value > 1 && event.button === 0))) {
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    stage.value?.setPointerCapture?.(event.pointerId)
    if (pointers.size > 1) {
      swipeStart = undefined
      return
    }
  }
  if (event.pointerType !== 'touch' || !event.isPrimary) return
  swipeStart = { pointerId: event.pointerId, x: event.clientX, y: event.clientY }
}

function movePointer(event: PointerEvent) {
  const previous = pointers.get(event.pointerId)
  if (!previous) return
  const next = { x: event.clientX, y: event.clientY }
  pointers.set(event.pointerId, next)

  if (pointers.size === 1 && scale.value > 1) {
    offset.value = boundOffset({
      x: offset.value.x + next.x - previous.x,
      y: offset.value.y + next.y - previous.y
    }, scale.value)
  } else if (pointers.size === 2 && stage.value) {
    const other = [...pointers.entries()].find(([id]) => id !== event.pointerId)![1]
    const distance = Math.hypot(previous.x - other.x, previous.y - other.y)
    if (!distance) return
    const nextDistance = Math.hypot(next.x - other.x, next.y - other.y)
    const viewport = stage.value.getBoundingClientRect()
    changeZoom(scale.value * nextDistance / distance, {
      x: (previous.x + other.x) / 2 - viewport.left - viewport.width / 2,
      y: (previous.y + other.y) / 2 - viewport.top - viewport.height / 2
    }, { x: (next.x - previous.x) / 2, y: (next.y - previous.y) / 2 })
  }
}

function endSwipe(event: PointerEvent) {
  pointers.delete(event.pointerId)
  if (swipeStart?.pointerId !== event.pointerId) return
  const dx = event.clientX - swipeStart.x
  const dy = event.clientY - swipeStart.y
  swipeStart = undefined
  if (scale.value > 1) return
  if (props.gallery && Math.abs(dx) >= 50 && Math.abs(dx) > Math.abs(dy)) {
    selectPhoto(dx < 0 ? 1 : -1)
  } else if (dy >= 80 && dy > Math.abs(dx)) {
    if (props.gallery) void backToGrid()
    else open.value = false
  }
}

function cancelSwipe(event: PointerEvent) {
  pointers.delete(event.pointerId)
  if (swipeStart?.pointerId === event.pointerId) swipeStart = undefined
}
</script>

<template>
  <UModal
    v-model:open="open"
    :fullscreen="showViewer"
    :transition="false"
    :title="gallery ? alt : t('common.openPhoto', { name: alt })"
    :ui="modalUi"
  >
    <button
      v-bind="$attrs"
      type="button"
      class="photo-viewer-trigger"
      :class="{ 'photo-viewer-trigger--gallery': gallery }"
      :aria-label="gallery ? alt : t('common.openPhoto', { name: alt })"
    >
      <slot />
    </button>

    <template #content="{ close }">
      <section v-if="gallery" v-show="!showViewer" class="photo-gallery">
        <header class="flex shrink-0 items-center justify-between gap-2 px-3 pb-3 pt-3 sm:px-4 sm:pt-4">
          <div class="min-w-0">
            <h2 class="text-lg font-semibold leading-tight">{{ alt }}</h2>
            <p v-if="gallery.apartmentName || photoCount" class="mt-1 break-words text-sm text-[var(--color-muted)]">
              {{ gallery.apartmentName }}<span v-if="gallery.apartmentName && photoCount" aria-hidden="true"> · </span><span v-if="photoCount">{{ t('apartments.galleryCount', photoCount) }}</span>
            </p>
          </div>
          <UButton
            type="button"
            icon="i-lucide-x"
            color="neutral"
            variant="ghost"
            class="size-11 shrink-0 justify-center"
            :aria-label="t('common.close')"
            @click="close"
          />
        </header>
        <div class="min-h-0 overflow-y-auto overscroll-contain px-3 pb-3 sm:px-4 sm:pb-4">
          <p v-if="gallery.status === 'pending' || gallery.status === 'idle'" role="status" class="py-6 text-center text-[var(--color-muted)]">{{ t('common.photoLoading') }}</p>
          <div v-else-if="gallery.status === 'error'" class="space-y-2 py-6 text-center text-[var(--color-muted)]">
            <p role="status">{{ t('common.photoLoadError') }}</p>
            <UButton type="button" color="neutral" variant="soft" class="min-h-11" @click="emit('retry')">{{ t('common.retry') }}</UButton>
          </div>
          <p v-else-if="!photoCount" role="status" class="py-6 text-center text-[var(--color-muted)]">{{ gallery.emptyLabel }}</p>
          <div v-else ref="grid" class="grid grid-cols-2 gap-1 overflow-hidden rounded-xl md:grid-cols-3">
            <button
              v-for="(photo, index) in gallery.photos"
              :key="photo.src"
              type="button"
              class="photo-gallery__thumb"
              :aria-label="t('common.openPhoto', { name: photo.alt })"
              @click="openPhoto(index)"
            >
              <UIcon v-if="failedThumbnails.has(photo.src)" name="i-lucide-image-off" class="size-5" aria-hidden="true" />
              <img v-else :src="photo.thumbnailSrc" alt="" loading="lazy" decoding="async" class="absolute inset-0 size-full object-cover" @error="failedThumbnails.add(photo.src)">
            </button>
          </div>
        </div>
      </section>
      <div v-if="showViewer" ref="viewer" class="photo-viewer" :class="{ 'photo-viewer--gallery': gallery }" @keydown="handleKeys">
        <UButton
          v-if="gallery"
          data-photo-back
          type="button"
          icon="i-lucide-arrow-left"
          color="primary"
          variant="ghost"
          class="photo-viewer__back min-h-11"
          @click="backToGrid"
        >{{ t('apartments.backToGallery') }}</UButton>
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
          ref="stage"
          class="photo-viewer__stage"
          :class="{ 'photo-viewer__stage--zoomed': scale > 1 }"
          @pointerdown="startSwipe"
          @pointermove="movePointer"
          @pointerup="endSwipe"
          @pointercancel="cancelSwipe"
          @lostpointercapture="cancelSwipe"
        >
          <div v-if="failed" class="space-y-2 text-center text-[var(--color-muted)]">
            <p role="status">{{ t('common.photoLoadError') }}</p>
            <UButton v-if="gallery" type="button" color="neutral" variant="soft" class="min-h-11" @click="retryPhoto">{{ t('common.retry') }}</UButton>
          </div>
          <img
            v-else-if="activePhoto"
            :key="`${activePhoto.src}-${attempt}`"
            ref="image"
            :src="activePhoto.src"
            :alt="activePhoto.alt"
            class="photo-viewer__image"
            :class="{ 'opacity-0': gallery && !loaded }"
            :style="{ transform: imageTransform }"
            draggable="false"
            @load="loaded = true"
            @error="failed = true"
          >
          <p v-if="gallery && activePhoto && !loaded && !failed" role="status" class="col-start-1 row-start-1 text-center text-[var(--color-muted)]">{{ t('common.photoLoading') }}</p>
        </div>
        <div v-if="gallery && photoCount" class="photo-viewer__controls" dir="ltr">
          <template v-if="photoCount > 1">
            <UButton type="button" icon="i-lucide-chevron-left" color="neutral" variant="soft" class="size-11 justify-center" :aria-label="t('apartments.previousPhoto')" @click="selectPhoto(-1)" />
            <span class="px-1 text-center text-sm tabular-nums text-[var(--color-muted)]" aria-live="polite" dir="auto">{{ t('apartments.photoPosition', { current: (activeIndex ?? 0) + 1, total: photoCount }) }}</span>
            <UButton type="button" icon="i-lucide-chevron-right" color="neutral" variant="soft" class="size-11 justify-center" :aria-label="t('apartments.nextPhoto')" @click="selectPhoto(1)" />
          </template>
          <UButton type="button" icon="i-lucide-minus" color="neutral" variant="soft" class="size-11 justify-center" :disabled="!loaded || failed || scale <= 1" :aria-label="t('common.zoomOutPhoto')" @click="changeZoom(scale / 1.5)" />
          <UButton type="button" icon="i-lucide-plus" color="neutral" variant="soft" class="size-11 justify-center" :disabled="!loaded || failed || scale >= 4" :aria-label="t('common.zoomInPhoto')" @click="changeZoom(scale * 1.5)" />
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

  .photo-viewer-trigger--gallery:hover {
    background-color: var(--color-primary-soft);
  }
}

.photo-viewer-trigger:active {
  background-color: var(--color-primary-soft);
}

.photo-viewer-trigger--gallery:active {
  background-color: color-mix(in srgb, var(--color-primary) 18%, var(--color-surface));
}

.photo-viewer-trigger:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.photo-gallery {
  display: flex;
  min-height: 0;
  flex-direction: column;
}

.photo-gallery__thumb {
  position: relative;
  display: grid;
  min-height: 44px;
  aspect-ratio: 3 / 2;
  place-items: center;
  overflow: hidden;
  cursor: pointer;
  background: var(--color-surface-muted);
  color: var(--color-muted);
}

.photo-gallery__thumb:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}

.photo-gallery__thumb:focus-visible img {
  opacity: 0.8;
}

@media (hover: hover) {
  .photo-gallery__thumb:hover img {
    opacity: 0.9;
  }
}

.photo-gallery__thumb:active img {
  opacity: 0.75;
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
  inset-inline-end: max(12px, env(safe-area-inset-right));
  cursor: pointer;
}

.photo-viewer__back {
  position: absolute;
  top: max(8px, env(safe-area-inset-top));
  inset-inline-start: max(12px, env(safe-area-inset-left));
}

.photo-viewer__stage {
  display: grid;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  place-items: center;
  touch-action: none;
}

.photo-viewer--gallery {
  grid-template-rows: minmax(0, 1fr) auto;
  gap: 8px;
}

.photo-viewer--gallery .photo-viewer__stage {
  overflow: hidden;
}

.photo-viewer__stage--zoomed {
  cursor: grab;
}

.photo-viewer__stage--zoomed:active {
  cursor: grabbing;
}

.photo-viewer__controls {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}

.photo-viewer__image {
  grid-area: 1 / 1;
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
