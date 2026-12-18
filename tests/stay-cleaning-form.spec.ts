// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { computed, ref } from 'vue'
import { createI18n } from 'vue-i18n'
import { afterEach, expect, it, vi } from 'vitest'
import StayCleaningForm from '../src/pages/calendar/StayCleaningForm.vue'

vi.mock('#fsd/shared/auth', () => ({ useCurrentUser: () => ref({ roles: ['administrator'] }) }))
vi.mock('#fsd/shared/ui', () => ({ ResponsiveFormDialog: {} }))
vi.mock('#fsd/features/manage-cleaning', async () => ({
  ...await import('../src/features/manage-cleaning/save-cleaning'),
  CleaningFormSlideover: {
    name: 'CleaningFormSlideover',
    props: ['initialStayId', 'error', 'stays'],
    emits: ['update:open', 'submit'],
    template: '<div />'
  }
}))

afterEach(() => vi.unstubAllGlobals())

function setup() {
  const request = vi.fn()
  vi.stubGlobal('$fetch', request)
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('useAsyncData', () => ({
    status: ref('success'), data: ref({ stays: [], team: [] })
  }))
  const wrapper = mount(StayCleaningForm, {
    props: { stay: { id: 'booking' } as any, apartments: [] },
    global: { plugins: [createI18n({ legacy: false })] }
  })
  const form = wrapper.getComponent({ name: 'CleaningFormSlideover' })
  return { wrapper, form, request }
}

it('keeps the selected booking, retries failures and requests one refresh on success', async () => {
  const { wrapper, form, request } = setup()
  expect(form.props('initialStayId')).toBe('booking')
  expect(form.props('stays')).toEqual([{ id: 'booking' }])
  const draft = { stayId: 'booking', cleanerPoolEur: 10, laundryEur: 5, serviceEur: 2 }
  request.mockRejectedValueOnce({ data: { statusMessage: 'Conflict' } })
  form.vm.$emit('submit', draft)
  await flushPromises()
  expect(form.props('error')).toBe('Conflict')
  expect(wrapper.emitted('close')).toBeUndefined()
  form.vm.$emit('submit', draft)
  form.vm.$emit('submit', draft)
  await flushPromises()
  expect(request).toHaveBeenCalledTimes(2)
  expect(request).toHaveBeenLastCalledWith('/api/cleanings', {
    method: 'POST', body: { ...draft, ownerTotalEur: 17 }
  })
  expect(wrapper.emitted('close')).toHaveLength(1)
  expect(wrapper.emitted('saved')).toHaveLength(1)
})

it('closes without submitting or refreshing on cancel', () => {
  const { wrapper, form, request } = setup()
  form.vm.$emit('update:open', false)
  expect(wrapper.emitted('close')).toHaveLength(1)
  expect(wrapper.emitted('saved')).toBeUndefined()
  expect(request).not.toHaveBeenCalled()
})
