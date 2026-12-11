<script setup lang="ts">
import type { FormErrorEvent } from '@nuxt/ui'
import { checklistTemplateItemCount, maxChecklistTemplateItems, type ChecklistConfiguration, type ChecklistTemplate } from '@contracts/crm'
import { useI18n } from 'vue-i18n'
import { useChecklistLibrary } from '../api/use-checklist-library'
import ChecklistEditor from './ChecklistEditor.vue'
import ChecklistTemplateActions from './ChecklistTemplateActions.vue'
import ChecklistTemplateList from './ChecklistTemplateList.vue'

defineProps<{ disabled?: boolean }>()
const model = defineModel<ChecklistConfiguration>({ required: true })
const { t } = useI18n()
const { data: templates } = useChecklistLibrary()
const recentlyCreated = ref<Record<string, ChecklistTemplate>>({})
const selected = computed(() => model.value.templateIds.map(id => templates.value.find(template => template.id === id) ?? recentlyCreated.value[id]))
const editor = ref<InstanceType<typeof ChecklistEditor>>()
const version = ref(0)
const error = ref('')

function apply(template: ChecklistTemplate, mode: 'append' | 'replace') {
  error.value = ''
  if (mode === 'append' && model.value.templateIds.includes(template.id)) {
    error.value = t('checklists.alreadyAttached')
    return
  }
  const count = checklistTemplateItemCount(template.entries) + (mode === 'append'
    ? checklistTemplateItemCount(model.value.entries) + selected.value.reduce((sum, item) => sum + checklistTemplateItemCount(item?.entries ?? []), 0)
    : 0)
  if (count > maxChecklistTemplateItems) {
    error.value = t('checklists.itemLimit', { count: maxChecklistTemplateItems })
    return
  }

  recentlyCreated.value[template.id] = template
  model.value = mode === 'replace'
    ? { entries: [], templateIds: [template.id] }
    : { ...model.value, templateIds: [...model.value.templateIds, template.id] }
  if (mode === 'replace') version.value += 1
}

function remove(id: string) {
  error.value = ''
  model.value = { ...model.value, templateIds: model.value.templateIds.filter(templateId => templateId !== id) }
}

defineExpose({ revealErrors: (event: FormErrorEvent) => editor.value?.revealErrors(event) })
</script>

<template>
  <div class="space-y-3">
    <div class="space-y-1 rounded-xl bg-[var(--color-surface-muted)] px-3 py-2.5">
      <h4 class="text-sm font-semibold text-[var(--color-muted)]">
        {{ t('checklists.attachedTemplates') }}
      </h4>
      <ul v-if="model.templateIds.length" class="divide-y divide-[var(--color-line)]">
        <li v-for="(id, index) in model.templateIds" :key="id" class="flex items-start gap-2 py-1">
          <details class="min-w-0 flex-1">
            <summary class="min-h-11 cursor-pointer break-words py-2.5 font-medium hover:text-[var(--color-primary)]">
              {{ selected[index]?.name ?? t('checklists.attached') }}
            </summary>
            <ChecklistTemplateList v-if="selected[index]" :entries="selected[index]!.entries" class="pb-2" />
          </details>
          <UButton type="button" color="neutral" variant="ghost" icon="i-lucide-x" class="min-h-11 min-w-11" :disabled="disabled" :aria-label="t('checklists.detach', { name: selected[index]?.name ?? '' })" @click="remove(id)" />
        </li>
      </ul>
      <p v-else class="text-sm text-[var(--color-muted)]">{{ t('checklists.noAttachedTemplates') }}</p>
      <ChecklistTemplateActions :disabled="disabled" @apply="apply" />
      <UAlert v-if="error" color="error" variant="soft" :description="error" />
    </div>
    <ChecklistEditor
      :key="version"
      ref="editor"
      :model-value="model.entries"
      name="checklistConfiguration.entries"
      :title="t('checklists.localItems')"
      title-as="h4"
      :disabled="disabled"
      @update:model-value="entries => { error = ''; model = { ...model, entries } }"
    />
  </div>
</template>
