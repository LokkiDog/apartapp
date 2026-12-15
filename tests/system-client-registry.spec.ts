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
  vikaEnabled: true,
  administrators: [{ id: 'admin', name: 'Анна', email: 'admin@example.com', status: 'active', isSuperuser: false }]
}

function mountRegistry(clients = ref<PlatformClient[]>([])) {
  vi.stubGlobal('useAsyncData', (key: string) => key === 'system-clients'
    ? { data: clients, status: computed(() => clients.value.length ? 'success' : 'idle'), error: ref(null), refresh: vi.fn() }
    : { data: ref([]), error: ref(new Error('Request failed')) })
  for (const [name, value] of Object.entries({ computed, reactive, ref, useToast: () => ({ add: vi.fn() }) })) {
    vi.stubGlobal(name, value)
  }
  return mount({ components: { ClientsPage }, template: '<Suspense><ClientsPage /></Suspense>' }, {
    attachTo: document.body,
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
        USlideover: {
          props: ['open', 'title', 'description', 'content'],
          emits: ['update:open'],
          methods: {
            close() {
              this.$emit('update:open', false)
              this.content?.onCloseAutoFocus(new Event('closeAutoFocus', { cancelable: true }))
            }
          },
          template: '<section v-if="open" role="dialog"><h2>{{ title }}</h2><p>{{ description }}</p><button @click="close">Закрыть</button><slot name="body" /></section>'
        },
        USwitch: {
          inheritAttrs: false,
          props: ['modelValue', 'disabled', 'label'],
          emits: ['update:modelValue'],
          template: '<button role="switch" :aria-checked="modelValue" :aria-label="label" :disabled="disabled" @click="$emit(\'update:modelValue\', !modelValue)">{{ label }}</button><slot name="description" />'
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

it('opens one panel for the selected client and updates both counts after saving', async () => {
  const other = { ...client, id: 'second', name: 'Bansko Stay', vikaEnabled: false }
  const clients = ref<PlatformClient[]>([client, other])
  let completeSave!: (value: { automaticLinenCollectionEnabled: boolean }) => void
  const request = vi.fn().mockReturnValue(new Promise(resolve => { completeSave = resolve }))
  vi.stubGlobal('$fetch', request)
  const wrapper = mountRegistry(clients)
  try {
    await flushPromises()
    expect(wrapper.find('[role="switch"]').exists()).toBe(false)
    const trigger = wrapper.get('tbody button[aria-label="Модули компании Pirin Stay, включено 3 из 5"]')
    await trigger.trigger('click')
    const dialog = wrapper.get('[role="dialog"]')
    expect(dialog.text()).toContain(client.name)
    expect(dialog.text()).toContain('Только Викины')
    expect(wrapper.findAll('[role="dialog"]')).toHaveLength(1)

    const toggle = dialog.get('[role="switch"][aria-label="Автосбор белья"]')
    expect(toggle.attributes('aria-checked')).toBe('true')
    await toggle.trigger('click')
    expect(dialog.get<HTMLButtonElement>('[role="switch"][aria-label="Гости"]').element.disabled).toBe(true)
    expect(request).toHaveBeenCalledWith('/api/system/clients/first', {
      method: 'PATCH', body: { automaticLinenCollectionEnabled: false }
    })
    completeSave({ automaticLinenCollectionEnabled: false })
    await flushPromises()
    expect(toggle.attributes('aria-checked')).toBe('false')
    expect(trigger.attributes('aria-label')).toContain('2 из 5')
    expect(wrapper.find('ul[aria-label="Реестр клиентов"] button[aria-label="Модули компании Pirin Stay, включено 2 из 5"]').exists()).toBe(true)
    expect(clients.value[1]?.automaticLinenCollectionEnabled).toBe(true)

    await dialog.get('button').trigger('click')
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(document.activeElement).toBe(trigger.element)
    await wrapper.get('ul[aria-label="Реестр клиентов"] button[aria-label="Модули компании Bansko Stay, включено 2 из 5"]').trigger('click')
    expect(wrapper.get('[role="dialog"]').text()).toContain(other.name)
    expect(wrapper.get('[role="switch"][aria-label="Вика"]').attributes('aria-checked')).toBe('false')
  } finally {
    wrapper.unmount()
    vi.unstubAllGlobals()
  }
})

it('keeps the saved module state on error and allows retrying from the panel', async () => {
  const clients = ref<PlatformClient[]>([client])
  const request = vi.fn()
    .mockRejectedValueOnce({ data: { statusMessage: 'Ошибка сохранения' } })
    .mockResolvedValueOnce({ vikaEnabled: false })
  vi.stubGlobal('$fetch', request)
  const wrapper = mountRegistry(clients)
  try {
    await flushPromises()
    const trigger = wrapper.get('tbody button[aria-haspopup="dialog"]')
    await trigger.trigger('click')
    const dialog = wrapper.get('[role="dialog"]')
    const toggle = dialog.get('[role="switch"][aria-label="Вика"]')
    await toggle.trigger('click')
    await flushPromises()
    expect(dialog.get('[role="alert"]').text()).toBe('Ошибка сохранения')
    expect(toggle.attributes('aria-checked')).toBe('true')
    expect(trigger.attributes('aria-label')).toContain('3 из 5')
    await toggle.trigger('click')
    await flushPromises()
    expect(dialog.find('[role="alert"]').exists()).toBe(false)
    expect(toggle.attributes('aria-checked')).toBe('false')
    expect(trigger.attributes('aria-label')).toContain('2 из 5')
    expect(request).toHaveBeenCalledTimes(2)
  } finally {
    wrapper.unmount()
    vi.unstubAllGlobals()
  }
})
