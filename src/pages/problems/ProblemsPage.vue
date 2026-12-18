<script setup lang="ts">
import ProblemCategoryFields from './ProblemCategoryFields.vue'
import { TaskCostFields } from '#fsd/entities/task'
import { WorkChecklistField } from '#fsd/entities/checklist'
import type { ChecklistItem } from '@contracts/crm'
import { clientResourceUrl } from "#fsd/shared/auth"
import type { Apartment } from '#fsd/entities/apartment'
import { ApartmentSelect } from '#fsd/entities/apartment'
import { useCurrentUser } from '#fsd/shared/auth'
import { useTaskRealtimeState } from '#fsd/shared/realtime'
import { createFormValidator, formatDate, formatDateTime, useMoneyFormat, useSubmitFormValidation } from '#fsd/shared/lib'
import { FormModal, DateInput, DeleteConfirmModal, EmptyState, MoneyInput, PageHeader, PhotoFileInput, PhotoViewer, StatusBadge, ResponsiveFormDialog } from '#fsd/shared/ui'
import { problemExpenseSchema, problemInputSchema } from '@contracts/problem'
import { useI18n } from 'vue-i18n'

type Attachment = { id: string, fileName: string, mimeType: string }
type PhotoPreview = { file: File, url: string }
type Expense = { id: string, occurredOn: string, amountEur: number, description: string }
type ProblemCategory = { category: 'general' | 'cash', expectedAmountEur: number | null }
type Problem = ProblemCategory & {
  id: string
  apartmentId: string
  description: string
  details: string
  origin?: string
  cleaningId: string | null
  createdAt: string
  resolvedAt: string | null
  resolutionComment: string
  apartment: { name: string, hotel: { name: string } }
  createdBy: { id: string, name: string } | null
  resolvedBy: { id: string, name: string } | null
  attachments: Attachment[]
  expenses: Expense[]
  totalExpenseEur: number
  sourceTaskId?: string | null
  deletionRequestedAt?: string | null
  activeSolutionTask?: { checklist: ChecklistItem[], cash?: { collectedAmountEur: number | null } | null, category: 'general' | 'cash', id: string, title: string, status: string, assignee?: { name: string } | null } | null
  solutionTasks?: Array<{ id: string, title: string, status: string, completedAt: string | null, assignee?: { name: string } | null }>
}

const user = useCurrentUser()
const { t } = useI18n()
const { formatMoney } = useMoneyFormat()
const route = useRoute()
if (!user.value?.roles.includes('administrator')) await navigateTo('/')

const categoryFilter = ref('all')
const categoryOptions = computed(() => [
  { label: t('problems.all'), value: 'all' },
  { label: t('problems.general'), value: 'general' },
  { label: t('cash.category'), value: 'cash' }
])
const statusFilter = ref<'open' | 'resolved' | 'all'>('open')
const apartmentId = ref('all')
const selected = ref<Problem | null>(null)
const awaitingCash = computed(() => selected.value?.activeSolutionTask?.category === 'cash' && selected.value.activeSolutionTask.status === 'resolved')
const detailOpen = ref(false)
const formOpen = ref(false)
const resolveOpen = ref(false)
const deleteOpen = ref(false)
const expenseOpen = ref(false)
const expenseDeleteOpen = ref(false)
const expenseDeletePending = ref(false)
const expenseDeleteError = ref('')
const expenseToDelete = ref<{ problemId: string; expense: Expense } | null>(null)
const taskOpen = ref(false)
const pending = ref(false)
const error = ref('')
const photos = ref<File[]>([])
const photoPreviews = ref<PhotoPreview[]>([])
const editExpense = ref<Expense | null>(null)
const defaultCategory: ProblemCategory = { category: 'general', expectedAmountEur: null }
const form = reactive({ ...defaultCategory, apartmentId: '', description: '', details: '' })
const expenseForm = reactive({ occurredOn: new Date().toISOString().slice(0, 10), amountEur: 0, description: '' })
const resolutionComment = ref('')
const taskDisposition = ref<'complete' | 'cancel' | 'delete'>('cancel')
const receivedAmountEur = ref<number | null>(null)
const dispositionOptions = computed(() => [
  { label: t('problems.completeTask'), value: 'complete' },
  { label: t('problems.cancelTask'), value: 'cancel' },
  { label: t('problems.deleteTask'), value: 'delete' }
])
const completionBlock = computed(() => {
  const task = selected.value?.activeSolutionTask
  if (!task || taskDisposition.value !== 'complete') return ''
  if (task.category === 'cash') return awaitingCash.value ? '' : t('problems.collectFirst')
  return task.checklist.some(item => !item.checked) ? t('problems.finishChecklist') : ''
})
const taskRealtime = useTaskRealtimeState()
const checkingResolution = ref(false)
const resolutionLoadError = ref(false)
let resolutionRevision = 0

