<script setup lang="ts">
import Decimal from 'decimal.js'
import type { DropdownMenuItem, FormErrorEvent } from '@nuxt/ui'
import { ChecklistConfigurationField, ChecklistTemplateList } from '#fsd/entities/checklist'
import { createFormValidator, useMoneyFormat, useSubmitFormValidation } from '#fsd/shared/lib'
import { ConfirmActionModal, MoneyInput, PageHeader, EmptyState, DeleteConfirmModal, ResponsiveFormDialog } from '#fsd/shared/ui'
import { useCurrentUser } from '#fsd/shared/auth'
import { useI18n } from 'vue-i18n'
import { apartmentTypeInputSchema, type ChecklistConfiguration, type ChecklistTemplateEntry } from '@contracts/crm'

const currentUser = useCurrentUser()
const { t } = useI18n()
const { formatMoney } = useMoneyFormat()
if (!currentUser.value?.roles.includes('administrator')) await navigateTo('/')
type Consumable = { id: string; name: string; category: string; unit: string }
type AutoWriteOff = { consumableId: string; quantity: number }
type ApartmentType = { id: string; name: string; ownerTotalEur: number; cleanerPoolEur: number; laundryEur: number; serviceEur: number; defaultLinenGuestCount: number; defaultChecklist: ChecklistTemplateEntry[]; checklistConfiguration?: ChecklistConfiguration | null; autoWriteOffs: AutoWriteOff[] }
const { data: types, refresh, status } = await useAsyncData('settings-apartment-types', () => currentUser.value ? $fetch<ApartmentType[]>('/api/apartment-types') : Promise.resolve([]), { server: false, default: () => [], watch: [currentUser] })
const { data: consumables } = await useAsyncData('settings-auto-write-off-consumables', () => currentUser.value ? $fetch<Consumable[]>('/api/consumables') : Promise.resolve([]), { server: false, default: () => [], watch: [currentUser] })
const open = ref(false); const pending = ref(false); const error = ref('')
const deleteOpen = ref(false); const deletePending = ref(false); const typeToDelete = ref<ApartmentType | null>(null)
const typeToEdit = ref<ApartmentType | null>(null)
const form = reactive({ name: '', defaultLinenGuestCount: 2, cleanerPoolEur: 0 as number | null, laundryEur: 0 as number | null, serviceEur: 0 as number | null, checklistConfiguration: { entries: [], templateIds: [] } as ChecklistConfiguration, autoWriteOffs: [] as AutoWriteOff[] })
const discardOpen = ref(false)
let initialEditForm = ''
const validation = useSubmitFormValidation()
const validate = createFormValidator(apartmentTypeInputSchema, t)
const checklistEditor = ref<InstanceType<typeof ChecklistConfigurationField>>()
const totalEur = computed(() => Number(new Decimal(form.cleanerPoolEur ?? 0).plus(form.laundryEur ?? 0).plus(form.serviceEur ?? 0).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)))
const checklistTemplate = computed(() => [t('common.checklistLinen'), t('common.checklistBathroom'), t('common.checklistSupplies')])
function resetForm() { Object.assign(form, { name: '', defaultLinenGuestCount: 2, cleanerPoolEur: 0, laundryEur: 0, serviceEur: 0, checklistConfiguration: { entries: [...checklistTemplate.value], templateIds: [] }, autoWriteOffs: [] }) }
function openCreate() { typeToEdit.value = null; resetForm(); validation.reset(); error.value = ''; open.value = true }
function openEdit(type: ApartmentType) {
  typeToEdit.value = type
  Object.assign(form, {
    name: type.name,
    defaultLinenGuestCount: type.defaultLinenGuestCount,
    cleanerPoolEur: type.cleanerPoolEur,
    laundryEur: type.laundryEur,
    serviceEur: type.serviceEur,
    checklistConfiguration: {
      entries: (type.checklistConfiguration?.entries ?? type.defaultChecklist ?? checklistTemplate.value)
        .map(entry => typeof entry === 'string' ? entry : { name: entry.name, items: [...entry.items] }),
      templateIds: [...(type.checklistConfiguration?.templateIds ?? [])]
    },
    autoWriteOffs: (type.autoWriteOffs ?? []).map(rule => ({ ...rule, quantity: Number(rule.quantity) }))
  })
  initialEditForm = JSON.stringify(form)
  validation.reset()
  error.value = ''
  open.value = true
}

