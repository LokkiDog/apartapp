// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import type { Window as HappyWindow } from 'happy-dom'
import { afterEach, expect, it } from 'vitest'
import { defineComponent, h } from 'vue'
import ResponsiveFormDialog from '../src/shared/ui/ResponsiveFormDialog.vue'

function dialog(presentation: string) {
  return defineComponent({
    props: { open: Boolean },
    setup(props, { slots }) {
      return () => props.open
        ? h('section', { 'data-presentation': presentation }, slots.body?.())
        : null
    }
  })
}

const UModal = dialog('center')
const USlideover = dialog('side')

const { happyDOM } = window as unknown as HappyWindow
const originalWidth = window.innerWidth
afterEach(() => happyDOM.setViewport({ width: originalWidth }))

function mountDialog(open: boolean) {
  return mount(ResponsiveFormDialog, {
    props: { open, title: 'Edit booking' },
    slots: { body: '<input aria-label="Note">' },
    global: { components: { UModal, USlideover } }
  })
}

it.each([
  [639, 'side'],
  [640, 'center'],
  [1024, 'center']
])('presents an initially open dialog at %i px in the correct position', async (width, presentation) => {
  happyDOM.setViewport({ width })
  const view = mountDialog(true)
  await view.vm.$nextTick()
  expect(view.get('section').attributes('data-presentation')).toBe(presentation)
  view.unmount()
})

it('keeps the presentation and input while open, then uses the current width when reopened', async () => {
  happyDOM.setViewport({ width: 639 })
  const view = mountDialog(false)
  await view.setProps({ open: true })
  await view.get('input').setValue('Keep this draft')

  happyDOM.setViewport({ width: 640 })
  await view.vm.$nextTick()
  expect(view.get('section').attributes('data-presentation')).toBe('side')
  expect(view.get('input').element.value).toBe('Keep this draft')

  await view.setProps({ open: false })
  await view.setProps({ open: true })
  expect(view.get('section').attributes('data-presentation')).toBe('center')
  view.unmount()
})
