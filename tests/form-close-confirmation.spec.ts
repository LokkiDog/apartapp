// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import type { ModalProps } from '@nuxt/ui'
import type { Window as HappyWindow } from 'happy-dom'
import {
  DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogPortal, DialogRoot, DialogTitle,
  PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger
} from 'reka-ui'
import { defineComponent, h, nextTick, type PropType } from 'vue'
import { createI18n, useI18n } from 'vue-i18n'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import ru from '../i18n/locales/ru.json'
import FormModal from '../src/shared/ui/FormModal.vue'
import ResponsiveFormDialog from '../src/shared/ui/ResponsiveFormDialog.vue'

function rekaDialog(presentation: string) {
  return defineComponent({
    props: {
      open: Boolean,
      title: String,
      content: Object as PropType<ModalProps['content']>
    },
    emits: ['update:open'],
    setup(props, { slots, emit }) {
      return () => h(DialogRoot, { open: props.open, 'onUpdate:open': open => emit('update:open', open) }, {
        default: () => h(DialogPortal, {}, {
          default: () => [
            h(DialogOverlay, { 'data-backdrop-for': props.title }),
            h(DialogContent, { ...props.content, 'data-presentation': presentation }, {
              default: () => [
                h(DialogTitle, () => props.title),
                h(DialogDescription),
                h(DialogClose, { 'aria-label': 'Dismiss' }, () => '×'),
                slots.body?.({ close: () => emit('update:open', false) }),
                slots.footer?.({ close: () => emit('update:open', false) })
              ]
            })
          ]
        })
      })
    }
  })
}

const UModal = rekaDialog('center')
const USlideover = rekaDialog('side')
const UButton = defineComponent({ template: '<button type="button"><slot /></button>' })
const { happyDOM } = window as unknown as HappyWindow
const originalWidth = window.innerWidth

enableAutoUnmount(afterEach)
beforeEach(() => vi.stubGlobal('useI18n', useI18n))
afterEach(() => {
  happyDOM.setViewport({ width: originalWidth })
  vi.unstubAllGlobals()
})

function render(template: string) {
  return mount(defineComponent({
    components: { FormModal, ResponsiveFormDialog, PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger },
    data: () => ({ open: true, childOpen: false, blocked: false, dirtyPrompt: false }),
    template
  }), {
    attachTo: document.body,
    global: {
      components: { UModal, USlideover, UButton },
      stubs: { UAlert: true },
      plugins: [createI18n({ legacy: false, locale: 'ru', messages: { ru } })]
    }
  })
}

const confirmationTitle = 'Закрыть форму?'
const backdrop = (title: string) => document.querySelector<HTMLElement>(`[data-backdrop-for="${title}"]`)
const dialogs = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')]
const form = (title: string) => dialogs().find(dialog => dialog.querySelector('h2')?.textContent === title)

async function press(element: HTMLElement | null | undefined, pointerType = 'mouse', repeat = 1) {
  expect(element).toBeTruthy()
  for (let count = 0; count < repeat; count++) {
    element!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType }))
    if (pointerType === 'touch') element!.click()
  }
  await nextTick()
}

function clickButton(dialog: HTMLElement | undefined, text: string) {
  const button = [...(dialog?.querySelectorAll('button') ?? [])].find(item => item.textContent === text)
  expect(button).toBeTruthy()
  button!.click()
}

async function layersReady() {
  await nextTick()
  await new Promise(resolve => setTimeout(resolve, 0))
}

it.each([[639, 'side', 'Черновик', 'touch'], [1024, 'center', '', 'mouse']])(
  'confirms an outside click at %i px and keeps the draft when staying',
  async (width, presentation, draft, pointerType) => {
    happyDOM.setViewport({ width })
    render('<ResponsiveFormDialog v-model:open="open" title="Booking" confirm-outside-close><template #body><input aria-label="Note"></template></ResponsiveFormDialog>')
    await layersReady()
    const input = form('Booking')!.querySelector('input')!
    input.value = draft
    input.focus()
    expect(form('Booking')?.dataset.presentation).toBe(presentation)

    await press(backdrop('Booking'), pointerType, 2)
    await vi.waitFor(() => expect(form(confirmationTitle)).toBeTruthy())
    expect(dialogs()).toHaveLength(2)
    clickButton(form(confirmationTitle), 'Остаться')
    await vi.waitFor(() => expect(form(confirmationTitle)).toBeUndefined())
    expect(form('Booking')!.querySelector('input')).toBe(input)
    expect(input.value).toBe(draft)
    await vi.waitFor(() => expect(document.activeElement).toBe(input))

    await press(backdrop('Booking'), pointerType)
    await vi.waitFor(() => expect(form(confirmationTitle)).toBeTruthy())
    clickButton(form(confirmationTitle), 'Закрыть')
    await vi.waitFor(() => expect(dialogs()).toHaveLength(0))
  }
)

