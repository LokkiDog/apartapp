// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, ref, Suspense } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import type { UserSettings } from '../shared/contracts/user-settings'
import UserSettingsPage from '../src/pages/settings/UserSettingsPage.vue'

vi.mock('#fsd/shared/auth', () => ({
  useCurrentUser: () => ref({ id: 'admin', roles: ['administrator'] }),
  useCurrentUserScope: () => ref('administrator-session')
}))
vi.mock('#fsd/shared/ui', async () => ({
  ConfirmActionModal: (await import('../src/shared/ui/ConfirmActionModal.vue')).default,
  CopyField: { name: 'CopyField', render: () => null },
  EmptyState: { name: 'EmptyState', render: () => null },
  ResponsiveFormDialog: { name: 'ResponsiveFormDialog', render: () => null }
}))

const Input = defineComponent({
  props: ['modelValue', 'disabled'],
  emits: ['update:modelValue'],
  template: '<input :value="modelValue" :disabled="disabled" @input="$emit(\'update:modelValue\', $event.target.value)">'
})
const Menu = defineComponent({
  props: ['items'],
  template: '<div><slot /><button v-for="item in items.flat()" :key="item.label" @click="item.onSelect()">{{ item.label }}</button></div>'
})

let wrapper: ReturnType<typeof mount> | undefined
afterEach(() => {
  wrapper?.unmount()
  vi.unstubAllGlobals()
})

async function openCard(member: UserSettings, fetch: (url: string) => unknown) {
  vi.stubGlobal('useI18n', () => ({ t: (key: string, params?: { email?: string }) => params?.email ? `${key} ${params.email}` : key }))
  vi.stubGlobal('useRoute', () => ({ params: { id: member.id } }))
  vi.stubGlobal('useAsyncData', async (_key: unknown, load: () => Promise<unknown>) => {
    const data = ref(await load())
    return { data, status: ref('success'), error: ref(null), refresh: async () => { data.value = await load() } }
  })
  vi.stubGlobal('$fetch', fetch)
  const Host = defineComponent({ components: { UserSettingsPage, Suspense }, template: '<Suspense><UserSettingsPage /></Suspense>' })
  wrapper = mount(Host, {
    global: {
      stubs: {
        UButton: { template: '<button><slot /></button>' },
        UFormField: { template: '<div><slot /></div>' },
        UInput: Input,
        UDropdownMenu: Menu,
        UIcon: true,
        UAlert: { props: ['description'], template: '<div>{{ description }}<slot /></div>' },
        UModal: { props: ['open'], template: '<div v-if="open" role="dialog"><slot name="body" /></div>' },
        USwitch: true,
        CopyField: true,
        ResponsiveFormDialog: true,
        ExpenseApartmentSelect: true
      }
    }
  })
  await flushPromises()
  return wrapper
}

const specialist: UserSettings = {
  id: 'worker',
  name: 'Мария Иванова',
  email: 'maria@example.test',
  roles: ['specialist'],
  status: 'active',
  isSuperuser: false,
  isVika: false,
  expensesEnabled: true,
  expenseApartmentIds: null,
  invitationResendAvailableAt: null
}

it('keeps a failed name edit retryable and updates the card when the save succeeds', async () => {
  let attempts = 0
  const card = await openCard(specialist, async url => {
    if (url.endsWith('/name')) {
      if (++attempts === 1) throw new Error('Request failed')
      return { name: 'Мария Петрова' }
    }
    return url === '/api/expenses/apartments' ? [] : { ...specialist }
  })
  const nameSection = card.findAll('details').find(section => section.get('summary').text().includes('users.name'))!
  await nameSection.get('input').setValue('Мария Петрова')
  await nameSection.get('form').trigger('submit')
  await flushPromises()
  expect(card.get('h1').text()).toBe('Мария Иванова')
  expect(nameSection.get('[role="alert"]').text()).toBe('common.error')
  expect(nameSection.get('input').element.value).toBe('Мария Петрова')

  await nameSection.get('form').trigger('submit')
  await flushPromises()
  expect(card.get('h1').text()).toBe('Мария Петрова')
  expect(nameSection.get('[role="status"]').text()).toBe('users.nameSaved')
})

it('offers restoration for archived users and shows settings after a successful restore', async () => {
  let archived = true
  const card = await openCard({ ...specialist, status: 'archived' }, async url => {
    if (url.endsWith('/restore')) { archived = false; return {} }
    if (url === '/api/expenses/apartments') return []
    return { ...specialist, status: archived ? 'archived' : 'active' }
  })
  expect(card.find('details').exists()).toBe(false)
  const restore = card.findAll('button').find(button => button.text() === 'users.restoreAction')!
  await restore.trigger('click')
  await flushPromises()
  expect(card.findAll('details').map(section => section.get('summary').text())).toEqual([
    expect.stringContaining('users.name'), expect.stringContaining('expenses.title')
  ])
})

it('confirms the reset recipient and lets an administrator retry a failed send', async () => {
  let attempts = 0
  const card = await openCard(specialist, async url => {
    if (url.endsWith('/send-password-reset')) {
      if (++attempts === 1) throw new Error('Mail unavailable')
      return { ok: true }
    }
    return url === '/api/expenses/apartments' ? [] : { ...specialist }
  })
  const send = card.findAll('button').find(button => button.text() === 'users.sendPasswordReset')!
  await send.trigger('click')
  expect(card.get('[role="dialog"]').text()).toContain(specialist.email)
  expect(attempts).toBe(0)

  const confirm = card.get('[role="dialog"]').findAll('button').find(button => button.text() === 'auth.sendLink')!
  await confirm.trigger('click')
  await flushPromises()
  expect(card.get('[role="dialog"] [role="alert"]').text()).toBe('users.passwordResetError')

  await confirm.trigger('click')
  await flushPromises()
  expect(card.find('[role="dialog"]').exists()).toBe(false)
  expect(card.get('[role="status"]').text()).toBe('users.passwordResetSent')
})
