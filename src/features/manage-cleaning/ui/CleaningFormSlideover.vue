<script setup lang="ts">
import type { Apartment } from "#fsd/entities/apartment";
import { ApartmentSelect } from "#fsd/entities/apartment";
import { WorkChecklistField } from "#fsd/entities/checklist";
import type { Cleaning } from "#fsd/entities/cleaning";
import type { Stay } from "#fsd/entities/stay";
import {
  createFormValidator,
  useMoneyFormat,
  useSubmitFormValidation,
} from "#fsd/shared/lib";
import { DateInput, GroupedUserMultiSelect, MoneyInput, ResponsiveFormDialog } from "#fsd/shared/ui";
import { useI18n } from "vue-i18n";
import { buildCleaningChecklist, checklistHasSameItems, cleaningInputSchema, type ChecklistItem } from "@contracts/crm";

type CleaningFormState = {
  apartmentId: string;
  stayId: string | null;
  cleanerIds: string[];
  cashAssigneeId: string | null;
  scheduledOn: string;
  assignmentComment: string;
  isUrgent: boolean;
  urgencyOverride: boolean | null;
  cleanerPoolEur: number;
  laundryEur: number;
  serviceEur: number;
  checklist: ChecklistItem[];
  reason: string;
};

export type CleaningDraft = Omit<CleaningFormState, "checklist"> & { checklist?: ChecklistItem[]; checklistCustomized?: boolean };

const props = withDefaults(
  defineProps<{
    open: boolean;
    apartments: Apartment[];
    stays: Stay[];
    team: Array<{ id: string; name: string; roles: string[] }>;
    editingCleaning?: Cleaning | null;
    initialStayId?: string | null;
    pending?: boolean;
    error?: string;
  }>(),
  { editingCleaning: null, initialStayId: null, pending: false, error: "" },
);
const emit = defineEmits<{
  "update:open": [value: boolean];
  submit: [draft: CleaningDraft];
}>();
const { t } = useI18n();
const { formatMoney } = useMoneyFormat();
const linked = ref(
  Boolean(props.initialStayId || props.editingCleaning?.stayId),
);
const form = reactive<CleaningFormState>({
  apartmentId: "",
  stayId: null,
  cleanerIds: [],
  cashAssigneeId: null,
  scheduledOn: "",
  assignmentComment: "",
  isUrgent: false,
  urgencyOverride: null,
  cleanerPoolEur: 0,
  laundryEur: 0,
  serviceEur: 0,
  checklist: [],
  reason: "",
});
const validation = useSubmitFormValidation();
const validateCleaningContract = createFormValidator(cleaningInputSchema, t);
function validate(state: unknown) {
  const errors = validateCleaningContract(state);
  if (linked.value && !form.stayId) {
    errors.push({ name: "stayId", message: t("validation.chooseBooking") });
  }
  if (tariffChanged.value && form.reason.trim().length < 3) {
    errors.push({ name: "reason", message: t("validation.tariffReason") });
  }
  if (needsCashAssignee.value && !form.cashAssigneeId) errors.push({ name: 'cashAssigneeId', message: 'Выберите ответственного за наличные' });
  return errors;
}
const tariffOpen = ref(false);
const noAssigneeConfirmationOpen = ref(false);
const tariffTotal = computed(() =>
  Number((form.cleanerPoolEur + form.laundryEur + form.serviceEur).toFixed(2)),
);
const tariffChanged = computed(() => {
  const before = props.editingCleaning?.tariffSnapshot;
  return Boolean(
    before &&
    (Number(before.cleanerPoolEur ?? 0) !== form.cleanerPoolEur ||
      Number(before.laundryEur ?? 0) !== form.laundryEur ||
      Number(before.serviceEur ?? 0) !== form.serviceEur),
  );
});
const selectedStay = computed(() =>
  props.stays.find((stay) => stay.id === form.stayId),
);
const needsCashAssignee = computed(() => Boolean(selectedStay.value && Number(selectedStay.value.cashAmountEur ?? 0) > 0 && form.cleanerIds.length));
const cashAssigneeOptions = computed(() => props.team
  .filter(member => member.roles.some(role => ['cleaner', 'specialist', 'administrator'].includes(role)))
  .map(member => ({ label: member.name, value: member.id })));