it('leaves the parent open when clicking inside a portalled popover or editing a nested form', async () => {
  render(`
    <ResponsiveFormDialog v-model:open="open" title="Booking" confirm-outside-close>
      <template #body>
        <PopoverRoot><PopoverTrigger>Calendar</PopoverTrigger><PopoverPortal>
          <PopoverContent><button id="calendar-day">Day</button></PopoverContent>
        </PopoverPortal></PopoverRoot>
        <button @click="childOpen = true">Edit guest</button>
        <FormModal v-model:open="childOpen" title="Guest">
          <template #body><input aria-label="Guest name"></template>
          <template #footer><button @click="childOpen = false">Save guest</button></template>
        </FormModal>
      </template>
    </ResponsiveFormDialog>
  `)
  await layersReady()
  clickButton(form('Booking'), 'Calendar')
  await layersReady()
  await press(document.querySelector<HTMLElement>('#calendar-day'))
  expect(form(confirmationTitle)).toBeUndefined()
  expect(form('Booking')).toBeTruthy()

  clickButton(form('Booking'), 'Edit guest')
  await layersReady()
  await press(form('Guest')?.querySelector('input'))
  expect(form(confirmationTitle)).toBeUndefined()

  await press(backdrop('Guest'))
  await vi.waitFor(() => expect(form(confirmationTitle)).toBeTruthy())
  expect(dialogs().filter(dialog => dialog.querySelector('h2')?.textContent === confirmationTitle)).toHaveLength(1)
  clickButton(form(confirmationTitle), 'Закрыть')
  await vi.waitFor(() => expect(form('Guest')).toBeUndefined())
  expect(form('Booking')).toBeTruthy()

  clickButton(form('Booking'), 'Edit guest')
  await layersReady()
  clickButton(form('Guest'), 'Save guest')
  await vi.waitFor(() => expect(form('Guest')).toBeUndefined())
  expect(form('Booking')).toBeTruthy()
  expect(form(confirmationTitle)).toBeUndefined()
})

it('ignores outside clicks during save and uses the close callback before the legacy discard prompt', async () => {
  const view = render(`
    <ResponsiveFormDialog :open="open" title="Apartment type" confirm-outside-close
      :outside-close-blocked="blocked" :on-confirm-outside-close="() => open = false"
      @update:open="value => { if (!value) dirtyPrompt = true }"
    >
      <template #body><input value="Edited"></template>
    </ResponsiveFormDialog>
    <p v-if="dirtyPrompt">Legacy discard prompt</p>
  `)
  await layersReady()
  await view.setData({ blocked: true })
  await press(backdrop('Apartment type'))
  expect(form(confirmationTitle)).toBeUndefined()
  expect(form('Apartment type')).toBeTruthy()

  await view.setData({ blocked: false })
  await press(backdrop('Apartment type'))
  await vi.waitFor(() => expect(form(confirmationTitle)).toBeTruthy())
  clickButton(form(confirmationTitle), 'Закрыть')
  await vi.waitFor(() => expect(dialogs()).toHaveLength(0))
  expect(view.text()).not.toContain('Legacy discard prompt')
})

it('keeps explicit closing actions and programmatic closing free of the outside-click prompt', async () => {
  const view = render(`
    <ResponsiveFormDialog v-model:open="open" title="Booking" confirm-outside-close>
      <template #body><input aria-label="Note"></template>
      <template #footer><button @click="open = false">Cancel</button></template>
    </ResponsiveFormDialog>
  `)
  await layersReady()
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await vi.waitFor(() => expect(dialogs()).toHaveLength(0))

  await view.setData({ open: true })
  form('Booking')?.querySelector<HTMLButtonElement>('[aria-label="Dismiss"]')?.click()
  await vi.waitFor(() => expect(dialogs()).toHaveLength(0))

  await view.setData({ open: true })
  clickButton(form('Booking'), 'Cancel')
  await vi.waitFor(() => expect(dialogs()).toHaveLength(0))
})
