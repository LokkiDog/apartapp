// @vitest-environment happy-dom

import { flushPromises, mount } from '@vue/test-utils'
import { computed, defineAsyncComponent, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { createI18n } from 'vue-i18n'
import { expect, it, vi } from 'vitest'
import type { Stay } from '../src/entities/stay'
import CalendarPage from '../src/pages/calendar/CalendarPage.vue'
import ru from '../i18n/locales/ru.json'

const currentUser = ref({ id: 'admin', organizationId: 'client', roles: ['administrator'], vikaEnabled: true })
vi.mock('#fsd/shared/auth', () => ({
  useCurrentUser: () => currentUser,
  useCurrentUserScope: () => ref('client')
}))
vi.mock('#fsd/features/manage-notifications', () => ({ useNotificationState: () => ({ cleaningRevision: ref(0) }) }))

it('applies booking filters while loading and restores filters and grouping after reopening', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-09T12:00:00Z'))
  const booking = (id: string, checkInOn: string, checkOutOn: string, managerIds: string[], hotelId = 'bansko-1') => ({
    id, checkInOn, checkOutOn, adultCount: 2, childCount: 0, apartmentId: id,
    apartment: { name: id, hotel: { id: hotelId, name: 'Bansko' }, managers: managerIds.map(id => ({ id, name: id })) },
    hasCleaning: true
  })
  const bookings: Stay[] = [
    booking('vika-booking', '2026-12-09', '2026-12-11', ['vika', 'admin']),
    booking('shared-date-booking', '2026-12-10', '2026-12-11', ['other']),
    booking('other-booking', '2026-12-13', '2026-12-14', ['other'], 'bansko-2')
  ]
  const pastBookings = bookings.map(stay => ({
    ...stay, id: `past-${stay.id}`, checkInOn: '2026-12-01', checkOutOn: '2026-12-03', hasCleaning: stay.id !== 'other-booking'
  }))
  const apartments = [
    ...bookings.map(stay => ({ ...stay.apartment, id: stay.apartmentId })),
    ...([['vika-empty', 'vika'], ['mine-empty', 'admin'], ['other-empty', 'other']] as const).map(([id, manager]) => ({
      id, name: id, hotel: { id: 'bansko-1', name: 'Bansko' }, managers: [{ id: manager, name: manager }]
    })),
    { id: 'alpine-empty', name: 'alpine-empty', hotel: { id: 'alpine', name: 'Alpine' }, managers: [{ id: 'other', name: 'other' }] }
  ]
  const responseByKey: Record<string, unknown[]> = {
    'calendar-stays': [...bookings, ...pastBookings],
    'calendar-apartments': apartments,
    'calendar-hotels': [{ id: 'bansko-2', name: 'Bansko', status: 'active' }],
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
        PageHeader: true, IcalConflictPanel: true, DeleteConfirmModal: true,
        CalendarEventMarker: true, StayCalendarPopover: true,
        DateRangeInput: {
          emits: ['apply'],
          template: `<div>
            <button data-apply-period @click="$emit('apply', { start: '2026-12-01', end: '2026-12-02' })">Apply</button>
            <button data-clear-period @click="$emit('apply', null)">Clear</button>
          </div>`
        },
        ResponsiveFormDialog: {
          props: ['open'], emits: ['update:open'],
          template: '<div v-if="open"><slot name="body" /><button data-close-booking-form @click="$emit(\'update:open\', false)" /></div>'
        },
        UAlert: true, UBadge: { template: '<span><slot /></span>' }, UFieldGroup: slots, UForm: slots, UFormField: slots, UIcon: true,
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
          template: `<button type="button" :data-selected-apartment="typeof modelValue === 'string' ? modelValue : undefined" @click="$emit('update:modelValue', ['vika-booking'])">{{ Array.isArray(modelValue) ? modelValue.join(', ') : modelValue }}</button>`
        },
        UButton: { template: '<button><slot /></button>' },
        UPopover: {
          props: ['open'], emits: ['update:open'],
          template: `<div><div @click="$emit('update:open', !open)"><slot /></div><slot v-if="open" name="content" /></div>`
        },
        UCollapsible: {
          props: { defaultOpen: Boolean, open: { type: Boolean, default: undefined } },
          emits: ['update:open'],
          template: '<section :data-default-open="defaultOpen"><div @click="open !== undefined && $emit(\'update:open\', !open)"><slot :open="open ?? defaultOpen" /></div><slot v-if="open !== false" name="content" /></section>'
        },
        UCheckbox: {
          props: ['label', 'modelValue'], emits: ['update:modelValue'],
          template: '<label>{{ label }}<input type="checkbox" :aria-label="label" :checked="modelValue" @change="$emit(\'update:modelValue\', $event.target.checked)" /></label>'
        },
        StayBookingRow: { props: ['stay'], template: '<div>{{ stay.id }}</div>' }
      }
    }
  })
  const vikaButton = () => wrapper.findAll('button[aria-pressed]').find(button => button.text() === ru.calendar.onlyVika)
  const mineCheckbox = `input[aria-label="${ru.calendar.onlyMine}"]`
  const openFilters = () => wrapper.get(`button[aria-label="${ru.bookingWorkspace.filters}"]`).trigger('click')
  const openSettings = () => wrapper.get(`button[aria-label="${ru.calendar.settings}"]`).trigger('click')
  const uncleanedCheckbox = `input[aria-label="${ru.calendarHistoryExtra.showUncleaned}"]`
  const uncleanedPanel = '.stay-bookings-panel--warning'
  const groupingSelect = `select[aria-label="${ru.bookingWorkspace.grouping}"]`
  let wrapper = mountCalendar()
  try {
    await flushPromises()
    await wrapper.findAll('button').find(button => button.text() === ru.bookingWorkspace.list)!.trigger('click')
    expect(wrapper.findAll('.stay-agenda-day')).toHaveLength(5)
    const dayHeadings = wrapper.findAll('.stay-agenda-day__date h2')
    expect(dayHeadings.slice(0, 3).map(heading => heading.get('time').text())).toEqual(['9 декабря', '10 декабря', '11 декабря'])
    expect(dayHeadings.flatMap(heading => heading.findAll('span').map(tag => tag.text()))).toEqual([ru.common.today, ru.calendarExtra.tomorrow])
    await openFilters()
    expect(wrapper.find(uncleanedCheckbox).exists()).toBe(false)
    expect(wrapper.find('button[data-event]').exists()).toBe(false)
    await openSettings()
    expect(wrapper.find(mineCheckbox).exists()).toBe(false)
    expect(wrapper.get(uncleanedPanel).text()).toContain('past-other-booking')
    await wrapper.get(`${uncleanedPanel} button`).trigger('click')
    expect(wrapper.get(uncleanedPanel).text()).not.toContain('past-other-booking')
    await wrapper.get(uncleanedCheckbox).setValue(false)
    expect(wrapper.find(uncleanedPanel).exists()).toBe(false)

    await openFilters()
    stayStatus.value = 'pending'
    await vikaButton()!.trigger('click')
    expect(wrapper.findAll('.stay-agenda-day')).toHaveLength(3)
    expect(wrapper.get('.stay-agenda').text()).toContain('vika-booking')
    expect(wrapper.get('.stay-agenda').text()).not.toContain('shared-date-booking')
    expect(wrapper.get('.stay-agenda').text()).not.toContain('other-booking')
    await vikaButton()!.trigger('click')
    expect(wrapper.findAll('.stay-agenda-day')).toHaveLength(5)

    expect(wrapper.get<HTMLInputElement>(mineCheckbox).element.checked).toBe(false)
    await wrapper.get(mineCheckbox).setValue(true)
    expect(wrapper.findAll('.stay-agenda-day')).toHaveLength(3)
    expect(wrapper.get('.stay-agenda').text()).toContain('vika-booking')
    expect(wrapper.get('.stay-agenda').text()).not.toContain('shared-date-booking')

    const apartmentLabels = () => wrapper.findAll('.apartment-bookings__header .font-semibold').map(label => label.text())
    const apartmentGroup = (name: string) => wrapper.findAll('.apartment-bookings__group').find(group =>
      group.get('.apartment-bookings__header .font-semibold').text().endsWith(name)
    )!
    await wrapper.get(groupingSelect).setValue('apartments')
    expect(apartmentLabels()).toEqual(['Bansko · vika-booking', 'Bansko · mine-empty'])
    const emptyApartment = apartmentGroup('mine-empty')
    expect(emptyApartment.attributes('data-state')).toBe('closed')
    await emptyApartment.get('.apartment-bookings__create').trigger('click')
    expect(wrapper.get('#stay-form [data-selected-apartment]').attributes('data-selected-apartment')).toBe('mine-empty')
    expect(emptyApartment.attributes('data-state')).toBe('closed')
    await wrapper.get('[data-close-booking-form]').trigger('click')
    await wrapper.get(mineCheckbox).setValue(false)
    expect(apartmentLabels()).toContain('Bansko · other-empty')
    expect(apartmentGroup('other-empty').find('.apartment-bookings__create').exists()).toBe(false)
    await vikaButton()!.trigger('click')
    expect(apartmentLabels()).toEqual(['Bansko · vika-booking', 'Bansko · vika-empty'])

    await wrapper.get(`button[aria-label="${ru.calendar.calendar}"]`).trigger('click')
    expect(wrapper.find(groupingSelect).exists()).toBe(false)
    expect(wrapper.findAll('.calendar-apartment-label .font-semibold').map(label => label.text())).toEqual(['vika-booking', 'vika-empty'])
    await wrapper.findAll('button').find(button => button.text() === ru.bookingWorkspace.list)!.trigger('click')
    expect(wrapper.get<HTMLSelectElement>(groupingSelect).element.value).toBe('apartments')
    await wrapper.get(groupingSelect).setValue('dates')
    await wrapper.get(mineCheckbox).setValue(true)
    await wrapper.get(groupingSelect).setValue('apartments')
    expect(apartmentLabels()).toEqual(['Bansko · vika-booking'])
    await wrapper.get(groupingSelect).setValue('dates')

    await wrapper.get('.property-scope-filter select').setValue('apartments')
    await wrapper.get('.property-scope-filter__apartment-field button').trigger('click')
    await openSettings()
    await wrapper.get('button[data-event="arrival"]').trigger('click')
    wrapper.unmount()

    wrapper = mountCalendar()
    await flushPromises()
    await wrapper.findAll('button').find(button => button.text() === ru.bookingWorkspace.list)!.trigger('click')
    await openFilters()
    expect(wrapper.get<HTMLSelectElement>('.property-scope-filter select').element.value).toBe('apartments')
    expect(wrapper.get('.property-scope-filter__apartment-field button').text()).toBe('vika-booking')
    expect(vikaButton()!.attributes('aria-pressed')).toBe('true')
    expect(wrapper.get<HTMLInputElement>(mineCheckbox).element.checked).toBe(true)
    await openSettings()
    expect(wrapper.get<HTMLInputElement>(uncleanedCheckbox).element.checked).toBe(false)
    await wrapper.get(uncleanedCheckbox).setValue(true)
    expect(wrapper.findAll('button[data-event][aria-pressed="true"]').map(button => button.attributes('data-event'))).toEqual(['arrival'])
    await requestStays()
    expect(fetchStays).toHaveBeenLastCalledWith('/api/stays', { query: expect.objectContaining({ onlyMine: true, onlyVika: true, apartmentIds: ['vika-booking'] }) })

    await openFilters()
    currentUser.value.vikaEnabled = false
    await flushPromises()
    expect(vikaButton()).toBeUndefined()
    expect(wrapper.get('.stay-agenda').text()).not.toContain('other-booking')
    await wrapper.get(mineCheckbox).setValue(false)
    expect(wrapper.get('.stay-agenda').text()).not.toContain('other-booking')
    await wrapper.get('.property-scope-filter select').setValue('all')
    expect(wrapper.get('.stay-agenda').text()).toContain('other-booking')
    expect(wrapper.get(uncleanedPanel).text()).not.toContain('past-other-booking')
    await wrapper.get(`${uncleanedPanel} button`).trigger('click')
    expect(wrapper.get(uncleanedPanel).text()).toContain('past-other-booking')

    await wrapper.get(groupingSelect).setValue('hotels')
    const currentHotels = () => wrapper.findAll('h2.apartment-bookings__hotel').map(heading => heading.text())
    const history = () => wrapper.get('.stay-bookings-panel:not(.stay-bookings-panel--warning)')
    expect(currentHotels()).toEqual(['Alpine', 'Bansko', 'Bansko'])
    const currentSections = wrapper.findAll('.bookings-content > .apartment-bookings > .apartment-bookings__section')
    const groupLabels = currentSections.map(section => section.findAll('.apartment-bookings__header .font-semibold').map(label => label.text()))
    expect(groupLabels).toEqual([['alpine-empty'], ['vika-booking', 'shared-date-booking', 'vika-empty', 'mine-empty', 'other-empty'], ['other-booking']])
    expect(currentSections[0]?.get('.apartment-bookings__group').attributes('data-state')).toBe('closed')
    expect(currentSections[2]?.get('.apartment-bookings__group').attributes('data-state')).toBe('open')
    await apartmentGroup('vika-booking').get('.apartment-bookings__create').trigger('click')
    expect(wrapper.get('#stay-form [data-selected-apartment]').attributes('data-selected-apartment')).toBe('vika-booking')
    await wrapper.get('[data-close-booking-form]').trigger('click')
    await wrapper.get('[data-apply-period]').trigger('click')
    expect(wrapper.find('.stay-bookings-panel:not(.stay-bookings-panel--warning)').exists()).toBe(false)
    stayStatus.value = 'success'
    await nextTick()
    await requestStays()
    expect(fetchStays).toHaveBeenLastCalledWith('/api/stays', { query: { from: '2026-12-01', to: '2026-12-03' } })
    expect(currentHotels()).toEqual([])
    expect(history().findAll('h3.apartment-bookings__hotel').map(heading => heading.text())).toEqual(['Bansko', 'Bansko'])
    expect(history().text()).toContain('past-shared-date-booking')
    expect(history().text()).toContain('past-other-booking')
    expect(history().text()).not.toContain('alpine-empty')
    expect(wrapper.find(uncleanedPanel).exists()).toBe(false)
    await history().get('.apartment-bookings__create').trigger('click')
    expect(wrapper.get('#stay-form [data-selected-apartment]').attributes('data-selected-apartment')).toBe('vika-booking')
    await wrapper.get('[data-close-booking-form]').trigger('click')

    await wrapper.get(mineCheckbox).setValue(true)
    expect(history().text()).toContain('past-vika-booking')
    expect(history().text()).not.toContain('past-shared-date-booking')

    await wrapper.get(mineCheckbox).setValue(false)
    await wrapper.get('.property-scope-filter select').setValue('hotel')
    await wrapper.findAll('.property-scope-filter select')[1]!.setValue('bansko-2')
    expect(history().findAll('h3.apartment-bookings__hotel').map(heading => heading.text())).toEqual(['Bansko'])
    expect(history().text()).toContain('past-other-booking')
    expect(history().text()).not.toContain('past-vika-booking')

    await wrapper.get('.property-scope-filter select').setValue('apartments')
    await wrapper.get('.property-scope-filter__apartment-field button').trigger('click')
    expect(history().text()).toContain('past-vika-booking')
    expect(history().text()).not.toContain('past-shared-date-booking')
    wrapper.unmount()

    wrapper = mountCalendar()
    await flushPromises()
    expect(wrapper.get<HTMLSelectElement>(groupingSelect).element.value).toBe('hotels')
    expect(history().text()).toContain('past-vika-booking')
    await requestStays()
    expect(fetchStays).toHaveBeenLastCalledWith('/api/stays', { query: { from: '2026-12-01', to: '2026-12-03', apartmentIds: ['vika-booking'] } })
    await openFilters()
    await wrapper.get('[data-clear-period]').trigger('click')
    expect(currentHotels()).toEqual(['Bansko'])
    expect(wrapper.find('.stay-bookings-panel:not(.stay-bookings-panel--warning)').exists()).toBe(false)
    await requestStays()
    expect(fetchStays).toHaveBeenLastCalledWith('/api/stays', { query: { from: '2026-12-08', includeUncleaned: true, apartmentIds: ['vika-booking'] } })

    localStorage.setItem('aparts.filters.v1:client:vika:bookings', JSON.stringify({ onlyVika: true }))
    currentUser.value = { ...currentUser.value, id: 'vika', vikaEnabled: true }
    await flushPromises()
    expect(vikaButton()).toBeUndefined()
    expect(wrapper.find(mineCheckbox).exists()).toBe(true)
    fetchStays.mockClear()
    await requestStays()
    expect(fetchStays).toHaveBeenCalledOnce()
    expect(fetchStays.mock.lastCall?.[1]?.query).not.toHaveProperty('onlyVika')
  } finally {
    currentUser.value = { ...currentUser.value, id: 'admin', vikaEnabled: true }
    wrapper.unmount()
    localStorage.clear()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})