const automaticUrgent = computed(() => {
  if (!form.apartmentId || !form.scheduledOn) return false;
  return props.stays.some(stay => stay.apartmentId === form.apartmentId && stay.checkOutOn === form.scheduledOn)
    && props.stays.some(stay => stay.apartmentId === form.apartmentId && stay.checkInOn === form.scheduledOn);
});
const effectiveUrgent = computed(() => form.urgencyOverride ?? automaticUrgent.value);
const showAllStays = ref(false);
function currentLocalDate() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
const availableStays = computed(() =>
  props.stays.filter(
    (stay) =>
      (showAllStays.value || stay.id === form.stayId || stay.checkOutOn >= currentLocalDate()) &&
      (!stay.cleaning || stay.cleaning.id === props.editingCleaning?.id),
  ),
);
const cleanerGroups = computed(() => [
  { role: 'cleaner', label: t('common.cleaners') },
  { role: 'administrator', label: t('common.administrators') },
]);
const cleanerSelectOpen = ref(false);
const canChangeContext = computed(
  () =>
    !props.editingCleaning ||
    !["in_progress", "completed", "canceled"].includes(
      props.editingCleaning.status,
    ),
);
function checklistFromApartment(apartmentId: string) {
  const apartment = props.apartments.find((item) => item.id === apartmentId);
  return buildCleaningChecklist(
    apartment?.type?.defaultChecklist ?? [],
    apartment?.additionalChecklist ?? [],
  );
}
const checklistMode = ref<boolean>();
const checklistChanged = computed(() => {
  if (!form.apartmentId) return false;
  const template = checklistFromApartment(form.apartmentId);
  return (
    (checklistMode.value ?? props.editingCleaning?.checklistCustomized) === true ||
    !checklistHasSameItems(form.checklist, template) ||
    form.checklist.some((item, index) => item.checked !== template[index]?.checked)
  );
});

let pendingTariffApartmentId: string | null = null;
function applyApartmentTariff(apartmentId: string) {
  const apartment = props.apartments.find((item) => item.id === apartmentId);
  const tariff = apartment?.tariffOverride ?? apartment?.type;
  pendingTariffApartmentId = tariff ? null : apartmentId;
  if (!tariff) return;
  Object.assign(form, {
    cleanerPoolEur: tariff.cleanerPoolEur,
    laundryEur: tariff.laundryEur,
    serviceEur: tariff.serviceEur,
  });
}

