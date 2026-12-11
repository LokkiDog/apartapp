<script setup lang="ts">
import { appendChecklistEntries, maxWorkChecklistItems, type ChecklistItem, type ChecklistTemplate } from '@contracts/crm'
import { useI18n } from 'vue-i18n'
import ChecklistTemplateActions from './ChecklistTemplateActions.vue'

defineProps<{ disabled?: boolean; description?: string }>()
const headingId = useId()
const items = defineModel<ChecklistItem[]>({ required: true })
const { t } = useI18n()
const error = ref('')

function apply(template: ChecklistTemplate, mode: 'append' | 'replace') {
  const next = appendChecklistEntries(mode === 'append' ? items.value : [], template.entries)
  if (next.length > maxWorkChecklistItems) {
    error.value = t('checklists.itemLimit', { count: maxWorkChecklistItems })
    return
  }
  error.value = ''
  items.value = next
}

function add() {
  error.value = ''
  items.value = [...items.value, { label: '', checked: false }]
}

function remove(index: number) {
  error.value = ''
  const previous = items.value[index - 1]
  const removed = items.value[index]
  const next = items.value[index + 1]
  const preserveBoundary = removed?.group && previous?.group === next?.group
    && (removed.groupStart || removed.group !== previous?.group)
  items.value = items.value.flatMap((item, itemIndex) => {
    if (itemIndex === index) return []
    return preserveBoundary && itemIndex === index + 1 ? [{ ...item, groupStart: true as const }] : [item]
  })
}

function rename(index: number, label: string) {
  items.value = items.value.map((item, itemIndex) => itemIndex === index ? { ...item, label, checked: false } : item)
}
</script>

<template>
  <section :aria-labelledby="headingId" class="space-y-3 border-t border-[var(--color-line)] pt-3">
    <div>
      <h3 :id="headingId" class="flex items-center gap-2 font-semibold">
        <UIcon name="i-lucide-list-checks" class="size-5 shrink-0 text-[var(--color-primary)]" aria-hidden="true" />
        {{ t('common.checklist') }}
      </h3>
      <p v-if="description" class="mt-1 text-sm text-[var(--color-muted)]">{{ description }}</p>
    </div>
    <div class="space-y-1 rounded-xl bg-[var(--color-surface-muted)] px-3 py-2.5">
      <h4 class="text-sm font-semibold text-[var(--color-muted)]">{{ t('checklists.templates') }}</h4>
      <div class="flex flex-wrap items-center gap-x-2">
        <ChecklistTemplateActions :disabled="disabled" @apply="apply" />
        <slot name="actions" />
      </div>
      <UAlert v-if="error" color="error" variant="soft" :description="error" />
    </div>
    <div class="space-y-2">
      <h4 class="font-semibold">{{ t('checklists.items') }}</h4>
      <template v-for="(item, index) in items" :key="index">
        <h5 v-if="item.group && (item.groupStart || item.group !== items[index - 1]?.group)" class="border-t border-[var(--color-line)] pt-2 text-sm font-semibold text-[var(--color-muted)]">
          {{ item.group }}
        </h5>
        <div class="flex items-center gap-2">
          <UFormField :name="`checklist.${index}.label`" class="min-w-0 flex-1">
            <UInput :model-value="item.label" class="w-full" :disabled="disabled" :placeholder="t('common.action')" @update:model-value="rename(index, String($event))" />
          </UFormField>
          <UButton type="button" color="neutral" variant="ghost" icon="i-lucide-x" class="min-h-11 min-w-11" :disabled="disabled" :aria-label="t('common.removeItem')" @click="remove(index)" />
        </div>
      </template>
      <UButton type="button" color="neutral" variant="ghost" icon="i-lucide-plus" class="min-h-11" :disabled="disabled || items.length >= maxWorkChecklistItems" @click="add">{{ t('apartmentTypes.addChecklistItem') }}</UButton>
    </div>
  </section>
</template>
