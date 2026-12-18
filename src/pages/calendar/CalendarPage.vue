<script setup lang="ts">
import { provide } from 'vue'
import { assignStayCleaningKey } from './model/stay-cleaning'
import { localizedName, type NameTranslations } from '#shared/utils/localized-name'
import type { DropdownMenuItem } from '@nuxt/ui'
import type { Apartment } from '#fsd/entities/apartment'
import { ApartmentSelect } from '#fsd/entities/apartment'
import type { Stay } from '#fsd/entities/stay'
import type { Hotel } from '#fsd/entities/hotel'
import type { DateValue } from '@internationalized/date'
import { filterApartmentsByScope, isPropertyScopeReady, propertyScopeQuery, PropertyScopeFilter } from '#fsd/features/select-property-scope'
import { createFormValidator, formatDate, useMoneyFormat, useSubmitFormValidation } from '#fsd/shared/lib'
import { useCurrentUser, useCurrentUserScope } from '#fsd/shared/auth'
import { useNotificationState } from '#fsd/features/manage-notifications'
import { DateRangeInput, DeleteConfirmModal, EmptyState, MoneyInput, PageHeader, ResponsiveFormDialog } from '#fsd/shared/ui'
import StayCalendarPopover from './StayCalendarPopover.vue'
import CalendarEventMarker from './CalendarEventMarker.vue'
import StayBookingRow from './StayBookingRow.vue'
import ApartmentBookingsView from './ApartmentBookingsView.vue'
import StayBookingsPanel from './StayBookingsPanel.vue'
import IcalConflictPanel from './IcalConflictPanel.vue'
import AvailabilitySearch from './AvailabilitySearch.vue'
import type { AvailabilityBooking, FreeWindow } from '@contracts/availability'
import StayGuestSelection from './StayGuestSelection.vue'
import { useI18n } from 'vue-i18n'
import { assignMonthWeekLanes, staySegmentGridStyle } from './model/calendar-timeline'
import { createCalendarEventMarkers } from './model/calendar-event-markers'
import { bookingsForApartment, bookingCalendarRange, restoreBookingPreferences, shiftCalendarCursor, type BookingPreferences, type BookingView, type CalendarPeriod } from './model/calendar-view'
import { createStayAgenda, filterStayAgenda, isPastStay, stayAgendaQueryFrom, type StayAgendaStatus } from './model/stay-agenda'
import { bookingPeriodQuery, bookingPeriodSchema, currentBookingPeriod, staysInBookingPeriod, type BookingPeriod } from './model/booking-period'
import { importedStayInputSchema, stayInputSchema } from '@contracts/crm'
import type { GuestSummary } from '@contracts/guests'
import { z } from 'zod'

const LazyStayCleaningForm = defineAsyncComponent(() => import('./StayCleaningForm.vue'))
const LazyStayDetailsSlideover = defineAsyncComponent(() => import('./StayDetailsSlideover.vue'))

type CalendarMember = { id: string; status: string; isVika: boolean }
type StayForm = {
  apartmentId: string
  checkInOn: string
  checkOutOn: string
  adultCount: number | ''
  childCount: number | ''
  specialRequests: string
  guestName: string
  guestPhone: string
  guestEmail: string
  guestComment: string
  serviceIds: string[]
  cashAmountEur: number | null
}
type SpecialServiceOption = { id: string; name: string; nameTranslations?: NameTranslations; iconName: string; priceEur: number; managerSharePercent: number; active: boolean }

function emptyStayForm(): StayForm {
  return { apartmentId: '', checkInOn: '', checkOutOn: '', adultCount: 1, childCount: 0, specialRequests: '', guestName: '', guestPhone: '', guestEmail: '', guestComment: '', serviceIds: [], cashAmountEur: null }
}

const user = useCurrentUser()
const userScope = useCurrentUserScope()
const route = useRoute()
const notificationState = useNotificationState()
const sofiaDate = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Europe/Sofia' })
const { locale } = useI18n()
const { formatMoney } = useMoneyFormat()
const { t } = useI18n()
const formatLocale = computed(() => locale.value === 'he' ? 'he-IL' : locale.value === 'en' ? 'en-US' : 'ru-RU')
const bookingViewStorageKey = 'aparts.calendar.booking-view'
const calendarPeriodStorageKey = 'aparts.calendar.period'
const eventsOnlyStorageKey = 'aparts.calendar.events-only'
const legacyCalendarViewStorageKey = 'aparts.calendar.view'
const agendaStatusStorageKey = 'aparts.calendar.agenda-statuses'
const allAgendaStatuses: StayAgendaStatus[] = ['arrival', 'departure', 'staying']
const agendaStatusesSchema = z.array(z.enum(['arrival', 'departure', 'staying'])).catch(() => [...allAgendaStatuses])
const bookingFiltersSchema = z.object({
  propertyScope: z.object({
    scope: z.enum(['all', 'hotel', 'apartments']).catch('all'),
    hotelId: z.string().catch('all'),
    apartmentIds: z.array(z.string()).catch([])
  }).catch(() => ({ scope: 'all' as const, hotelId: 'all', apartmentIds: [] })),
  onlyMine: z.boolean().catch(false),
  onlyVika: z.boolean().catch(false),
  showUncleaned: z.boolean().catch(true),
  uncleanedExpanded: z.boolean().catch(true),
  agendaStatuses: agendaStatusesSchema,
  period: bookingPeriodSchema.nullable().catch(null)
})
const filters = ref(bookingFiltersSchema.parse({}))
const propertyScope = computed(() => filters.value.propertyScope)
const filterStorageKey = computed(() => user.value ? `aparts.filters.v1:${user.value.organizationId}:${user.value.id}:bookings` : null)
const restoredFilterKey = ref<string | null>(null)
const agendaStatusOptions = computed(() => [
  { label: t('calendar.arrival'), value: 'arrival' as const },
  { label: t('calendar.departure'), value: 'departure' as const },
  { label: t('calendar.stays'), value: 'staying' as const }
])
const preferencesKey = 'aparts.calendar.preferences-v2'
const preferences = reactive<BookingPreferences>(restoreBookingPreferences(null, null, null, null))
const availabilityOpen = ref(false)
const bookingView = computed<BookingView>(() => {
  if (preferences.layout === 'calendar') return 'calendar'
  return availabilityOpen.value ? 'availability' : preferences.grouping
})
const selectedPeriod = computed(() => bookingView.value === 'calendar' ? null : filters.value.period)
function periodPresets() {
  const today = todayKey()
  return [
    { label: t('calendar.month'), ...currentBookingPeriod(today, 1) },
    { label: t('bookingWorkspace.quarter'), ...currentBookingPeriod(today, 3) },
    { label: t('bookingWorkspace.year'), ...currentBookingPeriod(today, 12) }
  ]
}
const selectedPeriodLabel = computed(() => {
  const period = selectedPeriod.value
  if (!period) return ''
  return new Intl.DateTimeFormat(formatLocale.value, { dateStyle: 'medium', timeZone: 'UTC' })
    .formatRange(dateFromKey(period.start), dateFromKey(period.end))
})
function applyPeriod(period: BookingPeriod | null) {
  const parsed = bookingPeriodSchema.nullable().safeParse(period)
  if (parsed.success) filters.value.period = parsed.data
}
const listByProperty = computed(() => bookingView.value === 'apartments' || bookingView.value === 'hotels')
const panelGrouping = computed(() => bookingView.value === 'hotels' ? 'hotel' : bookingView.value === 'apartments' ? 'apartment' : 'date')
const groupingOptions = computed(() => [
  { label: t('calendar.byDates'), value: 'dates' as const },
  { label: t('calendar.byApartments'), value: 'apartments' as const },
  { label: t('calendar.byHotels'), value: 'hotels' as const }
])
const calendarLayout = computed({ get: () => preferences.calendarLayout, set: value => { preferences.calendarLayout = value } })
const toolbarPopover = ref<'filters' | 'settings' | null>(null)
function setToolbarPopover(panel: 'filters' | 'settings', open: boolean) {
  if (open) toolbarPopover.value = panel
  else if (toolbarPopover.value === panel) toolbarPopover.value = null
}
const effectivePeriod = computed(() => calendarLayout.value === 'grid' ? 'month' : calendarPeriod.value)
const activeFilterCount = computed(() =>
  Number(propertyScope.value.scope !== 'all') +
  Number(filters.value.onlyMine) +
  Number(onlyVika.value) +
  Number(Boolean(selectedPeriod.value))
)
const periodOptions = computed(() => [{ label: t('calendar.month'), value: 'month' }, { label: t('calendar.week'), value: 'week' }, { label: t('calendar.day'), value: 'day' }])
const eventOptions = computed(() => [{ label: t('calendar.stays'), value: 'stays' }, { label: t('calendar.bookingsAndDepartures'), value: 'events' }])
const eventMode = computed({ get: () => eventsOnly.value ? 'events' : 'stays', set: value => { eventsOnly.value = value === 'events' } })
const calendarPeriod = computed<CalendarPeriod>({ get: () => preferences.period, set: value => { preferences.period = value } })
const eventsOnly = ref(false)
const calendarBoardRef = ref<HTMLElement | null>(null)
const calendarMonthRef = ref<HTMLElement | null>(null)
const cursor = ref(todayKey())
const open = ref(false)
const detailsOpen = ref(false)
const selectedStay = ref<Stay | null>(null)
const editingStay = ref<Stay | null>(null)
const draftGuest = ref<GuestSummary | null>(null)
const guestDialog = ref<'create' | 'choose' | null>(null)
const showManualGuestFields = ref(false)
const deleteOpen = ref(false)
const stayToDelete = ref<Stay | null>(null)
const error = ref('')
const apartmentError = ref('')
const pending = ref(false)
const expandedMonthWeeks = ref(new Set<string>())
const collapsedMonthMarkerDays = ref(new Set<string>())
let lastTodayScrollContainer: HTMLElement | null = null
let lastTodayScrollKey = ''
const form = reactive<StayForm>(emptyStayForm())
const validation = useSubmitFormValidation()
const validateStay = createFormValidator(stayInputSchema, t, { pathMap: { checkOutOn: 'checkInOn' } })
const validateImportedStay = createFormValidator(importedStayInputSchema, t, {
  pathMap: { checkOutOn: 'checkInOn' }
})
function stayFormPayload(state: StayForm) {
  if (editingStay.value?.source !== 'ical') return state
  return {
    ...state,
    adultCount: state.adultCount === '' ? null : state.adultCount,
    childCount: state.childCount === '' ? null : state.childCount
  }
}
const searchWindow = ref<FreeWindow | null>(null)
const availability = ref<InstanceType<typeof AvailabilitySearch> | null>(null)
function validate(state: StayForm) {
  const range = searchWindow.value
  if (range && (state.checkInOn < range.from || state.checkOutOn > range.to)) {
    return [{ name: 'checkInOn', message: t('availability.outside') }]
  }
  return editingStay.value?.source === 'ical' ? validateImportedStay(stayFormPayload(state)) : validateStay(state)
}
const showGuestDetails = computed(() => Boolean(user.value?.roles.some(role => ['administrator', 'manager'].includes(role))))
const showFinancialDetails = computed(() => Boolean(user.value?.roles.includes('administrator')))
const canEditStays = computed(() => Boolean(user.value?.roles.some(role => ['administrator', 'manager'].includes(role))))
const canDeleteStays = computed(() => Boolean(user.value?.roles.some(role => ['administrator', 'manager'].includes(role))))

