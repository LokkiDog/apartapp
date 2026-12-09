<script setup lang="ts">
import type { GuestSummary } from '@contracts/guests'
import { GuestDirectoryPicker, GuestForm } from '#fsd/features/guest-form'
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'

defineProps<{ scope: string | null; disabled: boolean }>()
const guest = defineModel<GuestSummary | null>({ required: true })
const dialog = defineModel<'create' | 'choose' | null>('dialog', { required: true })
const { t } = useI18n()
const section = ref<HTMLElement | null>(null)
const contacts = computed(() => guest.value ? [guest.value.phone || guest.value.whatsapp, guest.value.email].filter(Boolean).join(' · ') : '')

const createOpen = computed({
  get: () => dialog.value === 'create',
  set: value => { if (value || dialog.value === 'create') dialog.value = value ? 'create' : null }
})
const pickerOpen = computed({
  get: () => dialog.value === 'choose',
  set: value => { if (value || dialog.value === 'choose') dialog.value = value ? 'choose' : null }
})

async function selectGuest(value: GuestSummary | null) {
  guest.value = value
  await nextTick()
  section.value?.querySelector('button')?.focus()
}
</script>

<template>
  <section ref="section" class="space-y-2" aria-labelledby="stay-guest-title">
    <h3 id="stay-guest-title" class="font-semibold">{{ t('calendarExtra.guestDetails') }}</h3>
    <div v-if="guest" class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-muted)] px-3 py-2">
      <div class="flex min-w-0 items-center gap-2">
        <span class="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--color-primary-soft)] text-[var(--color-primary)]">
          <UIcon name="i-lucide-user" class="size-5" aria-hidden="true" />
        </span>
        <div class="min-w-0 wrap-anywhere">
          <p class="font-semibold">{{ guest.name || t('guests.unnamed') }}</p>
          <p v-if="contacts" class="text-sm text-[var(--color-muted)]" dir="auto">{{ contacts }}</p>
        </div>
      </div>
      <div class="flex flex-wrap gap-1">
        <UButton type="button" color="neutral" variant="outline" class="min-h-11" :disabled="disabled" aria-haspopup="dialog" @click="pickerOpen = true">{{ t('guests.replace') }}</UButton>
        <UButton type="button" color="neutral" variant="ghost" class="min-h-11" :disabled="disabled" @click="selectGuest(null)">{{ t('guests.removeFromStay') }}</UButton>
      </div>
    </div>
    <div v-else class="grid gap-2 sm:grid-cols-2">
      <UButton type="button" color="neutral" variant="outline" icon="i-lucide-user-plus" class="min-h-11 justify-center" :disabled="disabled" aria-haspopup="dialog" @click="createOpen = true">{{ t('guests.add') }}</UButton>
      <UButton type="button" color="neutral" variant="outline" icon="i-lucide-search" class="min-h-11 justify-center" :disabled="disabled" aria-haspopup="dialog" @click="pickerOpen = true">{{ t('guests.chooseFromDirectory') }}</UButton>
    </div>
  </section>

  <GuestForm v-model:open="createOpen" select-after-save @saved="selectGuest" @choose-existing="pickerOpen = true" />
  <GuestDirectoryPicker v-model:open="pickerOpen" :picker-key="`new-stay-${scope}`" :current-guest-id="guest?.id" @saved="selectGuest" />
</template>
