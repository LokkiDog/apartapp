<script setup lang="ts">
import { MoneyInput } from '#fsd/shared/ui'

defineProps<{ disabled?: boolean, task?: boolean }>()
const category = defineModel<'general' | 'cash'>('category', { required: true })
const amount = defineModel<number | null>('amount', { required: true })
const { t } = useI18n()
</script>

<template>
  <div class="grid grid-cols-2 items-start gap-3">
    <UFormField name="category" :label="t('problems.type')" :class="{ 'col-span-2': category === 'general' }">
      <USelect v-model="category" :disabled="disabled" class="min-h-11 w-full text-left"
        :items="[{ label: task ? t('cash.regularTask') : t('problems.general'), value: 'general' }, { label: t('cash.category'), value: 'cash' }]"
        @update:model-value="value => { if (value === 'general') amount = null }" />
    </UFormField>
    <UFormField v-if="category === 'cash'" name="expectedAmountEur" :label="t('cash.expected')" required>
      <MoneyInput v-model="amount" :disabled="disabled" class="w-full" />
    </UFormField>
  </div>
</template>
