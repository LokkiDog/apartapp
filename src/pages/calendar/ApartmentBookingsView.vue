<script setup lang="ts">
import type { Apartment } from '#fsd/entities/apartment'
import type { Stay } from '#fsd/entities/stay'
import StayBookingRow from './StayBookingRow.vue'
import { bookingsForApartment } from './model/calendar-view'
import { CollapsibleContent, CollapsibleRoot, CollapsibleTrigger } from 'reka-ui'
import { useI18n } from 'vue-i18n'

type BookingApartment = Pick<Apartment, 'id' | 'name' | 'hotel'>
type ApartmentGroup = { apartment: BookingApartment; stays: Stay[] }

const props = defineProps<{
  apartments?: BookingApartment[]
  stays: Stay[]
  groupByHotel?: boolean
  canEdit: boolean
  canDelete: boolean
  canManageCleaning?: boolean
  creatableApartmentIds?: ReadonlySet<string>
}>()
const emit = defineEmits<{ create: [apartmentId: string]; open: [stay: Stay]; edit: [stay: Stay]; delete: [stay: Stay] }>()
const { t, locale } = useI18n()

const groups = computed<ApartmentGroup[]>(() => {
  if (props.apartments) {
    return props.apartments.map(apartment => ({ apartment, stays: bookingsForApartment(props.stays, apartment.id) }))
  }

  // History and warnings list only apartments represented in the supplied stays.
  const byApartment = new Map<string, ApartmentGroup>()
  for (const stay of props.stays) {
    const group = byApartment.get(stay.apartmentId) ?? { apartment: { ...stay.apartment, id: stay.apartmentId }, stays: [] }
    group.stays.push(stay)
    byApartment.set(stay.apartmentId, group)
  }
  return [...byApartment.values()]
})

const sections = computed(() => {
  if (!props.groupByHotel) return [{ id: 'apartments', hotelName: null, groups: groups.value }]

  const byHotel = new Map<string, { id: string; hotelName: string; groups: ApartmentGroup[] }>()
  for (const group of groups.value) {
    const { id, name } = group.apartment.hotel
    const section = byHotel.get(id) ?? { id, hotelName: name, groups: [] }
    section.groups.push(group)
    byHotel.set(id, section)
  }
  return [...byHotel.values()].sort((left, right) => left.hotelName.localeCompare(right.hotelName, locale.value) || left.id.localeCompare(right.id))
})
</script>

<template>
  <div v-if="groups.length" class="apartment-bookings" :class="{ 'apartment-bookings--by-hotel': groupByHotel }">
    <component :is="groupByHotel ? 'section' : 'div'" v-for="section in sections" :key="section.id" class="apartment-bookings__section">
      <component :is="apartments ? 'h2' : 'h3'" v-if="groupByHotel" class="apartment-bookings__hotel">{{ section.hotelName }}</component>
      <CollapsibleRoot v-for="group in section.groups" :key="group.apartment.id" v-slot="{ open }" as="section" :default-open="Boolean(group.stays.length)" class="apartment-bookings__group surface">
        <div class="apartment-bookings__heading">
          <CollapsibleTrigger type="button" class="apartment-bookings__header">
            <span class="min-w-0 truncate font-semibold"><span v-if="!groupByHotel" class="font-normal text-[var(--color-muted)]">{{ group.apartment.hotel.name }} · </span>{{ group.apartment.name }}</span>
            <span class="apartment-bookings__header-side"><span class="apartment-bookings__count">{{ group.stays.length }}</span><UIcon name="i-lucide-chevron-down" class="apartment-bookings__chevron" :class="{ 'apartment-bookings__chevron--open': open }" aria-hidden="true" /></span>
          </CollapsibleTrigger>
          <UButton
            v-if="creatableApartmentIds?.has(group.apartment.id)"
            type="button"
            color="primary"
            variant="ghost"
            icon="i-lucide-plus"
            class="apartment-bookings__create size-11 shrink-0 justify-center p-0"
            :aria-label="t('bookingWorkspace.newBookingForApartment', { apartment: group.apartment.name })"
            @click="emit('create', group.apartment.id)"
          />
        </div>
        <CollapsibleContent class="data-[state=open]:animate-[collapsible-down_200ms_ease-out] data-[state=closed]:animate-[collapsible-up_200ms_ease-out] data-[state=closed]:overflow-hidden motion-reduce:animate-none">
          <div v-if="group.stays.length" class="apartment-bookings__items">
            <StayBookingRow v-for="stay in group.stays" :key="stay.id" :stay="stay" variant="apartment" :can-edit="canEdit" :can-delete="canDelete" :can-manage-cleaning="canManageCleaning ?? false" @open="emit('open', $event)" @edit="emit('edit', $event)" @delete="emit('delete', $event)" />
          </div>
          <p v-else class="apartment-bookings__empty">{{ t('calendarExtra.noBookings') }}</p>
        </CollapsibleContent>
      </CollapsibleRoot>
    </component>
  </div>
</template>