async function refreshResolution() {
  const problem = selected.value
  if (!problem || pending.value) return
  const revision = ++resolutionRevision
  checkingResolution.value = true
  resolutionLoadError.value = false
  error.value = ''
  try {
    const fresh = await $fetch<Problem>(`/api/problems/${problem.id}`)
    if (revision !== resolutionRevision || selected.value !== problem || !resolveOpen.value) return
    if (fresh.resolvedAt) {
      selected.value = fresh
      resolveOpen.value = false
      await refresh()
      return
    }
    // Keep edits to the problem while refreshing its linked work.
    const sameTask = problem.activeSolutionTask?.id === fresh.activeSolutionTask?.id
    const wasAwaitingCash = awaitingCash.value
    problem.activeSolutionTask = fresh.activeSolutionTask
    problem.solutionTasks = fresh.solutionTasks
    if (!sameTask || wasAwaitingCash !== awaitingCash.value || awaitingCash.value && receivedAmountEur.value === null) {
      taskDisposition.value = awaitingCash.value ? 'complete' : 'cancel'
      receivedAmountEur.value = fresh.activeSolutionTask?.cash?.collectedAmountEur ?? null
    }
  } catch (cause: any) {
    if (revision !== resolutionRevision) return
    resolutionLoadError.value = true
    error.value = cause?.data?.statusMessage ?? t('common.error')
  } finally {
    if (revision === resolutionRevision) checkingResolution.value = false
  }
}

watch(resolveOpen, open => {
  if (!open) {
    resolutionRevision++
    checkingResolution.value = false
    return
  }
  resolutionComment.value = ''
  taskDisposition.value = awaitingCash.value ? 'complete' : 'cancel'
  receivedAmountEur.value = null
  void refreshResolution()
})
watch(taskRealtime.revision, () => {
  if (resolveOpen.value && selected.value?.activeSolutionTask?.id === taskRealtime.lastChange.value?.taskId) {
    void refreshResolution()
  }
})
const taskForm = reactive({ ...defaultCategory, reportIncluded: true, assigneeId: '', title: '', description: '', priority: 'normal', dueOn: '', ownerCostEur: 0, assigneePayoutEur: 0, checklist: [] as ChecklistItem[] })
const validation = useSubmitFormValidation()
const expenseValidation = useSubmitFormValidation()
const validate = createFormValidator(problemInputSchema, t)
const validateExpense = createFormValidator(problemExpenseSchema, t)

const { data: apartments } = await useAsyncData('problems-apartments', () => user.value ? $fetch<Apartment[]>('/api/apartments') : Promise.resolve([]), { server: false, default: () => [], watch: [user] })
const { data: team } = await useAsyncData('problems-team', () => user.value?.roles.includes('administrator') ? $fetch<Array<{ id: string, name: string, roles: string[] }>>('/api/users/assignable') : Promise.resolve([]), { server: false, default: () => [], watch: [user] })
const { data: problems, status, refresh } = await useAsyncData('problems', () => user.value?.roles.includes('administrator') ? $fetch<Problem[]>('/api/problems', { query: { status: statusFilter.value, category: categoryFilter.value === 'all' ? undefined : categoryFilter.value, ...(apartmentId.value === 'all' ? {} : { apartmentId: apartmentId.value }) } }) : Promise.resolve([]), { server: false, default: () => [], watch: [user, statusFilter, apartmentId, categoryFilter] })
const statusOptions = computed(() => [
  { label: t('problems.open'), value: 'open' },
  { label: t('problems.resolved'), value: 'resolved' },
  { label: t('problems.all'), value: 'all' }
])
const taskStatusLabels = computed<Record<string, string>>(() => ({
  open: t('work.statusOpen'),
  in_progress: t('work.statusProgress'),
  resolved: t('taskReview.resolved'),
  completed: t('taskReview.closed'),
  canceled: t('work.statusCanceled')
}))
const selectedOpen = computed(() => Boolean(selected.value && !selected.value.resolvedAt))

function capitalizeProblemDescription(value: string) {
  return value ? value.charAt(0).toLocaleUpperCase() + value.slice(1) : value
}

