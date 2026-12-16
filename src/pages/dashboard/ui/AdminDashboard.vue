<script setup lang="ts">
import type { DashboardPreference, DashboardBookings } from '@contracts/dashboard-bookings'
import type { DashboardOperationsResponse } from '@contracts/dashboard-operations'
import { useI18n } from 'vue-i18n'
import { useCurrentUser } from '#fsd/shared/auth'
import { useNotificationState } from '#fsd/features/manage-notifications'
import { formatDateTime } from '#fsd/shared/lib'

const OperationsDashboard = defineAsyncComponent(() => import('./OperationsDashboard.vue'))
const BookingsDashboard = defineAsyncComponent(() => import('./BookingsDashboard.vue'))
const user = useCurrentUser()
const notifications = useNotificationState()
const { t, locale } = useI18n()
const toast = useToast()
const account = computed(() => `${user.value?.organizationId}:${user.value?.id}`)
const admin = computed(() => user.value?.roles.includes('administrator'))
const choices = ['cleanings', 'bookings'] as const
const open = ref(false)
const saving = ref(false)
const onlyMine = ref(true)
const onlyVika = ref(false)
const { data: preference, error: preferenceError, refresh: reloadPreference } = await useAsyncData(
  () => `dashboard-preference:${account.value}`,
  () => admin.value ? $fetch<DashboardPreference>('/api/dashboard/preference') : Promise.resolve(null),
  { server: false, default: () => null, watch: [user] }
)
const view = computed(() => preference.value?.view)
async function choose(value: DashboardPreference['view']) {
  open.value = false
  if (saving.value || value === view.value) return
  const before = preference.value
  const scope = account.value
  saving.value = true
  preference.value = { view: value }
  try {
    await $fetch('/api/dashboard/preference', { method: 'PUT', body: { view: value } })
  } catch {
    if (scope === account.value) {
      preference.value = before
      toast.add({ color: 'error', title: t('bookingHome.saveError') })
    }
  } finally {
    saving.value = false
  }
}

