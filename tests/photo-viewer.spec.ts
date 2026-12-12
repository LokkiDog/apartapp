// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import { defineComponent } from 'vue'
import { createI18n } from 'vue-i18n'
import ru from '../i18n/locales/ru.json'
import PhotoViewer from '../src/shared/ui/PhotoViewer.vue'

const Modal = defineComponent({
  inheritAttrs: false,
  props: ['open', 'fullscreen'],
  emits: ['update:open'],
  template: `
    <div>
      <div @click="$emit('update:open', true)"><slot /></div>
      <div v-if="open" role="dialog" :data-fullscreen="fullscreen">
        <slot name="content" :close="() => $emit('update:open', false)" />
      </div>
    </div>
  `
})

function viewer(gallery?: InstanceType<typeof PhotoViewer>['$props']['gallery']) {
  return mount(PhotoViewer, {
    props: { src: '/photos/original.jpg', alt: 'window.jpg', gallery },
    slots: { default: '<img src="/photos/thumbnail.webp" alt="">' },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'ru', messages: { ru } })],
      stubs: { UModal: Modal, UButton: { template: '<button><slot /></button>' }, UIcon: true }
    }
  })
}

it('loads the original on demand and lets users close and reopen after a load error', async () => {
  const view = viewer()
  const thumbnail = view.get('button')
  expect(view.findAll('img').map(img => img.attributes('src'))).toEqual(['/photos/thumbnail.webp'])

  await thumbnail.trigger('click')
  const original = view.get('[role=dialog] img')
  expect(original.attributes('src')).toBe('/photos/original.jpg')
  await original.trigger('error')
  expect(view.get('[role=status]').text()).toBe(ru.common.photoLoadError)
  await view.get('[role=dialog] button').trigger('click')
  expect(view.find('[role=dialog]').exists()).toBe(false)

  await thumbnail.trigger('click')
  expect(view.get('[role=dialog] img').attributes('alt')).toBe('window.jpg')
  view.unmount()
})

const galleryPhotos = [
  { src: '/photos/living-room.jpg', thumbnailSrc: '/photos/living-room.webp', alt: 'Living room' },
  { src: '/photos/bedroom.jpg', thumbnailSrc: '/photos/bedroom.webp', alt: 'Bedroom' }
]

it('shows thumbnails first, starts from the selected original and can return to the grid', async () => {
  const view = viewer({ photos: galleryPhotos, apartmentName: 'A101', status: 'success', emptyLabel: 'Empty' })
  await view.get('button').trigger('click')
  const dialog = view.get('[role=dialog]')
  expect(dialog.attributes('data-fullscreen')).toBe('false')
  expect(dialog.findAll('img').map(img => img.attributes('src'))).toEqual(galleryPhotos.map(photo => photo.thumbnailSrc))

  await dialog.findAll('.photo-gallery__thumb img')[1]!.trigger('error')
  expect(dialog.findAll('.photo-gallery__thumb')).toHaveLength(2)
  await dialog.findAll('.photo-gallery__thumb')[1]!.trigger('click')
  expect(dialog.attributes('data-fullscreen')).toBe('true')
  expect(view.get('.photo-viewer__image').attributes('src')).toBe(galleryPhotos[1]!.src)
  expect(view.get('[aria-live=polite]').text()).toBe('2 из 2')
  await view.get('[data-photo-back]').trigger('click')
  expect(dialog.attributes('data-fullscreen')).toBe('false')
  expect(view.find('.photo-viewer__image').exists()).toBe(false)

  await dialog.get('.photo-gallery__thumb').trigger('click')
  expect(view.get('.photo-viewer__image').attributes('src')).toBe(galleryPhotos[0]!.src)
  await view.get('.photo-viewer').trigger('keydown', { key: 'Escape' })
  expect(dialog.attributes('data-fullscreen')).toBe('false')
  expect(dialog.findAll('.photo-gallery__thumb')).toHaveLength(2)
  view.unmount()
})