const isAdministrator = computed(() => Boolean(user.value?.roles.includes('administrator')))
const cleaningStay = ref<Stay | null>(null)
provide(assignStayCleaningKey, stay => {
  if (isAdministrator.value && !stay.cleaning?.id) cleaningStay.value = stay
})
watch(userScope, () => { cleaningStay.value = null })
const canUseGuestDirectory = computed(() => isAdministrator.value && user.value?.guestsEnabled === true && !user.value.inSystem)
const canUseVika = computed(() => isAdministrator.value && user.value?.vikaEnabled === true)
watch([open, userScope], ([isOpen, scope], [, previousScope]) => {
  if (scope !== previousScope) open.value = false
  if (!isOpen || scope !== previousScope) {
    draftGuest.value = null
    guestDialog.value = null
    showManualGuestFields.value = false
  }
})
watch(canUseGuestDirectory, allowed => {
  if (!allowed) {
    if (draftGuest.value) error.value = t('guests.stayDirectoryUnavailable')
    draftGuest.value = null
    guestDialog.value = null
  }
})
const [
  { data: hotels },
  { data: apartments, error: apartmentsError },
  { data: members, status: membersStatus },
  { data: services }
] = await Promise.all([
  useAsyncData('calendar-hotels', () => user.value ? $fetch<Hotel[]>('/api/hotels') : Promise.resolve([]), { server: false, default: () => [], watch: [user] }),
  useAsyncData('calendar-apartments', () => user.value ? $fetch<Apartment[]>('/api/apartments') : Promise.resolve([]), { server: false, default: () => [], watch: [user] }),
  useAsyncData('calendar-users', () => canUseVika.value ? $fetch<CalendarMember[]>('/api/users') : Promise.resolve([]), { server: false, default: () => [], watch: [user] }),
  useAsyncData('calendar-services', () => user.value ? $fetch<SpecialServiceOption[]>('/api/special-services') : Promise.resolve([]), { server: false, default: () => [], watch: [user] })
])
const vikaAccount = computed(() => (members.value ?? []).find(member => member.isVika) ?? null)
const showVikaFilter = computed(() => canUseVika.value && vikaAccount.value?.id !== user.value?.id)
const onlyVika = computed({
  get: () => Boolean(showVikaFilter.value && vikaAccount.value && filters.value.onlyVika),
  set: value => { filters.value.onlyVika = value }
})
const waitingForVika = computed(() => showVikaFilter.value && filters.value.onlyVika &&
  (membersStatus.value === 'idle' || membersStatus.value === 'pending'))
const ownerFilterActive = computed(() => filters.value.onlyMine || onlyVika.value || waitingForVika.value)
const ownerFilterIds = computed(() => [
  filters.value.onlyMine ? user.value?.id : undefined,
  onlyVika.value ? vikaAccount.value?.id : undefined
].filter(id => id !== undefined))

function matchesOwnerFilters(managers: Stay['apartment']['managers']) {
  return !waitingForVika.value && ownerFilterIds.value.every(id => managers?.some(manager => manager.id === id))
}

