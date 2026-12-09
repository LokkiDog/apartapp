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

it('applies the Vika filter while loading and restores booking filters after reopening', async () => {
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
  const mountCalendar = () => mount({ components: { CalendarPage }, template: '<Suspense><CalendarPage /></Suspense>' }, {
    global: {
      plugins: [createI18n({ legacy: false, locale: 'ru', messages: { ru } })],
      stubs: {
        PageHeader: true, IcalConflictPanel: true, ResponsiveFormDialog: true, DeleteConfirmModal: true,
        CalendarEventMarker: true, StayCalendarPopover: true,
        UAlert: true, UBadge: true, UFieldGroup: slots, UForm: true, UFormField: slots, UIcon: true,
        UInput: true, USeparator: true, USkeleton: true, UTextarea: true,
        USelect: {
          props: { modelValue: [String, Array], items: Array, multiple: Boolean }, emits: ['update:modelValue'],
          template: `<div v-if="multiple">
            <button v-for="item in items" :key="item.value" :data-event="item.value" :aria-pressed="modelValue.includes(item.value)" @click="$emit('update:modelValue', [item.value])">{{ item.label }}</button>
          </div>
          <select v-else :value="modelValue" @change="$emit('update:modelValue', $event.target.value)">
            <option v-for="item in items" :key="item.value" :value="item.value">{{ item.label }}</option>
          </select>`
        },
        ApartmentSelect: {
          props: ['modelValue'], emits: ['update:modelValue'],
          template: `<button type="button" @click="$emit('update:modelValue', ['vika-booking'])">{{ modelValue.join(', ') }}</button>`
        },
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
  let wrapper = mountCalendar()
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

    await wrapper.get('.property-scope-filter select').setValue('apartments')
    await wrapper.get('.property-scope-filter__apartment-field button').trigger('click')
    await wrapper.get('input[type="checkbox"]').setValue(true)
    await wrapper.get('button[data-event="arrival"]').trigger('click')
    wrapper.unmount()

    wrapper = mountCalendar()
    await flushPromises()
    await wrapper.findAll('button').find(button => button.text() === ru.bookingWorkspace.list)!.trigger('click')
    await wrapper.get(`button[aria-label="${ru.bookingWorkspace.filters}"]`).trigger('click')
    expect(wrapper.get<HTMLSelectElement>('.property-scope-filter select').element.value).toBe('apartments')
    expect(wrapper.get('.property-scope-filter__apartment-field button').text()).toBe('vika-booking')
    expect(wrapper.get<HTMLInputElement>('input[type="checkbox"]').element.checked).toBe(true)
    expect(wrapper.findAll('button[data-event][aria-pressed="true"]').map(button => button.attributes('data-event'))).toEqual(['arrival'])
  } finally {
    wrapper.unmount()
    localStorage.clear()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})
