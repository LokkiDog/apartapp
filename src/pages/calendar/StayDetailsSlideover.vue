<script setup lang="ts">
import { localizedName } from '#shared/utils/localized-name'
import { useCurrentUser, useCurrentUserScope } from '#fsd/shared/auth'
import type { GuestSummary } from '@contracts/guests'
import { GuestDirectoryPicker } from '#fsd/features/guest-form'
import type { Stay } from '#fsd/entities/stay'
import { formatDate, useMoneyFormat } from '#fsd/shared/lib'
import { ResponsiveFormDialog } from '#fsd/shared/ui'
import StayServiceIcons from './StayServiceIcons.vue'
import { stayCleaningHref, stayCleaningPresentation } from './model/stay-cleaning'
import { useI18n } from 'vue-i18n'

const props = defineProps<{
  open: boolean
  stay: Stay | null
  canEdit: boolean
  canDelete: boolean
  canManageCleaning: boolean
  showServicePrices: boolean
}>()
const emit = defineEmits<{ 'update:open': [value: boolean]; edit: [stay: Stay]; delete: [stay: Stay]; saved: [] }>()
const user = useCurrentUser()
const { t, locale } = useI18n()
const { formatMoney } = useMoneyFormat()
const adultCount = ref(1)
const childCount = ref(0)
const savingGuests = ref(false)
const guestError = ref('')
watch(() => props.stay, stay => { adultCount.value = stay?.adultCount ?? 1; childCount.value = stay?.childCount ?? 0; guestError.value = '' }, { immediate: true })

const isOpen = computed({
  get: () => props.open,
  set: value => emit('update:open', value)
})

const userScope = useCurrentUserScope()
const canManageGuestLink = computed(() => props.canManageCleaning && user.value?.guestsEnabled && !user.value.inSystem)
const stayId = computed(() => props.stay?.id)
const pickerOpen = ref(false)
const unlinkingGuest = ref<string>()
const linkError = ref('')
const { data: guestLinks, status: guestLinksStatus, refresh: refreshGuestLinks } = await useAsyncData(
  computed(() => `stay-guest-links-${userScope.value}-${stayId.value ?? ''}`),
  () => canManageGuestLink.value && props.open && stayId.value
    ? $fetch<{ directGuestId: string | null; guests: Pick<GuestSummary, 'id' | 'name'>[] }>(`/api/stays/${stayId.value}/guests`)
    : Promise.resolve({ directGuestId: null, guests: [] }),
  { server: false, default: () => ({ directGuestId: null, guests: [] }), watch: [canManageGuestLink, () => props.open, userScope] },
)

watch([stayId, userScope], () => {
  pickerOpen.value = false
  linkError.value = ''
})

async function linkGuest(guest: GuestSummary) {
  const id = stayId.value
  const scope = userScope.value
  if (!id || !canManageGuestLink.value) throw new Error('Guest linking unavailable')
  await $fetch(`/api/guests/${guest.id}/stay`, { method: 'PATCH', body: { id, linked: true } })
  if (stayId.value === id && userScope.value === scope) await refreshGuestLinks()
  return guest
}

async function unlinkGuest(guestId: string) {
  const id = stayId.value
  const scope = userScope.value
  if (!id || !canManageGuestLink.value || unlinkingGuest.value) return
  unlinkingGuest.value = guestId
  linkError.value = ''
  try {
    await $fetch(`/api/guests/${guestId}/stay`, { method: 'PATCH', body: { id, linked: false } })
    if (stayId.value === id && userScope.value === scope) {
      await refreshGuestLinks()
      emit('saved')
    }
  } catch {
    if (stayId.value === id && userScope.value === scope) linkError.value = t('common.error')
  } finally {
    unlinkingGuest.value = undefined
  }
}

function editStay() {
  if (!props.stay) return
  isOpen.value = false
  emit('edit', props.stay)
}

function deleteStay() {
  if (!props.stay) return
  isOpen.value = false
  emit('delete', props.stay)
}

