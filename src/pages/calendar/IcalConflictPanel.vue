<script setup lang="ts">
import { useCurrentUser } from '#fsd/shared/auth'
import { StatusBadge } from '#fsd/shared/ui'
import { formatDate, useMoneyFormat } from '#fsd/shared/lib'
import { useI18n } from 'vue-i18n'

const props = defineProps<{ isAdministrator: boolean; focusId?: string }>()
const emit = defineEmits<{ resolved: [] }>()
const { public: { brand } } = useRuntimeConfig()
const user = useCurrentUser()
const { t } = useI18n()
const { formatMoney } = useMoneyFormat()
type CleaningSummary = { id: string; status: string; scheduledOn: string; cleaners: string[]; problems: { id: string; description: string; resolvedAt: string | null }[]; attachments: string[]; inventoryReports: { name: string; usedQuantity: string }[]; cashTask: { id: string; title: string; status: string; expectedAmountEur: string; collectedAmountEur: string | null; receivedAmountEur: string | null; receivedAt: string | null } | null; financial: { type: string; amountEur: number; occurredOn: string; description: string }[]; inventoryMovements: { type: string; quantity: string }[] } | null
type ConflictDates = { checkInOn: string; checkOutOn: string }
type ConflictLocation = { id: string; apartmentName: string; hotelName: string }
type Overlap = ConflictLocation & { kind: 'overlap'; status: 'open' | 'needs_admin'; importedStay: ConflictDates & { icalSummary: string | null; cleaning: CleaningSummary }; existingStay: ConflictDates & { guestName: string; cleaning: CleaningSummary } }
type DateChange = ConflictLocation & { kind: 'date_change'; local: ConflictDates; remote: ConflictDates }
type Conflict = Overlap | DateChange
type OverlapDecision = 'same' | 'different' | 'keep_aparts'
type DateDecision = 'keep_local_dates' | 'accept_booking_dates'
const { data: conflicts, refresh } = await useAsyncData('calendar-ical-conflicts', () =>
  user.value?.roles.some(role => role === 'administrator' || role === 'manager')
    ? $fetch<Conflict[]>('/api/calendar-import/conflicts')
    : Promise.resolve([]),
{ server: false, default: () => [], watch: [user] })
const busy = ref<{ id: string; decision: OverlapDecision | DateDecision } | null>(null)
const error = ref<{ conflictId: string; message: string } | null>(null)
const targetCleaning = reactive<Record<string, string>>({})
function cleaningEntries(conflict: Overlap) { return [{ label: t('icalImport.bookingCalendar'), cleaning: conflict.importedStay.cleaning }, { label: t('icalImport.bookingAparts', { brand: brand.shortName }), cleaning: conflict.existingStay.cleaning }] }
function cleaningStatusLabel(status: string) { return ({ unassigned: t('calendarExtra.cleaningUnassigned'), assigned: t('calendarExtra.cleaningAssigned'), in_progress: t('calendarExtra.cleaningInProgress'), completed: t('calendarExtra.cleaningCompleted'), canceled: t('calendarExtra.cleaningCanceled') } as Record<string, string>)[status] ?? status }
function resolveOverlap(conflict: Overlap, decision: OverlapDecision) {
  return resolve(conflict.id, { decision, targetCleaningId: targetCleaning[conflict.id] })
}
function resolveDates(conflict: DateChange, decision: DateDecision) {
  return resolve(conflict.id, { decision, local: conflict.local, remote: conflict.remote })
}
async function resolve(id: string, body: { decision: OverlapDecision; targetCleaningId?: string } | { decision: DateDecision; local: ConflictDates; remote: ConflictDates }) {
  if (busy.value) return
  busy.value = { id, decision: body.decision }
  error.value = null
  try {
    await $fetch(`/api/calendar-import/conflicts/${id}`, { method: 'POST', body })
    await refresh()
    emit('resolved')
  } catch (failure: any) {
    const code = failure?.data?.data?.code
    const message = code === 'STAY_OVERLAP' ? t('icalImport.dateOverlap')
      : code === 'ICAL_DATES_CHANGED' ? t('icalImport.dateConflictChanged')
      : failure?.data?.statusMessage || t('common.error')
    error.value = { conflictId: id, message }
    await refresh()
  } finally {
    busy.value = null
  }
}
watch(conflicts, rows => {
  for (const conflict of rows) {
    if (conflict.kind === 'overlap' && !targetCleaning[conflict.id] && conflict.importedStay.cleaning && conflict.existingStay.cleaning) {
      targetCleaning[conflict.id] = conflict.existingStay.cleaning.id
    }
  }
}, { immediate: true })
watch(() => props.focusId, () => refresh())
const focusedConflictId = computed(() => conflicts.value.find(conflict => conflict.id === props.focusId)?.id)
onMounted(() => {
  watch(focusedConflictId, id => {
    if (id) document.getElementById(`ical-conflict-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, { immediate: true, flush: 'post' })
})
</script>

<template>
  <section v-if="conflicts.length" class="space-y-3" :aria-label="t('icalImport.conflicts')">
    <article v-for="conflict in conflicts" :id="`ical-conflict-${conflict.id}`" :key="conflict.id" class="surface space-y-3 border-s-4 border-warning p-4">
      <header class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="font-semibold">{{ t(conflict.kind === 'date_change' ? 'icalImport.dateConflictTitle' : 'icalImport.conflictTitle', { hotel: conflict.hotelName, apartment: conflict.apartmentName }) }}</h2>
        <StatusBadge v-if="conflict.kind === 'overlap' && conflict.status === 'needs_admin'" tone="warning" :label="t('icalImport.adminReview')" />
      </header>
      <template v-if="conflict.kind === 'date_change'">
        <dl class="grid gap-3 sm:grid-cols-2">
          <div class="rounded-md bg-[var(--color-surface-muted)] p-3">
            <dt class="text-sm text-[var(--color-muted)]">{{ t('icalImport.bookingAparts', { brand: brand.shortName }) }}</dt>
            <dd>{{ formatDate(conflict.local.checkInOn) }} → {{ formatDate(conflict.local.checkOutOn) }}</dd>
          </div>
          <div class="rounded-md bg-[var(--color-surface-muted)] p-3">
            <dt class="text-sm text-[var(--color-muted)]">{{ t('icalImport.bookingCalendar') }}</dt>
            <dd>{{ formatDate(conflict.remote.checkInOn) }} → {{ formatDate(conflict.remote.checkOutOn) }}</dd>
          </div>
        </dl>
        <div class="flex flex-wrap gap-2">
          <UButton class="min-h-11" color="neutral" variant="soft" :loading="busy?.id === conflict.id && busy?.decision === 'keep_local_dates'" :disabled="Boolean(busy)" @click="resolveDates(conflict, 'keep_local_dates')">{{ t('icalImport.keepLocalDates') }}</UButton>
          <UButton class="min-h-11" :loading="busy?.id === conflict.id && busy?.decision === 'accept_booking_dates'" :disabled="Boolean(busy)" @click="resolveDates(conflict, 'accept_booking_dates')">{{ t('icalImport.acceptBookingDates') }}</UButton>
        </div>
      </template>
      <template v-else>
        <div class="grid gap-3 sm:grid-cols-2">
          <div class="rounded-md bg-[var(--color-surface-muted)] p-3"><p class="text-xs text-[var(--color-muted)]">{{ t('icalImport.bookingCalendar') }}</p><p class="font-medium">{{ conflict.importedStay.icalSummary || t('icalImport.bookingCalendar') }}</p><p>{{ formatDate(conflict.importedStay.checkInOn) }} → {{ formatDate(conflict.importedStay.checkOutOn) }}</p><p class="text-sm">{{ t('icalImport.guestsEnteredSeparately') }}</p></div>
          <div class="rounded-md bg-[var(--color-surface-muted)] p-3"><p class="text-xs text-[var(--color-muted)]">{{ t('icalImport.bookingAparts', { brand: brand.shortName }) }}</p><p class="font-medium">{{ conflict.existingStay.guestName || t('icalImport.bookingAparts', { brand: brand.shortName }) }}</p><p>{{ formatDate(conflict.existingStay.checkInOn) }} → {{ formatDate(conflict.existingStay.checkOutOn) }}</p></div>
        </div>
        <div v-for="entry in cleaningEntries(conflict)" :key="entry.label" class="rounded-md border border-[var(--color-line)] p-3 text-sm">
          <p class="font-medium">{{ entry.label }} · {{ entry.cleaning ? cleaningStatusLabel(entry.cleaning.status) : t('icalImport.noCleaning') }}</p>
          <template v-if="entry.cleaning">
            <p>{{ t('icalImport.cleaners') }}: {{ entry.cleaning.cleaners.join(', ') || '—' }} · {{ t('icalImport.problems') }}: {{ entry.cleaning.problems.length }} · {{ t('icalImport.attachments') }}: {{ entry.cleaning.attachments.join(', ') || '—' }}</p>
            <p>{{ t('icalImport.inventory') }}: {{ entry.cleaning.inventoryReports.map(item => `${item.name} × ${item.usedQuantity}`).join(', ') || '—' }} · {{ t('icalImport.cashTask') }}: {{ entry.cleaning.cashTask ? `${entry.cleaning.cashTask.title} · ${entry.cleaning.cashTask.status} · ${formatMoney(Number(entry.cleaning.cashTask.expectedAmountEur))}` : '—' }}</p>
            <ul v-if="entry.cleaning.financial.length" class="mt-1 list-inside list-disc text-[var(--color-muted)]"><li v-for="(row, index) in entry.cleaning.financial" :key="`${row.type}-${index}`">{{ row.description }} · {{ formatMoney(row.amountEur) }} · {{ row.occurredOn }}</li></ul>
            <ul v-if="entry.cleaning.problems.length" class="mt-1 list-inside list-disc text-[var(--color-muted)]"><li v-for="problem in entry.cleaning.problems" :key="problem.id">{{ problem.description }}</li></ul>
          </template>
        </div>
        <p v-if="conflict.status === 'needs_admin' && !isAdministrator" class="text-sm text-[var(--color-muted)]">{{ t('icalImport.waitAdmin') }}</p>
        <div v-else class="flex flex-wrap gap-2">
          <USelect v-if="isAdministrator && conflict.importedStay.cleaning && conflict.existingStay.cleaning" v-model="targetCleaning[conflict.id]" :items="[{ label: t('icalImport.bookingCalendar'), value: conflict.importedStay.cleaning.id }, { label: t('icalImport.bookingAparts', { brand: brand.shortName }), value: conflict.existingStay.cleaning.id }]" class="min-w-48" />
          <UButton :loading="busy?.id === conflict.id && busy?.decision === 'same'" :disabled="Boolean(busy)" @click="resolveOverlap(conflict, 'same')">{{ t('icalImport.same') }}</UButton>
          <UButton color="neutral" variant="soft" :loading="busy?.id === conflict.id && busy?.decision === 'different'" :disabled="Boolean(busy)" @click="resolveOverlap(conflict, 'different')">{{ t('icalImport.different') }}</UButton>
          <UButton color="neutral" variant="ghost" :loading="busy?.id === conflict.id && busy?.decision === 'keep_aparts'" :disabled="Boolean(busy)" @click="resolveOverlap(conflict, 'keep_aparts')">{{ t('icalImport.keepAparts', { brand: brand.shortName }) }}</UButton>
        </div>
        <p v-if="conflict.status === 'open'" class="text-xs text-[var(--color-muted)]">{{ t('icalImport.bookingStaysActive', { brand: brand.shortName }) }}</p>
      </template>
      <UAlert v-if="error?.conflictId === conflict.id" color="error" role="alert" :description="error.message" />
    </article>
  </section>
</template>
