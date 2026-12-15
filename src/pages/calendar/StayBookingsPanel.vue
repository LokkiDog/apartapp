<script setup lang="ts">
import type { Stay } from '#fsd/entities/stay'
import { formatDate, getFormatLocale } from '#fsd/shared/lib'
import { bookingPeriodMonth } from './model/booking-period'
import ApartmentBookingsView from './ApartmentBookingsView.vue'
import StayBookingRow from './StayBookingRow.vue'
import { useI18n } from 'vue-i18n'

const props = defineProps<{
  stays: Stay[]
  title: string
  groupBy: 'date' | 'apartment' | 'hotel'
  rowVariant: 'agenda' | 'apartment'
  canEdit: boolean
  canDelete: boolean
  canManageCleaning?: boolean
  creatableApartmentIds?: ReadonlySet<string>
  emptyLabel?: string
  warning?: boolean
  periodEnd?: string
}>()
const expanded = defineModel<boolean>('expanded', { default: true })
const emit = defineEmits<{ create: [apartmentId: string]; open: [stay: Stay]; edit: [stay: Stay]; delete: [stay: Stay] }>()
const { t, locale } = useI18n()
const monthFormatter = computed(() => new Intl.DateTimeFormat(locale.value || getFormatLocale(), {
  month: 'long', year: 'numeric', timeZone: 'UTC'
}))

const groups = computed(() => {
  const grouped = new Map<string, { key: string; label: string; stays: Stay[] }>()
  if (props.groupBy !== 'date') return []
  for (const stay of props.stays) {
    const month = props.periodEnd ? bookingPeriodMonth(stay.checkOutOn, props.periodEnd) : null
    const key = month ?? stay.checkOutOn
    let group = grouped.get(key)
    if (!group) {
      const label = month
        ? monthFormatter.value.format(new Date(`${month}-01T12:00:00Z`))
        : formatDate(stay.checkOutOn)
      group = { key, label, stays: [] }
      grouped.set(key, group)
    }
    group.stays.push(stay)
  }
  return [...grouped.values()]
})

</script>

<template>
  <section class="stay-bookings-panel surface" :class="{ 'stay-bookings-panel--warning': warning }">
    <UCollapsible v-model:open="expanded">
      <template #default="{ open }">
        <button type="button" class="stay-bookings-panel__header stay-bookings-panel__header--toggle" :aria-label="title">
          <span class="stay-bookings-panel__title"><span>{{ title }}</span><span class="stay-bookings-panel__count">{{ stays.length }}</span></span>
          <UIcon name="i-lucide-chevron-down" class="stay-bookings-panel__chevron" :class="{ 'stay-bookings-panel__chevron--open': open }" aria-hidden="true" />
        </button>
      </template>
      <template #content>
        <ApartmentBookingsView
          v-if="groupBy !== 'date' && stays.length"
          :stays="stays"
          :group-by-hotel="groupBy === 'hotel'"
          :can-edit="canEdit"
          :can-delete="canDelete"
          :can-manage-cleaning="canManageCleaning"
          :creatable-apartment-ids="creatableApartmentIds"
          @create="emit('create', $event)"
          @open="emit('open', $event)"
          @edit="emit('edit', $event)"
          @delete="emit('delete', $event)"
        />
        <div v-else-if="groups.length" class="stay-bookings-panel__groups">
          <section v-for="group in groups" :key="group.key" class="stay-bookings-panel__group">
            <h3 class="stay-bookings-panel__group-title">{{ group.label }}</h3>
            <div :class="rowVariant === 'agenda' ? 'stay-bookings-panel__agenda-items' : 'apartment-bookings__items'">
              <StayBookingRow v-for="stay in group.stays" :key="stay.id" :stay="stay" :variant="rowVariant" :can-edit="canEdit" :can-delete="canDelete" :can-manage-cleaning="canManageCleaning ?? false" @open="emit('open', $event)" @edit="emit('edit', $event)" @delete="emit('delete', $event)" />
            </div>
          </section>
        </div>
        <p v-else class="stay-bookings-panel__empty">{{ emptyLabel ?? t('calendarExtra.noBookings') }}</p>
      </template>
    </UCollapsible>
  </section>
</template>
