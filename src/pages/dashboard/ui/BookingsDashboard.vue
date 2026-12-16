<script setup lang="ts">
import type { DashboardBookings } from '@contracts/dashboard-bookings'
import { useI18n } from 'vue-i18n'
import { formatDate } from '#fsd/shared/lib'
import { MetricTile } from '#fsd/shared/ui'
import BookingRows from './BookingRows.vue'

const props = defineProps<{ data: DashboardBookings }>()
const { t, locale } = useI18n()
const today = computed(() => props.data.days[0]!)
const metrics = computed(() => [
  { key: 'arrivals', value: today.value.arrivals, icon: 'i-lucide-log-in' },
  { key: 'departures', value: today.value.departures, icon: 'i-lucide-log-out' },
  { key: 'occupied', value: today.value.occupied, icon: 'i-lucide-bed-double' },
  { key: 'free', value: props.data.available.length, icon: 'i-lucide-key-round' }
] as const)
const selected = ref<typeof metrics.value[number]['key'] | null>(null)
const period = ref(0)
const expanded = ref('')
const eventTypes = [
  { key: 'arrivals', field: 'checkInOn', icon: 'i-lucide-log-in' },
  { key: 'departures', field: 'checkOutOn', icon: 'i-lucide-log-out' }
] as const
const eventType = ref<typeof eventTypes[number]>(eventTypes[0])
const selectedDay = computed(() => props.data.days[period.value]!)
const events = computed(() => props.data.stays.filter(stay => stay[eventType.value.field] === selectedDay.value.date))
const staysOn = (date: string) => props.data.stays.filter(s => s.checkInOn <= date && s.checkOutOn >= date)
const selectedStays = computed(() => props.data.stays.filter(s => {
  const date = props.data.today
  if (selected.value === 'arrivals') return s.checkInOn === date
  if (selected.value === 'departures') return s.checkOutOn === date
  return s.checkInOn <= date && s.checkOutOn > date
}))
const attention = computed(() => props.data.stays.flatMap(s => {
  if (s.checkInOn < props.data.today) return []
  const reasons = []
  if (s.turnover && s.checkInOn === props.data.today) reasons.push(t('operations.turnovers'))
  if (s.preparation === 'unknown' || s.preparation === 'unassigned') reasons.push(t('operations.states.' + s.preparation))
  else if (s.checkInOn === props.data.today && s.preparation !== 'completed') reasons.push(t('operations.reasons.preparation'))
  return reasons.length ? [{ stay: s, text: reasons.join(' · ') }] : []
}))
function dayLabel(date: string) {
  return date === props.data.today ? t('operations.today') :
    new Intl.DateTimeFormat(locale.value, { weekday: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(date))
}
</script>

<template>
  <div class="space-y-4">
    <div class="operations-today-metrics">
      <button v-for="metric in metrics" :key="metric.key" type="button" class="dashboard-metric-link cursor-pointer text-start"
        :aria-expanded="selected === metric.key" @click="selected = selected === metric.key ? null : metric.key">
        <MetricTile :label="t('bookingHome.' + metric.key)" :value="metric.value" :icon="metric.icon" :tone="selected === metric.key ? 'primary' : 'neutral'" />
      </button>
    </div>
    <section v-if="selected" class="surface p-2">
      <h3 class="px-3 py-2 font-semibold">{{ t('bookingHome.' + selected) }}</h3>
      <BookingRows v-if="selected === 'free'" :available="data.available" :date="data.today" />
      <BookingRows v-else :stays="selectedStays" :date="data.today" />
    </section>
    <section class="surface space-y-2 p-4">
      <div class="flex flex-wrap justify-between gap-2">
        <h3 class="font-semibold">{{ t('bookingHome.occupancy') }}</h3>
        <span class="tabular-nums">{{ t('bookingHome.ratio', { occupied: today.occupied, total: data.total }) }} · <strong>{{ today.occupancy }}%</strong></span>
      </div>
      <div class="h-2 overflow-hidden rounded-full bg-accented"><div class="h-full rounded-full bg-primary" :style="{ width: today.occupancy + '%' }" /></div>
    </section>
    <section v-if="attention.length || data.conflicts.length" class="surface p-2">
      <h3 class="px-3 py-2 font-semibold text-[var(--tone-warning-ink)]">{{ t('operations.attention') }}</h3>
      <NuxtLink v-for="c in data.conflicts" :key="'conflict-' + c.id" class="row" :to="{ path: '/calendar', query: { icalConflict: c.id } }">
        <strong>{{ c.apartment.name }} · {{ c.apartment.hotel }}</strong>
        <span>{{ t('bookingHome.conflict') }}</span>
      </NuxtLink>
      <NuxtLink v-for="{ stay, text } in attention" :key="stay.id" class="row" :to="{ path: '/calendar', query: { stay: stay.id } }">
        <strong>{{ stay.apartment.name }} · {{ stay.apartment.hotel }} · {{ formatDate(stay.checkInOn) }}</strong>
        <span>{{ text }}</span>
      </NuxtLink>
    </section>
    <section class="surface p-2">
      <div class="flex flex-wrap items-center justify-between gap-2 px-3 py-1">
        <h3 class="font-semibold">{{ t('bookingHome.events') }}</h3>
        <div class="flex gap-1">
          <UButton v-for="(label, index) in [t('operations.today'), t('bookingHome.tomorrow')]" :key="index" class="min-h-11" :aria-pressed="period === index" :variant="period === index ? 'soft' : 'ghost'" @click="period = index">{{ label }}</UButton>
        </div>
      </div>
      <div class="mx-2 my-1 grid max-w-72 grid-cols-2 gap-1 rounded-xl bg-[var(--color-surface-muted)] p-1"
        role="group" :aria-label="t('bookingHome.events')">
        <UButton v-for="item in eventTypes" :key="item.key" color="neutral" variant="ghost"
          class="event-choice min-h-11 cursor-pointer justify-center gap-1.5 px-2 tabular-nums"
          :icon="item.icon" :aria-pressed="eventType.key === item.key" @click="eventType = item">
          {{ t('bookingHome.' + item.key) }} · {{ selectedDay[item.key] }}
        </UButton>
      </div>
      <BookingRows :stays="events" :date="selectedDay.date" hide-event-label />
    </section>
    <section class="surface p-2">
      <h3 class="px-3 py-2 text-lg font-semibold">{{ t('operations.week') }}</h3>
      <div class="week text-muted font-medium">
        <span>{{ t('operations.day') }}</span><span>{{ t('bookingHome.arrivals') }}</span>
        <span>{{ t('bookingHome.departures') }}</span><span>{{ t('bookingHome.inHouse') }}</span>
        <span class="week-occupancy">{{ t('bookingHome.occupancy') }}</span>
      </div>
      <div v-for="day in data.days" :key="day.date" class="border-t border-[var(--color-line)]">
        <button type="button" class="row week tabular-nums" :aria-expanded="expanded === day.date" @click="expanded = expanded === day.date ? '' : day.date">
          <span>{{ dayLabel(day.date) }}</span><span>{{ day.arrivals }}</span><span>{{ day.departures }}</span>
          <span>{{ day.occupied }}</span>
          <span class="week-occupancy">{{ day.occupancy }}%</span>
          <UIcon :name="expanded === day.date ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'" />
        </button>
        <BookingRows v-if="expanded === day.date" :date="day.date" :stays="staysOn(day.date)" />
      </div>
    </section>
    <section class="surface p-2">
      <h3 class="px-3 py-2 font-semibold">{{ t('bookingHome.available') }}</h3>
      <BookingRows :available="data.available" :date="data.today" />
    </section>
  </div>
</template>

<style scoped>
.event-choice { color: var(--color-muted); }
.event-choice[aria-pressed="true"] {
  color: var(--color-primary);
  background-color: var(--color-surface);
  box-shadow: inset 0 0 0 1px var(--color-line), var(--shadow-surface);
}
.event-choice:hover, .event-choice:focus-visible { background-color: var(--color-primary-soft); }
.event-choice:active { background-color: var(--color-line); }
.dashboard-metric-link[aria-expanded="true"] { border-radius: 16px; box-shadow: 0 0 0 2px var(--color-primary); }
.row { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 4px; width: 100%; min-height: 44px; padding: 8px 12px; border-radius: 10px; font-size: 14px; cursor: pointer; }
.row:hover, .row:focus-visible { background-color: var(--color-surface-muted); }
.row:active { background-color: var(--color-line); }
.week {
  display: grid;
  grid-template-columns: 1.2fr 1fr 1fr 1.45fr 16px;
  align-items: center;
  gap: 4px;
  padding: 8px;
  text-align: center;
  font-size: clamp(12px, 3.6vw, 14px);
}
.week > :first-child { text-align: start; }
.row.week { font-size: clamp(14px, 4vw, 16px); }
.week-occupancy { display: none; }
@media (min-width: 1024px) {
  .week { grid-template-columns: 1.25fr repeat(4, 1fr) 16px; }
  .week-occupancy { display: block; }
}
</style>
