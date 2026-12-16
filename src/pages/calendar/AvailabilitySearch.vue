<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { availabilitySchema, offsetDate, nightCount, type AvailabilityBooking, type AvailabilityQuery, type AvailabilityResult } from '@contracts/availability'
import { amenityCodes } from '@contracts/amenities'
import type { Apartment } from '#fsd/entities/apartment'
import { DateRangeInput } from '#fsd/shared/ui'
import { useCurrentUser } from '#fsd/shared/auth'
import { bookingForWindow, orderedWindows, type SearchOrder, type SearchRow } from './model/availability'

const props = defineProps<{
  apartments: Apartment[]; creatable: Set<string>; scope: string; today: string; showVika: boolean; loadError: boolean
}>()
const emit = defineEmits<{ book: [booking: AvailabilityBooking] }>()
const { t, locale } = useI18n()
const user = useCurrentUser()
const storageKey = 'aparts.availability.v2:' + props.scope
function defaults() {
  return availabilitySchema.parse({ from: props.today, to: offsetDate(props.today, 7), mode: 'exact', adultCount: 1, childCount: 0 })
}
function restore() {
  try {
    const saved = availabilitySchema.safeParse(JSON.parse(sessionStorage.getItem(storageKey) ?? 'null'))
    if (saved.success && saved.data.from >= props.today) return saved.data
  } catch { /* Storage can be unavailable. */ }
  return defaults()
}
const form = reactive<Omit<AvailabilityQuery, 'nights'> & { nights?: number | '' }>(restore())
const more = ref(false)
const attempted = ref(false)
const query = ref<AvailabilityQuery | null>(null)
const selected = ref<string[]>([])
const order = ref<SearchOrder>('arrival')
const copied = ref(false)
const copyError = ref(false)
const mobile = ref(false)
onMounted(() => {
  const media = window.matchMedia('(max-width: 767px)')
  const update = () => { mobile.value = media.matches }
  update()
  media.addEventListener('change', update)
  onBeforeUnmount(() => media.removeEventListener('change', update))
})

const { data, status, error, refresh, clear } = await useAsyncData('availability:' + props.scope, () => {
  if (!query.value || !user.value) return Promise.resolve([] as AvailabilityResult[])
  return $fetch<AvailabilityResult[]>('/api/stays/availability', { method: 'POST', body: query.value })
}, { server: false, immediate: false, default: () => [], watch: [user] })

function invalidate() {
  query.value = null
  attempted.value = false
  clear()
  selected.value = []
}
watch(form, invalidate, { flush: 'sync' })
watch([selected, order, locale], () => { copied.value = false; copyError.value = false })
function reload() {
  selected.value = []
  if (query.value) return refresh()
}
defineExpose({ reload })
function search(shift: AvailabilityQuery['shift'] = 0) {
  attempted.value = true
  const parsed = availabilitySchema.safeParse({
    ...form, shift, rooms: form.rooms || 0, childCount: form.childCount || 0,
    nights: form.mode === 'flexible' && form.nights !== '' ? form.nights : undefined
  })
  if (!parsed.success || parsed.data.from < props.today) return
  query.value = parsed.data
  try { sessionStorage.setItem(storageKey, JSON.stringify({ ...parsed.data, shift: 0 })) } catch { /* Optional storage. */ }
  void reload()
}
function reset() {
  Object.assign(form, defaults(), { nights: undefined })
  invalidate()
  try { sessionStorage.removeItem(storageKey) } catch { /* Optional storage. */ }
}

const active = computed(() => props.apartments.filter(a => a.status === 'active'))
function options(values: { id: string; name: string }[]) {
  return [...new Map(values.map(a => [a.id, { label: a.name, value: a.id }])).values()]
    .sort((a, b) => a.label.localeCompare(b.label, locale.value, { numeric: true }))
}
const hotels = computed(() => options(active.value.map(a => a.hotel)))
const types = computed(() => options(active.value.flatMap(a => a.type ? [a.type] : [])))
const apartments = computed(() => options(active.value.map(a => ({ id: a.id, name: a.hotel.name + ' · ' + a.name }))))
const amenities = computed(() => amenityCodes.map(value => ({ value, label: t('publication.amenity.' + value) })))
const filterCount = computed(() => [form.rooms, form.onlyMine, form.onlyVika, form.hotelIds.length,
  form.typeIds.length, form.apartmentIds.length, form.amenities.length].filter(Boolean).length)
