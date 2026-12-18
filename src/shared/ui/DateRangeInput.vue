<script setup lang="ts">
import { getLocalTimeZone, parseDate, today, type DateValue } from '@internationalized/date'
import type { DateRange } from 'reka-ui'

const props = withDefaults(defineProps<{
  start?: string | null
  end?: string | null
  placeholder?: string
  startLabel?: string
  endLabel?: string
  applyLabel?: string
  presets?: { label: string; title?: string; start: string; end: string }[]
  compactPresets?: boolean
  disabled?: boolean
  required?: boolean
  isDateDisabled?: (date: DateValue) => boolean
}>(), {
  start: '',
  end: '',
  placeholder: '',
  startLabel: '',
  endLabel: '',
  applyLabel: '',
  disabled: false,
  required: false,
  isDateDisabled: undefined
})
const { locale, t } = useI18n()
const { id, color, highlight, ariaAttrs, emitFormBlur, emitFormFocus, emitFormInput, emitFormChange } = useFormField(props)
const calendarLocale = computed(() => locale.value === 'en' ? 'en-US' : locale.value === 'he' ? 'he-IL' : 'ru-RU')
const placeholderText = computed(() => props.placeholder || t('common.chooseDates'))
const startLabelText = computed(() => props.startLabel || t('calendar.arrival'))
const endLabelText = computed(() => props.endLabel || t('calendar.departure'))

const emit = defineEmits<{
  'update:start': [value: string]
  'update:end': [value: string]
  apply: [value: { start: string; end: string } | null]
}>()

const open = ref(false)
const draft = shallowRef<DateRange | null>(null)
const draftPlaceholder = shallowRef<DateValue>()
function rangeValue(start: string | null, end: string | null): DateRange | null {
  return start ? { start: parseDate(start), end: end ? parseDate(end) : undefined } : null
}
function setOpen(value: boolean) {
  open.value = value
  if (value && props.applyLabel) {
    draft.value = rangeValue(props.start, props.end)
    draftPlaceholder.value = draft.value?.end ?? today(getLocalTimeZone())
  }
}
const calendarValue = computed<DateRange | null>({
  get: () => props.applyLabel ? draft.value : rangeValue(props.start, props.end),
  set: value => {
    if (props.applyLabel) {
      draft.value = value
      return
    }
    emit('update:start', value?.start?.toString() ?? '')
    emit('update:end', value?.end?.toString() ?? '')
    emitFormInput()
    emitFormChange()
    if (value?.start && value.end) open.value = false
  }
})
const calendarPlaceholder = computed<DateValue>(() => {
  if (props.applyLabel && draftPlaceholder.value) return draftPlaceholder.value
  return props.start ? parseDate(props.start) : today(getLocalTimeZone())
})
const selectedStart = computed(() => calendarValue.value?.start?.toString())
const selectedEnd = computed(() => calendarValue.value?.end?.toString())
const formatter = computed(() => new Intl.DateTimeFormat(calendarLocale.value, { day: '2-digit', month: 'short', year: 'numeric' }))
const summaryFormatter = computed(() => {
  const includeYear = selectedStart.value && selectedEnd.value && selectedStart.value.slice(0, 4) !== selectedEnd.value.slice(0, 4)
  return new Intl.DateTimeFormat(calendarLocale.value, {
    day: 'numeric',
    month: 'short',
    year: includeYear ? 'numeric' : undefined,
    timeZone: 'UTC'
  })
})

function formatValue(value: string, dateFormatter = formatter.value) {
  return dateFormatter.format(new Date(`${value}T12:00:00Z`))
}

const displayValue = computed(() => {
  if (!props.start) return placeholderText.value
  return `${formatValue(props.start)} — ${props.end ? formatValue(props.end) : t('calendarExtra.chooseDeparture')}`
})

function clear() {
  if (props.applyLabel) {
    emit('apply', null)
    open.value = false
    return
  }
  emit('update:start', '')
  emit('update:end', '')
  emitFormInput()
  emitFormChange()
}

function selectPreset(preset: { start: string; end: string }) {
  draft.value = rangeValue(preset.start, preset.end)
  draftPlaceholder.value = draft.value?.end
}

function apply() {
  if (!selectedStart.value || !selectedEnd.value) return
  emit('apply', { start: selectedStart.value, end: selectedEnd.value })
  open.value = false
}
</script>

