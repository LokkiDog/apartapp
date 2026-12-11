<script setup lang="ts">
import type { FormErrorEvent } from '@nuxt/ui'
import { checklistTemplateInputSchema, type ChecklistTemplate } from '@contracts/crm'
import { createFormValidator, useSubmitFormValidation } from '#fsd/shared/lib'
import { ResponsiveFormDialog } from '#fsd/shared/ui'
import { useI18n } from 'vue-i18n'
import ChecklistEditor from './ChecklistEditor.vue'

const open = defineModel<boolean>('open', { required: true })
const props = defineProps<{ template?: ChecklistTemplate | null }>()
const emit = defineEmits<{ saved: [template: ChecklistTemplate] }>()
const { t } = useI18n()
const formId = useId()
const form = reactive({ name: '', entries: [] as ChecklistTemplate['entries'] })
const editor = ref<InstanceType<typeof ChecklistEditor>>()
const pending = ref(false)
const error = ref('')
const validation = useSubmitFormValidation()
const validate = createFormValidator(checklistTemplateInputSchema, t, {
  messages: { entries: t('checklists.entriesRequired') }
})

watch(open, isOpen => {
  if (!isOpen) return
  form.name = props.template?.name ?? ''
  form.entries = (props.template?.entries ?? []).map(entry => typeof entry === 'string'
    ? entry
    : { name: entry.name, items: [...entry.items] })
  error.value = ''
  validation.reset()
}, { immediate: true })

function onError(event: FormErrorEvent) {
  editor.value?.revealErrors(event)
  return validation.onError(event)
}

async function save() {
  if (pending.value) return
  pending.value = true
  error.value = ''
  try {
    const body = checklistTemplateInputSchema.parse(form)
    const template = props.template
      ? await $fetch<ChecklistTemplate>(`/api/checklist-templates/${props.template.id}`, { method: 'PATCH', body })
      : await $fetch<ChecklistTemplate>('/api/checklist-templates', { method: 'POST', body })
    open.value = false
    emit('saved', template)
  } catch (cause: any) {
    error.value = cause?.data?.statusMessage ?? t('common.error')
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <ResponsiveFormDialog
    confirm-outside-close
    :open="open"
    :title="template ? t('checklists.edit') : t('checklists.create')"
    :dismissible="!pending"
    @update:open="value => { if (!pending) open = value }"
  >
    <template #body>
      <UForm
        :id="formId"
        :key="validation.formKey.value"
        :state="form"
        :validate="validate"
        :validate-on="validation.validateOn.value"
        novalidate
        class="space-y-4"
        @submit="save"
        @error="onError"
      >
        <UFormField name="name" :label="t('checklists.name')" required>
          <UInput v-model="form.name" class="w-full" :maxlength="160" :disabled="pending" />
        </UFormField>
        <ChecklistEditor ref="editor" v-model="form.entries" name="entries" :title="t('checklists.items')" :disabled="pending" class="border-t border-[var(--color-line)] pt-3" />
        <UAlert v-if="error" color="error" variant="soft" :description="error" />
      </UForm>
    </template>
    <template #footer>
      <div class="form-actions form-actions--footer">
        <UButton type="button" color="neutral" variant="ghost" :disabled="pending" @click="open = false">{{ t('common.cancel') }}</UButton>
        <UButton type="submit" :form="formId" :loading="pending">{{ t('common.save') }}</UButton>
      </div>
    </template>
  </ResponsiveFormDialog>
</template>
