// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, ref } from 'vue'
import type { ChecklistTemplateEntry } from '../shared/contracts/crm'
import ChecklistEditor from '../src/entities/checklist/ui/ChecklistEditor.vue'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string, values?: { name?: string }) => values?.name ? `${key}: ${values.name}` : key })
}))

const menu = defineComponent({
  props: ['items'],
  template: `<div><slot /><button v-for="item in items.flat()" :key="item.label" :disabled="item.disabled"
    @keydown.enter.prevent="item.onSelect()" @click="item.onSelect()">{{ item.label }}</button></div>`
})
const input = defineComponent({
  props: ['modelValue'],
  emits: ['update:modelValue'],
  template: '<input :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)">'
})

let wrapper: ReturnType<typeof mount> | undefined
afterEach(() => wrapper?.unmount())

function openEditor(initial: ChecklistTemplateEntry[]) {
  const value = ref(initial)
  const Host = defineComponent({
    components: { ChecklistEditor },
    setup: () => ({ value }),
    template: '<div style="overflow-y: auto"><ChecklistEditor v-model="value" /></div>'
  })
  const view = mount(Host, {
    attachTo: document.body,
    global: {
      stubs: {
        UDropdownMenu: menu,
        UInput: input,
        UFormField: { template: '<div><slot /></div>' },
        UButton: { template: '<button><slot /></button>' },
        UIcon: true,
        Teleport: true
      }
    }
  })
  wrapper = view
  layout(view.element, 0, 0, 360, 700)
  return { view, value }
}

function layout(element: Element, left: number, top: number, width: number, height: number) {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(left, top, width, height))
}

function pointer(element: Element, type: string, pointerType: 'mouse' | 'touch', x: number, y: number) {
  element.dispatchEvent(new PointerEvent(type, {
    pointerType, clientX: x, clientY: y, pointerId: 1, isPrimary: true, button: 0, bubbles: true, cancelable: true
  }))
}

function captureStub(handle: Element) {
  Object.assign(handle, {
    setPointerCapture: () => {},
    hasPointerCapture: () => true,
    releasePointerCapture: () => {}
  })
}

it.each(['mouse', 'touch'] as const)('reorders a group as a unit after a %s drop and retains its expanded state', async pointerType => {
  const { view, value } = openEditor([{ name: 'Кухня', items: ['Вымыть пол', 'Протереть стол'] }, 'Сменить бельё'])
  const list = view.get('[data-checklist-list]').element
  const [group, single] = Array.from(list.children)
  const handle = group!.querySelector('button')!
  captureStub(handle)
  layout(list, 0, 0, 340, 180)
  layout(group!, 0, 0, 340, 130)
  layout(single!, 0, 135, 340, 45)

  pointer(handle, 'pointerdown', pointerType, 20, 22)
  pointer(handle, 'pointermove', pointerType, 20, 174)
  await flushPromises()
  expect(view.find('.checklist-drop-after').exists()).toBe(true)
  expect(value.value[0]).toEqual({ name: 'Кухня', items: ['Вымыть пол', 'Протереть стол'] })

  pointer(handle, 'pointerup', pointerType, 20, 174)
  await flushPromises()
  expect(value.value).toEqual(['Сменить бельё', { name: 'Кухня', items: ['Вымыть пол', 'Протереть стол'] }])
  expect(list.lastElementChild).toBe(group)
  expect(group!.querySelector('[aria-expanded]')?.getAttribute('aria-expanded')).toBe('true')
  const saved: ChecklistTemplateEntry[] = JSON.parse(JSON.stringify(value.value))
  view.unmount()
  const reopened = openEditor(saved).view
  expect(reopened.findAll('[data-checklist-list]')[0]!.element.firstElementChild?.textContent).toContain('Сменить бельё')
})

it('scrolls the editor near its lower edge during a touch drag', async () => {
  const { view, value } = openEditor(['Первый', 'Второй', 'Третий'])
  const list = view.get('[data-checklist-list]').element
  const handle = list.firstElementChild!.querySelector('button')!
  captureStub(handle)
  layout(view.element, 0, 0, 340, 120)
  layout(list, 0, 0, 340, 165)
  Array.from(list.children).forEach((row, index) => layout(row, 0, index * 55, 340, 50))

  pointer(handle, 'pointerdown', 'touch', 20, 22)
  pointer(handle, 'pointermove', 'touch', 20, 110)
  await new Promise(resolve => requestAnimationFrame(resolve))
  expect(view.element.scrollTop).toBeGreaterThan(0)
  pointer(handle, 'pointercancel', 'touch', 20, 110)
  expect(value.value).toEqual(['Первый', 'Второй', 'Третий'])
})

it('keeps items in their own group and preserves order when the gesture is canceled', async () => {
  const { view, value } = openEditor([{ name: 'Кухня', items: ['Стол', 'Пол'] }, 'Сменить бельё'])
  const list = view.findAll('[data-checklist-list]')[1]!.element
  const [first, second] = Array.from(list.children)
  const handle = first!.querySelector('button')!
  captureStub(handle)
  layout(list, 20, 50, 320, 90)
  layout(first!, 20, 50, 320, 45)
  layout(second!, 20, 95, 320, 45)

  pointer(handle, 'pointerdown', 'touch', 36, 68)
  pointer(handle, 'pointermove', 'touch', 36, 132)
  pointer(handle, 'pointercancel', 'touch', 36, 132)
  pointer(handle, 'pointerdown', 'touch', 36, 68)
  pointer(handle, 'pointermove', 'touch', 36, 180)
  pointer(handle, 'pointerup', 'touch', 36, 180)
  await flushPromises()
  expect(value.value).toEqual([{ name: 'Кухня', items: ['Стол', 'Пол'] }, 'Сменить бельё'])

  pointer(handle, 'pointerdown', 'touch', 36, 68)
  pointer(handle, 'pointermove', 'touch', 36, 132)
  pointer(handle, 'pointerup', 'touch', 36, 132)
  await flushPromises()
  expect(value.value).toEqual([{ name: 'Кухня', items: ['Пол', 'Стол'] }, 'Сменить бельё'])
})

it('keeps native text editing separate from drag and moves a row through its keyboard menu action', async () => {
  const { view, value } = openEditor(['Первый', 'Второй'])
  const row = view.get('[data-checklist-row]')
  await row.findAll('button').find(button => button.text() === 'Первый')!.trigger('click')
  await row.get('input').setValue('Новый пункт')
  await row.get('input').trigger('keydown.enter')
  expect(value.value).toEqual(['Новый пункт', 'Второй'])

  await row.findAll('button').find(button => button.text() === 'apartmentTypes.moveDown')!.trigger('keydown.enter')
  expect(value.value).toEqual(['Второй', 'Новый пункт'])
})

it('opens a collapsed group and shows the invalid item input when validation fails', async () => {
  const { view } = openEditor([{ name: 'Кухня', items: ['Стол'] }, { name: 'Ванная', items: [''] }])
  const groupToggle = view.get('[aria-label="apartmentTypes.expandGroup: Ванная"]')
  const group = view.get(`#${groupToggle.attributes('aria-controls')}`)
  expect(group.isVisible()).toBe(false)

  view.getComponent(ChecklistEditor).vm.revealErrors({
    errors: [{ name: 'defaultChecklist.1.items.0', message: 'Required' }]
  } as Parameters<InstanceType<typeof ChecklistEditor>['revealErrors']>[0])
  await flushPromises()

  expect(group.isVisible()).toBe(true)
  expect(document.activeElement).toBe(group.get('input').element)
})