watch(problems, async rows => {
  const problemId = typeof route.query.problemId === 'string' ? route.query.problemId : ''
  if (!problemId) return
  await openDetail(rows.find(problem => problem.id === problemId) ?? { id: problemId } as Problem)
  await navigateTo({ path: '/problems', query: { ...route.query, problemId: undefined } }, { replace: true })
}, { immediate: true })
const taskAssigneeOptions = computed(() => {
  const cleaners = (team.value ?? []).filter(member => member.roles.includes('cleaner')).map(member => ({ label: member.name, value: member.id }))
  const specialists = (team.value ?? []).filter(member => member.roles.includes('specialist') && !member.roles.includes('cleaner') && !member.roles.includes('administrator')).map(member => ({ label: member.name, value: member.id }))
  const admins = (team.value ?? []).filter(member => member.roles.includes('administrator') && !member.roles.includes('cleaner')).map(member => ({ label: member.name, value: member.id }))
  return [...(cleaners.length ? [[{ type: 'label', label: t('common.cleaners'), value: '__cleaners__' }, ...cleaners]] : []), ...(specialists.length ? [[{ type: 'label', label: t('roles.specialist'), value: '__specialists__' }, ...specialists]] : []), ...(admins.length ? [[{ type: 'label', label: t('common.administrators'), value: '__admins__' }, ...admins]] : [])]
})

