<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import { inject } from 'vue'
import type { Stay } from '#fsd/entities/stay'
import { formatDate, useMoneyFormat, getFormatLocale } from '#fsd/shared/lib'
import { useCurrentUser } from '#fsd/shared/auth'
import StayServiceIcons from './StayServiceIcons.vue'
import { assignStayCleaningKey, stayCleaningHref, stayCleaningPresentation } from './model/stay-cleaning'
import { useI18n } from 'vue-i18n'

const assignCleaning = inject(assignStayCleaningKey)
const props = defineProps<{
  stay: Stay
  variant: 'agenda' | 'apartment'
  canEdit: boolean
  canDelete: boolean
  canManageCleaning: boolean
}>()
const emit = defineEmits<{ open: [stay: Stay]; edit: [stay: Stay]; delete: [stay: Stay] }>()
const { t, locale } = useI18n()
const { formatMoney } = useMoneyFormat()
const user = useCurrentUser()

function guestBreakdownLabel(stay: Stay) {
  if (stay.adultCount === null || stay.childCount === null) return t('icalImport.guestsMissing')
  const adults = `${t('calendar.adults')}: ${stay.adultCount}`
  return stay.childCount > 0 ? `${adults} · ${t('calendar.children')}: ${stay.childCount}` : adults
}

