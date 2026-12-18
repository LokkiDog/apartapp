<script setup lang="ts">
import { ApartmentSelect } from '#fsd/entities/apartment'
import { createFormValidator, useExpenseCategories, useMoneyFormat, useSubmitFormValidation } from '#fsd/shared/lib'
import { DateInput, MoneyInput, ResponsiveFormDialog } from '#fsd/shared/ui'
import { expenseInputSchema, type ExpenseInput, type ExpenseApartment } from '@contracts/expense'
import { useI18n } from 'vue-i18n'

defineProps<{
  apartments?: ExpenseApartment[]
  taskExpense?: boolean
  editing: boolean
  pending?: boolean
  error?: string
}>()
const open = defineModel<boolean>('open', { required: true })
const form = defineModel<Required<ExpenseInput>>({ required: true })
const emit = defineEmits<{ submit: [] }>()
const { t } = useI18n()
const { currencySymbol } = useMoneyFormat()
const { items: categoryItems } = useExpenseCategories()
const validation = useSubmitFormValidation()
const validate = createFormValidator(expenseInputSchema, t)
watch(open, value => { if (value) validation.reset() })
</script>

<template>
  <ResponsiveFormDialog confirm-outside-close :outside-close-blocked="pending" v-model:open="open" :title="editing ? t('expenses.edit') : t('expenses.new')" :modal="true" :overlay="true">
    <template #body>
      <UForm :key="validation.formKey.value" id="expense-form" :state="form" :validate="validate" :validate-on="validation.validateOn.value" novalidate class="form-grid" @error="validation.onError" @submit="emit('submit')">
        <UFormField v-if="apartments" name="apartmentId" :label="t('expenses.apartment')"><ApartmentSelect v-model="form.apartmentId" :apartments="apartments" :disabled="taskExpense" /></UFormField>
        <UFormField name="occurredOn" :label="t('expenses.date')"><DateInput v-model="form.occurredOn" /></UFormField>
        <UFormField name="amountEur" :label="t('expenses.amount', { currency: currencySymbol })"><MoneyInput v-model="form.amountEur" /></UFormField>
        <UFormField v-if="!taskExpense" name="category" :label="t('expenses.category')"><USelect v-model="form.category" :items="categoryItems" class="min-h-11 w-full text-left" /></UFormField>
        <UFormField name="description" :label="t('expenses.description')" class="col-span-full w-full"><UTextarea v-model="form.description" class="w-full" :rows="4" maxlength="200" /></UFormField>
        <UAlert v-if="error" color="error" variant="soft" :description="error" />
      </UForm>
    </template>
    <template #footer><div class="form-actions form-actions--footer"><UButton type="button" color="neutral" variant="ghost" @click="open = false">{{ t('expenses.cancel') }}</UButton><UButton type="submit" form="expense-form" :loading="pending">{{ editing ? t('expenses.save') : t('expenses.add') }}</UButton></div></template>
  </ResponsiveFormDialog>
</template>
