// @vitest-environment happy-dom

import { flushPromises, mount } from '@vue/test-utils'
import { computed, reactive, ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'
import ApartmentForm from '../src/features/manage-apartment/ui/ApartmentForm.vue'
import ru from '../i18n/locales/ru.json'

vi.mock('#fsd/shared/auth', () => ({ useCurrentUser: () => currentUser }))
const currentUser = ref({ automaticLinenCollectionEnabled: true })
const linenLabel = ru.apartments.automaticLinenCollection

function renderForm(mode: 'create' | 'edit', enabled: boolean) {
  currentUser.value = { automaticLinenCollectionEnabled: enabled }
  const request = vi.fn().mockResolvedValue({ id: 'apartment' })
  for (const [name, value] of Object.entries({ computed, reactive, ref, $fetch: request, navigateTo: vi.fn() })) {
    vi.stubGlobal(name, value)
  }
  const wrapper = mount(ApartmentForm, {
    props: {
      mode,
      apartmentId: 'apartment',
      initialValue: { name: 'A1', hotelId: 'hotel', apartmentTypeId: 'studio', automaticLinenCollection: true },
      hotels: [{ id: 'hotel', name: 'Hotel', status: 'active' }],
      apartmentTypes: [{ id: 'studio', name: 'Studio', defaultChecklist: [] }],
      managers: []
    },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'ru', messages: { ru } })],
      stubs: {
        UForm: { props: ['state'], emits: ['submit'], template: '<form @submit.prevent="$emit(\'submit\', { data: state })"><slot /></form>' },
        UCheckbox: { props: ['modelValue', 'label'], template: '<input type="checkbox" :aria-label="label" :checked="modelValue" />' },
        UAlert: { props: ['description'], template: '<div role="alert">{{ description }}</div>' },
        ChecklistConfigurationField: true,
        UButton: true, UFormField: true, UIcon: true, UInput: true, USelect: true, UTextarea: true
      }
    }
  })
  return { wrapper, request }
}

afterEach(() => vi.unstubAllGlobals())

it.each([
  ['create', '/api/apartments', 'POST'],
  ['edit', '/api/apartments/apartment', 'PATCH']
] as const)('omits automatic linen collection from %s when the client has disabled it', async (mode, url, method) => {
  const { wrapper, request } = renderForm(mode, false)
  try {
    expect(wrapper.find(`[aria-label="${linenLabel}"]`).exists()).toBe(false)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(request).toHaveBeenCalledWith(url, { method, body: expect.objectContaining({ name: 'A1' }) })
    expect(request.mock.calls[0]?.[1].body).not.toHaveProperty('automaticLinenCollection')
  } finally {
    wrapper.unmount()
  }
})

it('lets an already-open form retry other changes after a superuser disables automatic collection', async () => {
  const { wrapper, request } = renderForm('edit', true)
  request.mockRejectedValueOnce({ data: { statusCode: 409, data: { code: 'AUTOMATIC_LINEN_COLLECTION_DISABLED' } } })
  try {
    expect(wrapper.get<HTMLInputElement>(`[aria-label="${linenLabel}"]`).element.checked).toBe(true)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(request.mock.calls[0]?.[1].body.automaticLinenCollection).toBe(true)
    expect(wrapper.get('[role="alert"]').text()).toBe(ru.apartments.automaticLinenCollectionDisabled)
    expect(wrapper.find(`[aria-label="${linenLabel}"]`).exists()).toBe(false)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(request.mock.calls[1]?.[1].body).toMatchObject({ name: 'A1' })
    expect(request.mock.calls[1]?.[1].body).not.toHaveProperty('automaticLinenCollection')
  } finally {
    wrapper.unmount()
  }
})
