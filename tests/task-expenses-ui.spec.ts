// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { computed, nextTick, ref, watch } from 'vue'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import TaskExpenses from '../src/pages/work-detail/ui/TaskExpenses.vue'
import type { Task } from '../src/entities/task'
import ru from '../i18n/locales/ru.json'

vi.mock('#fsd/shared/lib', () => ({
  formatDate: String,
  useMoneyFormat: () => ({ formatMoney: String })
}))
vi.mock('#fsd/features/manage-expense', () => ({
  ExpenseForm: { name: 'ExpenseForm', props: { modelValue: Object, open: Boolean, taskExpense: Boolean }, emits: ['submit', 'update:modelValue'], template: '<div />' }
}))
vi.mock('#fsd/shared/ui', () => ({
  DeleteConfirmModal: { name: 'DeleteConfirmModal', props: ['open'], emits: ['confirm'], template: '<div />' }
}))
afterEach(() => vi.unstubAllGlobals())

function setup() {
  for (const [name, fn] of Object.entries({ computed, ref, watch })) vi.stubGlobal(name, fn)
  const wrapper = mount(TaskExpenses, {
    props: { editable: true, task: { title: 'Repair', apartmentId: 'apartment', ownerCostEur: 10 } as Task },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'ru', messages: { ru } })],
      stubs: {
        UButton: { template: '<button><slot /></button>' },
        UDropdownMenu: { name: 'Menu', props: ['items'], template: '<div />' }
      }
    }
  })
  return wrapper
}

it('keeps an existing cost once and supports adding and editing an expense', async () => {
  const wrapper = setup()
  await wrapper.get('button').trigger('click')
  const form = wrapper.getComponent({ name: 'ExpenseForm' })
  expect(form.props('taskExpense')).toBe(true)
  expect(form.props('modelValue').apartmentId).toBe('apartment')
  form.vm.$emit('update:modelValue', { ...form.props('modelValue'), description: 'Parts', amountEur: 5 })
  await nextTick()
  form.vm.$emit('submit')
  await nextTick()
  expect(wrapper.text()).toContain('15')
  const menus = wrapper.findAllComponents({ name: 'Menu' })
  expect(menus).toHaveLength(2)
  menus[1]!.props('items')[0].onSelect()
  await nextTick()
  form.vm.$emit('update:modelValue', { ...form.props('modelValue'), amountEur: 3 })
  await nextTick()
  form.vm.$emit('submit')
  await nextTick()
  expect(wrapper.text()).toContain('13')
  expect(wrapper.findAllComponents({ name: 'Menu' })).toHaveLength(2)
})

it('only removes a legacy cost after confirmation', async () => {
  const wrapper = setup()
  wrapper.getComponent({ name: 'Menu' }).props('items')[1].onSelect()
  await nextTick()
  const dialog = wrapper.getComponent({ name: 'DeleteConfirmModal' })
  expect(dialog.props('open')).toBe(true)
  expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  dialog.vm.$emit('confirm')
  expect(wrapper.emitted('update:modelValue')).toEqual([[[]]])
})
