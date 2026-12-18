<script setup lang="ts">
import { MoneyInput } from '#fsd/shared/ui'

defineProps<{ itemized?: boolean }>()
const { t } = useI18n()
const ownerCostEur = defineModel<number | null>('ownerCostEur', { required: true })
const assigneePayoutEur = defineModel<number | null>('assigneePayoutEur', { required: true })
</script>

<template>
  <div class="grid grid-cols-2 items-end gap-3">
    <UFormField name="ownerCostEur" :label="t('workExtra.ownerCost')" class="min-w-0">
      <MoneyInput v-model="ownerCostEur" :disabled="itemized" class="w-full" />
    </UFormField>
    <UFormField name="assigneePayoutEur" :label="t('work.payout')" class="min-w-0">
      <MoneyInput v-model="assigneePayoutEur" class="w-full" />
    </UFormField>
  </div>
</template>