function openCreate() {
  Object.assign(form, { ...defaultCategory, apartmentId: apartments.value[0]?.id ?? '', description: '', details: '' })
  resetPhotos(); error.value = ''; validation.reset(); formOpen.value = true
}
async function openDetail(problem: Problem) {
  error.value = ''
  resetPhotos()
  selected.value = await $fetch<Problem>(`/api/problems/${problem.id}`)
  detailOpen.value = true
}
function openExpense(expense?: Expense) {
  editExpense.value = expense ?? null
  Object.assign(expenseForm, expense ? expense : { occurredOn: new Date().toISOString().slice(0, 10), amountEur: 0, description: '' })
  expenseValidation.reset(); error.value = ''; expenseOpen.value = true
}
async function uploadPhotos(problemId: string) {
  for (const photo of photos.value) {
    const body = new FormData(); body.set('entityType', 'cleaning_problem'); body.set('entityId', problemId); body.set('file', photo)
    await $fetch('/api/attachments', { method: 'POST', body })
  }
}
function clearPhotoPreviews() {
  if (import.meta.client) photoPreviews.value.forEach(preview => URL.revokeObjectURL(preview.url))
  photoPreviews.value = []
}
function resetPhotos() {
  clearPhotoPreviews()
  photos.value = []
}
function choosePhotos(selectedPhotos: File[]) {
  photos.value.push(...selectedPhotos)
  if (import.meta.client) photoPreviews.value.push(...selectedPhotos.map(file => ({ file, url: URL.createObjectURL(file) })))
}
async function saveProblem() {
  pending.value = true; error.value = ''
  try {
    const created = await $fetch<Problem>('/api/problems', { method: 'POST', body: form })
    await uploadPhotos(created.id)
    formOpen.value = false; resetPhotos(); await refresh(); await openDetail(created)
  } catch (cause: any) { error.value = cause?.data?.statusMessage ?? t('common.error') }
  finally { pending.value = false }
}
async function saveDescription() {
  if (!selected.value || pending.value) return
  if (selected.value.category === 'cash' && !(Number(selected.value.expectedAmountEur) > 0)) {
    error.value = t('problems.amountRequired')
    return
  }
  pending.value = true; error.value = ''
  try { selected.value = await $fetch<Problem>(`/api/problems/${selected.value.id}`, { method: 'PATCH', body: { category: selected.value.category, expectedAmountEur: selected.value.expectedAmountEur, description: selected.value.description, details: selected.value.details } }); await uploadPhotos(selected.value.id); selected.value = await $fetch<Problem>(`/api/problems/${selected.value.id}`); resetPhotos(); await refresh() }
  catch (cause: any) { error.value = cause?.data?.statusMessage ?? t('common.error') }
  finally { pending.value = false }
}
async function resolve() {
  if (!selected.value || pending.value || checkingResolution.value || resolutionLoadError.value || completionBlock.value) return
  pending.value = true; error.value = ''
  try {
    const task = selected.value.activeSolutionTask
    selected.value = await $fetch<Problem>(`/api/problems/${selected.value.id}/resolve`, {
      method: 'POST',
      body: {
        resolutionComment: resolutionComment.value,
        ...(task ? { taskId: task.id, taskDisposition: taskDisposition.value } : {}),
        ...(awaitingCash.value ? { receivedAmountEur: receivedAmountEur.value } : {})
      }
    })
    resolveOpen.value = false
    await refresh()
  } catch (cause: any) {
    resolutionLoadError.value = cause?.statusCode === 409 || cause?.response?.status === 409
    error.value = cause?.data?.statusMessage ?? t('common.error')
  } finally { pending.value = false }
}
async function reopen() {
  if (!selected.value) return
  pending.value = true; error.value = ''
  try { selected.value = await $fetch<Problem>(`/api/problems/${selected.value.id}/reopen`, { method: 'POST' }); await refresh() }
  catch (cause: any) { error.value = cause?.data?.statusMessage ?? t('common.error') }
  finally { pending.value = false }
}
function openTask() {
  if (!selected.value) return
  const title = capitalizeProblemDescription(selected.value.description).slice(0, 200)
  Object.assign(taskForm, { assigneeId: '', title, description: '', category: selected.value.category, expectedAmountEur: selected.value.expectedAmountEur, reportIncluded: true, priority: 'normal', dueOn: '', ownerCostEur: 0, assigneePayoutEur: 0, checklist: [] })
  error.value = ''
  taskOpen.value = true
}
async function saveTask() {
  if (!selected.value || pending.value) return
  const cash = taskForm.category === 'cash'
  if (cash && !(Number(taskForm.expectedAmountEur) > 0)) { error.value = t('problems.amountRequired'); return }
  if (!taskForm.assigneeId || !taskForm.title.trim()) { error.value = t('common.error'); return }
  pending.value = true; error.value = ''
  try {
    const updated = await $fetch<Problem>(`/api/problems/${selected.value.id}/tasks`, {
      method: 'POST',
      body: {
        ...taskForm,
        dueOn: taskForm.dueOn || null,
        ownerCostEur: cash ? 0 : taskForm.ownerCostEur,
        checklist: cash ? [] : taskForm.checklist.filter(item => item.label.trim())
      }
    })
    selected.value.activeSolutionTask = updated.activeSolutionTask
    selected.value.solutionTasks = updated.solutionTasks
    taskOpen.value = false
    await refresh()
  }
  catch (cause: any) { error.value = cause?.data?.statusMessage ?? t('common.error') }
  finally { pending.value = false }
}
async function decideDeletion(approved: boolean) {
  if (!selected.value) return
  pending.value = true
  try { await $fetch(`/api/problems/${selected.value.id}/deletion-request/${approved ? 'approve' : 'reject'}`, { method: 'POST' }); detailOpen.value = !approved; if (!approved) selected.value = await $fetch<Problem>(`/api/problems/${selected.value.id}`); await refresh() }
  catch (cause: any) { error.value = cause?.data?.statusMessage ?? t('common.error') }
  finally { pending.value = false }
}
async function saveExpense() {
  if (!selected.value) return
  pending.value = true; error.value = ''
  try {
    const url = editExpense.value ? `/api/problems/${selected.value.id}/expenses/${editExpense.value.id}` : `/api/problems/${selected.value.id}/expenses`
    selected.value = await $fetch<Problem>(url, { method: editExpense.value ? 'PATCH' : 'POST', body: expenseForm })
    expenseOpen.value = false; await refresh()
  } catch (cause: any) { error.value = cause?.data?.statusMessage ?? t('common.error') }
  finally { pending.value = false }
}
function askToDeleteExpense(expense: Expense) {
  if (!selected.value || expenseDeletePending.value) return
  expenseToDelete.value = { problemId: selected.value.id, expense }
  expenseDeleteError.value = ''
  expenseDeleteOpen.value = true
}
async function removeExpense() {
  const target = expenseToDelete.value
  if (!target || expenseDeletePending.value) return
  expenseDeletePending.value = true
  expenseDeleteError.value = ''
  try {
    const updated = await $fetch<Problem>(`/api/problems/${target.problemId}/expenses/${target.expense.id}`, { method: 'DELETE' })
    if (selected.value?.id === target.problemId) selected.value = updated
    expenseDeleteOpen.value = false
    expenseToDelete.value = null
    await refresh()
  } catch (cause: any) {
    expenseDeleteError.value = cause?.data?.statusMessage ?? t('common.error')
  } finally {
    expenseDeletePending.value = false
  }
}
async function removeProblem() {
  if (!selected.value) return
  pending.value = true; error.value = ''
  try { await $fetch(`/api/problems/${selected.value.id}`, { method: 'DELETE' as any }); deleteOpen.value = false; detailOpen.value = false; selected.value = null; await refresh() }
  catch (cause: any) { error.value = cause?.data?.statusMessage ?? t('common.error') }
  finally { pending.value = false }
}
onBeforeUnmount(resetPhotos)
</script>