<template>
  <UPopover :open="open" :content="{ align: 'start', sideOffset: 8, collisionPadding: 12 }" @update:open="setOpen">
    <template #default>
      <UButton
        :id="id"
        type="button"
        :color="color ?? 'neutral'"
        variant="outline"
        :highlight="highlight"
        :disabled="disabled"
        :aria-required="required"
        v-bind="ariaAttrs"
        class="date-input-trigger date-range-input-trigger"
        @blur="emitFormBlur"
        @focus="emitFormFocus"
      >
        <UIcon name="i-lucide-calendar-range" class="size-4 shrink-0 text-[var(--color-primary)]" />
        <span class="date-input-trigger__value" :class="{ 'date-input-trigger__placeholder': !start }">{{ displayValue }}</span>
        <UIcon name="i-lucide-chevron-down" class="size-4 shrink-0 text-[var(--color-muted)]" />
      </UButton>
    </template>

    <template #content>
      <div class="date-input-popover date-range-input-popover" :class="{ 'date-range-input-popover--filter': applyLabel }">
        <UCalendar
          v-model="calendarValue"
          :placeholder="calendarPlaceholder"
          range
          :locale="calendarLocale"
          color="primary"
          variant="solid"
          size="md"
          month-controls
          :year-controls="false"
          :view-control="applyLabel ? { class: 'px-1', ui: { label: 'overflow-visible text-clip whitespace-normal text-center' } } : true"
          :is-date-disabled="isDateDisabled"
          @update:placeholder="applyLabel && (draftPlaceholder = $event)"
        />
        <div class="date-range-input-popover__summary">
          <span class="date-range-input-popover__date">
            {{ startLabelText }}
            <time v-if="selectedStart" :datetime="selectedStart">{{ formatValue(selectedStart, summaryFormatter) }}</time>
            <template v-else>
              <span aria-hidden="true">—</span>
              <span class="sr-only">{{ t('common.notSelected') }}</span>
            </template>
          </span>
          <span class="date-range-input-popover__date">
            <UIcon v-if="!applyLabel" name="i-lucide-arrow-right" class="date-range-input-popover__arrow size-4 shrink-0" aria-hidden="true" />
            {{ endLabelText }}
            <time v-if="selectedEnd" :datetime="selectedEnd">{{ formatValue(selectedEnd, summaryFormatter) }}</time>
            <template v-else>
              <span aria-hidden="true">—</span>
              <span class="sr-only">{{ t('common.notSelected') }}</span>
            </template>
          </span>
        </div>
        <div v-if="presets?.length" class="mt-2 flex" :class="compactPresets ? 'flex-nowrap gap-1' : 'flex-wrap gap-1.5'">
          <UButton
            v-for="preset in presets"
            :key="preset.label"
            type="button"
            :color="selectedStart === preset.start && selectedEnd === preset.end ? 'primary' : 'neutral'"
            variant="soft"
            size="xs"
            :aria-pressed="selectedStart === preset.start && selectedEnd === preset.end"
            :title="preset.title"
            :aria-label="preset.title"
            :class="compactPresets ? 'min-h-11 min-w-11 grow justify-center whitespace-nowrap px-1 sm:min-h-8' : 'min-h-8 justify-center px-2.5'"
            @click="selectPreset(preset)"
          >{{ preset.label }}</UButton>
        </div>
        <div v-if="applyLabel" class="mt-2 grid gap-1">
          <UButton v-if="start" type="button" color="neutral" variant="ghost" size="xs" class="min-h-8 justify-self-end" @click="clear">{{ t('common.clear') }}</UButton>
          <UButton type="button" size="xs" class="min-h-8 w-full justify-center" :disabled="!selectedStart || !selectedEnd" @click="apply">{{ applyLabel }}</UButton>
        </div>
        <div v-else-if="start" class="date-range-input-popover__actions">
          <UButton type="button" color="neutral" variant="ghost" size="sm" class="min-h-11" @click="clear">{{ t('common.clear') }}</UButton>
        </div>
      </div>
    </template>
  </UPopover>
  <input type="hidden" :value="start ?? ''" :disabled="disabled">
  <input type="hidden" :value="end ?? ''" :disabled="disabled">
</template>