function requestClose() {
  if (pending.value) return
  if (typeToEdit.value && JSON.stringify(form) !== initialEditForm) {
    discardOpen.value = true
    return
  }
  open.value = false
}

function discardChanges() {
  discardOpen.value = false
  open.value = false
}
async function save() { pending.value = true; error.value = ''; try { await $fetch(typeToEdit.value ? `/api/apartment-types/${typeToEdit.value.id}` : '/api/apartment-types', { method: typeToEdit.value ? 'PATCH' : 'POST', body: form }); open.value = false; typeToEdit.value = null; resetForm(); await refresh() } catch (cause: any) { error.value = cause?.data?.statusMessage ?? t('common.error') } finally { pending.value = false } }
function askToDelete(type: ApartmentType) { typeToDelete.value = type; error.value = ''; deleteOpen.value = true }
function typeMenuItems(type: ApartmentType): DropdownMenuItem[] {
  return [
    { label: t('apartmentTypes.edit'), icon: 'i-lucide-pencil', onSelect: () => openEdit(type) },
    { label: t('common.delete'), icon: 'i-lucide-trash-2', color: 'error', onSelect: () => askToDelete(type) }
  ]
}
function onFormError(event: FormErrorEvent) {
  checklistEditor.value?.revealErrors(event)
  return validation.onError(event)
}
function writeOffRule(consumableId: string) { return form.autoWriteOffs.find(rule => rule.consumableId === consumableId) }
function writeOffRuleIndex(consumableId: string) { return form.autoWriteOffs.findIndex(rule => rule.consumableId === consumableId) }
function setWriteOffEnabled(consumableId: string, enabled: boolean) { const existing = writeOffRule(consumableId); if (enabled && !existing) form.autoWriteOffs.push({ consumableId, quantity: 1 }); else if (!enabled && existing) form.autoWriteOffs.splice(form.autoWriteOffs.indexOf(existing), 1) }
async function removeType() { if (!typeToDelete.value) return; deletePending.value = true; error.value = ''; try { await $fetch(`/api/apartment-types/${typeToDelete.value.id}`, { method: 'DELETE' }); deleteOpen.value = false; typeToDelete.value = null; await refresh() } catch (cause: any) { error.value = cause?.data?.statusMessage ?? t('common.error') } finally { deletePending.value = false } }
</script>

