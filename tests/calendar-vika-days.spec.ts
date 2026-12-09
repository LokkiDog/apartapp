// @vitest-environment happy-dom

import { flushPromises, mount } from '@vue/test-utils'
import { computed, defineAsyncComponent, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { createI18n } from 'vue-i18n'
import { expect, it, vi } from 'vitest'
import type { Stay } from '../src/entities/stay'
import CalendarPage from '../src/pages/calendar/CalendarPage.vue'
import ru from '../i18n/locales/ru.json'

vi.mock('#fsd/shared/auth', () => ({
  useCurrentUser: () => ref({ id: 'admin', organizationId: 'client', roles: ['administrator'] }),
  useCurrentUserScope: () => ref('client')
}))
vi.mock('#fsd/features/manage-notifications', () => ({ useNotificationState: () => ({ cleaningRevision: ref(0) }) }))

it('removes dates with no Vika bookings immediately, while the filtered request is still loading', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-09T12:00:00Z'))
  const booking = (id: string, checkInOn: string, checkOutOn: string, managerIds: string[]) => ({
    id, checkInOn, checkOutOn, adultCount: 2, childCount: 0, apartmentId: id,
    apartment: { name: id, hotel: { name: 'Bansko' }, managers: managerIds.map(id => ({ id, name: id })) },
    hasCleaning: true
  })
  const bookings: Stay[] = [
    booking('vika-booking', '2026-12-09', '2026-12-11', ['vika', 'other']),
    booking('shared-date-booking', '2026-12-10', '2026-12-11', ['other']),
    booking('other-booking', '2026-12-13', '2026-12-14', ['other'])
  ]
  // Nuxt keeps the last response visible while refreshing the current query.
  const stayStatus = ref('success')
  vi.stubGlobal('useAsyncData', (key: string) => ({
    data: ref(key === 'calendar-stays' ? bookings : key === 'calendar-users' ? [{ id: 'vika', status: 'active', isVika: true }] : []),
    status: key === 'calendar-stays' ? stayStatus : ref('success'),
    error: ref(null),
    refresh: vi.fn()
  }))
  for (const [name, value] of Object.entries({ computed, defineAsyncComponent, nextTick, onMounted, reactive, ref, watch, useRoute: () => ({ query: {} }), useToast: () => ({ add: vi.fn() }) })) {
    vi.stubGlobal(name, value)
  }
  const slots = { template: '<div><slot /></div>' }
  const wrapper = mount({ components: { CalendarPage }, template: '<Suspense><CalendarPage /></Suspense>' }, {
    global: {
      plugins: [createI18n({ legacy: false, locale: 'ru', messages: { ru } })],
      stubs: {
        PageHeader: true, IcalConflictPanel: true, ResponsiveFormDialog: true, DeleteConfirmModal: true,
        CalendarEventMarker: true, StayCalendarPopover: true, PropertyScopeFilter: true,
        UAlert: true, UBadge: true, UFieldGroup: slots, UForm: true, UFormField: slots, UIcon: true,
        UInput: true, USelect: true, USeparator: true, USkeleton: true, UTextarea: true,
        UButton: { template: '<button><slot /></button>' },
        USlideover: { props: ['open'], template: '<div v-if="open"><slot name="body" /></div>' },
        UCollapsible: { template: '<section><slot :open="true" /><slot name="content" /></section>' },
        UCheckbox: {
          props: ['label', 'modelValue'], emits: ['update:modelValue'],
          template: '<label>{{ label }}<input type="checkbox" :checked="modelValue" @change="$emit(\'update:modelValue\', $event.target.checked)" /></label>'
        },
        StayBookingRow: { props: ['stay'], template: '<div>{{ stay.id }}</div>' }
      }
    }
  })
  try {
    await flushPromises()
    await wrapper.findAll('button').find(button => button.text() === ru.bookingWorkspace.list)!.trigger('click')
    expect(wrapper.findAll('.stay-agenda-day')).toHaveLength(5)
    await wrapper.get(`button[aria-label="${ru.bookingWorkspace.filters}"]`).trigger('click')
    stayStatus.value = 'pending'
    await wrapper.get('input[type="checkbox"]').setValue(true)
    expect(wrapper.findAll('.stay-agenda-day')).toHaveLength(3)
    expect(wrapper.get('.stay-agenda').text()).toContain('vika-booking')
    expect(wrapper.get('.stay-agenda').text()).not.toContain('shared-date-booking')
    expect(wrapper.get('.stay-agenda').text()).not.toContain('other-booking')
    await wrapper.get('input[type="checkbox"]').setValue(false)
    expect(wrapper.findAll('.stay-agenda-day')).toHaveLength(5)
  } finally {
    wrapper.unmount()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})
