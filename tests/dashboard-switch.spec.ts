// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { computed, defineComponent, h, onBeforeUnmount, onMounted, ref, Suspense, watch } from 'vue'
import AdminDashboard from '../src/pages/dashboard/ui/AdminDashboard.vue'

vi.mock('#fsd/shared/auth', () => ({ useCurrentUser: () => ref({ id: 'me', organizationId: 'org', roles: ['administrator'] }) }))
vi.mock('#fsd/features/manage-notifications', () => ({ useNotificationState: () => ({ cleaningRevision: ref(0), taskRevision: ref(0), revision: ref(0) }) }))
vi.mock('#fsd/shared/lib', () => ({ formatDateTime: () => '' }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key, locale: ref('ru') }) }))

afterEach(() => vi.unstubAllGlobals())

it('restores the selected dashboard on a failed save and lets the user retry', async () => {
  const toast = vi.fn()
  const fetch = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ view: 'bookings' })
  const preference = ref({ view: 'cleanings' })
  const useAsyncData = vi.fn()
    .mockReturnValueOnce({ data: preference, error: ref(null), refresh: vi.fn() })
    .mockReturnValueOnce({ data: ref(null), error: ref(null), status: ref('pending'), refresh: vi.fn() })
  for (const [key, value] of Object.entries({ ref, computed, watch, onMounted, onBeforeUnmount, useAsyncData,
    useToast: () => ({ add: toast }), $fetch: fetch, defineAsyncComponent: () => defineComponent({ render: () => null })
  })) vi.stubGlobal(key, value)
  const wrapper = mount({ render: () => h(Suspense, null, { default: () => h(AdminDashboard) }) }, {
    global: { stubs: {
      UButton: { template: '<button />' }, USkeleton: true, UAlert: true, UCheckbox: true,
      UPopover: { template: '<div><slot/><div data-settings-menu><slot name="content"/></div></div>' }
    } }
  })
  try {
    await flushPromises()
    expect(wrapper.findAll('button').map(button => button.attributes('icon'))).toEqual(['i-lucide-refresh-cw', 'i-lucide-settings'])
    const options = wrapper.findAll('input')
    await options[1]!.setValue()
    await flushPromises()
    expect(toast).toHaveBeenCalledOnce()
    expect(preference.value.view).toBe('cleanings')
    expect((options[0]!.element as HTMLInputElement).checked).toBe(true)
    await options[1]!.setValue()
    await flushPromises()
    expect(fetch).toHaveBeenLastCalledWith('/api/dashboard/preference', { method: 'PUT', body: { view: 'bookings' } })
    expect(preference.value.view).toBe('bookings')
    const onlyMine = wrapper.get('u-checkbox-stub[label="calendar.onlyMine"]')
    expect(onlyMine.attributes('modelvalue')).toBe('true')
    expect(onlyMine.element.closest('[data-settings-menu]')).not.toBeNull()
  } finally {
    wrapper.unmount()
  }
})

it('shows arrivals first and keeps the selected event type when changing days', async () => {
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('ref', ref)
  const { default: BookingsDashboard } = await import('../src/pages/dashboard/ui/BookingsDashboard.vue')
  const { buildBookings } = await import('../server/modules/dashboard/bookings-model')
  const stay = { apartmentId: 'a', guestName: '', adultCount: 1, childCount: 0 }
  const data = buildBookings({
    apartments: [{ id: 'a', name: '101', hotel: 'Hotel' }],
    stays: [
      { ...stay, id: 'out', checkInOn: '2026-12-12', checkOutOn: '2026-12-16' },
      { ...stay, id: 'in', checkInOn: '2026-12-16', checkOutOn: '2026-12-17' }
    ],
    cleanings: [], conflicts: [], previous: new Map(), next: new Map(), showVika: false
  }, new Date('2026-12-16T10:00:00Z'))
  const wrapper = mount(BookingsDashboard, { props: { data }, global: { stubs: {
    UButton: { template: '<button><slot /></button>' }, UIcon: true, NuxtLink: true,
    BookingRows: true, MetricTile: true
  } } })
  try {
    const choices = wrapper.findAll('[role="group"] button')
    const rows = () => wrapper.getComponent({ name: 'BookingRows' }).props('stays')
    expect(choices.map(button => button.attributes('aria-pressed'))).toEqual(['true', 'false'])
    expect(rows()).toMatchObject([{ id: 'in' }])
    await choices[1]!.trigger('click')
    expect(rows()).toMatchObject([{ id: 'out' }])
    await wrapper.findAll('section button[aria-pressed]')[1]!.trigger('click')
    expect(rows()).toMatchObject([{ id: 'in' }])
    expect(choices[0]!.text()).toContain('· 0')
    await choices[0]!.trigger('click')
    expect(rows()).toEqual([])
  } finally {
    wrapper.unmount()
  }
})