const range = computed(() => bookingCalendarRange(calendarLayout.value, calendarPeriod.value, cursor.value))
const scopeReady = computed(() => isPropertyScopeReady(propertyScope.value))
const stayQuery = computed(() => {
  if (bookingView.value === 'availability') return null
  if (!filterStorageKey.value || restoredFilterKey.value !== filterStorageKey.value) return null
  if (waitingForVika.value) return null
  const dateQuery = bookingView.value === 'calendar'
    ? { from: addDays(range.value.from, -1), to: range.value.to }
    : selectedPeriod.value
      ? bookingPeriodQuery(selectedPeriod.value)
      : { from: stayAgendaQueryFrom(todayKey()), includeUncleaned: true }
  return {
    ...propertyScopeQuery(propertyScope.value),
    ...(filters.value.onlyMine ? { onlyMine: true } : {}),
    ...(onlyVika.value ? { onlyVika: true } : {}),
    ...dateQuery
  }
})
const { data: stays, status, error: staysError, refresh } = await useAsyncData('calendar-stays', () => {
  if (!stayQuery.value || !scopeReady.value) return Promise.resolve([] as Stay[])
  return $fetch<Stay[]>('/api/stays', { query: stayQuery.value })
}, { server: false, default: () => [], watch: [user, stayQuery] })
watch(notificationState.cleaningRevision, () => {
  if (user.value && scopeReady.value) void refresh()
})
const formServices = computed<SpecialServiceOption[]>(() => {
  const available = new Map((services.value ?? []).filter(service => service.active).map(service => [service.id, service]))
  for (const selected of editingStay.value?.services ?? []) {
    const current = (services.value ?? []).find(service => service.id === selected.specialServiceId)
    available.set(selected.specialServiceId, {
      id: selected.specialServiceId,
      name: selected.nameSnapshot,
      nameTranslations: selected.nameTranslationsSnapshot,
      iconName: selected.iconNameSnapshot,
      priceEur: selected.priceEurSnapshot,
      managerSharePercent: selected.managerSharePercentSnapshot,
      active: current?.active ?? false
    })
  }
  return [...available.values()]
})
const ownApartments = computed(() => {
  const userId = user.value?.id
  return userId ? (apartments.value ?? []).filter(apartment => apartment.managers.some(manager => manager.id === userId)) : []
})
const visibleApartments = computed(() => filterApartmentsByScope(
  (apartments.value ?? []).filter(apartment => matchesOwnerFilters(apartment.managers)),
  propertyScope.value
))
const creatableApartmentIds = computed(() => new Set(canEditStays.value ? ownApartments.value.map(apartment => apartment.id) : []))
const canCreateStays = computed(() => creatableApartmentIds.value.size > 0)
const moveDestinations = computed(() => ownApartments.value.filter(apartment =>
  apartment.status === 'active' && apartment.id !== editingStay.value?.apartmentId
))
const apartmentMoveRestriction = computed(() => {
  const stay = editingStay.value
  if (!stay) return undefined
  if (stay.hasCleaning || stay.cleaning) return 'calendar.moveHasCleaning'
  if (stay.source === 'ical') return 'calendar.moveImported'
  if (!moveDestinations.value.length) return 'calendar.moveNoDestination'
  return undefined
})
const formApartments = computed(() => {
  const stay = editingStay.value
  if (!stay) return ownApartments.value
  const currentApartment = (apartments.value ?? []).find(apartment => apartment.id === stay.apartmentId)
    ?? { ...stay.apartment, id: stay.apartmentId }
  return apartmentMoveRestriction.value ? [currentApartment] : [currentApartment, ...moveDestinations.value]
})
// Filter the last response before grouping while the updated query is loading.
const calendarStays = computed(() => {
  const { hotelId, apartmentIds } = propertyScopeQuery(propertyScope.value)
  const selectedApartments = apartmentIds ? new Set(apartmentIds) : null
  return (stays.value ?? []).filter(stay => matchesOwnerFilters(stay.apartment.managers)
    && (!hotelId || stay.apartment.hotel.id === hotelId)
    && (!selectedApartments || selectedApartments.has(stay.apartmentId)))
})
async function refreshStayDetails() {
  await refresh()
  const stayId = selectedStay.value?.id
  if (!stayId) return
  const scope = userScope.value
  const stay = (stays.value ?? []).find(stay => stay.id === stayId)
    ?? await $fetch<Stay>(`/api/stays/${encodeURIComponent(stayId)}`).catch(() => null)
  if (selectedStay.value?.id !== stayId || userScope.value !== scope) return
  if (stay) selectedStay.value = stay
  else detailsOpen.value = false
}
const currentStays = computed(() => calendarStays.value.filter(stay => !isPastStay(stay, todayKey())))
const uncleanedPastStays = computed(() => isAdministrator.value
  ? calendarStays.value.filter(stay => isPastStay(stay, todayKey()) && !stay.hasCleaning).sort((left, right) => left.checkOutOn.localeCompare(right.checkOutOn))
  : [])
const showUncleanedPanel = computed(() => scopeReady.value && !selectedPeriod.value && filters.value.showUncleaned && bookingView.value !== 'calendar' && uncleanedPastStays.value.length > 0)
const periodStays = computed(() => selectedPeriod.value ? staysInBookingPeriod(calendarStays.value, selectedPeriod.value) : [])
const weekDays = computed(() => daysBetween(range.value.from, range.value.to))
const monthDays = computed(() => daysBetween(range.value.from, range.value.to))
const monthWeeks = computed(() => Array.from({ length: Math.ceil(monthDays.value.length / 7) }, (_, index) => monthDays.value.slice(index * 7, index * 7 + 7)))
const monthWeekdayHeadings = computed(() => monthWeeks.value[0] ?? [])
const agendaDays = computed(() => filterStayAgenda(createStayAgenda(currentStays.value, todayKey()), filters.value.agendaStatuses))
const calendarDays = computed(() => calendarPeriod.value === 'day' ? [cursor.value] : weekDays.value)
const calendarEventMarkers = computed(() => createCalendarEventMarkers(calendarStays.value, calendarLayout.value === 'grid' ? monthDays.value : calendarDays.value))
const monthWeekLayouts = computed(() => assignMonthWeekLanes(
  calendarStays.value,
  monthWeeks.value.filter(week => week.length).map(week => ({ from: week[0]!, to: addDays(week[0]!, 7) }))
))
const heading = computed(() => effectivePeriod.value === 'month'
  ? new Intl.DateTimeFormat(formatLocale.value, { month: 'long', year: 'numeric', timeZone: 'Europe/Sofia' }).format(dateFromKey(cursor.value))
  : effectivePeriod.value === 'day' ? formatDate(cursor.value)
  : `${formatDate(range.value.from)} — ${formatDate(addDays(range.value.to, -1))}`)

onMounted(() => {
  try {
    const storedView = localStorage.getItem(bookingViewStorageKey)
    const storedPeriod = localStorage.getItem(calendarPeriodStorageKey)
    const storedEventsOnly = localStorage.getItem(eventsOnlyStorageKey)
    let saved: unknown = null
    try { saved = JSON.parse(localStorage.getItem(preferencesKey) ?? 'null') } catch { /* restore previous preferences */ }
    Object.assign(preferences, restoreBookingPreferences(saved, storedView, storedPeriod, localStorage.getItem(legacyCalendarViewStorageKey)))
    eventsOnly.value = storedEventsOnly === 'true'
  } catch { /* Storage is optional. */ }

  watch(preferences, value => {
    try { localStorage.setItem(preferencesKey, JSON.stringify(value)) } catch { /* Storage is optional. */ }
  }, { deep: true })

  watch(filterStorageKey, key => {
    restoredFilterKey.value = null
    let saved = bookingFiltersSchema.parse({})
    if (key) {
      try {
        const stored = localStorage.getItem(key)
        const parsed = bookingFiltersSchema.safeParse(stored === null
          ? { agendaStatuses: JSON.parse(localStorage.getItem(agendaStatusStorageKey) ?? 'null') }
          : JSON.parse(stored))
        if (parsed.success) saved = parsed.data
      } catch { /* Keep defaults. */ }
    }
    filters.value = saved
    restoredFilterKey.value = key
  }, { immediate: true, flush: 'sync' })
})

watch(eventsOnly, value => {
  if (import.meta.client) { try { localStorage.setItem(eventsOnlyStorageKey, String(value)) } catch { /* Storage is optional. */ } }
})

watch(filters, value => {
  const key = restoredFilterKey.value
  if (key) {
    try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* Storage is optional. */ }
  }
}, { deep: true, flush: 'sync' })

watch([bookingView, calendarLayout, calendarPeriod, cursor, eventsOnly, status], () => {
  void scrollCalendarToToday()
}, { flush: 'post' })

