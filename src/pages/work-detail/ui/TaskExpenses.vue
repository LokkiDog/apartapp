<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { taskExpenseTotal, taskExpensesSchema, type ExpenseInput, type TaskExpense } from '@contracts/expense'
import type { Task } from '#fsd/entities/task'
import { ExpenseForm } from '#fsd/features/manage-expense'
import { formatDate, useMoneyFormat } from '#fsd/shared/lib'
import { DeleteConfirmModal } from '#fsd/shared/ui'

const props = defineProps<{ task: Task; editable: boolean }>()
const draft = defineModel<TaskExpense[]>()
const { t } = useI18n()
const { formatMoney } = useMoneyFormat()
const open = ref(false)
const deleteOpen = ref(false)
const editing = ref<number | null>(null)
const removing = ref<number | null>(null)
const error = ref('')
const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Sofia' }).format(new Date())
const rows = computed<TaskExpense[]>(() => draft.value ?? props.task.expenses ?? (props.task.ownerCostEur > 0 ? [{
  amountEur: props.task.ownerCostEur, category: 'task', description: props.task.title,
  occurredOn: props.task.completedAt?.slice(0, 10) ?? today()
}] : []))
const form = ref<Required<ExpenseInput>>()

watch(() => props.task, () => {
  open.value = false
  deleteOpen.value = false
  removing.value = null
})

function edit(index: number | null) {
  editing.value = index
  error.value = ''
  const line = index === null ? undefined : rows.value[index]
  form.value = {
    apartmentId: props.task.apartmentId, category: 'task', description: '',
    occurredOn: today(), amountEur: 0, ...line
  }
  open.value = true
}

function save() {
  if (!form.value || !props.editable || !open.value) return
  const next = [...rows.value]
  next[editing.value ?? next.length] = { ...form.value, category: 'task' }
  const parsed = taskExpensesSchema.safeParse(next)
  if (!parsed.success) {
    error.value = t('expenses.checkAmount')
    return
  }
  draft.value = parsed.data
  open.value = false
}

function remove() {
  if (!props.editable || removing.value === null) return
  draft.value = rows.value.filter((_, index) => index !== removing.value)
  deleteOpen.value = false
  removing.value = null
}
</script>

<template>
  <section v-if="editable || rows.length" class="progress-section">
    <div class="progress-section__heading">
      <h2>{{ t('expenses.title') }}</h2>
      <strong v-if="rows.length" class="tabular-nums">{{ formatMoney(taskExpenseTotal(rows)) }}</strong>
    </div>
    <div v-if="rows.length" class="divide-y divide-[var(--color-line)]">
      <div v-for="(item, index) in rows" :key="index" class="flex min-h-11 items-center gap-2 py-1">
        <div class="min-w-0 flex-1">
          <p class="break-words font-medium">{{ item.description }}</p>
          <p class="text-sm text-muted">{{ formatDate(item.occurredOn) }}</p>
        </div>
        <span class="whitespace-nowrap tabular-nums">{{ formatMoney(item.amountEur) }}</span>
        <UDropdownMenu v-if="editable" :modal="false" :items="[
          { label: t('expenses.edit'), icon: 'i-lucide-pencil', onSelect: () => edit(index) },
          { label: t('expenses.delete'), icon: 'i-lucide-trash-2', color: 'error', onSelect: () => { removing = index; deleteOpen = true } }
        ]">
          <UButton type="button" color="neutral" variant="ghost" icon="i-lucide-ellipsis-vertical" class="min-h-11 min-w-11" :aria-label="t('expenses.actions')" />
        </UDropdownMenu>
      </div>
    </div>
    <UButton v-if="editable && rows.length < 100" type="button" variant="soft" icon="i-lucide-plus" class="min-h-11" @click="edit(null)">{{ t('expenses.add') }}</UButton>
    <p v-if="editable && draft" class="text-sm text-muted">{{ t('expenses.taskHint') }}</p>
    <ExpenseForm v-if="form" task-expense v-model="form" v-model:open="open" :editing="editing !== null" :error="error" @submit="save" />
    <DeleteConfirmModal v-model:open="deleteOpen" :title="t('expenses.delete')" :description="removing === null ? '' : rows[removing]?.description ?? ''" @confirm="remove" />
  </section>
</template>