function reset() {
  const cleaning = props.editingCleaning;
  const stayId = cleaning?.stayId ?? props.initialStayId ?? null;
  const stay = props.stays.find((item) => item.id === stayId);
  const apartmentId = cleaning?.apartmentId ?? stay?.apartmentId ?? "";
  pendingTariffApartmentId = null;
  checklistMode.value = undefined;
  cleanerSelectOpen.value = false;
  linked.value = Boolean(stayId);
  showAllStays.value = false;
  Object.assign(form, {
    apartmentId,
    stayId,
    cleanerIds: cleaning?.assignments.map((item) => item.cleanerId) ?? [],
    cashAssigneeId: cleaning?.cashAssigneeId ?? null,
    scheduledOn: cleaning?.scheduledOn ?? stay?.checkOutOn ?? "",
    assignmentComment: cleaning?.assignmentComment ?? "",
    isUrgent: cleaning?.isUrgent ?? false,
    urgencyOverride: cleaning?.urgencyOverride ?? null,
    cleanerPoolEur: cleaning?.tariffSnapshot.cleanerPoolEur ?? 0,
    laundryEur: cleaning?.tariffSnapshot.laundryEur ?? 0,
    serviceEur: cleaning?.tariffSnapshot.serviceEur ?? 0,
    checklist:
      cleaning?.checklist.map((item) => ({ ...item })) ??
      checklistFromApartment(stay?.apartmentId ?? ""),
    reason: "",
  });
  if (!cleaning && apartmentId) applyApartmentTariff(apartmentId);
  tariffOpen.value = false;
  validation.reset();
}
watch([() => form.apartmentId, () => form.scheduledOn, automaticUrgent], () => {
  if (form.urgencyOverride === null) form.isUrgent = automaticUrgent.value;
});
function setUrgency(value: boolean) {
  form.urgencyOverride = value;
  form.isUrgent = value;
}
function useAutomaticUrgency() {
  form.urgencyOverride = null;
  form.isUrgent = automaticUrgent.value;
}
watch(
  () => props.open,
  (value) => {
    if (value) reset();
  },
  { immediate: true },
);
watch(
  () => form.stayId,
  (value) => {
    const stay = props.stays.find((item) => item.id === value);
    if (!stay || !linked.value || !canChangeContext.value) return;
    form.apartmentId = stay.apartmentId;
    if (!form.scheduledOn) form.scheduledOn = stay.checkOutOn;
  },
);
watch(linked, (value) => {
  if (!value) form.stayId = null;
});
function chooseApartment(apartmentId: string) {
  form.apartmentId = apartmentId;
}
watch(
  () => form.apartmentId,
  (value, previous) => {
    if (!value || !props.open) return;
    if (value === props.editingCleaning?.apartmentId && checklistMode.value === undefined) return;
    if (!props.editingCleaning) {
      applyApartmentTariff(value);
      if (checklistMode.value !== true) form.checklist = checklistFromApartment(value);
    } else if (checklistMode.value === false || (checklistMode.value === undefined && (
      props.editingCleaning.checklistCustomized === false ||
      (props.editingCleaning.checklistCustomized == null && checklistHasSameItems(form.checklist, checklistFromApartment(previous)) && form.checklist.every(item => !item.checked))
    ))) {
      restoreChecklistTemplate();
    }
  },
);
watch(
  () => props.apartments,
  () => {
    if (pendingTariffApartmentId === form.apartmentId && !props.editingCleaning)
      applyApartmentTariff(form.apartmentId);
    if (props.open && !props.editingCleaning && checklistMode.value !== true)
      form.checklist = checklistFromApartment(form.apartmentId);
  },
);
function customizeChecklist(items: ChecklistItem[]) {
  form.checklist = items;
  checklistMode.value = true;
}
function restoreChecklistTemplate() {
  form.checklist = checklistFromApartment(form.apartmentId);
  checklistMode.value = false;
}
function emitSubmit() {
  const { checklist, ...draft } = form;
  emit("submit", {
    ...draft,
    stayId: linked.value ? form.stayId : null,
    ...(checklistMode.value === undefined ? {} : {
      checklistCustomized: checklistMode.value,
      checklist: checklistMode.value ? checklist.filter(item => item.label.trim()) : undefined,
    }),
  });
}
function confirmWithoutAssignee() {
  noAssigneeConfirmationOpen.value = false;
  emitSubmit();
}
function submit() {
  if (!props.editingCleaning && !form.cleanerIds.length) {
    noAssigneeConfirmationOpen.value = true;
    return;
  }
  emitSubmit();
}
</script>