function todayKey() { return sofiaDate.format(new Date()) }
function dateFromKey(value: string) { return new Date(`${value}T12:00:00Z`) }
function addDays(value: string, amount: number) { const date = dateFromKey(value); date.setUTCDate(date.getUTCDate() + amount); return date.toISOString().slice(0, 10) }
function daysBetween(from: string, to: string) { const days: string[] = []; for (let day = from; day < to; day = addDays(day, 1)) days.push(day); return days }
function dayTone(day: string) {
  return isToday(day) ? 'calendar-tone-today' : undefined
}
function isToday(day: string) { return day === todayKey() }
function isCurrentMonth(day: string) { const current = dateFromKey(cursor.value); const date = dateFromKey(day); return current.getUTCMonth() === date.getUTCMonth() && current.getUTCFullYear() === date.getUTCFullYear() }
async function scrollCalendarToToday() {
  if (!import.meta.client || bookingView.value !== 'calendar' || effectivePeriod.value === 'day') return
  await nextTick()

  const container = calendarLayout.value === 'grid' ? calendarMonthRef.value : calendarBoardRef.value
  const target = container?.querySelector<HTMLElement>('.calendar-day-heading--today, .calendar-month-day--today, .calendar-month-date-cell--today')
  if (!container || !target) return

  const scrollKey = `${calendarLayout.value}:${effectivePeriod.value}:${cursor.value}:${eventsOnly.value}`
  if (lastTodayScrollContainer === container && lastTodayScrollKey === scrollKey) return

  const containerRect = container.getBoundingClientRect()
  const targetRect = target.getBoundingClientRect()
  const stickyApartmentWidth = calendarLayout.value === 'timeline' ? Math.min(164, container.clientWidth) : 0
  const visibleCenter = locale.value === 'he' ? (container.clientWidth - stickyApartmentWidth) / 2 : stickyApartmentWidth + (container.clientWidth - stickyApartmentWidth) / 2
  const targetCenter = targetRect.left - containerRect.left + container.scrollLeft + targetRect.width / 2
  container.scrollTo({ left: locale.value === 'he' ? Math.min(0, targetCenter - visibleCenter) : Math.max(0, targetCenter - visibleCenter), behavior: 'auto' })
  lastTodayScrollContainer = container
  lastTodayScrollKey = scrollKey
}
function weekday(day: string, short = false) { return new Intl.DateTimeFormat(formatLocale.value, { weekday: short ? 'short' : 'long', timeZone: 'Europe/Sofia' }).format(dateFromKey(day)) }
function dayNumber(day: string) { return dateFromKey(day).getUTCDate() }
function staysForApartmentWeek(apartmentId: string) { return calendarStays.value.filter(stay => stay.apartmentId === apartmentId && stay.checkInOn < range.value.to && stay.checkOutOn >= range.value.from) }
function weekSegmentsForApartment(apartmentId: string) {
  return assignMonthWeekLanes(staysForApartmentWeek(apartmentId), [range.value], Number.MAX_SAFE_INTEGER)[0]?.segments ?? []
}
function timelineRowStyle(apartmentId: string) {
  const segments = weekSegmentsForApartment(apartmentId)
  return { '--timeline-lanes': String(Math.max(1, ...segments.map(segment => segment.lane + 1))) }
}
function markersForApartmentWeek(apartmentId: string) { return calendarEventMarkers.value.filter(marker => marker.apartmentId === apartmentId) }
function isStayDateDisabled(date: DateValue) {
  if (!form.apartmentId) return false
  const day = date.toString()
  if (searchWindow.value) return day < searchWindow.value.from || day > searchWindow.value.to
  const selectedStart = form.checkInOn
  return (stays.value ?? [])
    .filter(stay => stay.apartmentId === form.apartmentId && stay.id !== editingStay.value?.id)
    .some(stay => selectedStart
      ? day > stay.checkInOn && day < stay.checkOutOn
      : day >= stay.checkInOn && day < stay.checkOutOn)
}
function weekMarkerGrid(value: string) { const dayIndex = weekDays.value.indexOf(value); return { gridColumn: `${dayIndex * 2 + 1} / span 2` } }
function monthMarkerEntries(day: string) { return calendarEventMarkers.value.filter(marker => marker.date === day) }
function agendaDateLabel(day: string) {
  return new Intl.DateTimeFormat(formatLocale.value, {
    day: 'numeric',
    month: 'long',
    timeZone: 'Europe/Sofia'
  }).format(dateFromKey(day))
}
function agendaCategory(status: StayAgendaStatus) {
  return {
    departure: { label: t('calendar.departure'), emptyLabel: t('calendar.departure'), icon: 'i-lucide-log-out' },
    arrival: { label: t('calendar.arrival'), emptyLabel: t('calendar.arrival'), icon: 'i-lucide-log-in' },
    staying: { label: t('calendar.stays'), emptyLabel: t('calendar.stays'), icon: 'i-lucide-house' }
  }[status]
}
function agendaEventCount(count: number) {
  return `${count} ${t('calendar.eventTypes').toLocaleLowerCase()}`
}
function isMonthWeekExpanded(weekKey: string) { return expandedMonthWeeks.value.has(weekKey) }
function toggleMonthWeek(weekKey: string) {
  const next = new Set(expandedMonthWeeks.value)
  if (next.has(weekKey)) next.delete(weekKey)
  else next.add(weekKey)
  expandedMonthWeeks.value = next
}
function isMonthMarkerDayExpanded(day: string) { return !collapsedMonthMarkerDays.value.has(day) }
function toggleMonthMarkerDay(day: string) {
  const next = new Set(collapsedMonthMarkerDays.value)
  if (next.has(day)) next.delete(day)
  else next.add(day)
  collapsedMonthMarkerDays.value = next
}
function monthWeekStyle(laneCount: number, expanded: boolean, hasToggle: boolean) {
  return {
    '--month-visible-lanes': String(Math.max(1, expanded ? laneCount : Math.min(3, laneCount))),
    '--month-action-height': hasToggle ? '34px' : '0px'
  }
}

function shift(direction: number) { cursor.value = shiftCalendarCursor(effectivePeriod.value, cursor.value, direction) }
function goToday() { cursor.value = todayKey(); lastTodayScrollKey = ''; void scrollCalendarToToday() }
function bookWindow({ apartmentId, window, ...values }: AvailabilityBooking) {
  if (!creatableApartmentIds.value.has(apartmentId)) return
  openCreate(apartmentId)
  searchWindow.value = window
  Object.assign(form, values)
}
function openCreate(apartmentId?: string) {
  searchWindow.value = null
  if (!canCreateStays.value || (apartmentId && !creatableApartmentIds.value.has(apartmentId))) return
  editingStay.value = null
  Object.assign(form, emptyStayForm(), { apartmentId: apartmentId ?? '' })
  validation.reset()
  error.value = ''
  apartmentError.value = ''
  open.value = true
}
function openEdit(stay: Stay) {
  searchWindow.value = null
  editingStay.value = stay
  Object.assign(form, {
    apartmentId: stay.apartmentId,
    checkInOn: stay.checkInOn,
    checkOutOn: stay.checkOutOn,
    adultCount: stay.adultCount ?? '',
    childCount: stay.childCount ?? '',
    specialRequests: stay.specialRequests ?? '',
    guestName: stay.guestName ?? '',
    guestPhone: stay.guestPhone ?? '',
    guestEmail: stay.guestEmail ?? '',
    guestComment: stay.guestComment ?? '',
    serviceIds: stay.services?.map(service => service.specialServiceId) ?? [],
    cashAmountEur: stay.cashAmountEur ?? null
  })
  validation.reset()
  error.value = ''
  apartmentError.value = ''
  open.value = true
}
function openDetails(stay: Stay) {
  selectedStay.value = stay
  detailsOpen.value = true
}
const toast = useToast()
const canOpenStayLink = computed(() => user.value?.roles.some(role => role === 'administrator' || role === 'manager'))
watch([() => route.query.stay, () => user.value?.organizationId, canOpenStayLink], async ([stayId, organizationId, allowed], _, onCleanup) => {
  if (!import.meta.client || !allowed || typeof stayId !== 'string') return
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  try {
    const stay = await $fetch<Stay>(`/api/stays/${encodeURIComponent(stayId)}`, { signal: controller.signal })
    if (!controller.signal.aborted && user.value?.organizationId === organizationId) openDetails(stay)
  } catch {
    if (!controller.signal.aborted) toast.add({ color: 'error', title: t('guests.stayError') })
  }
}, { immediate: true })

watch(() => user.value?.organizationId, (organizationId, previous) => {
  if (previous && organizationId !== previous && route.query.stay) {
    detailsOpen.value = false
    selectedStay.value = null
  }
})

function closeStayLink(open: boolean) {
  if (open || typeof route.query.stay !== 'string') return
  const { stay: _stay, ...query } = route.query
  void navigateTo({ query }, { replace: true })
}

