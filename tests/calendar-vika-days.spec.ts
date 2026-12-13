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

it('applies owner filters while loading and restores booking filters after reopening', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-09T12:00:00Z'))
  const booking = (id: string, checkInOn: string, checkOutOn: string, managerIds: string[]) => ({
    id, checkInOn, checkOutOn, adultCount: 2, childCount: 0, apartmentId: id,
    apartment: { name: id, hotel: { name: 'Bansko' }, managers: managerIds.map(id => ({ id, name: id })) },
    hasCleaning: true
  })
  const bookings: Stay[] = [
    booking('vika-booking', '2026-12-09', '2026-12-11', ['vika', 'admin']),
    booking('shared-date-booking', '2026-12-10', '2026-12-11', ['other']),
    booking('other-booking', '2026-12-13', '2026-12-14', ['other'])
  ]
  const apartments = [
    ...bookings.map(stay => ({ ...stay.apartment, id: stay.apartmentId })),
    ...([['vika-empty', 'vika'], ['mine-empty', 'admin'], ['other-empty', 'other']] as const).map(([id, manager]) => ({
      id, name: id, hotel: { name: 'Bansko' }, managers: [{ id: manager, name: manager }]
    }))
  ]
  const responseByKey: Record<string, unknown[]> = {
    'calendar-stays': bookings,
    'calendar-apartments': apartments,
    'calendar-users': [{ id: 'vika', status: 'active', isVika: true }]
  }
  // Nuxt keeps the last response visible while refreshing the current query.
  const stayStatus = ref('success')
  const fetchStays = vi.fn().mockResolvedValue(bookings)
  vi.stubGlobal('$fetch', fetchStays)
  let requestStays!: () => Promise<Stay[]>
  vi.stubGlobal('useAsyncData', (key: string, handler: () => Promise<Stay[]>) => {
    if (key === 'calendar-stays') requestStays = handler
    return {
      data: ref(responseByKey[key] ?? []),
      status: key === 'calendar-stays' ? stayStatus : ref('success'),
      error: ref(null),
      refresh: vi.fn()
    }
  })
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
          template: '<label>{{ label }}<input type="checkbox" :aria-label="label" :checked="modelValue" @change="$emit(\'update:modelValue\', $event.target.checked)" /></label>'
        },
        StayBookingRow: { props: ['stay'], template: '<div>{{ stay.id }}</div>' }
      }
    }
  })
  const vikaCheckbox = `input[aria-label="${ru.calendar.onlyVika}"]`
  const mineCheckbox = `input[aria-label="${ru.calendar.onlyMine}"]`
  let wrapper = mountCalendar()
  try {
    await flushPromises()
    await wrapper.findAll('button').find(button => button.text() === ru.bookingWorkspace.list)!.trigger('click')
    expect(wrapper.findAll('.stay-agenda-day')).toHaveLength(5)
    await wrapper.get(`button[aria-label="${ru.bookingWorkspace.filters}"]`).trigger('click')
    stayStatus.value = 'pending'
    await wrapper.get(vikaCheckbox).setValue(true)
    expect(wrapper.findAll('.stay-agenda-day')).toHaveLength(3)
    expect(wrapper.get('.stay-agenda').text()).toContain('vika-booking')
    expect(wrapper.get('.stay-agenda').text()).not.toContain('shared-date-booking')
    expect(wrapper.get('.stay-agenda').text()).not.toContain('other-booking')
    await wrapper.get(vikaCheckbox).setValue(false)
    expect(wrapper.findAll('.stay-agenda-day')).toHaveLength(5)

    expect(wrapper.get<HTMLInputElement>(mineCheckbox).element.checked).toBe(false)
    await wrapper.get(mineCheckbox).setValue(true)
    expect(wrapper.findAll('.stay-agenda-day')).toHaveLength(3)
    expect(wrapper.get('.stay-agenda').text()).toContain('vika-booking')
    expect(wrapper.get('.stay-agenda').text()).not.toContain('shared-date-booking')

    const apartmentLabels = () => wrapper.findAll('.apartment-bookings__header .font-semibold').map(label => label.text())
    await wrapper.findAll('button').find(button => button.text() === ru.calendar.byApartments)!.trigger('click')
    expect(apartmentLabels()).toEqual(['vika-booking', 'mine-empty'])
    await wrapper.get(mineCheckbox).setValue(false)
    expect(apartmentLabels()).toContain('other-empty')
    await wrapper.get(vikaCheckbox).setValue(true)
    expect(apartmentLabels()).toEqual(['vika-booking', 'vika-empty'])

    await wrapper.get(`button[aria-label="${ru.calendar.calendar}"]`).trigger('click')
    expect(wrapper.findAll('.calendar-apartment-label .font-semibold').map(label => label.text())).toEqual(['vika-booking', 'vika-empty'])
    await wrapper.findAll('button').find(button => button.text() === ru.bookingWorkspace.list)!.trigger('click')
    await wrapper.findAll('button').find(button => button.text() === ru.calendar.byDates)!.trigger('click')
    await wrapper.get(mineCheckbox).setValue(true)
    await wrapper.findAll('button').find(button => button.text() === ru.calendar.byApartments)!.trigger('click')
    expect(apartmentLabels()).toEqual(['vika-booking'])
    await wrapper.findAll('button').find(button => button.text() === ru.calendar.byDates)!.trigger('click')

    await wrapper.get('.property-scope-filter select').setValue('apartments')
    await wrapper.get('.property-scope-filter__apartment-field button').trigger('click')
    await wrapper.get('button[data-event="arrival"]').trigger('click')
    wrapper.unmount()

    wrapper = mountCalendar()
    await flushPromises()
    await wrapper.findAll('button').find(button => button.text() === ru.bookingWorkspace.list)!.trigger('click')
    await wrapper.get(`button[aria-label="${ru.bookingWorkspace.filters}"]`).trigger('click')
    expect(wrapper.get<HTMLSelectElement>('.property-scope-filter select').element.value).toBe('apartments')
    expect(wrapper.get('.property-scope-filter__apartment-field button').text()).toBe('vika-booking')
    expect(wrapper.get<HTMLInputElement>(vikaCheckbox).element.checked).toBe(true)
    expect(wrapper.get<HTMLInputElement>(mineCheckbox).element.checked).toBe(true)
    expect(wrapper.findAll('button[data-event][aria-pressed="true"]').map(button => button.attributes('data-event'))).toEqual(['arrival'])
    await requestStays()
    expect(fetchStays).toHaveBeenLastCalledWith('/api/stays', { query: expect.objectContaining({ onlyMine: true, onlyVika: true, apartmentIds: ['vika-booking'] }) })
  } finally {
    wrapper.unmount()
    localStorage.clear()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})