async function saveGuests() {
  if (!props.stay) return
  savingGuests.value = true; guestError.value = ''
  try {
    await $fetch(`/api/stays/${props.stay.id}/guest-count`, { method: 'PATCH', body: { adultCount: adultCount.value, childCount: childCount.value } })
    emit('saved')
  } catch (error: any) { guestError.value = error?.data?.statusMessage || t('common.error') }
  finally { savingGuests.value = false }
}
</script>

<template>
  <ResponsiveFormDialog :confirm-outside-close="stay?.source === 'ical' && canEdit" :outside-close-blocked="savingGuests" v-model:open="isOpen" :title="t('calendarExtra.bookingDetails')">
    <template #body>
      <article v-if="stay" class="stay-details">
        <header class="stay-details__header">
          <span class="stay-details__icon"><UIcon name="i-lucide-calendar-range" class="size-5" /></span>
          <div class="min-w-0">
            <h3 class="truncate font-bold">{{ stay.apartment.name }}</h3>
            <p class="truncate text-sm text-[var(--color-muted)]">{{ stay.apartment.hotel.name }}</p>
          </div>
        </header>

        <dl class="stay-details__facts">
          <div data-stage="arrival"><dt>{{ t('calendar.arrival') }}</dt><dd>{{ formatDate(stay.checkInOn) }}</dd></div>
          <div data-stage="departure"><dt>{{ t('calendar.departure') }}</dt><dd>{{ formatDate(stay.checkOutOn) }}</dd></div>
          <div><dt>{{ t('calendar.adults') }}</dt><dd>{{ stay.adultCount ?? '—' }}</dd></div>
          <div><dt>{{ t('calendar.children') }}</dt><dd>{{ stay.childCount ?? '—' }}</dd></div>
        </dl>

        <section v-if="stay.source === 'ical' && canEdit" class="stay-details__section space-y-3">
          <h3>{{ t('icalImport.guestCountTitle') }}</h3>
          <p v-if="stay.adultCount === null || stay.childCount === null" class="text-sm text-[var(--color-muted)]">{{ t('icalImport.guestCountHint') }}</p>
          <div class="grid grid-cols-2 gap-3">
            <UFormField :label="t('calendar.adults')"><UInput v-model.number="adultCount" type="number" min="1" max="50" class="w-full" /></UFormField>
            <UFormField :label="t('calendar.children')"><UInput v-model.number="childCount" type="number" min="0" max="50" class="w-full" /></UFormField>
          </div>
          <UButton :loading="savingGuests" @click="saveGuests">{{ t('common.save') }}</UButton>
          <UAlert v-if="guestError" color="error" role="alert" :description="guestError" />
        </section>

        <section v-if="canManageGuestLink || stay.guestName || stay.guestPhone || stay.guestEmail || stay.guestComment || stay.specialRequests" class="stay-details__section">
          <h3>{{ t('calendarExtra.guestDetails') }}</h3>
          <dl class="stay-details__list">
            <div v-if="stay.guestName"><dt>{{ t('calendarExtra.guestName') }}</dt><dd>{{ stay.guestName }}</dd></div>
            <div v-if="stay.guestPhone"><dt>{{ t('common.phone') }}</dt><dd>{{ stay.guestPhone }}</dd></div>
            <div v-if="stay.guestEmail"><dt>Email</dt><dd class="break-all">{{ stay.guestEmail }}</dd></div>
            <div v-if="stay.guestComment"><dt>{{ t('calendar.guestComment') }}</dt><dd>{{ stay.guestComment }}</dd></div>
            <div v-if="stay.specialRequests"><dt>{{ t('common.notes') }}</dt><dd>{{ stay.specialRequests }}</dd></div>
          </dl>
          <div v-if="canManageGuestLink" class="mt-2 space-y-2">
            <p v-if="guestLinksStatus === 'pending' || guestLinksStatus === 'idle'" role="status" class="text-sm text-[var(--color-muted)]">{{ t('guests.loading') }}</p>
            <UAlert v-else-if="guestLinksStatus === 'error'" color="error" variant="soft" :description="t('common.error')" :actions="[{ label: t('guests.retry'), onClick: () => refreshGuestLinks() }]" />
            <template v-else>
              <ul class="divide-y divide-[var(--color-line)]">
                <li v-for="guest in guestLinks.guests" :key="guest.id" class="flex items-center gap-2">
                  <UButton :to="`/guests/${guest.id}`" color="neutral" variant="ghost" icon="i-lucide-contact" class="min-h-11 min-w-0 flex-1">
                    <span class="min-w-0 text-start">
                      <span class="block break-words">{{ guest.name || t('guests.unnamed') }}</span>
                      <span v-if="guest.id !== guestLinks.directGuestId" class="block text-xs text-[var(--color-muted)]">{{ t('guests.linkedViaChat') }}</span>
                    </span>
                  </UButton>
                  <UButton color="neutral" variant="ghost" icon="i-lucide-unlink" class="size-11 shrink-0 justify-center" :aria-label="t('guests.unlinkGuest', { name: guest.name || t('guests.unnamed') })" :disabled="Boolean(unlinkingGuest)" :loading="unlinkingGuest === guest.id" @click="unlinkGuest(guest.id)" />
                </li>
              </ul>
              <UButton color="neutral" variant="outline" icon="i-lucide-link" class="min-h-11" :disabled="Boolean(unlinkingGuest)" @click="pickerOpen = true">
                {{ t(guestLinks.directGuestId ? 'guests.relinkGuest' : 'guests.linkGuest') }}
              </UButton>
              <UAlert v-if="linkError" color="error" variant="soft" :description="linkError" />
            </template>
          </div>
        </section>

        <section v-if="stay.services?.length" class="stay-details__section">
          <h3>{{ t('calendar.extraServices') }}</h3>
          <div class="stay-details__services">
            <div v-for="service in stay.services" :key="service.id" class="stay-details__service">
              <span class="flex min-w-0 items-center gap-2"><StayServiceIcons :services="[service]" /><span class="truncate">{{ localizedName(service.nameSnapshot, service.nameTranslationsSnapshot, locale) }}</span></span>
              <strong v-if="showServicePrices">{{ formatMoney(service.priceEurSnapshot) }}</strong>
            </div>
          </div>
        </section>

        <section v-if="stay.cashAmountEur !== null && stay.cashAmountEur !== undefined" class="stay-details__section stay-details__cash">
          <span>{{ t('calendar.cash') }}</span><strong>{{ formatMoney(stay.cashAmountEur) }}</strong>
        </section>

        <NuxtLink
          v-if="canManageCleaning && stay.cleaning?.id"
          :to="stayCleaningHref(stay)"
          class="stay-details__cleaning"
          :class="stayCleaningPresentation(stay, t).className"
        >
          <UIcon :name="stayCleaningPresentation(stay, t).icon" class="size-4" />
          <span>{{ stayCleaningPresentation(stay, t).label }}</span>
          <UIcon name="i-lucide-chevron-right" class="ml-auto size-4" />
        </NuxtLink>
      </article>
    </template>

    <template #footer>
      <div class="form-actions form-actions--footer">
        <UButton color="neutral" variant="ghost" @click="isOpen = false">{{ t('common.close') }}</UButton>
        <UButton v-if="canDelete && stay" color="error" variant="ghost" icon="i-lucide-trash-2" @click="deleteStay">{{ t('common.delete') }}</UButton>
        <UButton v-if="canEdit && stay" icon="i-lucide-pencil" @click="editStay">{{ t('calendar.editBooking') }}</UButton>
      </div>
    </template>
  </ResponsiveFormDialog>
  <GuestDirectoryPicker
    v-if="canManageGuestLink && stayId"
    :key="`${userScope}:${stayId}`"
    v-model:open="pickerOpen"
    :picker-key="`stay-${userScope}-${stayId}`"
    :current-guest-id="guestLinks.directGuestId"
    :save-guest="linkGuest"
    @saved="emit('saved')"
  />
</template>