<template>
  <ResponsiveFormDialog
    confirm-outside-close
    :outside-close-blocked="pending"
    :open="open"
    :title="
      editingCleaning
        ? t('work.editCleaning')
        : initialStayId
          ? t('common.assignCleaning')
          : t('work.newCleaning')
    "
    :modal="true"
    :overlay="true"
    @update:open="emit('update:open', $event)"
  >
    <template #body>
      <UForm
        :key="validation.formKey.value"
        id="cleaning-form"
        :state="form"
        :validate="validate"
        :validate-on="validation.validateOn.value"
        novalidate
        class="form-grid"
        @error="validation.onError"
        @submit="submit"
      >
        <section aria-labelledby="cleaning-context-heading" class="space-y-3">
          <h3 id="cleaning-context-heading" class="font-semibold">{{ t('work.assignmentContext') }}</h3>
          <UFormField v-if="!editingCleaning" :label="t('common.cleaningType')">
            <UFieldGroup class="w-full">
              <UButton type="button" class="flex-1 justify-center" :variant="linked ? 'solid' : 'soft'" :aria-pressed="linked" @click="linked = true">
                {{ t('common.byBooking') }}
              </UButton>
              <UButton type="button" class="flex-1 justify-center" :variant="!linked ? 'solid' : 'soft'" :aria-pressed="!linked" @click="linked = false">
                {{ t('common.unscheduled') }}
              </UButton>
            </UFieldGroup>
          </UFormField>
          <UFormField v-if="linked" name="stayId" :label="t('common.booking')">
            <USelect
              :model-value="form.stayId ?? undefined"
              :items="availableStays.map((stay) => ({
                label: `${stay.apartment.name} · ${t('common.departure')} ${stay.checkOutOn}`,
                value: stay.id,
              }))"
              class="w-full"
              :disabled="!canChangeContext"
              @update:model-value="form.stayId = $event || null"
            >
              <template #content-bottom>
                <div class="border-t border-[var(--color-line)] p-2">
                  <UButton type="button" color="neutral" variant="ghost" class="w-full justify-center" @click.stop="showAllStays = true">
                    {{ t('common.showAll') }}
                  </UButton>
                </div>
              </template>
            </USelect>
          </UFormField>
          <div class="grid gap-3 sm:grid-cols-2">
            <UFormField name="apartmentId" :label="t('work.apartment')" class="min-w-0">
              <ApartmentSelect
                :model-value="form.apartmentId"
                :apartments="apartments"
                :disabled="linked || !canChangeContext"
                @update:model-value="chooseApartment($event)"
              />
            </UFormField>
            <UFormField name="scheduledOn" :label="t('common.cleaningDate')" required class="min-w-0">
              <DateInput v-model="form.scheduledOn" :disabled="!canChangeContext" />
            </UFormField>
          </div>
        </section>

        <section aria-labelledby="cleaning-team-heading" class="space-y-3 border-t border-[var(--color-line)] pt-3">
          <h3 id="cleaning-team-heading" class="font-semibold">{{ t('work.assignmentTeam') }}</h3>
          <UFormField name="cleanerIds" :label="t('work.assignee')">
            <GroupedUserMultiSelect
              v-model="form.cleanerIds"
              v-model:open="cleanerSelectOpen"
              :members="team"
              :groups="cleanerGroups"
              :disabled="!canChangeContext"
              :search-placeholder="t('common.searchAssignee')"
            />
          </UFormField>
          <UFormField v-if="needsCashAssignee" name="cashAssigneeId" :label="t('cash.responsible')" required>
            <USelect :model-value="form.cashAssigneeId ?? undefined" :items="cashAssigneeOptions" class="w-full" @update:model-value="form.cashAssigneeId = $event || null" />
            <template #hint><span class="tabular-nums">{{ formatMoney(selectedStay?.cashAmountEur ?? 0) }}</span></template>
          </UFormField>
          <UFormField name="assignmentComment" :label="t('work.assignmentComment')" class="w-full">
            <UTextarea v-model="form.assignmentComment" class="w-full" :maxlength="2000" />
          </UFormField>
          <div class="rounded-xl bg-[var(--color-surface-muted)] px-3 pb-2.5 pt-1">
            <div class="flex flex-wrap items-center justify-between gap-x-3">
              <UCheckbox :model-value="effectiveUrgent" :label="t('work.urgentCleaning')" class="min-h-11 items-center font-medium" @update:model-value="setUrgency(Boolean($event))" />
              <UButton v-if="form.urgencyOverride !== null" type="button" color="neutral" variant="ghost" size="sm" @click="useAutomaticUrgency">
                {{ t('work.useAutomatic') }}
              </UButton>
            </div>
            <p class="text-sm text-[var(--color-muted)]">{{ form.urgencyOverride === null ? t('work.urgencyAutomatic') : t('work.urgencyManual') }}</p>
          </div>
        </section>

        <section aria-labelledby="cleaning-tariff-heading" class="space-y-2 rounded-xl bg-[var(--color-primary-soft)] p-3">
          <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <h3 id="cleaning-tariff-heading" class="font-semibold">{{ t('common.tariff') }}</h3>
            <output :aria-label="t('common.total')" class="text-xl font-semibold tabular-nums">
              {{ formatMoney(tariffTotal) }}
            </output>
          </div>
          <div class="flex flex-wrap items-center justify-between gap-x-2">
            <p class="text-sm text-[var(--color-muted)]">
              {{ t('work.assignee') }}
              <span class="font-semibold tabular-nums text-[var(--color-ink)]">{{ formatMoney(form.cleanerPoolEur) }}</span>
            </p>
            <UButton
              type="button"
              color="neutral"
              variant="ghost"
              size="sm"
              :icon="tariffOpen ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
              :aria-expanded="tariffOpen"
              aria-controls="cleaning-tariff-details"
              @click="tariffOpen = !tariffOpen"
            >
              {{ tariffOpen ? t('common.hide') : t('common.show') }}
            </UButton>
          </div>
          <div id="cleaning-tariff-details" :hidden="!tariffOpen" class="space-y-3">
            <div v-if="tariffOpen" class="cleaning-tariff-fields">
              <UFormField name="cleanerPoolEur" :label="t('reports.cleaning')">
                <MoneyInput v-model="form.cleanerPoolEur" :empty-value="0" />
              </UFormField>
              <UFormField name="laundryEur" :label="t('common.laundry')">
                <MoneyInput v-model="form.laundryEur" :empty-value="0" />
              </UFormField>
              <UFormField name="serviceEur" :label="t('common.service')">
                <MoneyInput v-model="form.serviceEur" :empty-value="0" />
              </UFormField>
            </div>
            <UFormField v-if="tariffOpen && tariffChanged" name="reason" :label="t('common.adjustment')" class="w-full">
              <UTextarea v-model="form.reason" class="w-full" />
            </UFormField>
          </div>
        </section>

        <WorkChecklistField
          :model-value="form.checklist"
          :description="t('common.checklistHint')"
          :disabled="!canChangeContext || pending"
          @update:model-value="customizeChecklist"
        >
          <template #actions>
            <UButton
              v-if="checklistChanged"
              type="button"
              color="neutral"
              variant="ghost"
              icon="i-lucide-rotate-ccw"
              class="min-h-11"
              :disabled="!canChangeContext || !form.apartmentId || pending"
              @click="restoreChecklistTemplate"
            >
              {{ t('checklists.restore') }}
            </UButton>
          </template>
        </WorkChecklistField>
        <UAlert
          v-if="editingCleaning?.status === 'in_progress'"
          color="warning"
          variant="soft"
          :description="t('common.startedCleaningHint')"
        /><UAlert
          v-if="error"
          color="error"
          variant="soft"
          :description="error"
        />
      </UForm>
    </template>
    <template #footer>
      <div class="form-actions form-actions--footer">
        <UButton
          type="button"
          color="neutral"
          variant="ghost"
          @click="emit('update:open', false)"
          >{{ t("common.cancel") }}</UButton
        ><UButton
          type="submit"
          form="cleaning-form"
          :loading="pending"
          >{{
            editingCleaning
              ? t("calendar.saveChanges")
              : initialStayId
                ? t("common.assignCleaning")
                : t("common.save")
          }}</UButton
        >
      </div>
    </template>
  </ResponsiveFormDialog>
  <UModal
    v-model:open="noAssigneeConfirmationOpen"
    :title="t('common.confirm')"
  >
    <template #body>
      <div class="space-y-5">
        <p class="text-sm leading-6 text-[var(--color-muted)]">
          {{ t("common.createWithoutAssignee") }}
        </p>
        <div class="form-actions">
          <UButton
            type="button"
            color="neutral"
            variant="ghost"
            @click="noAssigneeConfirmationOpen = false"
          >
            {{ t("common.chooseAssignee") }}
          </UButton>
          <UButton type="button" @click="confirmWithoutAssignee">
            {{ t("common.yes") }}
          </UButton>
        </div>
      </div>
    </template>
  </UModal>
</template>
