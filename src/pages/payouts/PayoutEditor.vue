<script setup lang="ts">
import { today } from '@internationalized/date'
import { useI18n } from 'vue-i18n'
import { payoutInput, previewPayout, type PayoutLine, type PayoutRow } from '@contracts/payout'
import { formatEuroInput, useMoneyFormat } from '#fsd/shared/lib'
import { DateInput, DeleteConfirmModal, ResponsiveFormDialog } from '#fsd/shared/ui'

const props = defineProps<{ row?: PayoutRow; rows: PayoutRow[]; from: string; to: string }>()
const emit = defineEmits<{ saved: [] }>()
const { t } = useI18n()
const { formatMoney } = useMoneyFormat()
const open = ref(false)
const deleting = ref(false)
const pending = ref(false)
const error = ref('')
const original = ref<PayoutLine>()
const recipientId = ref<string>()
const recipient = computed(() => props.row ?? props.rows.find(item => item.userId === recipientId.value))
const options = computed(() => props.rows.map(item => ({ label: item.name, value: item.userId })))
const occurredOn = ref('')
const description = ref('')
const amount = ref('')
const normalized = computed(() => amount.value.trim().replace('−', '-').replace(',', '.'))
const negative = computed(() => normalized.value.startsWith('-'))
const signedAmount = computed(() => {
  if (!/^[+-]?\d+(?:\.\d{0,2})?$/.test(normalized.value)) return NaN
  const value = Number(normalized.value)
  return props.row ? value : -Math.abs(value)
})
const parsed = computed(() => payoutInput.safeParse({
  description: description.value, occurredOn: occurredOn.value,
  amountEur: signedAmount.value
}))
const preview = computed(() => recipient.value && parsed.value.success
  ? previewPayout(recipient.value, props.from, props.to, parsed.value.data, original.value)
  : recipient.value)

function edit(line?: PayoutLine) {
  if (pending.value || (line && line.source !== 'manual')) return
  original.value = line
  recipientId.value = undefined
  occurredOn.value = line?.occurredOn ?? today('Europe/Sofia').toString()
  description.value = line?.description ?? (props.row ? '' : t('payouts.paid'))
  amount.value = line ? formatEuroInput(line.amountEur) : ''
  error.value = ''
  open.value = true
}

function remove(line: PayoutLine) {
  if (pending.value || line.source !== 'manual') return
  original.value = line
  error.value = ''
  deleting.value = true
}

function toggleSign() {
  amount.value = (negative.value ? '' : '-') + normalized.value.replace(/^[+-]/, '')
}

async function save() {
  if (pending.value) return
  pending.value = true
  error.value = ''
  try {
    const id = original.value?.id
    if (deleting.value && id) await $fetch(`/api/payouts/${id}`, { method: 'DELETE', retry: 0 })
    else if (open.value && recipient.value && parsed.value.success) {
      const body = parsed.value.data
      if (id) await $fetch(`/api/payouts/${id}`, { method: 'PATCH', body })
      else await $fetch('/api/payouts', { method: 'POST', body: { ...body, userId: recipient.value.userId } })
    } else return
    open.value = deleting.value = false
    emit('saved')
  } catch {
    error.value = t('payouts.saveError')
  } finally {
    pending.value = false
  }
}

defineExpose({ edit, remove })
</script>

<template>
  <ResponsiveFormDialog v-model:open="open" :title="t(!row ? 'payouts.addPayment' : original ? 'payouts.edit' : 'payouts.add')" :description="row?.name"
    confirm-outside-close :outside-close-blocked="pending" :dismissible="!pending">
    <template #body>
      <form id="payout-form" class="form-grid" @submit.prevent="save">
        <UFormField v-if="!row" :label="t('payouts.worker')" required class="col-span-full">
          <USelectMenu v-model="recipientId" :items="options" value-key="value" :placeholder="t('payouts.search')"
            :search-input="{ placeholder: t('payouts.search'), autofocus: false }" :disabled="pending"
            :ui="{ base: 'min-h-11 w-full text-left', item: 'min-h-11 px-3 py-2 cursor-pointer', itemLabel: 'text-left' }" />
        </UFormField>
        <UFormField :label="t('expenses.date')" required>
          <DateInput v-model="occurredOn" required :clearable="false" />
        </UFormField>
        <UFormField :label="t('expenses.amount', { currency: 'EUR' })" required
          :error="amount && parsed.error?.issues.some(issue => issue.path[0] === 'amountEur') ? t('payouts.invalid') : undefined">
          <div class="flex gap-2">
            <UInput v-model="amount" inputmode="decimal" dir="ltr" :placeholder="row ? '−100,00' : '100,00'" class="min-w-0 flex-1" required />
            <UButton v-if="row" type="button" class="min-h-11 min-w-11 justify-center" variant="soft" :aria-label="t(negative ? 'payouts.positive' : 'payouts.negative')" @click="toggleSign">±</UButton>
          </div>
        </UFormField>
        <UFormField :label="t('expenses.description')" required class="col-span-full w-full">
          <UTextarea v-model="description" class="w-full" :rows="2" maxlength="200" required />
        </UFormField>
        <p v-if="occurredOn && (occurredOn < from || occurredOn > to)" class="col-span-full text-sm">{{ t('payouts.outside') }}</p>
        <div v-if="preview" class="col-span-full grid gap-1 tabular-nums" aria-live="polite">
          <div v-for="key in (['accrued', 'paid', 'balance'] as const)" :key="key" class="flex justify-between gap-2 last:font-semibold">
            {{ t(key === 'balance' ? 'payouts.preview' : 'payouts.' + key) }} <bdi>{{ formatMoney(preview[key], 'EUR') }}</bdi>
          </div>
        </div>
        <UAlert v-if="error" class="col-span-full" color="error" :description="error" />
      </form>
    </template>
    <template #footer>
      <div class="form-actions form-actions--footer">
        <UButton color="neutral" variant="ghost" :disabled="pending" @click="open = false">{{ t('common.cancel') }}</UButton>
        <UButton type="submit" form="payout-form" :loading="pending" :disabled="!recipient || !parsed.success">{{ t('common.save') }}</UButton>
      </div>
    </template>
  </ResponsiveFormDialog>
  <DeleteConfirmModal v-model:open="deleting" :title="t('payouts.remove')" :description="[original?.description, formatMoney(original?.amountEur ?? 0, 'EUR'), t('payouts.confirm')].join(' · ')" :loading="pending" :error="error" @confirm="save" />
</template>
