<script setup lang="ts">
import type { ModalProps, ModalSlots } from '@nuxt/ui'
import FormCloseConfirmation from './FormCloseConfirmation.vue'

defineOptions({ inheritAttrs: false })
withDefaults(defineProps<Pick<ModalProps, 'title' | 'description' | 'dismissible' | 'close' | 'ui'> & {
  outsideCloseBlocked?: boolean
}>(), { dismissible: true, close: true })
defineSlots<Pick<ModalSlots, 'body' | 'footer'>>()
const open = defineModel<boolean>('open', { required: true })
</script>

<template>
  <FormCloseConfirmation
    v-slot="{ content }"
    :open="open"
    :enabled="true"
    :blocked="!dismissible || Boolean(outsideCloseBlocked)"
    @confirm="open = false"
  >
    <UModal
      v-bind="$attrs"
      v-model:open="open"
      :title="title"
      :description="description"
      :dismissible="dismissible"
      :close="close"
      :ui="ui"
      :content="content"
    >
      <template v-if="$slots.body" #body="slotProps">
        <slot name="body" v-bind="slotProps" />
      </template>
      <template v-if="$slots.footer" #footer="slotProps">
        <slot name="footer" v-bind="slotProps" />
      </template>
    </UModal>
  </FormCloseConfirmation>
</template>
