// @vitest-environment happy-dom

import { flushPromises, mount } from '@vue/test-utils'
import { computed, reactive, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import type { PlatformClient } from '../shared/contracts/platform'
import ClientsPage from '../src/pages/system/ClientsPage.vue'

vi.mock('#fsd/shared/auth', () => ({
  useCurrentUser: () => ref({ isSuperuser: true }),
  switchClientContext: vi.fn()
}))
vi.mock('#fsd/shared/ui', async () => ({
  ConfirmActionModal: { template: '<div />' },
  ResponsiveFormDialog: { template: '<div />' },
  PageHeader: (await import('../src/shared/ui/PageHeader.vue')).default,
  EmptyState: (await import('../src/shared/ui/EmptyState.vue')).default,
  StatusBadge: (await import('../src/shared/ui/StatusBadge.vue')).default
}))

const client: PlatformClient = {
  id: 'first',
  name: 'Pirin Stay',
  timezone: 'Europe/Sofia',
  createdAt: '2026-11-07T15:00:00.000Z',
  status: 'active',
  messagingEnabled: true,
  guestsEnabled: false,
  aiAgentsEnabled: false,
  automaticLinenCollectionEnabled: true,
  administrators: [{ id: 'admin', name: 'Анна', email: 'admin@example.com', status: 'active', isSuperuser: false }]
}

function mountRegistry(clients = ref<PlatformClient[]>([]), refresh = vi.fn()) {
  vi.stubGlobal('useAsyncData', (key: string) => key === 'system-clients'
    ? { data: clients, status: computed(() => clients.value.length ? 'success' : 'idle'), error: ref(null), refresh }
    : { data: ref([]), error: ref(new Error('Request failed')) })
  for (const [name, value] of Object.entries({ computed, reactive, ref, useToast: () => ({ add: vi.fn() }) })) {
    vi.stubGlobal(name, value)
  }
  return mount({ components: { ClientsPage }, template: '<Suspense><ClientsPage /></Suspense>' }, {
    global: {
      stubs: {
        UAlert: { props: ['description'], template: '<div>{{ description }}</div>' },
        UBadge: true,
        UFormField: true,
        UButton: { template: '<button><slot /></button>' },
        UDropdownMenu: { template: '<div><slot /></div>' },
        UIcon: true,
        UInput: true,
        USelect: true,
        USkeleton: true,
        USwitch: {
          props: ['modelValue', 'disabled'],
          emits: ['update:modelValue'],
          template: '<input type="checkbox" :checked="modelValue" :disabled="disabled" @change="$emit(\'update:modelValue\', $event.target.checked)" />'
        }
      }
    }
  })
}

it('renders the client registry even when connection requests fail', async () => {
  const clients = ref<PlatformClient[]>([])
  const wrapper = mountRegistry(clients)
  try {
    await flushPromises()
    expect(wrapper.text()).toContain('Не удалось загрузить заявки на подключение')
    expect(wrapper.text()).not.toContain('Клиентов нет')
    clients.value = [client]
    await flushPromises()
    expect(wrapper.get('tbody tr').text()).toContain(client.name)
    expect(wrapper.get('ul[aria-label="Реестр клиентов"] li').text()).toContain(client.name)
  } finally {
    wrapper.unmount()
    vi.unstubAllGlobals()
  }
})

it('saves the selected client’s automatic linen collection switch and displays its refreshed value', async () => {
  const other = { ...client, id: 'second', name: 'Bansko Stay' }
  const clients = ref<PlatformClient[]>([client, other])
  const request = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('$fetch', request)
  const wrapper = mountRegistry(clients, vi.fn(async () => {
    clients.value = [{ ...client, automaticLinenCollectionEnabled: false }, other]
  }))
  try {
    await flushPromises()
    const toggle = wrapper.get<HTMLInputElement>('tbody input[aria-label="Автосбор белья: Pirin Stay"]')
    expect(toggle.element.checked).toBe(true)
    await toggle.setValue(false)
    await flushPromises()
    expect(request).toHaveBeenCalledWith('/api/system/clients/first', {
      method: 'PATCH', body: { automaticLinenCollectionEnabled: false }
    })
    expect(toggle.element.checked).toBe(false)
    expect(wrapper.get<HTMLInputElement>('tbody input[aria-label="Автосбор белья: Bansko Stay"]').element.checked).toBe(true)
    expect(wrapper.get<HTMLInputElement>('ul[aria-label="Реестр клиентов"] input[aria-label="Автосбор белья: Pirin Stay"]').element.checked).toBe(false)
  } finally {
    wrapper.unmount()
    vi.unstubAllGlobals()
  }
})