<template>
  <section class="page-wrap space-y-6">
    <PageHeader :title="t('apartmentTypes.title')">
      <template #actions><UButton icon="i-lucide-plus" @click="openCreate">{{ t('apartmentTypes.add') }}</UButton></template>
    </PageHeader>

    <div v-if="status === 'pending'" class="grid gap-4 md:grid-cols-2"><USkeleton v-for="item in 2" :key="item" class="h-48 rounded-2xl" /></div>
    <div v-else-if="types?.length" class="grid gap-4 md:grid-cols-2">
      <article v-for="type in types" :key="type.id" class="surface catalog-card">
        <header class="catalog-card__header">
          <div class="catalog-card__icon"><UIcon name="i-lucide-building-2" class="size-5" /></div>
          <div class="catalog-card__content"><h2 class="break-words text-xl font-semibold leading-tight">{{ type.name }}</h2></div>
        </header>
        <div class="catalog-card__body">
        <dl class="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4"><div><dt class="text-[var(--color-muted)]">{{ t('apartmentTypes.cleaning') }}</dt><dd class="mt-1 font-semibold tabular-nums">{{ formatMoney(type.cleanerPoolEur) }}</dd></div><div><dt class="text-[var(--color-muted)]">{{ t('apartmentTypes.laundry') }}</dt><dd class="mt-1 font-semibold tabular-nums">{{ formatMoney(type.laundryEur) }}</dd></div><div><dt class="text-[var(--color-muted)]">{{ t('apartmentTypes.service') }}</dt><dd class="mt-1 font-semibold tabular-nums">{{ formatMoney(type.serviceEur) }}</dd></div><div><dt class="text-[var(--color-muted)]">{{ t('apartmentTypes.defaultLinenGuests') }}</dt><dd class="mt-1 font-semibold tabular-nums">{{ type.defaultLinenGuestCount }}</dd></div></dl>
        <div class="mt-5 border-t border-[var(--color-line)] pt-4">
          <p class="text-sm font-semibold">{{ t('apartmentTypes.checklist') }}</p>
          <ChecklistTemplateList v-if="type.defaultChecklist?.length" :entries="type.defaultChecklist" class="mt-2" />
          <p v-else class="mt-2 text-sm text-[var(--color-muted)]">{{ t('apartmentTypes.noItems') }}</p>
        </div>
        <div class="mt-5 border-t border-[var(--color-line)] pt-4"><p class="text-sm font-semibold">{{ t('apartmentTypes.autoWriteOff') }}</p><p class="mt-1 text-sm text-[var(--color-muted)]">{{ type.autoWriteOffs?.length ? type.autoWriteOffs.map(rule => `${consumables?.find(item => item.id === rule.consumableId)?.name ?? ''}: ${rule.quantity} ${consumables?.find(item => item.id === rule.consumableId)?.unit ?? ''}`).join(' · ') : t('apartmentTypes.autoWriteOffNone') }}</p></div>
        </div>
        <footer class="catalog-card__footer">
          <div><p class="text-xs text-[var(--color-muted)]">{{ t('apartmentTypes.total') }}</p><strong class="tabular-nums">{{ formatMoney(type.ownerTotalEur) }}</strong></div>
          <UDropdownMenu :items="typeMenuItems(type)" :content="{ align: 'end' }" :modal="false">
            <UButton color="neutral" variant="ghost" icon="i-lucide-ellipsis-vertical" :aria-label="`${t('apartmentTypes.edit')}: ${type.name}`" class="min-h-11 min-w-11" />
          </UDropdownMenu>
        </footer>
      </article>
    </div>
    <EmptyState v-else icon="i-lucide-coins" :title="t('apartmentTypes.emptyTitle')" :description="t('apartmentTypes.emptyDescription')" />

    <ResponsiveFormDialog confirm-outside-close :outside-close-blocked="pending" :on-confirm-outside-close="discardChanges" :open="open" :title="typeToEdit ? t('apartmentTypes.edit') : t('apartmentTypes.new')" :modal="true" :overlay="true" @update:open="isOpen => !isOpen && requestClose()">
      <template #body>
        <UForm :key="validation.formKey.value" id="apartment-type-form" :state="form" :validate="validate" :validate-on="validation.validateOn.value" novalidate class="form-grid" @error="onFormError" @submit="save">
          <UFormField name="name" :label="t('apartmentTypes.name')">
            <UInput v-model="form.name" class="w-full" placeholder="Studio" />
          </UFormField>

          <UFormField
            name="defaultLinenGuestCount"
            orientation="horizontal"
            :label="t('apartmentTypes.defaultLinenGuests')"
            :description="t('apartmentTypes.defaultLinenGuestsHint')"
            :ui="{ root: 'items-start gap-3 border-t border-[var(--color-line)] pt-3', wrapper: 'min-w-0 flex-1', container: 'w-24 shrink-0' }"
          >
            <UInput v-model.number="form.defaultLinenGuestCount" type="number" min="1" max="50" class="w-full tabular-nums" />
          </UFormField>

          <section aria-labelledby="apartment-type-tariff" class="space-y-2 rounded-xl bg-[var(--color-primary-soft)] p-3">
            <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <h3 id="apartment-type-tariff" class="font-semibold">{{ t('common.tariff') }}</h3>
              <output :aria-label="t('apartmentTypes.total')" class="text-xl font-semibold tabular-nums">
                {{ formatMoney(totalEur) }}
              </output>
            </div>
            <div class="grid grid-cols-3 gap-2">
              <UFormField name="cleanerPoolEur" :label="t('apartmentTypes.cleaning')" class="min-w-0">
                <MoneyInput v-model="form.cleanerPoolEur" :empty-value="0" />
              </UFormField>
              <UFormField name="laundryEur" :label="t('apartmentTypes.laundry')" class="min-w-0">
                <MoneyInput v-model="form.laundryEur" :empty-value="0" />
              </UFormField>
              <UFormField name="serviceEur" :label="t('apartmentTypes.service')" class="min-w-0">
                <MoneyInput v-model="form.serviceEur" :empty-value="0" />
              </UFormField>
            </div>
          </section>

          <section aria-labelledby="apartment-type-checklist" class="space-y-3 border-t border-[var(--color-line)] pt-3">
            <h3 id="apartment-type-checklist" class="flex items-center gap-2 font-semibold">
              <UIcon name="i-lucide-list-checks" class="size-5 shrink-0 text-[var(--color-primary)]" aria-hidden="true" />
              {{ t('apartmentTypes.checklist') }}
            </h3>
            <ChecklistConfigurationField ref="checklistEditor" v-model="form.checklistConfiguration" :disabled="pending" />
            <p class="border-t border-[var(--color-line)] pt-2 text-sm text-[var(--color-muted)]">{{ t('apartmentTypes.checklistNote') }}</p>
          </section>

          <section class="border-t border-[var(--color-line)] pt-4"><div class="mb-2"><p class="font-semibold">{{ t('apartmentTypes.autoWriteOff') }}</p><p class="text-sm text-[var(--color-muted)]">{{ t('apartmentTypes.autoWriteOffHint') }}</p></div><div v-if="consumables?.length" class="divide-y divide-[var(--color-line)] rounded-xl border border-[var(--color-line)]"><div v-for="item in consumables" :key="item.id" class="flex min-h-14 items-center gap-3 px-3 py-2"><UCheckbox :model-value="Boolean(writeOffRule(item.id))" :label="item.name" class="min-w-0 flex-1" @update:model-value="setWriteOffEnabled(item.id, Boolean($event))" /><UFormField v-if="writeOffRule(item.id)" :name="`autoWriteOffs.${writeOffRuleIndex(item.id)}.quantity`" class="w-28"><UInput v-model.number="writeOffRule(item.id)!.quantity" type="number" min=".001" step=".001" class="w-full" :aria-label="`${item.name}: ${t('common.quantityPerCleaning')}`"><template #trailing>{{ item.unit }}</template></UInput></UFormField></div></div><p v-else class="text-sm text-[var(--color-muted)]">{{ t('apartmentTypes.autoWriteOffNoConsumables') }}</p></section>
          <UAlert v-if="error && !deleteOpen" color="error" variant="soft" :description="error" />
        </UForm>
      </template>
      <template #footer><div class="form-actions form-actions--footer"><UButton type="button" color="neutral" variant="ghost" :disabled="pending" @click="requestClose">{{ t('common.cancel') }}</UButton><UButton type="submit" form="apartment-type-form" :loading="pending">{{ typeToEdit ? t('common.save') : t('apartmentTypes.create') }}</UButton></div></template>
    </ResponsiveFormDialog>
    <ConfirmActionModal
      v-model:open="discardOpen"
      :ui="{ overlay: 'z-40!', content: 'z-40!' }"
      :title="t('apartmentTypes.discardTitle')"
      :description="t('apartmentTypes.discardDescription')"
      :confirm-label="t('apartmentTypes.discardConfirm')"
      cancel-primary
      @confirm="discardChanges"
    />
    <DeleteConfirmModal v-model:open="deleteOpen" :title="t('common.deleteForever')" :description="t('common.irreversible')" :loading="deletePending" :error="error" @confirm="removeType" />
  </section>
</template>
