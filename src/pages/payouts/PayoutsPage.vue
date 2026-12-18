<script setup lang="ts">
import { today } from '@internationalized/date'
import { useI18n } from 'vue-i18n'
import { payoutQuery, sumPayouts, type PayoutLine, type PayoutRow } from '@contracts/payout'
import { useCurrentUser, useCurrentUserScope } from '#fsd/shared/auth'
import { currentCalendarPeriod, formatDate, useMoneyFormat } from '#fsd/shared/lib'
import { DateRangeInput, EmptyState, PageHeader } from '#fsd/shared/ui'
import PayoutEditor from './PayoutEditor.vue'

const user = useCurrentUser()
const scope = useCurrentUserScope()
const admin = computed(() => user.value?.roles.includes('administrator'))
if (user.value && !admin.value) await navigateTo('/')

const { t, locale } = useI18n()
const { formatMoney } = useMoneyFormat()
const money = (amount: number) => formatMoney(amount, 'EUR')
const current = today('Europe/Sofia')
const month = currentCalendarPeriod(current.toString(), 1)
const presets = computed(() => {
  const previous = current.subtract({ months: 1 })
  const formatter = new Intl.DateTimeFormat(locale.value, { month: 'short', timeZone: 'Europe/Sofia' })
  function monthLabel(date: typeof current) {
    const label = formatter.format(date.toDate('Europe/Sofia'))
    return label.charAt(0).toLocaleUpperCase(locale.value) + label.slice(1)
  }
  return [
    { ...month, label: monthLabel(current), title: t('common.currentMonth') },
    { ...currentCalendarPeriod(previous.toString(), 1), label: monthLabel(previous), title: t('dashboard.previousMonth') },
    { ...currentCalendarPeriod(current.toString(), 3), label: t('bookingWorkspace.quarter') },
    { ...currentCalendarPeriod(current.toString(), 12), label: t('bookingWorkspace.year') }
  ]
})
const from = ref(month.start)
const to = ref(month.end)
function applyRange(range: { start: string; end: string } | null) {
  from.value = range?.start ?? month.start
  to.value = range?.end ?? month.end
}
const search = ref('')
const selected = ref<string>()
const editor = ref<InstanceType<typeof PayoutEditor>>()
const fields = ['opening', 'accrued', 'paid', 'balance'] as const
const query = computed(() => payoutQuery.safeParse({ from: from.value, to: to.value, userId: selected.value }))
watch(scope, () => { selected.value = undefined; search.value = '' })

const { data, status, error, refresh } = await useAsyncData('payouts', () =>
  admin.value && query.value.success
    ? $fetch<PayoutRow[]>('/api/payouts', { query: query.value.data })
    : Promise.resolve([] as PayoutRow[]),
{ server: false, default: () => [], watch: [user, query] })

const detail = computed(() => selected.value ? data.value.find(row => row.userId === selected.value) : undefined)
const filtered = computed(() => data.value.filter(row => row.name.toLowerCase().includes(search.value.trim().toLowerCase())))
const total = computed(() => sumPayouts(filtered.value))
// Advances to one worker cannot offset money owed to another.
const debt = computed(() => data.value.reduce((sum, row) => sum + Math.max(0, Math.round(row.allTime * 100)), 0) / 100)
const actions = (line: PayoutLine) => [
  { label: t('payouts.edit'), icon: 'i-lucide-pencil', onSelect: () => editor.value?.edit(line) },
  { label: t('common.delete'), icon: 'i-lucide-trash-2', color: 'error' as const, onSelect: () => editor.value?.remove(line) }
]
</script>