const key = computed(() => `admin-dashboard:${account.value}:${view.value}:${onlyMine.value}:${onlyVika.value}`)
const { data: response, status, error, refresh } = await useAsyncData(key, async () => {
  if (!admin.value || !view.value) return null
  const scope = key.value
  const summary = view.value === 'bookings' ? await $fetch<DashboardBookings>('/api/dashboard/bookings', {
    query: { onlyMine: onlyMine.value, onlyVika: onlyVika.value }
  }) : await $fetch<DashboardOperationsResponse>('/api/dashboard/operations')
  return { scope, summary }
}, { server: false, default: () => null, watch: [user] })
// Nuxt can retain the previous result during a reactive key change.
const data = computed(() => response.value?.scope === key.value ? response.value.summary : null)
const updatedTime = computed(() => data.value
  ? new Intl.DateTimeFormat(locale.value, { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Sofia' }).format(new Date(data.value.generatedAt))
  : '')
function retry() {
  if (!preference.value) void reloadPreference()
  else void refresh()
}
watch([notifications.cleaningRevision, notifications.taskRevision, notifications.revision], () => { void refresh() })
let timer: ReturnType<typeof setInterval> | undefined
function refreshVisible() { if (document.visibilityState === 'visible') void refresh() }
function checkDate() {
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Sofia', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  if (data.value && data.value.today !== date && status.value !== 'pending') void refresh()
}
onMounted(() => {
  timer = setInterval(checkDate, 30_000)
  window.addEventListener('focus', refreshVisible)
  document.addEventListener('visibilitychange', refreshVisible)
})
onBeforeUnmount(() => {
  if (timer) clearInterval(timer)
  window.removeEventListener('focus', refreshVisible)
  document.removeEventListener('visibilitychange', refreshVisible)
})
</script>

<template>
  <div class="space-y-3" :aria-busy="status === 'pending'">
    <div class="flex items-center justify-between gap-2">
      <h2 class="shrink-0 font-semibold">{{ t('operations.today') }}</h2>
      <div class="flex min-w-0 items-center gap-1 text-xs text-[var(--color-muted)] sm:gap-2 sm:text-sm">
        <span v-if="data" class="truncate" :title="formatDateTime(data.generatedAt)">{{ t('operations.updated', { date: updatedTime }) }}</span>
        <UButton class="min-h-11 min-w-11 shrink-0 justify-center" color="neutral" variant="ghost" icon="i-lucide-refresh-cw" :loading="status === 'pending'" :aria-label="t('operations.refresh')" @click="retry" />
        <UPopover v-model:open="open">
          <UButton class="min-h-11 min-w-11 shrink-0 justify-center" color="neutral" variant="ghost" icon="i-lucide-settings" :aria-label="t('bookingHome.settings')" :title="t('bookingHome.settings')" />
          <template #content>
            <fieldset class="min-w-52 p-2" :disabled="saving || (!preference && !preferenceError)">
              <legend class="float-start w-full px-2 py-1 text-sm font-semibold">{{ t('bookingHome.title') }}</legend>
              <label v-for="item in choices" :key="item" class="clear-both flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 py-1 text-sm hover:bg-muted focus-within:bg-muted active:bg-accented">
                <input type="radio" name="dashboard" class="size-4 accent-[var(--color-primary)]" :checked="view === item" @change="choose(item)">
                {{ item === 'cleanings' ? t('nav.cleanings') : t('bookingHome.bookings') }}
              </label>
            </fieldset>
            <div v-if="view === 'bookings'" class="border-t border-[var(--color-line)] p-2">
              <UCheckbox v-model="onlyMine" class="min-h-11 items-center px-2" :label="t('calendar.onlyMine')" />
            </div>
          </template>
        </UPopover>
      </div>
    </div>
    <UCheckbox v-if="view === 'bookings' && (onlyVika || (data && 'showVika' in data && data.showVika))"
      v-model="onlyVika" class="min-h-11" :label="t('calendar.onlyVika')" />
    <UAlert v-if="error || (preferenceError && !preference)" color="error" orientation="horizontal" role="alert" :description="t('operations.loadError')">
      <template #actions>
        <UButton color="error" variant="ghost" icon="i-lucide-refresh-cw" :loading="status === 'pending'" @click="retry">{{ t('operations.retry') }}</UButton>
      </template>
    </UAlert>
    <BookingsDashboard v-else-if="view === 'bookings' && data && 'available' in data" :data="data" />
    <OperationsDashboard v-else-if="view === 'cleanings' && data && 'summary' in data" :data="data" />
    <div v-else class="space-y-4" :aria-label="t('operations.loading')">
      <div class="operations-today-metrics"><USkeleton v-for="n in 4" :key="n" class="h-24 rounded-2xl" /></div><USkeleton class="h-48 rounded-2xl" /><USkeleton class="h-64 rounded-2xl" />
    </div>
  </div>
</template>

<style scoped>
:deep(.operations-today-metrics) { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
:deep(.operations-today-metrics .metric-tile) { height: 100%; padding: 12px 6px; }
:deep(.operations-today-metrics .metric-tile > div) { min-height: 32px; justify-content: center; }
:deep(.operations-today-metrics .metric-tile > div > p) { font-size: 12px; line-height: 16px; text-align: center; }
:deep(.operations-today-metrics .metric-tile > div > :last-child:not(p)) { display: none; }
:deep(.operations-today-metrics .metric-tile > p) { margin-top: 4px; text-align: center; }
@media (min-width: 360px) { :deep(.operations-today-metrics) { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
@media (min-width: 640px) {
  :deep(.operations-today-metrics) { gap: 12px; }
  :deep(.operations-today-metrics .metric-tile) { padding: 16px; }
  :deep(.operations-today-metrics .metric-tile > div) { justify-content: space-between; gap: 8px; }
  :deep(.operations-today-metrics .metric-tile > div > p) { font-size: 14px; line-height: 20px; text-align: start; }
  :deep(.operations-today-metrics .metric-tile > div > :last-child:not(p)) { display: inline-block; flex-shrink: 0; }
  :deep(.operations-today-metrics .metric-tile > p) { margin-top: 12px; text-align: start; }
}

</style>
