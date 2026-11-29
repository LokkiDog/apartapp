// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest'
import { defineComponent, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import Picker from '../src/pages/settings/ui/ExpenseApartmentSelect.vue'
import type { ExpenseApartment } from '../shared/contracts/expense'
import ru from '../i18n/locales/ru.json'

// Nuxt controls retain their public v-model and label contracts; the selector owns grouping and scope.
const Checkbox = defineComponent({
  props: ['modelValue', 'label', 'disabled'], emits: ['update:modelValue'],
  template: `<label><input type="checkbox" :disabled="disabled" :checked="modelValue === true" :aria-checked="modelValue === 'indeterminate' ? 'mixed' : String(!!modelValue)" @change="$emit('update:modelValue', $event.target.checked)"><slot name="label">{{ label }}</slot></label>`
})
const Button = defineComponent({ props: ['disabled'], template: '<button :disabled="disabled"><slot /></button>' })
const Popover = defineComponent({
  props: ['open', 'disabled'], emits: ['update:open'],
  template: `<div><div @click="!disabled && $emit('update:open', !open)"><slot /></div><div v-if="open"><slot name="content" /></div></div>`
})
const apartments: ExpenseApartment[] = [
  { id: 'p101', name: '101', hotel: { id: 'pirin', name: 'Пирин' } },
  { id: 'p102', name: '102', hotel: { id: 'pirin', name: 'Пирин' } },
  { id: 'r201', name: '201', hotel: { id: 'rila', name: 'Рила' } }
]
let wrapper: ReturnType<typeof mount> | undefined
afterEach(() => { wrapper?.unmount(); wrapper = undefined })
function picker(initial: string[] | null = []) {
  const scope = ref(initial)
  const disabled = ref(false)
  const available = ref(apartments)
  const Root = defineComponent({ components: { Picker }, setup: () => ({ scope, disabled, available }), template: '<Picker v-model="scope" :apartments="available" :disabled="disabled" />' })
  wrapper = mount(Root, { global: { plugins: [createI18n({ legacy: false, locale: 'ru', messages: { ru } })], stubs: { UCheckbox: Checkbox, UButton: Button, UPopover: Popover, UIcon: true } } })
  return { view: wrapper, scope, disabled, available }
}
function row(view: ReturnType<typeof mount>, text: string) {
  const label = view.findAll('label').find(label => label.text().startsWith(text))
  if (!label) throw new Error(`Missing selection row: ${text}`)
  return label.get('input')
}
it('selects a whole hotel, shows partial selection and lets all-apartments selection be narrowed', async () => {
  const { view, scope } = picker()
  await view.get('button').trigger('click')
  await row(view, 'Пирин').setValue(true)
  expect(scope.value).toEqual(['p101', 'p102'])
  expect(row(view, 'Все апартаменты').attributes('aria-checked')).toBe('mixed')
  await row(view, '101').setValue(false)
  expect(scope.value).toEqual(['p102'])
  expect(row(view, 'Пирин').attributes('aria-checked')).toBe('mixed')
  await row(view, 'Все апартаменты').setValue(true)
  expect(scope.value).toBe(null)
  await row(view, 'Рила').setValue(false)
  expect(scope.value).toEqual(['p101', 'p102'])
  await row(view, 'Все апартаменты').setValue(true)
  await row(view, 'Все апартаменты').setValue(false)
  expect(scope.value).toEqual([])
})
it('collapses hotels independently of selection, closes on Done and prevents selection while disabled', async () => {
  const { view, scope, disabled } = picker(['p101'])
  await view.get('button').trigger('click')
  const collapse = view.get('button[aria-controls]')
  await collapse.trigger('click')
  expect(collapse.attributes('aria-expanded')).toBe('false')
  expect(scope.value).toEqual(['p101'])
  await collapse.trigger('click')
  expect(collapse.attributes('aria-expanded')).toBe('true')
  await view.findAll('button').find(button => button.text() === 'Готово')!.trigger('click')
  expect(view.find('input[type="checkbox"]').exists()).toBe(false)
  disabled.value = true
  await view.vm.$nextTick()
  expect(view.get('button').attributes('disabled')).toBeDefined()
  expect(scope.value).toEqual(['p101'])
})
it('keeps All dynamic as apartments load or are added and groups hotels by ID even when their names match', async () => {
  const { view, scope, available } = picker(null)
  available.value = [...apartments, { id: 'other', name: '103', hotel: { id: 'other-pirin', name: 'Пирин' } }]
  await view.vm.$nextTick()
  await view.get('button').trigger('click')
  expect(view.findAll('input[type="checkbox"]').every(input => input.attributes('aria-checked') === 'true')).toBe(true)
  const hotels = view.findAll('section')
  expect(hotels).toHaveLength(3)
  await hotels[1]!.get('input').setValue(false)
  expect(scope.value).toEqual(['p101', 'p102', 'r201'])
})