const menuUi = { base: 'min-h-11 w-full text-left', item: 'min-h-11 px-3 py-2 cursor-pointer', itemLabel: 'text-left' }
const sortOptions = computed(() => (['arrival', 'duration', 'hotel'] as const).map(value => ({ value, label: t('availability.' + value) })))
const rows = computed(() => orderedWindows(data.value, order.value, locale.value, mobile.value))
const formatter = computed(() => new Intl.DateTimeFormat(locale.value, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }))
function dates(from: string, to: string) {
  return formatter.value.formatRange(new Date(from), new Date(to))
}
function nights(count: number) {
  return t('guests.nights.' + new Intl.PluralRules(locale.value).select(count), { count })
}
function facilities(a: AvailabilityResult) {
  const required = form.amenities
  return [...required, ...a.amenities.filter(code => !required.includes(code))].slice(0, Math.max(4, required.length))
    .map(code => t('publication.amenity.' + code)).join(', ')
}
function toggle(row: SearchRow, checked: boolean | 'indeterminate') {
  selected.value = checked === true ? [...selected.value, row.key] : selected.value.filter(k => k !== row.key)
}
const offer = computed(() => {
  const q = query.value
  if (!q) return ''
  const lines = rows.value.filter(row => selected.value.includes(row.key)).map(row => {
    const a = row.apartment
    const { checkInOn, checkOutOn } = bookingForWindow(row, q)
    return [a.hotel + ' · ' + a.name, dates(checkInOn, checkOutOn) + ', ' + nights(nightCount(checkInOn, checkOutOn)),
      [t('availability.capacity', { count: a.capacity }), facilities(a)].filter(Boolean).join(', '), a.url].filter(Boolean).join('\n')
  })
  return [t('availability.intro'), ...lines].join('\n\n')
})
async function copyOffer() {
  try {
    await navigator.clipboard.writeText(offer.value)
    copied.value = true
    copyError.value = false
  } catch { copyError.value = true }
}
</script>