it('opens the gallery on demand, zooms and resets zoom when navigating', async () => {
  const view = viewer({ photos: galleryPhotos, status: 'success', emptyLabel: 'Empty' })
  expect(view.find('[role=dialog]').exists()).toBe(false)
  await view.get('button').trigger('click')
  await view.get('.photo-gallery__thumb').trigger('click')
  await view.get('.photo-viewer__image').trigger('load')
  await view.get(`button[aria-label="${ru.common.zoomInPhoto}"]`).trigger('click')
  expect(view.get('.photo-viewer__image').attributes('style')).toContain('scale(1.5)')

  await view.get('.photo-viewer').trigger('keydown', { key: 'ArrowRight' })
  expect(view.get('.photo-viewer__image').attributes('src')).toBe(galleryPhotos[1]!.src)
  expect(view.get('.photo-viewer__image').attributes('style') ?? '').not.toContain('scale(')
  expect(view.get('[aria-live=polite]').text()).toBe('2 из 2')

  const stage = view.get('.photo-viewer__stage')
  const touch = { pointerId: 1, pointerType: 'touch', isPrimary: true }
  await stage.trigger('pointerdown', { ...touch, clientX: 50, clientY: 100 })
  await stage.trigger('pointerup', { ...touch, clientX: 150, clientY: 100 })
  expect(view.get('.photo-viewer__image').attributes('src')).toBe(galleryPhotos[0]!.src)

  await view.get('.photo-viewer__image').trigger('load')
  await stage.trigger('pointerdown', { ...touch, clientX: 50, clientY: 100 })
  await stage.trigger('pointerdown', { ...touch, pointerId: 2, isPrimary: false, clientX: 100, clientY: 100 })
  await stage.trigger('pointermove', { ...touch, pointerId: 2, isPrimary: false, clientX: 150, clientY: 100 })
  expect(view.get('.photo-viewer__image').attributes('style')).toContain('scale(2)')
  await stage.trigger('pointerup', { ...touch, pointerId: 2, isPrimary: false, clientX: 150, clientY: 100 })
  await stage.trigger('pointerup', { ...touch, clientX: 50, clientY: 200 })
  expect(view.find('[role=dialog]').exists()).toBe(true)
  view.unmount()
})

it('handles gallery loading, no photos, retry and a failed single photo', async () => {
  const emptyLabel = 'No photos for this apartment'
  const view = viewer({ photos: [], status: 'pending', emptyLabel })
  await view.get('button').trigger('click')
  expect(view.get('[role=status]').text()).toBe(ru.common.photoLoading)
  await view.setProps({ gallery: { photos: [], status: 'error', emptyLabel } })
  await view.get('button:not([aria-label])').trigger('click')
  expect(view.emitted('retry')).toHaveLength(1)
  await view.setProps({ gallery: { photos: [], status: 'success', emptyLabel } })
  expect(view.get('[role=status]').text()).toBe(emptyLabel)
  await view.setProps({ gallery: { photos: galleryPhotos.slice(0, 1), status: 'success', emptyLabel } })
  await view.get('.photo-gallery__thumb').trigger('click')
  expect(view.find('[aria-live=polite]').exists()).toBe(false)
  await view.get('.photo-viewer__image').trigger('error')
  await view.get('.photo-viewer__stage button').trigger('click')
  expect(view.emitted('retry')).toHaveLength(1)
  expect(view.get('.photo-viewer__image').attributes('src')).toBe(galleryPhotos[0]!.src)
  view.unmount()
})

it.each([
  { gesture: 'down at the threshold', dx: -10, dy: 80, closes: true },
  { gesture: 'short', dx: 0, dy: 79, closes: false },
  { gesture: 'mostly horizontal', dx: -100, dy: 90, closes: false },
  { gesture: 'up', dx: 0, dy: -100, closes: false },
  { gesture: 'cancelled', dx: 0, dy: 100, cancel: true, closes: false },
  { gesture: 'from a mouse', dx: 0, dy: 100, pointerType: 'mouse', closes: false }
])('handles a $gesture gesture', async ({ dx, dy, cancel, pointerType = 'touch', closes }) => {
  const view = viewer()
  await view.get('button').trigger('click')
  const image = view.get('[role=dialog] img')
  const pointer = { pointerId: 1, pointerType, isPrimary: true }

  await image.trigger('pointerdown', { ...pointer, clientX: 150, clientY: 150 })
  if (cancel) await image.trigger('pointercancel', pointer)
  await image.trigger('pointerup', { ...pointer, clientX: 150 + dx, clientY: 150 + dy })

  expect(view.find('[role=dialog]').exists()).toBe(!closes)
  view.unmount()
})
