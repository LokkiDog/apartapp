<script setup lang="ts">
import type { BookingStay, DashboardBookings } from '@contracts/dashboard-bookings'
import { useI18n } from 'vue-i18n'
import { formatDate } from '#fsd/shared/lib'
import { StatusBadge } from '#fsd/shared/ui'

defineProps<{ stays?: BookingStay[]; available?: DashboardBookings['available']; date: string; hideEventLabel?: boolean }>()
const { t } = useI18n()
</script>

<template>
  <div class="divide-y divide-[var(--color-line)] text-sm">
    <NuxtLink v-for="stay in stays" :key="stay.id" :to="{ path: '/calendar', query: { stay: stay.id } }"
      class="flex min-h-11 cursor-pointer flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 hover:bg-muted focus-visible:bg-muted active:bg-accented">
      <div class="min-w-0 break-words">
        <p class="font-semibold">{{ stay.apartment.name }} · {{ stay.apartment.hotel }}</p>
        <p>{{ stay.guestName || t('bookingHome.noName') }} · {{ stay.guestCount === null ? t('operations.unknownGuests') : t('operations.guestsCount', { count: stay.guestCount }) }}</p>
        <p class="text-muted">{{ formatDate(stay.checkInOn) }} – {{ formatDate(stay.checkOutOn) }}</p>
      </div>
      <div v-if="stay.checkInOn === date || !hideEventLabel" class="flex flex-wrap items-center gap-2">
        <span v-if="stay.checkOutOn === date">{{ t('calendar.departure') }}</span>
        <template v-if="stay.checkInOn === date">
          <span v-if="!hideEventLabel">{{ t('calendar.arrival') }}</span>
          <StatusBadge :label="t('operations.states.' + stay.preparation)" :tone="stay.preparation === 'completed' ? 'success' : stay.preparation === 'assigned' || stay.preparation === 'in_progress' ? 'info' : 'warning'" />
        </template>
      </div>
    </NuxtLink>
    <div v-for="a in available" :key="a.id" class="flex flex-wrap justify-between gap-1 px-3 py-3">
      <strong>{{ a.name }} · {{ a.hotel }}</strong>
      <span class="text-muted">{{ a.next ? t('bookingHome.next', { date: formatDate(a.next), count: a.nights }) : t('bookingHome.noNext') }}</span>
    </div>
    <p v-if="!stays?.length && !available?.length" class="px-3 py-3 text-muted">{{ t(available ? 'bookingHome.noneFree' : 'bookingHome.empty') }}</p>
  </div>
</template>