const bookingDates = computed(() => {
  const { checkInOn, checkOutOn } = props.stay
  const first = new Date(`${checkInOn}T12:00:00Z`)
  const last = new Date(`${checkOutOn}T12:00:00Z`)
  const format = new Intl.DateTimeFormat(locale.value, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Sofia' })
  return checkOutOn < checkInOn ? `${format.format(first)} → ${format.format(last)}` : format.formatRange(first, last)
})

function compactDate(value: string) {
  return new Intl.DateTimeFormat(getFormatLocale(), { day: '2-digit', month: '2-digit', year: '2-digit', timeZone: 'Europe/Sofia' }).format(new Date(`${value}T12:00:00Z`))
}

function commentLabel(stay: Stay) {
  return stay.guestComment?.trim() ?? ''
}

function cashLabel(stay: Stay) {
  return typeof stay.cashAmountEur === 'number' && stay.cashAmountEur > 0 ? `${t('calendarExtra.cashShort')}: ${formatMoney(stay.cashAmountEur)}` : ''
}

function menuItems(stay: Stay): DropdownMenuItem[][] {
  const items: DropdownMenuItem[] = []
  if (props.canEdit) items.push({ label: t('calendar.editBooking'), icon: 'i-lucide-pencil', onSelect: () => emit('edit', stay) })
  const isAdministrator = user.value?.roles.includes('administrator') ?? false
  const today = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Europe/Sofia' }).format(new Date())
  if (props.canDelete && (isAdministrator || stay.checkInOn > today)) items.push({ label: t('calendar.deleteBooking'), icon: 'i-lucide-trash-2', color: 'error', onSelect: () => emit('delete', stay) })
  return items.length ? [items] : []
}
</script>

<template>
  <article v-if="variant === 'agenda'" class="stay-agenda-item">
    <button type="button" class="booking-row-open" :aria-label="t('calendarExtra.openBooking', { apartment: stay.apartment.name })" @click="emit('open', stay)" />
    <div class="stay-agenda-item__content">
      <div class="stay-agenda-item__title-row">
        <p class="stay-agenda-item__apartment"><span>{{ stay.apartment.hotel.name }} ·</span> {{ stay.apartment.name }}</p>
        <StayServiceIcons :services="stay.services" :cash-amount-eur="stay.cashAmountEur" :cash-task-state="stay.cashTaskState" />
      </div>
      <p class="stay-agenda-item__meta">
        <span v-if="stay.adultCount === null || stay.childCount === null">{{ t('icalImport.guestsMissing') }}</span>
        <template v-else>
          <span>{{ t('calendar.adults') }}:&nbsp;<strong>{{ stay.adultCount }}</strong></span>
          <span v-if="stay.childCount > 0">{{ t('calendar.children') }}:&nbsp;<strong>{{ stay.childCount }}</strong></span>
        </template>
        <span class="stay-agenda-item__date-group"><span aria-hidden="true">·</span><strong>{{ bookingDates }}</strong></span>
        <span v-if="stay.guestName" class="stay-agenda-item__guest-name" :title="stay.guestName">{{ stay.guestName }}</span>
      </p>
    </div>
    <div class="stay-agenda-item__actions">
      <ULink v-if="canManageCleaning" raw :to="stayCleaningHref(stay)" @click="!stay.cleaning?.id && assignCleaning?.(stay)" class="stay-cleaning-indicator" :class="stayCleaningPresentation(stay, t).className" :title="stayCleaningPresentation(stay, t).label" :aria-label="stayCleaningPresentation(stay, t).label"><UIcon :name="stayCleaningPresentation(stay, t).icon" class="size-4" /></ULink>
      <UDropdownMenu v-if="menuItems(stay).length" :items="menuItems(stay)" :content="{ align: 'end' }" :modal="false"><UButton color="neutral" variant="ghost" icon="i-lucide-ellipsis-vertical" :aria-label="`${t('calendar.editBooking')} ${stay.apartment.name}`" class="stay-agenda-action active:scale-[0.96] transition-transform" /></UDropdownMenu>
    </div>
  </article>

  <article v-else class="apartment-bookings__item">
    <button type="button" class="booking-row-open" :aria-label="t('calendarExtra.openBooking', { apartment: stay.apartment.name })" @click="emit('open', stay)" />
    <div class="apartment-bookings__item-content">
      <div class="apartment-bookings__item-title">
        <span class="apartment-bookings__booking-dates"><span class="apartment-bookings__booking-dates-full">{{ formatDate(stay.checkInOn) }} → {{ formatDate(stay.checkOutOn) }}</span><span class="apartment-bookings__booking-dates-compact">{{ compactDate(stay.checkInOn) }} → {{ compactDate(stay.checkOutOn) }}</span></span>
        <span class="apartment-bookings__item-meta"><span class="apartment-bookings__guest-count">{{ guestBreakdownLabel(stay) }}</span><StayServiceIcons :services="stay.services" :cash-amount-eur="stay.cashAmountEur" :cash-task-state="stay.cashTaskState" /></span>
      </div>
      <p v-if="commentLabel(stay) || cashLabel(stay)" class="apartment-bookings__details">
        <span v-if="commentLabel(stay)" class="apartment-bookings__comment">{{ commentLabel(stay) }}</span>
        <span v-if="commentLabel(stay) && cashLabel(stay)" class="apartment-bookings__separator" aria-hidden="true">·</span>
        <span v-if="cashLabel(stay)" class="apartment-bookings__cash">{{ cashLabel(stay) }}</span>
      </p>
    </div>
    <div class="apartment-bookings__actions">
      <ULink v-if="canManageCleaning" raw :to="stayCleaningHref(stay)" @click="!stay.cleaning?.id && assignCleaning?.(stay)" class="stay-cleaning-indicator" :class="stayCleaningPresentation(stay, t).className" :title="stayCleaningPresentation(stay, t).label" :aria-label="stayCleaningPresentation(stay, t).label"><UIcon :name="stayCleaningPresentation(stay, t).icon" class="size-4" /></ULink>
      <UDropdownMenu v-if="menuItems(stay).length" :items="menuItems(stay)" :content="{ align: 'end' }" :modal="false"><UButton color="neutral" variant="ghost" icon="i-lucide-ellipsis-vertical" :aria-label="`${t('calendarExtra.bookingActions')}: ${stay.apartment.name}`" class="min-h-11 min-w-11 active:scale-[0.96] transition-transform" /></UDropdownMenu>
    </div>
  </article>
</template>
