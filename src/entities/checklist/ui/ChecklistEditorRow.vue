<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps<{
  name: string
  editing: boolean
  disabled?: boolean
  first: boolean
  last: boolean
  removable: boolean
  group?: { expanded: boolean; contentId: string; count: number }
}>()
const label = defineModel<string>({ required: true })
const emit = defineEmits<{
  edit: []
  finish: []
  move: [direction: -1 | 1]
  remove: []
  toggle: []
  drag: [event: PointerEvent]
}>()
const { t } = useI18n()
const inputArea = ref<HTMLElement>()
const labelButton = ref<HTMLButtonElement>()
const placeholder = computed(() => t(props.group ? 'apartmentTypes.groupName' : 'common.action'))
let editAfterMenuClose = false
const actions = computed<DropdownMenuItem[][]>(() => [
  [
    { label: t('common.edit'), icon: 'i-lucide-pencil', onSelect: () => { editAfterMenuClose = true } },
    { label: t('apartmentTypes.moveUp'), icon: 'i-lucide-chevron-up', disabled: props.first, onSelect: () => emit('move', -1) },
    { label: t('apartmentTypes.moveDown'), icon: 'i-lucide-chevron-down', disabled: props.last, onSelect: () => emit('move', 1) }
  ],
  [
    { label: t(props.group ? 'apartmentTypes.removeGroup' : 'common.removeItem'), icon: 'i-lucide-trash-2', color: 'error', disabled: !props.removable, onSelect: () => emit('remove') }
  ]
])

function onMenuCloseAutoFocus(event: Event) {
  if (!editAfterMenuClose) return
  editAfterMenuClose = false
  event.preventDefault()
  emit('edit')
}

watch(() => props.editing, async (editing) => {
  if (!editing) return
  await nextTick()
  if (props.editing) inputArea.value?.querySelector('input')?.focus()
}, { immediate: true })

async function finishAndFocusLabel() {
  emit('finish')
  await nextTick()
  labelButton.value?.focus()
}
</script>

<template>
  <div class="flex min-w-0 items-start" :class="{ 'bg-[var(--color-primary-soft)]': group }">
    <button
      type="button"
      tabindex="-1"
      :aria-label="t('apartmentTypes.dragChecklistEntry', { name: label || placeholder })"
      :disabled="disabled || (first && last)"
      class="grid min-h-11 min-w-11 shrink-0 touch-none select-none place-items-center text-[var(--color-muted)] enabled:cursor-grab enabled:hover:bg-[var(--color-primary)]/8 enabled:active:cursor-grabbing enabled:active:bg-[var(--color-primary)]/12 disabled:opacity-40"
      @pointerdown="emit('drag', $event)"
    >
      <UIcon name="i-lucide-grip-vertical" class="size-4" />
    </button>
    <UButton
      v-if="group"
      type="button"
      color="neutral"
      variant="ghost"
      :icon="group.expanded ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'"
      :aria-expanded="group.expanded"
      :aria-controls="group.contentId"
      :aria-label="t(group.expanded ? 'apartmentTypes.collapseGroup' : 'apartmentTypes.expandGroup', { name: label || placeholder })"
      class="-ms-2 min-h-11 min-w-11 shrink-0 justify-center"
      :ui="group.expanded ? undefined : { leadingIcon: 'rtl:rotate-180' }"
      @click="emit('toggle')"
    />
    <UFormField :key="name" :name="name" class="min-w-0 flex-1">
      <button
        v-show="!editing"
        ref="labelButton"
        type="button"
        :disabled="disabled"
        class="min-h-11 w-full cursor-text break-words rounded-lg px-[var(--row-inset)] py-2 text-start text-sm hover:bg-[var(--color-primary)]/6 active:bg-[var(--color-primary)]/10 focus-visible:outline-2 focus-visible:outline-[var(--color-primary)] disabled:cursor-default"
        :class="{ 'font-semibold': group, 'text-[var(--color-muted)]': !label }"
        @click="emit('edit')"
      >{{ label || placeholder }}</button>
      <div v-show="editing" ref="inputArea">
        <UInput
          v-model="label"
          :aria-label="placeholder"
          :placeholder="placeholder"
          :disabled="disabled"
          class="w-full"
          @blur="emit('finish')"
          @keydown.enter.stop.prevent="finishAndFocusLabel"
          @keydown.esc.stop.prevent="finishAndFocusLabel"
        />
      </div>
    </UFormField>
    <span v-if="group && !group.expanded && !editing" class="my-auto shrink-0 ps-1 text-xs text-[var(--color-muted)]">
      {{ t('apartmentTypes.checklistItemCount', { count: group.count }, group.count) }}
    </span>
    <UDropdownMenu :items="actions" :content="{ align: 'end', onCloseAutoFocus: onMenuCloseAutoFocus }" :modal="false" :disabled="disabled">
      <UButton
        type="button"
        color="neutral"
        variant="ghost"
        icon="i-lucide-ellipsis"
        :aria-label="t('apartmentTypes.checklistEntryActions', { name: label || placeholder })"
        class="min-h-11 min-w-11 shrink-0 justify-center"
      />
    </UDropdownMenu>
  </div>
</template>
