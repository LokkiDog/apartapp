<script setup lang="ts">
import type { ModalProps } from '@nuxt/ui'
import { computed, ref, watch } from 'vue'
import ConfirmActionModal from './ConfirmActionModal.vue'

const props = defineProps<{
  open: boolean
  enabled: boolean
  blocked: boolean
}>()
const emit = defineEmits<{ confirm: [] }>()
const confirmationOpen = ref(false)
let returnFocus: HTMLElement | null = null

type DialogContent = NonNullable<ModalProps['content']>

const onInteractOutside: NonNullable<DialogContent['onInteractOutside']> = event => {
  const { originalEvent } = event.detail
  if (!props.open || !props.enabled || event.defaultPrevented || originalEvent.type !== 'pointerdown') return

  const pointer = originalEvent as PointerEvent
  if (pointer.button !== 0 || pointer.ctrlKey) return

  event.preventDefault()
  if (props.blocked || confirmationOpen.value) return
  const activeElement = document.activeElement
  returnFocus = activeElement instanceof HTMLElement ? activeElement : null
  confirmationOpen.value = true
}

const content = computed<DialogContent | undefined>(() => props.enabled ? { onInteractOutside } : undefined)
const confirmationContent: DialogContent = {
  onCloseAutoFocus(event) {
    if (props.open && returnFocus?.isConnected) {
      event.preventDefault()
      returnFocus.focus({ preventScroll: true })
    }
    returnFocus = null
  }
}

watch(() => props.open && props.enabled && !props.blocked, canConfirm => {
  if (!canConfirm) confirmationOpen.value = false
})

function confirmClose() {
  if (!confirmationOpen.value || !props.open || props.blocked) return
  confirmationOpen.value = false
  emit('confirm')
}
</script>

<template>
  <slot :content="content" />
  <ConfirmActionModal
    v-if="enabled"
    v-model:open="confirmationOpen"
    :title="$t('common.closeFormTitle')"
    :description="$t('common.closeFormDescription')"
    :cancel-label="$t('common.stayInForm')"
    :confirm-label="$t('common.close')"
    :content="confirmationContent"
    :ui="{ overlay: 'z-40!', content: 'z-40!' }"
    cancel-primary
    @confirm="confirmClose"
  />
</template>
