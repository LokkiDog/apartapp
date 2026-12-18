// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { computed, ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import PayoutEditor from '../src/pages/payouts/PayoutEditor.vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('#fsd/shared/lib', () => ({ formatEuroInput: String, useMoneyFormat: () => ({ formatMoney: String }) }))
vi.mock('#fsd/shared/ui', () => ({
  ResponsiveFormDialog: { props: ['open'], template: '<div v-if="open"><slot name="body" /><slot name="footer" /></div>' },
  DateInput: { render: () => null },
  DeleteConfirmModal: { render: () => null }
}))
afterEach(() => { vi.unstubAllGlobals() })

it('requires a recipient and posts the direct payment as a debit for the selected worker', async () => {
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  const request = vi.fn().mockResolvedValue({})
  vi.stubGlobal('$fetch', request)
  const rows = ['A', 'B'].map(name => ({
    name, userId: crypto.randomUUID(), opening: 0, paid: 0, accrued: 100, balance: 100, allTime: 100, lines: []
  }))
  const wrapper = mount(PayoutEditor, {
    props: { rows, from: '2000-01-01', to: '2099-12-31' },
    global: { stubs: {
      UFormField: { template: '<div><slot /></div>' },
      USelectMenu: { name: 'WorkerSelect', template: '<div />' },
      UInput: { template: '<input @input="$emit(\'update:modelValue\', $event.target.value)" />' },
      UTextarea: true, UAlert: true, UButton: { template: '<button><slot /></button>' }
    } }
  })
  wrapper.vm.edit()
  await wrapper.vm.$nextTick()
  await wrapper.get('input').setValue('25,50')
  await wrapper.get('form').trigger('submit')
  expect(request).not.toHaveBeenCalled()
  wrapper.getComponent({ name: 'WorkerSelect' }).vm.$emit('update:modelValue', rows[1]!.userId)
  await wrapper.vm.$nextTick()
  expect(wrapper.get('[aria-live]').text()).toContain('74.5')
  await wrapper.get('form').trigger('submit')
  await flushPromises()
  expect(request).toHaveBeenCalledWith('/api/payouts', {
    method: 'POST', body: expect.objectContaining({ userId: rows[1]!.userId, amountEur: -25.5, description: 'payouts.paid' })
  })
  expect(wrapper.emitted('saved')).toHaveLength(1)
  wrapper.unmount()
})