<template>
  <section v-if="admin" class="page-wrap space-y-4">
    <UButton v-if="selected" variant="ghost" color="neutral" icon="i-lucide-arrow-left" class="min-h-11 rtl:[&>span:first-child]:rotate-180" @click="selected = undefined">
      {{ t('payouts.back') }}
    </UButton>
    <PageHeader :title="detail?.name ?? t('payouts.title')">
      <template #actions>
        <div v-if="!selected && status === 'success' && query.success" class="text-sm">
          {{ t('payouts.debt') }} <strong class="ms-2 text-lg tabular-nums">{{ money(debt) }}</strong>
        </div>
        <UButton v-if="status === 'success' && query.success" icon="i-lucide-plus" class="min-h-11" :disabled="!data.length" @click="editor?.edit()">
          {{ t(detail ? 'payouts.add' : 'payouts.addPayment') }}
        </UButton>
      </template>
    </PageHeader>
    <div class="grid gap-3 sm:grid-cols-2">
      <DateRangeInput :start="from" :end="to" :apply-label="t('reports.generate')" @apply="applyRange"
        :presets="presets" compact-presets :start-label="t('reports.start')" :end-label="t('reports.end')" required />
      <UInput v-if="!selected" v-model="search" icon="i-lucide-search" :placeholder="t('payouts.search')" :aria-label="t('payouts.search')" class="w-full" />
    </div>
    <UAlert v-if="!query.success" color="warning" :title="t('reports.range')" />
    <div v-else-if="error" class="flex items-center gap-3" role="alert">
      {{ t('payouts.loadError') }} <UButton variant="soft" @click="refresh()">{{ t('common.retry') }}</UButton>
    </div>
    <UProgress v-else-if="status !== 'success'" />
    <template v-else-if="detail">
      <div class="surface overflow-hidden tabular-nums">
        <div class="payout-row font-semibold">
          <span v-for="key in fields" :key="key">
            <small>{{ t(key === 'balance' && detail.balance < 0 ? 'payouts.advance' : 'payouts.' + key) }}</small>
            {{ money(detail[key]) }}
          </span>
        </div>
        <EmptyState v-if="!detail.lines.length" :title="t('payouts.noLines')" />
        <div v-for="line in detail.lines" :key="line.source + line.id" class="entry">
          <div class="min-w-0 flex-1">
            <time class="text-sm text-[var(--color-muted)]">{{ formatDate(line.occurredOn) }}</time>
            <p v-if="line.source === 'manual'" class="break-words">{{ line.description }}</p>
            <NuxtLink v-else class="work-link" :to="(line.source === 'task' ? '/tasks/' : '/cleanings/') + line.id">
              {{ line.source === 'cleaning' ? t('reports.cleaning') + ' · ' : '' }}{{ line.description }} ↗
            </NuxtLink>
          </div>
          <bdi class="font-semibold" dir="ltr">{{ line.amountEur > 0 ? '+' : '' }}{{ money(line.amountEur) }}</bdi>
          <UDropdownMenu v-if="line.source === 'manual'" :items="actions(line)" :content="{ align: 'end' }" :modal="false">
            <UButton icon="i-lucide-ellipsis-vertical" color="neutral" variant="ghost" class="min-h-11 min-w-11" :aria-label="t('payouts.actions')" />
          </UDropdownMenu>
          <span v-else class="w-11 shrink-0" />
        </div>
        <div class="entry justify-between font-semibold">
          {{ t(detail.balance < 0 ? 'payouts.advance' : 'payouts.balance') }} <bdi>{{ money(detail.balance) }}</bdi>
        </div>
      </div>
    </template>
    <div v-else-if="filtered.length" class="surface overflow-hidden tabular-nums">
      <div class="payout-row headings">
        <span>{{ t('payouts.worker') }}</span>
        <span v-for="key in fields" :key="key">{{ t('payouts.' + key) }}</span>
      </div>
      <button v-for="row in filtered" :key="row.userId" type="button" class="payout-row worker" @click="selected = row.userId">
        <strong class="name">{{ row.name }} <UIcon name="i-lucide-chevron-right" class="rtl:rotate-180" /></strong>
        <span v-for="key in fields" :key="key">
          <small>{{ t('payouts.' + key) }}</small>
          <bdi>{{ money(row[key]) }}</bdi>
          <small v-if="key === 'balance' && row.balance < 0" class="advance">{{ t('payouts.advance') }}</small>
        </span>
      </button>
      <div class="payout-row font-semibold">
        <strong class="name">{{ t('payouts.total') }}</strong>
        <span v-for="key in fields" :key="key"><small>{{ t('payouts.' + key) }}</small>{{ money(total[key]) }}</span>
      </div>
    </div>
    <EmptyState v-else :title="t('payouts.empty')" />
    <PayoutEditor v-if="status === 'success' && query.success" :key="selected ?? 'summary'" ref="editor"
      :row="detail" :rows="data" :from="from" :to="to" @saved="refresh()" />
  </section>
</template>

<style scoped>
.payout-row, .entry {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: .5rem;
  padding: .75rem 1rem;
  width: 100%;
  text-align: start;
  overflow-wrap: anywhere;
}
.payout-row + .payout-row, .entry { border-top: 1px solid var(--color-line); }
.entry { display: flex; align-items: center; }
.name { grid-column: 1 / -1; }
.payout-row small, .headings { display: block; font-weight: 400; color: var(--color-muted); font-size: .8125rem; }
.headings { display: none; }
.worker > span:last-child { font-weight: 600; }
.work-link { display: flex; align-items: center; margin-inline: -.5rem; padding: .25rem .5rem; min-height: 44px; border-radius: 10px; color: var(--color-primary-strong); }
.worker, .work-link { cursor: pointer; transition: background-color 140ms ease; }
:is(.worker, .work-link):is(:hover, :focus-visible) { background-color: var(--color-surface-muted); }
:is(.worker, .work-link):focus-visible { outline: 2px solid var(--color-primary); outline-offset: -2px; }
:is(.worker, .work-link):active { background-color: var(--color-primary-soft); }
@media (min-width: 900px) {
  .payout-row { grid-template-columns: repeat(4, minmax(0, 1fr)); align-items: center; }
  .payout-row:has(.name), .headings { display: grid; grid-template-columns: 1.5fr repeat(4, minmax(0, 1fr)); text-align: end; }
  .name, .headings > :first-child { grid-column: auto; text-align: start; }
  .payout-row:has(.name) small:not(.advance) { display: none; }
}
</style>
