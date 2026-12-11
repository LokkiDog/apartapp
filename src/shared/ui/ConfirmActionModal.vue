<script setup lang="ts">
import type { ModalProps } from '@nuxt/ui'

defineProps<{
  title: string
  description: string
  confirmLabel: string
  loading?: boolean
  confirmDisabled?: boolean
  cancelLabel?: string
  cancelPrimary?: boolean
  error?: string
  content?: ModalProps['content']
  ui?: ModalProps['ui']
}>()
const { t } = useI18n()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ confirm: [] }>()
</script>

<template>
  <UModal v-model:open="open" :title="title" :dismissible="!loading" :content="content" :ui="ui">
    <template #body>
      <div class="space-y-5">
        <p class="text-sm leading-6 text-[var(--color-muted)]">{{ description }}</p>
        <UAlert v-if="error" color="error" variant="soft" :description="error" role="alert" />
        <div class="form-actions">
          <UButton
            :color="cancelPrimary ? 'primary' : 'neutral'"
            :variant="cancelPrimary ? 'solid' : 'ghost'"
            class="min-h-11"
            :disabled="loading"
            @click="open = false"
          >{{ cancelLabel ?? t('common.cancel') }}</UButton>
          <UButton
            :color="cancelPrimary ? 'neutral' : 'primary'"
            :variant="cancelPrimary ? 'ghost' : 'solid'"
            :icon="cancelPrimary ? undefined : 'i-lucide-circle-check'"
            class="min-h-11"
            :loading="loading"
            :disabled="confirmDisabled"
            @click="!loading && !confirmDisabled && emit('confirm')"
          >{{ confirmLabel }}</UButton>
        </div>
      </div>
    </template>
  </UModal>
</template>
