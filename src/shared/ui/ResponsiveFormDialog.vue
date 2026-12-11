<script setup lang="ts">
import type { SlideoverProps } from '@nuxt/ui'
import type { VNode } from 'vue'
import { computed, onMounted, ref, resolveComponent, watch } from 'vue'
import FormCloseConfirmation from './FormCloseConfirmation.vue'

defineOptions({ inheritAttrs: false })
const props = withDefaults(defineProps<{
  title: string
  description?: string
  dismissible?: boolean
  modal?: boolean
  overlay?: boolean
  slideoverUi?: SlideoverProps['ui']
  confirmOutsideClose?: boolean
  outsideCloseBlocked?: boolean
  onConfirmOutsideClose?: () => void
}>(), { dismissible: true, modal: true, overlay: true })

defineSlots<{
  body(props: { close: () => void }): VNode[]
  footer?(props: { close: () => void }): VNode[]
}>()

const open = defineModel<boolean>('open', { required: true })
const ready = ref(false)
const centered = ref(false)
const centeredQuery = '(min-width: 640px)'

function selectPresentation() {
  centered.value = window.matchMedia(centeredQuery).matches
}

onMounted(() => {
  if (open.value) selectPresentation()
  ready.value = true
})

watch(open, (isOpen) => {
  if (isOpen && ready.value) selectPresentation()
})

const modalComponent = resolveComponent('UModal')
const slideoverComponent = resolveComponent('USlideover')
const dialog = computed(() => centered.value ? modalComponent : slideoverComponent)
const centeredUi = {
  content: 'max-h-[calc(100dvh-2rem)] max-w-lg overflow-hidden',
  header: 'shrink-0',
  body: 'min-h-0 overflow-y-auto overscroll-contain',
  footer: 'shrink-0'
}

function confirmClose() {
  if (props.onConfirmOutsideClose) props.onConfirmOutsideClose()
  else open.value = false
}
</script>

<template>
  <FormCloseConfirmation
    v-if="ready"
    v-slot="{ content }"
    :open="open"
    :enabled="confirmOutsideClose ?? false"
    :blocked="!dismissible || Boolean(outsideCloseBlocked)"
    @confirm="confirmClose"
  >
    <component
      :is="dialog"
      v-model:open="open"
      v-bind="$attrs"
      :title="title"
      :description="description"
      :dismissible="dismissible"
      :modal="modal"
      :overlay="overlay"
      :ui="centered ? centeredUi : slideoverUi"
      :content="content"
    >
      <template #body="slotProps">
        <slot name="body" v-bind="slotProps" />
      </template>
      <template v-if="$slots.footer" #footer="slotProps">
        <slot name="footer" v-bind="slotProps" />
      </template>
    </component>
  </FormCloseConfirmation>
</template>
