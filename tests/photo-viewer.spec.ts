// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import { defineComponent } from 'vue'
import { createI18n } from 'vue-i18n'
import ru from '../i18n/locales/ru.json'
import PhotoViewer from '../src/shared/ui/PhotoViewer.vue'

const Modal = defineComponent({
  inheritAttrs: false,
  props: ['open'],
  emits: ['update:open'],
  template: `
    <div>
      <div @click="$emit('update:open', true)"><slot /></div>
      <div v-if="open" role="dialog">
        <slot name="content" :close="() => $emit('update:open', false)" />
      </div>
    </div>
  `
})

function viewer() {
  return mount(PhotoViewer, {
    props: { src: '/photos/original.jpg', alt: 'window.jpg' },
    slots: { default: '<img src="/photos/thumbnail.webp" alt="">' },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'ru', messages: { ru } })],
      stubs: { UModal: Modal, UButton: { template: '<button><slot /></button>' } }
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