<template>
  <section class="page-wrap space-y-6">
    <PageHeader :title="t('problems.title')"><template #actions><UButton icon="i-lucide-plus" @click="openCreate">{{ t('problems.add') }}</UButton></template></PageHeader>
    <div class="surface grid gap-3 p-4 grid-cols-2 sm:grid-cols-3 sm:p-5"><UFormField :label="t('problems.status')"><USelect v-model="statusFilter" :items="statusOptions" class="w-full" /></UFormField><UFormField :label="t('problems.type')"><USelect v-model="categoryFilter" :items="categoryOptions" class="min-h-11 w-full text-left" /></UFormField><UFormField class="col-span-2 sm:col-span-1" :label="t('expenses.apartment')"><ApartmentSelect v-model="apartmentId" :apartments="apartments" :prepend-items="[{ label: t('problems.allApartments'), value: 'all' }]" /></UFormField></div>
    <div v-if="status === 'pending'" class="grid gap-2"><USkeleton v-for="item in 4" :key="item" class="h-14 rounded-2xl" /></div>
    <div v-else-if="problems.length" class="grid gap-2">
      <button v-for="problem in problems" :key="problem.id" type="button" class="surface interactive-row flex min-h-14 items-center justify-between gap-3 px-4 py-3 text-left transition-[background-color] duration-150 hover:bg-[var(--color-surface-muted)] focus-visible:outline-2 focus-visible:outline-[var(--color-primary)]" @click="openDetail(problem)">
        <div class="min-w-0 flex-1"><p class="truncate font-semibold" style="text-align: left">{{ capitalizeProblemDescription(problem.description) }}</p>
          <span v-if="problem.category === 'cash'" class="text-sm font-medium tabular-nums text-[var(--color-primary)]">{{ t('cash.category') }} · {{ formatMoney(problem.expectedAmountEur ?? 0) }}</span><span v-if="problem.origin === 'guest_count_change'" class="mt-1 inline-flex rounded-md bg-[var(--color-primary-soft)] px-2 py-0.5 text-xs font-medium text-[var(--color-primary)]">{{ t('problems.automatic') }}</span></div>
        <div class="flex shrink-0 items-center justify-end gap-3">
          <p class="hidden min-w-0 max-w-64 truncate text-sm text-[var(--color-muted)] sm:block">{{ problem.apartment.hotel.name }} · {{ problem.apartment.name }}</p>
          <StatusBadge :label="problem.resolvedAt ? t('problems.resolved') : t('problems.open')" :tone="problem.resolvedAt ? 'success' : 'danger'" />
          <span class="hidden shrink-0 text-xs text-[var(--color-muted)] lg:inline">{{ formatDateTime(problem.resolvedAt ?? problem.createdAt) }}</span>
          <strong class="shrink-0 tabular-nums">{{ formatMoney(problem.totalExpenseEur) }}</strong>
        </div>
      </button>
    </div>
    <EmptyState v-else icon="i-lucide-circle-alert" :title="t('problems.emptyTitle')" :description="t('problems.emptyDescription')"><template #actions><UButton @click="openCreate">{{ t('problems.add') }}</UButton></template></EmptyState>

    <ResponsiveFormDialog confirm-outside-close :outside-close-blocked="pending" v-model:open="formOpen" :title="t('problems.new')" :modal="true" :overlay="true"><template #body><UForm :key="validation.formKey.value" id="problem-form" :state="form" :validate="validate" :validate-on="validation.validateOn.value" novalidate class="form-grid" @error="validation.onError" @submit="saveProblem"><UFormField name="apartmentId" :label="t('expenses.apartment')"><ApartmentSelect v-model="form.apartmentId" :apartments="apartments" /></UFormField><ProblemCategoryFields v-model:category="form.category" v-model:amount="form.expectedAmountEur" /><UFormField name="description" :label="t('problems.problem')" class="w-full"><UInput v-model="form.description" class="w-full" /></UFormField><UFormField name="details" :label="t('problems.description')" class="w-full"><UTextarea v-model="form.details" class="w-full" :rows="5" /></UFormField><UFormField :label="t('problems.photos')" class="w-full"><PhotoFileInput :files="photos" @select="choosePhotos" /></UFormField><div v-if="photoPreviews.length" class="grid grid-cols-2 gap-2"><figure v-for="preview in photoPreviews" :key="preview.url" class="overflow-hidden rounded-xl bg-[var(--color-surface-muted)]"><img :src="preview.url" :alt="preview.file.name" class="aspect-[2/1] w-full object-cover ring-1 ring-inset ring-black/10 dark:ring-white/10" /><figcaption class="truncate p-2 text-xs">{{ preview.file.name }}</figcaption></figure></div><UAlert v-if="error" color="error" variant="soft" :description="error" /></UForm></template><template #footer><div class="form-actions form-actions--footer"><UButton color="neutral" variant="ghost" @click="formOpen = false">{{ t('common.cancel') }}</UButton><UButton type="submit" form="problem-form" :loading="pending">{{ t('common.save') }}</UButton></div></template></ResponsiveFormDialog>

    <ResponsiveFormDialog
      :confirm-outside-close="selectedOpen"
      :outside-close-blocked="pending"
      v-model:open="detailOpen"
      :title="t('problems.card')"
      :slideover-ui="{ footer: 'shrink-0 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] shadow-[0_-8px_24px_rgba(35,64,52,0.08)]' }"
    >
      <template #body>
        <div v-if="selected" class="space-y-6">
          <UAlert v-if="error" color="error" variant="soft" :description="error" />
          <UAlert v-if="selected.deletionRequestedAt" color="warning" variant="soft" title="Запрошено удаление">
            <template #actions>
              <UButton color="error" size="sm" :loading="pending" @click="decideDeletion(true)">Одобрить</UButton>
              <UButton color="neutral" size="sm" :loading="pending" @click="decideDeletion(false)">Отклонить</UButton>
            </template>
          </UAlert>

          <section class="problem-detail-section space-y-4">
            <div class="flex items-start justify-between gap-3">
              <div>
                <p class="font-semibold">{{ selected.apartment.hotel.name }} · {{ selected.apartment.name }}</p>
                <p class="mt-1 text-sm text-[var(--color-muted)]">{{ t('problems.createdBy', { name: selected.createdBy?.name ?? '—', date: formatDateTime(selected.createdAt) }) }}</p>
              </div>
              <div class="flex items-center gap-2"><span v-if="selected.origin === 'guest_count_change'" class="rounded-md bg-[var(--color-primary-soft)] px-2 py-0.5 text-xs font-medium text-[var(--color-primary)]">{{ t('problems.automatic') }}</span><StatusBadge :label="selected.resolvedAt ? t('problems.resolved') : t('problems.open')" :tone="selected.resolvedAt ? 'success' : 'danger'" /></div>
            </div>
            <div class="space-y-3">
              <ProblemCategoryFields v-if="selected.origin !== 'guest_count_change'" v-model:category="selected.category" v-model:amount="selected.expectedAmountEur" :disabled="!selectedOpen" />
              <UFormField :label="t('problems.problem')"><UInput v-model="selected.description" class="w-full" :disabled="!selectedOpen || selected.origin === 'guest_count_change'" /></UFormField>
              <UFormField :label="t('problems.description')"><UTextarea v-model="selected.details" class="w-full" :rows="5" :disabled="!selectedOpen || selected.origin === 'guest_count_change'" /></UFormField>
            </div>
            <div v-if="selected.attachments.length || photoPreviews.length" class="grid grid-cols-2 gap-2">
              <PhotoViewer v-for="attachment in selected.attachments" :key="attachment.id" :src="clientResourceUrl(`/api/attachments/${attachment.id}/file`)" :alt="attachment.fileName" class="min-w-0 overflow-hidden rounded-xl bg-[var(--color-surface-muted)]">
                <img :src="clientResourceUrl(`/api/attachments/${attachment.id}/file?variant=card`)" alt="" class="aspect-[2/1] w-full object-cover" />
                <span class="block truncate p-2 text-xs">{{ attachment.fileName }}</span>
              </PhotoViewer>
              <figure v-for="preview in photoPreviews" :key="preview.url" class="overflow-hidden rounded-xl bg-[var(--color-surface-muted)]"><img :src="preview.url" :alt="preview.file.name" class="aspect-[2/1] w-full object-cover ring-1 ring-inset ring-black/10 dark:ring-white/10" /><figcaption class="truncate p-2 text-xs">{{ preview.file.name }}</figcaption></figure>
            </div>
            <UFormField v-if="selectedOpen" :label="t('problems.photos')"><PhotoFileInput :files="photos" @select="choosePhotos" /></UFormField>
            <div v-if="selected.cleaningId || selected.sourceTaskId" class="text-sm font-medium text-[var(--color-primary)]"><NuxtLink v-if="selected.cleaningId" :to="`/cleanings/${selected.cleaningId}`">{{ t('problems.openCleaning') }}</NuxtLink><NuxtLink v-else :to="`/tasks/${selected.sourceTaskId}`">Открыть исходную задачу</NuxtLink></div>
          </section>

          <section class="problem-detail-section space-y-2">
            <div class="flex items-center justify-between gap-3">
              <h3 class="font-semibold">Задача по проблеме</h3>
              <UButton v-if="selectedOpen && !selected.activeSolutionTask" color="neutral" variant="soft" class="min-h-11 active:scale-[0.96] transition-transform" @click="openTask">Назначить</UButton>
            </div>
            <div v-if="selected.activeSolutionTask" class="flex items-center justify-between rounded-xl bg-[var(--color-surface-muted)] p-3"><NuxtLink :to="`/tasks/${selected.activeSolutionTask.id}`" class="font-medium text-[var(--color-primary)]">{{ selected.activeSolutionTask.title }}</NuxtLink><StatusBadge :label="taskStatusLabels[selected.activeSolutionTask.status] ?? selected.activeSolutionTask.status" :tone="selected.activeSolutionTask.status === 'resolved' ? 'warning' : 'info'" /></div>
            <div v-if="selected.solutionTasks?.some(task => task.status === 'completed')" class="space-y-2"><p class="text-sm font-medium text-[var(--color-muted)]">Завершённые задачи</p><NuxtLink v-for="task in selected.solutionTasks?.filter(task => task.status === 'completed')" :key="task.id" :to="`/tasks/${task.id}`" class="block text-sm text-[var(--color-primary)]">{{ task.title }}</NuxtLink></div>
          </section>

          <section class="problem-detail-section space-y-3">
            <div class="flex items-center justify-between gap-3"><h3 class="font-semibold">{{ t('problems.expenses') }}</h3><UButton v-if="selectedOpen" color="neutral" variant="soft" icon="i-lucide-plus" class="min-h-11" @click="openExpense()">{{ t('problems.addExpense') }}</UButton></div>
            <p class="text-right text-sm font-semibold">{{ t('problems.total') }}: {{ formatMoney(selected.totalExpenseEur) }}</p>
          </section>
        </div>
      </template>
      <template #footer>
        <div v-if="selected" class="flex w-full flex-wrap items-center gap-2">
          <UButton v-if="selectedOpen" type="button" color="error" variant="soft" icon="i-lucide-trash-2" class="min-w-11 justify-center" :disabled="awaitingCash" :aria-label="t('common.delete')" @click="deleteOpen = true" />
          <div class="ms-auto flex flex-wrap items-center justify-end gap-2">
            <template v-if="selectedOpen">
              <UButton v-if="selected.origin !== 'guest_count_change'" color="neutral" variant="soft" icon="i-lucide-save" :loading="pending" @click="saveDescription">{{ t('common.save') }}</UButton>
              <UButton icon="i-lucide-circle-check" @click="resolveOpen = true">{{ t('problems.resolve') }}</UButton>
            </template>
            <UButton v-else color="neutral" variant="outline" icon="i-lucide-rotate-ccw" :loading="pending" @click="reopen">{{ t('problems.reopen') }}</UButton>
          </div>
        </div>
      </template>
    </ResponsiveFormDialog>
    <ResponsiveFormDialog confirm-outside-close :outside-close-blocked="pending" v-model:open="taskOpen" title="Назначить" :modal="true" :overlay="true"><template #body><form id="problem-task-form" class="form-grid" @submit.prevent="saveTask"><ProblemCategoryFields v-model:category="taskForm.category" v-model:amount="taskForm.expectedAmountEur" task />
          <UCheckbox v-if="taskForm.category === 'cash'" v-model="taskForm.reportIncluded" :label="t('cash.includeReport')" class="min-h-11 items-center" />
          <UFormField label="Исполнитель" required><USelectMenu v-model="taskForm.assigneeId" :items="taskAssigneeOptions as any" value-key="value" :search-input="{ placeholder: t('common.searchAssignee'), variant: 'none', autofocus: false }" :content="{ bodyLock: true }" :ui="{ content: 'assignee-select-menu', viewport: 'min-h-0 overflow-y-auto overscroll-contain touch-pan-y', item: 'min-h-11 items-center' }" class="w-full" /></UFormField><UFormField label="Название"><UInput v-model="taskForm.title" /></UFormField><UFormField label="Описание" class="w-full"><UTextarea v-model="taskForm.description" class="w-full" /></UFormField><UFormField label="Приоритет"><USelect v-model="taskForm.priority" :items="[{ label: 'Обычный', value: 'normal' }, { label: 'Высокий', value: 'high' }]" class="w-full" /></UFormField><UFormField label="Срок"><DateInput v-model="taskForm.dueOn" /></UFormField><TaskCostFields v-if="taskForm.category === 'general'" v-model:owner-cost-eur="taskForm.ownerCostEur" v-model:assignee-payout-eur="taskForm.assigneePayoutEur" /><UFormField v-else :label="t('work.payout')"><MoneyInput v-model="taskForm.assigneePayoutEur" /></UFormField><WorkChecklistField v-if="taskForm.category === 'general'" v-model="taskForm.checklist" :disabled="pending" /><UAlert v-if="error" color="error" variant="soft" :description="error" /></form></template><template #footer><div class="form-actions form-actions--footer"><UButton color="neutral" variant="ghost" @click="taskOpen = false">{{ t('common.cancel') }}</UButton><UButton type="submit" form="problem-task-form" :loading="pending">Создать задачу</UButton></div></template></ResponsiveFormDialog>
    <ResponsiveFormDialog confirm-outside-close :outside-close-blocked="pending" v-model:open="expenseOpen" :title="editExpense ? t('problems.editExpense') : t('problems.addExpense')" :modal="true" :overlay="true"><template #body><UForm :key="expenseValidation.formKey.value" id="problem-expense-form" :state="expenseForm" :validate="validateExpense" :validate-on="expenseValidation.validateOn.value" novalidate class="form-grid" @error="expenseValidation.onError" @submit="saveExpense"><UFormField name="occurredOn" :label="t('expenses.date')"><DateInput v-model="expenseForm.occurredOn" /></UFormField><UFormField name="amountEur" :label="t('expenses.amount')"><MoneyInput v-model="expenseForm.amountEur" /></UFormField><UFormField name="description" :label="t('expenses.description')" class="w-full"><UTextarea v-model="expenseForm.description" class="w-full" :rows="4" /></UFormField></UForm></template><template #footer><div class="form-actions form-actions--footer"><UButton color="neutral" variant="ghost" @click="expenseOpen = false">{{ t('common.cancel') }}</UButton><UButton type="submit" form="problem-expense-form" :loading="pending">{{ t('common.save') }}</UButton></div></template></ResponsiveFormDialog>
    <FormModal
      v-model:open="resolveOpen"
      :outside-close-blocked="pending"
      :title="t('problems.resolve')"
      :ui="{ overlay: 'z-35!', content: 'z-36!' }"
    >
      <template #body>
        <div class="space-y-4">
          <UFormField :label="t('problems.resolutionComment')">
            <UTextarea v-model="resolutionComment" class="w-full" :rows="4" />
          </UFormField>
          <USkeleton v-if="checkingResolution" class="h-11 w-full" />
          <template v-else-if="selected?.activeSolutionTask && !resolutionLoadError">
            <UFormField v-if="awaitingCash" :label="t('cash.receivedAmount')" :help="t('problems.receiveFirst')" required>
              <MoneyInput v-model="receivedAmountEur" class="w-full" />
            </UFormField>
            <UFormField v-else :label="t('problems.linkedTask')">
              <USelect v-model="taskDisposition" :items="dispositionOptions" class="min-h-11 w-full text-left" />
            </UFormField>
            <div v-if="completionBlock" class="space-y-2">
              <p class="text-sm">{{ completionBlock }}</p>
              <UButton :to="`/tasks/${selected.activeSolutionTask.id}`" color="neutral" variant="soft" class="min-h-11">{{ t('problems.openTask') }}</UButton>
            </div>
          </template>
          <UAlert v-if="error" color="error" variant="soft" :description="error" />
          <div class="form-actions flex-wrap">
            <UButton color="neutral" variant="ghost" :disabled="pending" @click="resolveOpen = false">{{ t('common.cancel') }}</UButton>
            <UButton v-if="resolutionLoadError" @click="refreshResolution">{{ t('common.retry') }}</UButton>
            <UButton v-else :loading="pending || checkingResolution" :disabled="!!completionBlock || (awaitingCash && receivedAmountEur === null)" @click="resolve">
              {{ awaitingCash ? t('problems.receiveAndClose') : t('problems.resolve') }}
            </UButton>
          </div>
        </div>
      </template>
    </FormModal>
    <DeleteConfirmModal v-model:open="expenseDeleteOpen" :title="t('problems.deleteExpenseQuestion')" :description="expenseToDelete ? `${expenseToDelete.expense.description} · ${formatMoney(expenseToDelete.expense.amountEur)}` : ''" :loading="expenseDeletePending" :error="expenseDeleteError" @confirm="removeExpense" />
    <DeleteConfirmModal v-model:open="deleteOpen" :title="t('problems.delete')" :description="t('problems.deleteDescription')" :loading="pending" :error="error" @confirm="removeProblem" />
  </section>
</template>