<template>
  <div class="grid min-w-0 gap-4">
    <form class="surface grid min-w-0 grid-cols-1 gap-3 p-3" @submit.prevent="search()">
      <div class="flex gap-1" role="group" :aria-label="t('availability.title')">
        <UButton v-for="mode in (['exact', 'flexible'] as const)" :key="mode" type="button" class="min-h-11 flex-1 justify-center sm:flex-none"
          :variant="form.mode === mode ? 'soft' : 'ghost'" :aria-pressed="form.mode === mode" @click="form.mode = mode">{{ t('availability.' + mode) }}</UButton>
      </div>
      <div class="grid grid-cols-3 items-end gap-2 lg:grid-cols-6">
        <UFormField :label="t('bookingWorkspace.period')" class="col-span-3">
          <DateRangeInput v-model:start="form.from" v-model:end="form.to" :is-date-disabled="day => day.toString() < today" />
        </UFormField>
        <UFormField :label="t(form.mode === 'flexible' ? 'availability.minimum' : 'availability.nights')">
          <UInput v-if="form.mode === 'flexible'" v-model.number="form.nights" type="number" min="1" placeholder="1" class="w-full" :ui="{ base: 'min-h-11' }" />
          <output v-else class="flex min-h-11 items-center px-2 tabular-nums">{{ form.to > form.from && form.from ? nightCount(form.from, form.to) : '—' }}</output>
        </UFormField>
        <UFormField :label="t('calendar.adults')"><UInput v-model.number="form.adultCount" type="number" required min="1" max="50" class="w-full" :ui="{ base: 'min-h-11' }" /></UFormField>
        <UFormField :label="t('calendar.children')"><UInput v-model.number="form.childCount" type="number" min="0" max="50" class="w-full" :ui="{ base: 'min-h-11' }" /></UFormField>
      </div>
      <div class="min-w-0 grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3" :class="more ? 'grid' : 'hidden md:grid'">
        <UFormField :label="t('nav.hotels')" class="min-w-0"><USelectMenu v-model="form.hotelIds" multiple value-key="value" :items="hotels" :placeholder="t('availability.any')" :ui="menuUi" /></UFormField>
        <UFormField :label="t('availability.types')" class="min-w-0"><USelectMenu v-model="form.typeIds" multiple value-key="value" :items="types" :placeholder="t('availability.any')" :ui="menuUi" /></UFormField>
        <UFormField :label="t('nav.apartments')" class="min-w-0"><USelectMenu v-model="form.apartmentIds" multiple value-key="value" :items="apartments" :placeholder="t('availability.any')" :ui="menuUi" /></UFormField>
        <UFormField :label="t('publication.amenities')" class="min-w-0"><USelectMenu v-model="form.amenities" multiple value-key="value" :items="amenities" :placeholder="t('availability.any')" :ui="menuUi" /></UFormField>
        <UFormField :label="t('availability.rooms')"><UInput v-model.number="form.rooms" type="number" min="0" class="w-full" :ui="{ base: 'min-h-11' }" /></UFormField>
        <div class="flex flex-wrap items-end gap-x-3">
          <UCheckbox variant="card" v-model="form.onlyMine" :label="t('calendar.onlyMine')" class="min-h-11 items-center" />
          <UCheckbox v-if="showVika || form.onlyVika" variant="card" v-model="form.onlyVika" :label="t('calendar.onlyVika')" class="min-h-11 items-center" />
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-1">
        <UButton type="button" color="neutral" variant="ghost" class="min-h-11 md:hidden" icon="i-lucide-funnel" :aria-expanded="more" @click="more = !more">{{ t('bookingWorkspace.filters') }} {{ filterCount || '' }}</UButton>
        <UButton type="button" color="neutral" variant="ghost" class="min-h-11" @click="reset">{{ t('apartments.resetFilters') }}</UButton>
        <UButton type="submit" class="ms-auto min-h-11" icon="i-lucide-search" :loading="status === 'pending'">{{ t('availability.search') }}</UButton>
      </div>
      <p v-if="attempted && !query" role="alert" class="text-error">{{ t('availability.invalid') }}</p>
      <p v-if="loadError" role="alert" class="text-error">{{ t('scope.loadErrorDescription') }}</p>
    </form>

    <UAlert v-if="error" color="error" :title="t('common.error')" />
    <section v-if="query && status === 'success'" class="surface min-w-0 p-3">
      <div v-if="query.mode === 'exact' && (!rows.length || query.shift)" class="mb-2 flex flex-wrap items-center gap-2">
        <span>{{ t('availability.nearby') }}</span>
        <UButton v-for="shift in ([3, 7, 14] as const)" :key="shift" class="min-h-11 min-w-11 justify-center"
          :variant="query.shift === shift ? 'solid' : 'outline'" :aria-pressed="query.shift === shift" @click="search(shift)">±{{ shift }}</UButton>
      </div>
      <p v-if="!rows.length" role="status" class="py-3 text-muted">{{ t('availability.empty') }}</p>
      <template v-else>
        <div class="flex flex-wrap items-center gap-2 pb-2">
          <h2 role="status" class="me-auto font-semibold">{{ t('availability.found', { rooms: data.length, periods: rows.length }) }}</h2>
          <USelect v-model="order" :items="sortOptions" :aria-label="t('apartments.sort')" :ui="menuUi" class="min-h-11 w-full md:w-52" />
          <UButton v-if="selected.length" class="min-h-11" icon="i-lucide-copy" @click="copyOffer">{{ copied ? t('availability.copied') : t('availability.copy') }} ({{ selected.length }})</UButton>
        </div>
        <UTextarea v-if="copyError" readonly :model-value="offer" autoresize class="w-full" :aria-label="t('availability.copy')" />
        <template v-for="(row, index) in rows" :key="row.key">
          <div v-if="!mobile || rows[index - 1]?.apartment.id !== row.apartment.id" class="border-t border-[var(--color-line)]" />
          <div class="result">
            <div v-if="!mobile || rows[index - 1]?.apartment.id !== row.apartment.id" class="min-w-0 py-2">
              <h3 class="font-medium">{{ row.apartment.hotel }} · {{ row.apartment.name }}</h3>
              <p class="text-sm text-muted">{{ row.apartment.type }} · {{ t('availability.capacity', { count: row.apartment.capacity }) }} · {{ t('apartments.rooms') }} {{ row.apartment.rooms }}</p>
              <p v-if="row.apartment.amenities.length" class="text-sm text-muted">{{ facilities(row.apartment) }}</p>
            </div>
            <div class="flex items-center">
              <UCheckbox as="label" :model-value="selected.includes(row.key)" :aria-label="t('availability.select') + ' ' + row.apartment.name + ' ' + dates(row.window.from, row.window.to)" class="min-h-11 min-w-11 cursor-pointer items-center justify-center active:bg-accented" @update:model-value="toggle(row, $event)" />
              <button type="button" class="period" :disabled="!creatable.has(row.apartment.id)" :title="!creatable.has(row.apartment.id) ? t('availability.readOnly') : undefined" @click="emit('book', bookingForWindow(row, query))">
                <span>{{ dates(row.window.from, row.window.to) }}</span>
                <span class="ms-auto shrink-0">{{ nights(row.window.nights) }}</span>
                <UIcon v-if="creatable.has(row.apartment.id)" name="i-lucide-chevron-right" class="shrink-0 rtl:rotate-180" />
              </button>
            </div>
          </div>
        </template>
      </template>
    </section>
  </div>
</template>

<style scoped>
.result { display: grid; align-items: center; overflow-wrap: anywhere; }
.period {
  display: flex;
  align-items: center;
  flex: 1;
  gap: 8px;
  min-height: 44px;
  padding: 6px 8px;
  border-radius: 10px;
  text-align: start;
  font-variant-numeric: tabular-nums;
}
.period:enabled { color: var(--color-primary); cursor: pointer; }
.period:enabled:is(:hover, :focus-visible) { background: var(--color-surface-muted); }
.period:enabled:active { background: var(--color-primary-soft); }
@media (min-width: 768px) {
  .result { grid-template-columns: 1fr 1fr; gap: 16px; }
}
</style>
