<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ExpenseApartment } from '@contracts/expense'

const model = defineModel<string[] | null>({ required: true })
const props = defineProps<{ apartments: ExpenseApartment[]; disabled?: boolean }>()
const { t, locale } = useI18n()
const open = ref(false)
const collapsed = ref<string[]>([])
const id = useId()
const checkboxUi = {
  root: 'min-h-11 items-center gap-0',
  container: 'w-11 shrink-0 items-center justify-center',
  wrapper: 'min-w-0 flex-1',
  label: 'flex min-h-11 w-full cursor-pointer items-center gap-2 pe-3 text-left font-normal',
  base: 'cursor-pointer'
}
const groups = computed(() => {
  const hotels = new Map<string, { id: string; name: string; apartments: ExpenseApartment[] }>()
  const collator = new Intl.Collator(locale.value, { numeric: true, sensitivity: 'base' })
  for (const apartment of props.apartments) {
    if (!hotels.has(apartment.hotel.id)) hotels.set(apartment.hotel.id, { ...apartment.hotel, apartments: [] })
    hotels.get(apartment.hotel.id)!.apartments.push(apartment)
  }
  return [...hotels.values()].sort((a, b) => collator.compare(a.name, b.name)).map(hotel => ({ ...hotel, apartments: [...hotel.apartments].sort((a, b) => collator.compare(a.name, b.name)) }))
})
const selectedIds = computed(() => new Set(model.value ?? props.apartments.map(apartment => apartment.id)))
const selectedCount = computed(() => props.apartments.filter(apartment => selectedIds.value.has(apartment.id)).length)
const summary = computed(() => model.value === null ? t('expenses.allApartments') : selectedCount.value ? t('users.expenseSelection', { count: selectedCount.value, total: props.apartments.length }) : t('users.expenseSelectApartments'))
function selectionState(apartments: ExpenseApartment[]): boolean | 'indeterminate' {
  const count = apartments.filter(apartment => selectedIds.value.has(apartment.id)).length
  return count > 0 && count < apartments.length ? 'indeterminate' : apartments.length > 0 && count === apartments.length
}
function setGroup(apartments: ExpenseApartment[], checked: boolean | 'indeterminate') {
  const next = new Set(props.apartments.filter(apartment => selectedIds.value.has(apartment.id)).map(apartment => apartment.id))
  for (const apartment of apartments) {
    if (checked === true) next.add(apartment.id)
    else next.delete(apartment.id)
  }
  model.value = next.size === props.apartments.length && props.apartments.length > 0 ? null : [...next]
}
function toggleHotel(hotelId: string) {
  collapsed.value = collapsed.value.includes(hotelId) ? collapsed.value.filter(value => value !== hotelId) : [...collapsed.value, hotelId]
}
watch(() => props.disabled, disabled => { if (disabled) open.value = false })
</script>

<template>
  <UPopover v-model:open="open" :disabled="disabled" :content="{ align: 'start', sideOffset: 8, collisionPadding: 12 }" :ui="{ content: 'w-[var(--reka-popover-trigger-width)] overflow-hidden rounded-xl' }">
    <UButton type="button" color="neutral" variant="outline" :disabled="disabled" class="min-h-11 w-full justify-between text-left" :aria-label="t('users.expenseApartments')">
      <span class="min-w-0 flex-1 truncate text-left">{{ summary }}</span><UIcon name="i-lucide-chevron-down" class="size-4 shrink-0 text-[var(--color-muted)]" />
    </UButton>
    <template #content>
      <div role="group" :aria-label="t('users.expenseApartments')">
        <UCheckbox :model-value="selectionState(apartments)" :disabled="!apartments.length" :ui="checkboxUi" class="border-b border-[var(--color-line)] px-1 hover:bg-[var(--color-surface-muted)] active:bg-[var(--color-primary-soft)]" @update:model-value="value => model = value === true ? null : []">
          <template #label><span class="flex-1 font-medium">{{ t('expenses.allApartments') }}</span><span class="shrink-0 text-xs tabular-nums text-[var(--color-muted)]">{{ apartments.length }}</span></template>
        </UCheckbox>
        <div class="max-h-[min(24rem,50dvh)] overflow-y-auto overscroll-contain">
          <section v-for="hotel in groups" :key="hotel.id" class="border-b border-[var(--color-line)] last:border-b-0">
            <div class="flex items-center px-1">
              <UCheckbox :model-value="selectionState(hotel.apartments)" :ui="checkboxUi" class="min-w-0 flex-1 hover:bg-[var(--color-surface-muted)] active:bg-[var(--color-primary-soft)]" @update:model-value="value => setGroup(hotel.apartments, value)">
                <template #label><UIcon name="i-lucide-building-2" class="size-4 shrink-0 text-[var(--color-muted)]" /><span class="min-w-0 flex-1 break-words font-medium">{{ hotel.name }}</span><span class="shrink-0 text-xs tabular-nums text-[var(--color-muted)]">{{ t('users.expenseGroupCount', { count: hotel.apartments.filter(apartment => selectedIds.has(apartment.id)).length, total: hotel.apartments.length }) }}</span></template>
              </UCheckbox>
              <UButton type="button" color="neutral" variant="ghost" :icon="collapsed.includes(hotel.id) ? 'i-lucide-chevron-down' : 'i-lucide-chevron-up'" :aria-label="t(collapsed.includes(hotel.id) ? 'users.expenseExpandHotel' : 'users.expenseCollapseHotel', { hotel: hotel.name })" :aria-expanded="!collapsed.includes(hotel.id)" :aria-controls="`${id}-${hotel.id}`" class="min-h-11 min-w-11 shrink-0" @click="toggleHotel(hotel.id)" />
            </div>
            <div v-show="!collapsed.includes(hotel.id)" :id="`${id}-${hotel.id}`" class="ps-7">
              <UCheckbox v-for="apartment in hotel.apartments" :key="apartment.id" :model-value="selectedIds.has(apartment.id)" :label="apartment.name" :ui="checkboxUi" class="pe-1 hover:bg-[var(--color-surface-muted)] active:bg-[var(--color-primary-soft)]" @update:model-value="value => setGroup([apartment], value)" />
            </div>
          </section>
          <p v-if="!apartments.length" class="px-4 py-3 text-sm text-[var(--color-muted)]">{{ t('common.noApartmentsFound') }}</p>
        </div>
        <div class="flex items-center justify-between gap-3 border-t border-[var(--color-line)] px-3 py-2">
          <span class="text-xs tabular-nums text-[var(--color-muted)]" aria-live="polite">{{ t('users.expenseSelectedCount', { count: selectedCount, total: apartments.length }) }}</span>
          <UButton type="button" class="min-h-11" @click="open = false">{{ t('users.expenseSelectionDone') }}</UButton>
        </div>
      </div>
    </template>
  </UPopover>
</template>
