<script setup lang="ts">
import type { ChecklistTemplate } from '@contracts/crm'
import { ResponsiveFormDialog } from '#fsd/shared/ui'
import { useI18n } from 'vue-i18n'
import { useChecklistLibrary } from '../api/use-checklist-library'
import ChecklistTemplateDialog from './ChecklistTemplateDialog.vue'
import ChecklistTemplateList from './ChecklistTemplateList.vue'

defineProps<{ disabled?: boolean }>()
const emit = defineEmits<{
  apply: [template: ChecklistTemplate, mode: 'append' | 'replace']
}>()
const { t } = useI18n()
const { data: templates, status, error, refresh } = useChecklistLibrary()
const pickerOpen = ref(false)
const createOpen = ref(false)
const selected = ref<string>()
const created = ref<ChecklistTemplate>()
const options = computed(() => {
  const list = templates.value.map(template => ({ label: template.name, value: template.id }))
  if (created.value && !list.some(item => item.value === created.value?.id)) {
    list.push({ label: created.value.name, value: created.value.id })
  }
  return list
})
const active = computed(() => templates.value.find(template => template.id === selected.value) ?? (
  created.value?.id === selected.value ? created.value : undefined
))

function choose() {
  created.value = undefined
  selected.value = undefined
  pickerOpen.value = true
  void refresh()
}

async function onCreated(template: ChecklistTemplate) {
  created.value = template
  selected.value = template.id
  await nextTick()
  pickerOpen.value = true
  void refresh()
}

function apply(mode: 'append' | 'replace') {
  if (!active.value) return
  emit('apply', active.value, mode)
  pickerOpen.value = false
}
</script>

<template>
  <div class="flex flex-wrap gap-x-2">
    <UButton type="button" color="neutral" variant="outline" icon="i-lucide-list-checks" class="min-h-11" :disabled="disabled" @click="choose">
      {{ t('checklists.choose') }}
    </UButton>
    <UButton type="button" color="neutral" variant="ghost" icon="i-lucide-plus" class="min-h-11" :disabled="disabled" @click="createOpen = true">
      {{ t('checklists.create') }}
    </UButton>
  </div>

  <ChecklistTemplateDialog v-model:open="createOpen" @saved="onCreated" />

  <ResponsiveFormDialog v-model:open="pickerOpen" :title="t('checklists.choose')" confirm-outside-close>
    <template #body>
      <div class="space-y-3">
        <UFormField :label="t('common.checklist')">
          <USelectMenu
            v-model="selected"
            :items="options"
            value-key="value"
            :placeholder="t('checklists.selectPlaceholder')"
            :search-input="{ placeholder: t('checklists.search') }"
            :loading="status === 'pending'"
            :ui="{ base: 'text-left', item: 'min-h-11 text-left' }"
            class="w-full"
          />
        </UFormField>
        <UAlert v-if="error" color="error" variant="soft" :description="t('checklists.loadError')" />
        <ChecklistTemplateList v-if="active" :entries="active.entries" />
        <p v-else-if="status === 'success' && !templates.length" class="text-sm text-[var(--color-muted)]">{{ t('checklists.empty') }}</p>
      </div>
    </template>
    <template #footer>
      <div class="form-actions form-actions--footer flex flex-wrap gap-2">
        <UButton type="button" color="neutral" variant="ghost" @click="pickerOpen = false">{{ t('common.cancel') }}</UButton>
        <UButton type="button" color="neutral" variant="soft" :disabled="!active" @click="apply('replace')">{{ t('checklists.replace') }}</UButton>
        <UButton type="button" :disabled="!active" @click="apply('append')">{{ t('checklists.append') }}</UButton>
      </div>
    </template>
  </ResponsiveFormDialog>
</template>