function setServiceSelected(serviceId: string, selected: boolean | 'indeterminate') {
  if (selected === true) {
    if (!form.serviceIds.includes(serviceId)) form.serviceIds.push(serviceId)
    return
  }
  form.serviceIds = form.serviceIds.filter(id => id !== serviceId)
}
function openDelete(stay: Stay) { stayToDelete.value = stay; deleteOpen.value = true; error.value = '' }
function canDeleteBooking(stay: Stay) {
  return canDeleteStays.value && (isAdministrator.value || stay.checkInOn > todayKey())
}
function stayMenuItems(stay: Stay): DropdownMenuItem[][] {
  const items: DropdownMenuItem[] = []
  if (canEditStays.value) items.push({ label: t('calendar.editBooking'), icon: 'i-lucide-pencil', onSelect: () => openEdit(stay) })
  if (canDeleteBooking(stay)) items.push({ label: t('calendar.deleteBooking'), icon: 'i-lucide-trash-2', color: 'error', onSelect: () => openDelete(stay) })
  return items.length ? [items] : []
}
async function removeStay() {
  if (!stayToDelete.value || pending.value) return
  pending.value = true
  error.value = ''
  try {
    await $fetch(`/api/stays/${stayToDelete.value.id}`, { method: 'DELETE' })
    deleteOpen.value = false
    stayToDelete.value = null
    await Promise.all([refresh(), refreshNuxtData('calendar-ical-conflicts')])
  } catch (cause: any) {
    error.value = cause?.data?.statusMessage ?? t('common.error')
  } finally {
    pending.value = false
  }
}
async function saveStay() {
  if (pending.value || guestDialog.value) return
  pending.value = true
  error.value = ''
  apartmentError.value = ''
  const editing = editingStay.value
  const moving = editing && form.apartmentId !== editing.apartmentId
  try {
    if (editing) await $fetch(`/api/stays/${editing.id}`, {
      method: 'PATCH',
      body: { ...stayFormPayload(form), expectedApartmentId: editing.apartmentId }
    })
    else await $fetch('/api/stays', { method: 'POST', body: { ...form, guestId: draftGuest.value?.id } })
    open.value = false
    editingStay.value = null
    void availability.value?.reload()
    await Promise.all([
      editing && selectedStay.value?.id === editing.id ? refreshStayDetails() : refresh(),
      refreshNuxtData('calendar-ical-conflicts')
    ])
  } catch (cause: any) {
    const code = cause?.data?.data?.code
    if (code === 'STAY_HAS_CLEANING' && editing) {
      editingStay.value = { ...editing, hasCleaning: true }
      form.apartmentId = editing.apartmentId
      apartmentError.value = t('calendar.moveCleaningAdded')
      void refresh()
    } else if (code === 'STAY_IMPORTED' && editing) {
      editingStay.value = { ...editing, source: 'ical' }
      form.apartmentId = editing.apartmentId
    } else if (code === 'STAY_MOVE_OWN_APARTMENT') apartmentError.value = t('calendar.moveOwnApartment')
    else if (code === 'STAY_MOVE_FORBIDDEN' || (moving && cause?.status === 403)) apartmentError.value = t('calendar.moveForbidden')
    else if (code === 'STAY_APARTMENT_UNAVAILABLE') apartmentError.value = t('calendar.moveUnavailable')
    else if (code === 'STAY_CHANGED') {
      apartmentError.value = t('calendar.moveStayChanged')
      if (editing && selectedStay.value?.id === editing.id) void refreshStayDetails()
      else void refresh()
    } else if (code === 'STAY_OVERLAP' && moving) apartmentError.value = t('calendar.moveOverlap')
    else if (code === 'STAY_OVERLAP') {
      error.value = t('icalImport.dateOverlap')
      void availability.value?.reload()
    } else if (code === 'GUEST_CONTACT_CONFLICT') error.value = t('guests.contactConflict')
    else if (code === 'STAY_GUEST_NOT_FOUND') error.value = t('guests.stayGuestUnavailable')
    else if (code === 'GUEST_DIRECTORY_UNAVAILABLE') error.value = t('guests.stayDirectoryUnavailable')
    else error.value = cause?.data?.statusMessage ?? t('common.error')
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <section class="bookings-page" :class="bookingView === 'calendar' ? 'bookings-page--calendar' : 'page-wrap space-y-6'">
    <h1 v-if="bookingView === 'calendar'" class="sr-only">{{ t('calendar.title') }}</h1>
    <PageHeader v-if="bookingView !== 'calendar'" :title="t('calendar.title')">
      <template #actions>
        <div class="space-y-1 text-end">
          <div class="grid grid-cols-2 gap-2 sm:flex">
            <UButton
              class="min-h-11 justify-center whitespace-normal text-center max-sm:px-2 max-sm:text-xs"
              :variant="availabilityOpen ? 'soft' : 'outline'"
              :aria-pressed="availabilityOpen"
              @click="availabilityOpen = !availabilityOpen"
            >
              {{ t('availability.title') }}
            </UButton>
            <UButton class="min-h-11 justify-center whitespace-normal text-center max-sm:px-2 max-sm:text-xs" icon="i-lucide-plus" :disabled="!canCreateStays" @click="openCreate()">
              <span class="hidden sm:inline">{{ t('calendar.newBooking') }}</span>
              <span class="sm:hidden">{{ t('bookingWorkspace.newBooking') }}</span>
            </UButton>
          </div>
          <p v-if="!canCreateStays" class="text-xs text-[var(--color-muted)]">{{ t('calendar.noOwnedApartments') }}</p>
        </div>
      </template>
    </PageHeader>

    <IcalConflictPanel class="bookings-conflicts" :is-administrator="isAdministrator" :focus-id="typeof route.query.icalConflict === 'string' ? route.query.icalConflict : undefined" @resolved="refresh" />

    <div class="bookings-toolbar" :class="{ 'bookings-toolbar--list surface': bookingView !== 'calendar' }">
      <div class="bookings-toolbar__views" role="group" :aria-label="t('bookingWorkspace.view')">
        <UButton :variant="preferences.layout === 'list' ? 'solid' : 'ghost'" color="primary" :aria-pressed="preferences.layout === 'list'" @click="availabilityOpen = false; preferences.layout = 'list'"><span class="bookings-toolbar__label">{{ t('bookingWorkspace.list') }}</span></UButton>
        <UButton :variant="preferences.layout === 'calendar' ? 'solid' : 'ghost'" color="primary" :aria-label="t('calendar.calendar')" :aria-pressed="preferences.layout === 'calendar'" @click="availabilityOpen = false; preferences.layout = 'calendar'">
          <span class="bookings-toolbar__label bookings-toolbar__calendar-label">{{ t('calendar.calendar') }}</span>
          <UIcon name="i-lucide-calendar-days" class="bookings-toolbar__calendar-icon size-4" aria-hidden="true" />
        </UButton>
      </div>
      <template v-if="bookingView !== 'availability'">
      <USelect v-if="bookingView !== 'calendar'" v-model="preferences.grouping" :items="groupingOptions" :aria-label="t('bookingWorkspace.grouping')" :ui="{ item: 'min-h-11 cursor-pointer', itemLabel: 'text-left' }" class="bookings-toolbar__grouping" />
      <div v-else class="bookings-toolbar__subviews" role="group" :aria-label="t('bookingWorkspace.calendarLayout')">
        <UButton variant="ghost" :aria-pressed="calendarLayout === 'timeline'" @click="calendarLayout = 'timeline'">{{ t('bookingWorkspace.timeline') }}</UButton>
        <UButton variant="ghost" :aria-pressed="calendarLayout === 'grid'" @click="calendarLayout = 'grid'">{{ t('bookingWorkspace.grid') }}</UButton>
      </div>
      <div v-if="bookingView === 'calendar'" class="bookings-toolbar__navigation">
        <UButton color="neutral" variant="ghost" @click="goToday">{{ t('calendar.today') }}</UButton>
        <UButton color="neutral" variant="ghost" icon="i-lucide-chevron-left" :aria-label="t('calendar.previous')" @click="shift(-1)" />
        <p class="bookings-toolbar__date" aria-live="polite">{{ heading }}</p>
        <UButton color="neutral" variant="ghost" icon="i-lucide-chevron-right" :aria-label="t('calendar.next')" @click="shift(1)" />
      </div>
      <div v-if="bookingView === 'calendar'" class="bookings-toolbar__options">
        <USelect v-if="calendarLayout === 'timeline'" v-model="calendarPeriod" :items="periodOptions" :aria-label="t('bookingWorkspace.period')" class="bookings-toolbar__period" />
        <USelect v-model="eventMode" :items="eventOptions" :aria-label="t('bookingWorkspace.events')" class="bookings-toolbar__events" />
      </div>
      <div class="bookings-toolbar__actions">
        <UPopover
          :open="toolbarPopover === 'filters'"
          @update:open="setToolbarPopover('filters', $event)"
          :content="{ side: 'bottom', align: 'end', sideOffset: 8, collisionPadding: 12 }"
          :ui="{ content: 'bookings-toolbar-popover rounded-xl' }"
        >
          <UButton type="button" color="neutral" variant="ghost" icon="i-lucide-funnel" class="bookings-toolbar__filter" :aria-label="t('bookingWorkspace.filters')">
            <span class="bookings-action-label">{{ t('bookingWorkspace.filters') }}</span>
            <UBadge v-if="activeFilterCount" size="sm" color="primary" class="bookings-toolbar__filter-count">{{ activeFilterCount }}</UBadge>
          </UButton>
          <template #content>
            <div class="grid gap-3 p-3" :aria-label="t('bookingWorkspace.filters')" role="group">
              <PropertyScopeFilter
                v-model:scope="propertyScope.scope"
                v-model:hotel-id="propertyScope.hotelId"
                v-model:apartment-ids="propertyScope.apartmentIds"
                :hotels="hotels ?? []"
                :apartments="apartments ?? []"
                :apartments-error="Boolean(apartmentsError)"
                :scope-label="t('nav.objects')"
                stacked
                class="calendar-controls__scope"
              />
              <UFormField v-if="bookingView !== 'calendar'" :label="t('bookingWorkspace.period')">
                <DateRangeInput
                  :start="filters.period?.start"
                  :end="filters.period?.end"
                  :start-label="t('bookingWorkspace.periodStart')"
                  :end-label="t('bookingWorkspace.periodEnd')"
                  :apply-label="t('common.show')"
                  :presets="periodPresets()"
                  @apply="applyPeriod"
                />
              </UFormField>
              <div class="flex flex-wrap items-center gap-2">
                <UCheckbox v-model="filters.onlyMine" :label="t('calendar.onlyMine')" class="min-h-11" />
                <UButton v-if="showVikaFilter && (vikaAccount || membersStatus === 'success')" type="button" :color="onlyVika ? 'primary' : 'neutral'" :variant="onlyVika ? 'soft' : 'outline'" :aria-pressed="onlyVika" :disabled="!vikaAccount" @click="onlyVika = !onlyVika">
                  {{ t('calendar.onlyVika') }}
                </UButton>
                <p v-if="showVikaFilter && !vikaAccount && membersStatus === 'success'" class="w-full text-xs text-muted">{{ t('calendar.onlyVikaHint') }}</p>
              </div>
            </div>
          </template>
        </UPopover>
        <UPopover
          v-if="bookingView !== 'calendar' && !selectedPeriod && (isAdministrator || bookingView === 'dates')"
          :open="toolbarPopover === 'settings'"
          :content="{ side: 'bottom', align: 'end', sideOffset: 8, collisionPadding: 12 }"
          :ui="{ content: 'bookings-toolbar-popover rounded-xl' }"
          @update:open="setToolbarPopover('settings', $event)"
        >
          <UButton type="button" color="neutral" variant="ghost" icon="i-lucide-settings" class="min-h-11 min-w-11 justify-center" :aria-label="t('calendar.settings')" :title="t('calendar.settings')" />
          <template #content>
            <div class="grid gap-3 p-3" :aria-label="t('calendar.settings')" role="group">
              <UCheckbox v-if="isAdministrator" v-model="filters.showUncleaned" :label="t('calendarHistoryExtra.showUncleaned')" class="min-h-11" />
              <UFormField v-if="bookingView === 'dates'" :label="t('calendar.eventTypes')" class="calendar-settings__event-types">
                <USelect v-model="filters.agendaStatuses" :items="agendaStatusOptions" multiple class="w-full" />
              </UFormField>
            </div>
          </template>
        </UPopover>
        <UButton v-if="bookingView === 'calendar'" icon="i-lucide-plus" :aria-label="t('bookingWorkspace.newBooking')" :disabled="!canCreateStays" :title="!canCreateStays ? t('calendar.noOwnedApartments') : undefined" @click="openCreate()"><span class="bookings-action-label">{{ t('bookingWorkspace.newBooking') }}</span></UButton>
      </div>
      </template>
    </div>

    <AvailabilitySearch v-if="bookingView === 'availability' && userScope" :key="userScope" ref="availability"
      :scope="userScope" :apartments="apartments ?? []" :creatable="creatableApartmentIds" :today="todayKey()"
      :show-vika="Boolean(showVikaFilter && vikaAccount)" :load-error="Boolean(apartmentsError)" @book="bookWindow" />
    <div v-else-if="bookingView !== 'availability'" class="bookings-content" :class="{ 'bookings-content--calendar': bookingView === 'calendar' }">
    <div v-if="status === 'pending' || waitingForVika" class="bookings-loading grid gap-3" role="status" :aria-label="t('common.pageLoading')"><USkeleton v-for="item in 6" :key="item" class="h-20 rounded-2xl" /></div>

    <UAlert v-if="staysError" color="error" orientation="horizontal" role="alert" :description="t('common.error')"><template #actions><UButton color="error" variant="ghost" @click="refresh()">{{ t('bookingWorkspace.retry') }}</UButton></template></UAlert>
    <EmptyState v-else-if="!scopeReady" icon="i-lucide-list-filter" :title="t('calendar.chooseScope')" :description="t('scope.loadErrorDescription')" />

    <StayBookingsPanel
      v-if="showUncleanedPanel"
      v-model:expanded="filters.uncleanedExpanded"
      :stays="uncleanedPastStays"
      :title="t('calendarHistoryExtra.uncleanedTitle')"
      :group-by="panelGrouping"
      :row-variant="bookingView === 'dates' ? 'agenda' : 'apartment'"
      :can-edit="canEditStays"
      :can-delete="Boolean(user?.roles.includes('administrator'))"
      :can-manage-cleaning="isAdministrator"
      :creatable-apartment-ids="creatableApartmentIds"
      warning
      @create="openCreate"
      @open="openDetails"
      @edit="openEdit"
      @delete="openDelete"
    />

    <template v-if="selectedPeriod">
      <p class="px-1 text-sm text-[var(--color-muted)] tabular-nums">{{ selectedPeriodLabel }}</p>
      <StayBookingsPanel
        v-if="scopeReady && status === 'success' && !waitingForVika && !staysError"
        :stays="periodStays"
        :title="t('calendar.title')"
        :group-by="panelGrouping"
        :period-end="selectedPeriod.end"
        row-variant="apartment"
        :can-edit="canEditStays"
        :can-delete="canDeleteStays"
        :can-manage-cleaning="isAdministrator"
        :creatable-apartment-ids="creatableApartmentIds"
        :empty-label="t('bookingWorkspace.emptyPeriod')"
        @create="openCreate"
        @open="openDetails"
        @edit="openEdit"
        @delete="openDelete"
      />
    </template>

    <div v-else-if="bookingView === 'dates' && agendaDays.length" class="stay-agenda">
      <UCollapsible v-for="(day, dayIndex) in agendaDays" :key="day.date" as="section" :default-open="dayIndex === 0" class="stay-agenda-day surface">
        <template #default="{ open }">
          <button type="button" class="stay-agenda-day__header" :class="dayTone(day.date)">
            <div class="stay-agenda-day__date">
              <h2>
                <UBadge v-if="isToday(day.date)" color="primary" variant="solid" size="sm">{{ t('common.today') }}</UBadge>
                <UBadge v-else-if="day.date === addDays(todayKey(), 1)" color="neutral" variant="subtle" size="sm">{{ t('calendarExtra.tomorrow') }}</UBadge>
                <time :datetime="day.date">{{ agendaDateLabel(day.date) }}</time>
              </h2>
              <p class="stay-agenda-day__event-total">{{ agendaEventCount(day.totalCount) }}</p>
            </div>
            <div class="stay-agenda-day__controls">
              <div class="stay-agenda-day__summary" :aria-label="t('reports.dateAndCategory')">
                <span v-if="filters.agendaStatuses.includes('departure')" class="stay-agenda-count stay-agenda-count--departure" :aria-label="`${t('calendar.departure')}: ${day.counts.departure}`"><UIcon name="i-lucide-log-out" class="size-3.5" />{{ day.counts.departure }}</span>
                <span v-if="filters.agendaStatuses.includes('arrival')" class="stay-agenda-count stay-agenda-count--arrival" :aria-label="`${t('calendar.arrival')}: ${day.counts.arrival}`"><UIcon name="i-lucide-log-in" class="size-3.5" />{{ day.counts.arrival }}</span>
                <span v-if="filters.agendaStatuses.includes('staying')" class="stay-agenda-count stay-agenda-count--staying" :aria-label="`${t('calendar.stays')}: ${day.counts.staying}`"><UIcon name="i-lucide-house" class="size-3.5" />{{ day.counts.staying }}</span>
              </div>
              <span class="stay-agenda-day__chevron" :class="{ 'stay-agenda-day__chevron--open': open }" aria-hidden="true"><UIcon name="i-lucide-chevron-down" class="size-5" /></span>
            </div>
          </button>
        </template>
        <template #content>
          <div class="stay-agenda-day__content">
            <section v-for="category in day.categories.filter(category => category.items.length)" :key="category.status" class="stay-agenda-category" :class="`stay-agenda-category--${category.status}`">
              <header class="stay-agenda-category__header">
                <span class="stay-agenda-category__icon"><UIcon :name="agendaCategory(category.status).icon" class="size-5" /></span>
                <h3>{{ agendaCategory(category.status).label }}</h3>
                <span class="stay-agenda-category__count">{{ category.items.length }}</span>
              </header>
              <div class="stay-agenda-category__items">
                <StayBookingRow v-for="item in category.items" :key="`${day.date}-${item.stay.id}-${item.status}`" :stay="item.stay" variant="agenda" :can-edit="canEditStays" :can-delete="canDeleteStays" :can-manage-cleaning="isAdministrator" @open="openDetails" @edit="openEdit" @delete="openDelete" />
              </div>
            </section>
          </div>
        </template>
      </UCollapsible>
    </div>
    <EmptyState v-else-if="bookingView === 'dates' && !waitingForVika && !showUncleanedPanel" icon="i-lucide-calendar-check-2" :title="t(ownerFilterActive ? 'calendar.noBookings' : 'calendar.eventTypes')" :description="ownerFilterActive ? undefined : t('calendar.chooseScope')"><template #actions><UButton :disabled="!canCreateStays" @click="openCreate()">{{ t('calendar.newBooking') }}</UButton><p v-if="!canCreateStays" class="text-sm text-[var(--color-muted)]">{{ t('calendar.noOwnedApartments') }}</p></template></EmptyState>

    <ApartmentBookingsView
      v-if="!selectedPeriod && listByProperty && visibleApartments.length"
      :apartments="visibleApartments"
      :stays="currentStays"
      :group-by-hotel="bookingView === 'hotels'"
      :can-edit="canEditStays"
      :can-delete="canDeleteStays"
      :can-manage-cleaning="isAdministrator"
      :creatable-apartment-ids="creatableApartmentIds"
      @create="openCreate"
      @open="openDetails"
      @edit="openEdit"
      @delete="openDelete"
    />
    <EmptyState v-if="!selectedPeriod && listByProperty && !waitingForVika && !visibleApartments.length" icon="i-lucide-building-2" :title="t(ownerFilterActive ? 'calendar.noBookings' : 'scope.apartmentsLabel')" :description="!ownerFilterActive || apartmentsError ? t('scope.loadErrorDescription') : undefined" />

    <div v-else-if="bookingView === 'calendar' && calendarLayout === 'timeline' && scopeReady && !staysError && visibleApartments.length" ref="calendarBoardRef" class="calendar-board surface">
      <div class="calendar-week-grid booking-timeline" :class="{ 'calendar-week-grid--day': calendarPeriod === 'day' }" :style="{ '--timeline-days': String(calendarDays.length), '--timeline-day-width': calendarPeriod === 'month' ? '64px' : '88px' }">
        <div class="calendar-corner">{{ t('calendar.apartment') }}</div>
        <div class="calendar-week-headings booking-timeline__headings"><div v-for="day in calendarDays" :key="day" class="calendar-day-heading" :class="[dayTone(day), { 'calendar-day-heading--today': isToday(day) }]"><span>{{ weekday(day, true) }}</span><strong>{{ dayNumber(day) }}</strong></div></div>
        <template v-for="apartment in visibleApartments" :key="apartment.id">
          <div class="calendar-apartment-label" :style="timelineRowStyle(apartment.id)"><p class="truncate font-semibold">{{ apartment.name }}</p><p class="truncate text-xs text-[var(--color-muted)]">{{ apartment.hotel.name }}</p></div>
          <div class="calendar-week-timeline" :style="timelineRowStyle(apartment.id)">
            <div v-for="day in calendarDays" :key="`${apartment.id}-${day}`" class="calendar-slot" :class="[dayTone(day), { 'calendar-slot--today': isToday(day) }]" />
            <div class="calendar-week-events">
              <StayCalendarPopover
                v-if="!eventsOnly"
                v-for="segment in weekSegmentsForApartment(apartment.id)"
                :key="segment.stay.id"
                :stay="segment.stay"
                :context="segment.hasActualArrival ? 'arrival' : segment.hasActualDeparture && segment.endHalf - segment.startHalf === 1 ? 'departure' : 'stay'"
                :left-label="showGuestDetails ? segment.stay.guestName ?? '' : ''"
                event-class="calendar-stay calendar-stay-bar calendar-week-stay"
                :event-style="staySegmentGridStyle(segment)"
                :continues-left="segment.continuesLeft"
                :continues-right="segment.continuesRight"
                :show-guest-details="showGuestDetails"
                :show-financial-details="showFinancialDetails"
                :can-edit="canEditStays"
                :can-delete="canDeleteBooking(segment.stay)"
                :can-manage-cleaning="user?.roles.includes('administrator')"
                @edit="openEdit"
                @delete="openDelete"
              />
              <template v-else>
                <CalendarEventMarker
                  v-for="marker in markersForApartmentWeek(apartment.id)"
                  :key="`${apartment.id}-${marker.date}`"
                  :marker="marker"
                  class="calendar-week-marker"
                  :style="weekMarkerGrid(marker.date)"
                  :show-guest-details="showGuestDetails"
                  :show-financial-details="showFinancialDetails"
                  :can-edit="canEditStays"
                  :can-delete-booking="canDeleteBooking"
                  :can-manage-cleaning="user?.roles.includes('administrator')"
                  @edit="openEdit"
                  @delete="openDelete"
                />
              </template>
            </div>
          </div>
        </template>
      </div>
    </div>
    <EmptyState v-else-if="bookingView === 'calendar' && calendarLayout === 'timeline' && scopeReady && !waitingForVika && !staysError" icon="i-lucide-building-2" :title="t(ownerFilterActive ? 'calendar.noBookings' : 'scope.apartmentsLabel')" :description="!ownerFilterActive || apartmentsError ? t('scope.loadErrorDescription') : undefined" />

    <div v-else-if="bookingView === 'calendar' && calendarLayout === 'grid' && scopeReady && !waitingForVika && !staysError" ref="calendarMonthRef" class="calendar-month surface">
      <div class="calendar-month-content">
        <div class="calendar-month-heading"><span v-for="day in monthWeekdayHeadings" :key="day">{{ weekday(day, true) }}</span></div>

        <template v-if="eventsOnly">
          <div v-for="(week, weekIndex) in monthWeeks" :key="`markers-${weekIndex}`" class="calendar-month-week calendar-month-week--markers">
            <div v-for="day in week" :key="day" class="calendar-month-day" :class="[dayTone(day), { 'calendar-month-day--muted': !isCurrentMonth(day), 'calendar-month-day--today': isToday(day) }]">
              <span class="calendar-month-date">{{ dayNumber(day) }}</span>
              <div class="mt-2 space-y-1">
                <CalendarEventMarker
                  v-for="(marker, markerIndex) in monthMarkerEntries(day)"
                  v-show="isMonthMarkerDayExpanded(day) || markerIndex < 3"
                  :key="`${marker.apartmentId}-${day}`"
                  :marker="marker"
                  class="calendar-month-event"
                  :show-guest-details="showGuestDetails"
                  :show-financial-details="showFinancialDetails"
                  :can-edit="canEditStays"
                  :can-delete-booking="canDeleteBooking"
                  :can-manage-cleaning="user?.roles.includes('administrator')"
                  @edit="openEdit"
                  @delete="openDelete"
                />
                <button
                  v-if="monthMarkerEntries(day).length > 3"
                  type="button"
                  class="calendar-marker-more active:scale-[0.96] transition-transform"
                  :aria-expanded="isMonthMarkerDayExpanded(day)"
                  @click="toggleMonthMarkerDay(day)"
                >
                  {{ isMonthMarkerDayExpanded(day) ? t('common.hide') : `${t('common.more')} ${monthMarkerEntries(day).length - 3}` }}
                </button>
              </div>
            </div>
          </div>
        </template>

        <template v-else>
          <section
            v-for="(layout, weekIndex) in monthWeekLayouts"
            :key="layout.key"
            class="calendar-month-week-row"
            :class="{ 'calendar-month-week-row--expanded': isMonthWeekExpanded(layout.key) }"
          >
            <div class="calendar-month-dates">
              <div v-for="day in monthWeeks[weekIndex]" :key="day" class="calendar-month-date-cell" :class="[dayTone(day), { 'calendar-month-date-cell--muted': !isCurrentMonth(day), 'calendar-month-date-cell--today': isToday(day) }]">
                <span class="calendar-month-date">{{ dayNumber(day) }}</span>
              </div>
            </div>
            <div
              class="calendar-month-tracks"
              :style="monthWeekStyle(layout.laneCount, isMonthWeekExpanded(layout.key), layout.hiddenStayCount > 0)"
            >
              <div class="calendar-month-track-grid" aria-hidden="true">
                <span v-for="day in monthWeeks[weekIndex]" :key="day" :class="[dayTone(day), { 'calendar-month-track-grid__day--muted': !isCurrentMonth(day), 'calendar-month-track-grid__day--today': isToday(day) }]" />
              </div>
              <div class="calendar-month-events">
                <StayCalendarPopover
                  v-for="segment in layout.segments"
                  v-show="isMonthWeekExpanded(layout.key) || segment.lane < 3"
                  :key="`${layout.key}-${segment.stay.id}`"
                  :stay="segment.stay"
                  :context="segment.hasActualArrival ? 'arrival' : segment.hasActualDeparture && segment.endHalf - segment.startHalf === 1 ? 'departure' : 'stay'"
                  :left-label="segment.stay.apartment.name"
                  :right-label="segment.hasActualDeparture ? segment.stay.apartment.name : ''"
                  event-class="calendar-stay calendar-stay-bar calendar-month-stay"
                  :event-style="staySegmentGridStyle(segment)"
                  :continues-left="segment.continuesLeft"
                  :continues-right="segment.continuesRight"
                  :show-guest-details="showGuestDetails"
                  :show-financial-details="showFinancialDetails"
                  :can-edit="canEditStays"
                  :can-delete="canDeleteBooking(segment.stay)"
                  :can-manage-cleaning="user?.roles.includes('administrator')"
                  @edit="openEdit"
                  @delete="openDelete"
                />
              </div>
              <button v-if="layout.hiddenStayCount > 0" type="button" class="calendar-more" @click="toggleMonthWeek(layout.key)">
                {{ isMonthWeekExpanded(layout.key) ? t('common.hide') : `${t('common.more')} ${layout.hiddenStayCount}` }}
              </button>
            </div>
          </section>
        </template>
      </div>
    </div>

    <div v-if="bookingView === 'calendar' && eventsOnly" class="calendar-events-legend" role="list" :aria-label="t('calendar.bookingsAndDepartures')">
      <span class="calendar-events-legend__item" role="listitem"><span class="calendar-events-legend__swatch calendar-events-legend__swatch--arrival" aria-hidden="true" />{{ t('calendar.arrivals') }}</span>
      <span class="calendar-events-legend__item" role="listitem"><span class="calendar-events-legend__swatch calendar-events-legend__swatch--departure" aria-hidden="true" />{{ t('calendar.departures') }}</span>
    </div>

    </div>

    <LazyStayCleaningForm
      v-if="isAdministrator && cleaningStay"
      :stay="cleaningStay"
      :apartments="apartments ?? []"
      @close="cleaningStay = null"
      @saved="refreshStayDetails"
    />
    <LazyStayDetailsSlideover v-if="detailsOpen" v-model:open="detailsOpen" :stay="selectedStay" :can-edit="canEditStays" :can-delete="Boolean(selectedStay && canDeleteBooking(selectedStay))" :can-manage-cleaning="Boolean(user?.roles.includes('administrator'))" :show-service-prices="showFinancialDetails" @update:open="closeStayLink" @edit="openEdit" @delete="openDelete" @saved="refreshStayDetails" />

    <ResponsiveFormDialog confirm-outside-close v-model:open="open" :title="editingStay ? t('calendar.editBooking') : t('calendar.newStay')" :modal="true" :overlay="true" :dismissible="!pending && !guestDialog">
      <template #body>
        <UForm :key="validation.formKey.value" id="stay-form" :state="form" :validate="validate" :validate-on="validation.validateOn.value" novalidate class="form-grid stay-form-grid" @error="validation.onError" @submit="saveStay">
          <UFormField name="apartmentId" :label="t('calendar.apartment')" :help="apartmentMoveRestriction ? t(apartmentMoveRestriction) : undefined">
            <ApartmentSelect
              v-model="form.apartmentId"
              :apartments="formApartments"
              :disabled="Boolean(searchWindow || apartmentMoveRestriction) || pending"
              @update:model-value="apartmentError = ''"
            />
          </UFormField>
          <UAlert v-if="apartmentError" role="alert" color="error" variant="soft" :description="apartmentError" />
          <UFormField name="checkInOn" :error-pattern="/^check(In|Out)On$/" :label="t('calendar.stayPeriod')"><DateRangeInput v-model:start="form.checkInOn" v-model:end="form.checkOutOn" :is-date-disabled="isStayDateDisabled" /></UFormField>
          <p class="text-sm text-[var(--color-muted)]">{{ t('calendar.departureFree') }}</p>
          <div class="grid grid-cols-2 gap-3">
            <UFormField name="adultCount" :label="t('calendar.adults')"><UInput v-model.number="form.adultCount" type="number" min="1" /></UFormField>
            <UFormField name="childCount" :label="t('calendar.children')"><UInput v-model.number="form.childCount" type="number" min="0" /></UFormField>
          </div>
          <USeparator />
          <StayGuestSelection v-if="open && !editingStay && canUseGuestDirectory" :key="userScope ?? ''" v-model="draftGuest" v-model:dialog="guestDialog" :scope="userScope" :disabled="pending" />
          <div v-else-if="editingStay || showManualGuestFields" class="grid gap-3 sm:grid-cols-2">
            <UFormField name="guestName" :label="t('guests.name')"><UInput v-model="form.guestName" autocomplete="name" class="w-full" :ui="{ base: 'min-h-11' }" /></UFormField>
            <UFormField name="guestPhone" :label="t('common.phone')"><UInput v-model="form.guestPhone" type="tel" autocomplete="tel" class="w-full" :ui="{ base: 'min-h-11' }" /></UFormField>
            <UFormField name="guestEmail" label="Email"><UInput v-model="form.guestEmail" type="email" autocomplete="email" class="w-full" :ui="{ base: 'min-h-11' }" /></UFormField>
          </div>
          <UButton v-else type="button" color="neutral" variant="outline" icon="i-lucide-user-plus" class="min-h-11 justify-self-start" :disabled="pending" @click="showManualGuestFields = true">{{ t('guests.enterStayGuest') }}</UButton>
          <UFormField name="guestComment" :label="t(editingStay ? 'calendar.guestComment' : 'calendar.bookingComment')"><UTextarea v-model="form.guestComment" class="w-full" /></UFormField>
          <div v-if="formServices.length" class="stay-form-services py-1">
            <p class="font-semibold">{{ t('calendar.extraServices') }}</p>
            <label v-for="service in formServices" :key="service.id" class="mt-1 flex min-h-11 items-center justify-between gap-3 text-sm">
              <span class="flex items-center gap-3">
                <UCheckbox :model-value="form.serviceIds.includes(service.id)" :value="service.id" @update:model-value="setServiceSelected(service.id, $event)" />
                <span>{{ localizedName(service.name, service.nameTranslations, locale) }} <span v-if="!service.active" class="text-[var(--color-muted)]">({{ t('calendar.unavailable') }})</span></span>
              </span>
              <span v-if="showFinancialDetails" class="font-semibold tabular-nums">{{ formatMoney(service.priceEur) }}</span>
            </label>
          </div>
          <UFormField name="cashAmountEur" :label="t('calendar.cash')"><MoneyInput v-model="form.cashAmountEur" /></UFormField>
          <UAlert v-if="error" color="error" variant="soft" :description="error" />
        </UForm>
      </template>
      <template #footer>
        <div class="form-actions form-actions--footer">
          <UButton type="button" color="neutral" variant="ghost" :disabled="pending || Boolean(guestDialog)" @click="open = false">{{ t('calendar.cancel') }}</UButton>
          <UButton type="submit" form="stay-form" :loading="pending" :disabled="Boolean(guestDialog)">{{ editingStay ? t('calendar.saveChanges') : t('calendar.create') }}</UButton>
        </div>
      </template>
    </ResponsiveFormDialog>

    <DeleteConfirmModal v-model:open="deleteOpen" :title="t('calendar.deleteBooking')" :description="t(stayToDelete?.source === 'ical' ? 'icalImport.deleteBookingWarning' : 'calendar.deleteWarning')" :loading="pending" :error="error" @confirm="removeStay" />
  </section>
</template>

<style scoped>
.calendar-controls__scope :deep(.property-scope-filter__apartment-field) {
  grid-column: 1 / -1;
}
.stay-form-services {
  position: relative;
  isolation: isolate;
}
.stay-form-services::before {
  position: absolute;
  z-index: -1;
  inset: -0.25rem -0.5rem;
  border-radius: 0.75rem;
  background: var(--color-surface-muted);
  pointer-events: none;
  content: '';
}
</style>
