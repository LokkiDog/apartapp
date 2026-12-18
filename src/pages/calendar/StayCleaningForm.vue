<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { Apartment } from '#fsd/entities/apartment'
import type { Stay } from '#fsd/entities/stay'
import { CleaningFormSlideover, saveCleaningDraft, type CleaningDraft } from '#fsd/features/manage-cleaning'
import { useCurrentUser } from '#fsd/shared/auth'
import { ResponsiveFormDialog } from '#fsd/shared/ui'

const props = defineProps<{ stay: Stay; apartments: Apartment[] }>()
const emit = defineEmits<{ close: []; saved: [] }>()
const { t } = useI18n()
const user = useCurrentUser()
const pending = ref(false)
const error = ref('')
type Member = { id: string; name: string; roles: string[] }

// The calendar filters can hide same-day arrivals needed for automatic urgency.
const { data, status, refresh } = useAsyncData('calendar-cleaning-options', async () => {
  if (!user.value?.roles.includes('administrator')) return { stays: [], team: [] }
  const [stays, team] = await Promise.all([
    $fetch<Stay[]>('/api/stays'),
    $fetch<Member[]>('/api/users/assignable')
  ])
  return { stays, team }
}, { server: false, default: () => ({ stays: [] as Stay[], team: [] as Member[] }), watch: [user] })

const options = computed(() => data.value.stays.some(item => item.id === props.stay.id)
  ? data.value.stays
  : [props.stay, ...data.value.stays])

function updateOpen(open: boolean) {
  if (!open && !pending.value) emit('close')
}

async function save(draft: CleaningDraft) {
  if (pending.value) return
  pending.value = true
  error.value = ''
  try {
    await saveCleaningDraft(draft)
    emit('close')
    emit('saved')
  } catch (cause: any) {
    error.value = cause?.data?.statusMessage ?? t('common.error')
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <CleaningFormSlideover
    v-if="status === 'success'"
    open
    :apartments="apartments"
    :stays="options"
    :team="data.team"
    :initial-stay-id="stay.id"
    :pending="pending"
    :error="error"
    @update:open="updateOpen"
    @submit="save"
  />
  <ResponsiveFormDialog v-else open :title="t('common.assignCleaning')" @update:open="updateOpen">
    <template #body>
      <UAlert v-if="status === 'error'" color="error" :description="t('common.error')">
        <template #actions>
          <UButton color="error" variant="ghost" @click="refresh()">{{ t('bookingWorkspace.retry') }}</UButton>
        </template>
      </UAlert>
      <UProgress v-else />
    </template>
  </ResponsiveFormDialog>
</template>
