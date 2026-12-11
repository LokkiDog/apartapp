<script setup lang="ts">
import { clientResourceUrl } from "#fsd/shared/auth"
import type { ApartmentInput } from '@contracts/crm'
import {
  ApartmentForm,
  type ApartmentFormHotel,
  type ApartmentFormManager,
  type ApartmentFormType
} from '#fsd/features/manage-apartment'
import { useCurrentUser, useCurrentUserScope } from '#fsd/shared/auth'
import { DeleteConfirmModal, PageHeader } from '#fsd/shared/ui'
import ApartmentPhotoPanel, { type ApartmentPhotoAttachment } from './ApartmentPhotoPanel.vue'
import ApartmentPublicationPanel from './ApartmentPublicationPanel.vue'
import ApartmentIntegrationsPanel from './ApartmentIntegrationsPanel.vue'
import { useI18n } from 'vue-i18n'

type ApartmentRecord = ApartmentInput & {
  id: string
  managers: Array<{ id: string, name: string }>
}
type Attachment = ApartmentPhotoAttachment

const route = useRoute()
const apartmentId = String(route.params.id)
const currentUser = useCurrentUser()
const userScope = useCurrentUserScope()
const { t } = useI18n()
const publicationOpen = ref(false)
const isAdministrator = computed(() => Boolean(currentUser.value?.roles.includes('administrator')))
const isApartmentOwner = computed(() => Boolean(currentUser.value?.roles.includes('manager') && !isAdministrator.value))
const canOpenApartmentSettings = computed(() => Boolean(currentUser.value?.roles.some(role => ['administrator', 'manager'].includes(role))))
if (currentUser.value && !canOpenApartmentSettings.value) {
  await navigateTo('/apartments')
}

const [
  { data: apartment, status: apartmentStatus, error: apartmentError, refresh: refreshApartment },
  { data: hotels, status: hotelsStatus, error: hotelsError },
  { data: users, status: usersStatus, error: usersError },
  { data: types, status: typesStatus, error: typesError },
  { data: photos, status: photosStatus, refresh: refreshPhotos }
] = await Promise.all([
  useAsyncData(`apartment-edit-${apartmentId}`, () => currentUser.value ? $fetch<ApartmentRecord>(`/api/apartments/${apartmentId}`) : Promise.resolve(null), { server: false, default: () => null, watch: [userScope] }),
  useAsyncData('apartment-form-hotels', () => isAdministrator.value ? $fetch<ApartmentFormHotel[]>('/api/hotels') : Promise.resolve([]), { server: false, default: () => [], watch: [userScope] }),
  useAsyncData('apartment-form-users', () => isAdministrator.value ? $fetch<ApartmentFormManager[]>('/api/users') : Promise.resolve([]), { server: false, default: () => [], watch: [userScope] }),
  useAsyncData('apartment-form-types', () => isAdministrator.value ? $fetch<ApartmentFormType[]>('/api/apartment-types') : Promise.resolve([]), { server: false, default: () => [], watch: [userScope] }),
  useAsyncData(`apartment-photos-${apartmentId}`, () => isAdministrator.value || isApartmentOwner.value ? $fetch<Attachment[]>('/api/attachments', { query: { entityType: 'apartment', entityId: apartmentId } }) : Promise.resolve([]), { server: false, default: () => [], watch: [userScope] })
])

const loading = computed(() => [apartmentStatus.value, hotelsStatus.value, usersStatus.value, typesStatus.value].some(status => status === 'idle' || status === 'pending'))
const loadError = computed(() => apartmentError.value || hotelsError.value || usersError.value || typesError.value)

const initialValue = computed<Partial<ApartmentInput>>(() => apartment.value ? {
  hotelId: apartment.value.hotelId,
  managerIds: apartment.value.managers.map(manager => manager.id),
  apartmentTypeId: apartment.value.apartmentTypeId,
  name: apartment.value.name,
  building: apartment.value.building,
  locationDetails: apartment.value.locationDetails,
  capacity: apartment.value.capacity,
  rooms: apartment.value.rooms,
  checkInTime: apartment.value.checkInTime,
  checkOutTime: apartment.value.checkOutTime,
  instructions: apartment.value.instructions,
  automaticLinenCollection: apartment.value.automaticLinenCollection,
  checklistConfiguration: apartment.value.checklistConfiguration ?? { entries: apartment.value.additionalChecklist, templateIds: [] },
  status: apartment.value.status
} : {})

const photoOrderPending = ref(false)
const photoOrderError = ref('')
async function reorderPhotos(photoIds: string[]) {
  if (photoOrderPending.value || uploadPending.value || photoDeletePending.value) return
  const previous = [...(photos.value ?? [])]
  photoOrderPending.value = true
  photoOrderError.value = ''
  const byId = new Map(previous.map(photo => [photo.id, photo]))
  photos.value = photoIds.map(id => byId.get(id)!).filter(Boolean)
  try {
    photos.value = await $fetch<Attachment[]>(`/api/apartments/${apartmentId}/photos/order`, { method: 'PATCH', body: { photoIds } })
  } catch (cause: any) {
    photos.value = previous
    photoOrderError.value = cause?.data?.statusMessage ?? t('apartments.photoOrderError')
  } finally {
    photoOrderPending.value = false
  }
}
const uploadPending = ref(false)
const pendingPhotos = ref<File[]>([])
const photoToDelete = ref<Attachment | null>(null)
const photoDeleteOpen = ref(false)
const photoDeletePending = ref(false)
const archivePending = ref(false)
const deleteOpen = ref(false)
const deletePending = ref(false)
const actionError = ref(route.query.photoUploadFailed ? t('apartments.photoUploadPartial') : '')
const actionSuccess = ref('')
const ownerTimes = reactive({ checkInTime: '', checkOutTime: '' })
const ownerTimesPending = ref(false)

watch(apartment, value => {
  if (!value) return
  ownerTimes.checkInTime = value.checkInTime
  ownerTimes.checkOutTime = value.checkOutTime
}, { immediate: true })

async function saveOwnerTimes() {
  ownerTimesPending.value = true
  actionError.value = ''
  actionSuccess.value = ''
  try {
    await $fetch(`/api/apartments/${apartmentId}`, { method: 'PATCH', body: { ...ownerTimes } })
    await refreshApartment()
    actionSuccess.value = t('taskNotice.saved')
  } catch (cause: any) {
    actionError.value = cause?.data?.statusMessage ?? t('apartments.saveError')
  } finally {
    ownerTimesPending.value = false
  }
}

function removePendingPhoto(index: number) {
  pendingPhotos.value = pendingPhotos.value.filter((_, itemIndex) => itemIndex !== index)
}

async function uploadPhotos(files: File[]) {
  pendingPhotos.value = [...pendingPhotos.value, ...files]
  uploadPending.value = true
  actionError.value = ''
  actionSuccess.value = ''
  const failed: File[] = []
  for (const photo of files) {
    try {
      const body = new FormData()
      body.set('entityType', 'apartment')
      body.set('entityId', apartmentId)
      body.set('file', photo)
      await $fetch('/api/attachments', { method: 'POST', body })
    } catch {
      failed.push(photo)
    }
  }
  pendingPhotos.value = failed
  await refreshPhotos()
  actionError.value = failed.length ? t('apartments.photoUploadPartial') : ''
  if (!failed.length) actionSuccess.value = t('apartments.photo')
  uploadPending.value = false
}

function askToDeletePhoto(attachment: Attachment) {
  actionError.value = ''
  photoToDelete.value = attachment
  photoDeleteOpen.value = true
}

async function removePhoto() {
  if (!photoToDelete.value) return
  photoDeletePending.value = true
  try {
    await $fetch(`/api/attachments/${photoToDelete.value.id}`, { method: 'DELETE' })
    await refreshPhotos()
    photoDeleteOpen.value = false
    photoToDelete.value = null
  } catch (cause: any) {
    actionError.value = cause?.data?.statusMessage ?? t('common.error')
  } finally {
    photoDeletePending.value = false
  }
}

async function archiveApartment() {
  archivePending.value = true
  actionError.value = ''
  actionSuccess.value = ''
  try {
    await $fetch(`/api/apartments/${apartmentId}/archive`, { method: 'POST' })
    await refreshApartment()
    actionSuccess.value = t('apartments.archived')
  } catch (cause: any) {
    actionError.value = cause?.data?.statusMessage ?? t('common.error')
  } finally {
    archivePending.value = false
  }
}

function askToDelete() {
  actionError.value = ''
  actionSuccess.value = ''
  deleteOpen.value = true
}

async function removeApartment() {
  deletePending.value = true
  actionError.value = ''
  try {
    await $fetch(`/api/apartments/${apartmentId}`, { method: 'DELETE' })
    deleteOpen.value = false
    await navigateTo('/apartments')
  } catch (cause: any) {
    actionError.value = cause?.data?.statusMessage ?? t('common.error')
  } finally {
    deletePending.value = false
  }
}
</script>

<template>
  <section class="page-wrap space-y-6">
    <PageHeader :title="isAdministrator ? t('apartments.edit') : t('icalImport.apartmentSettings')">
      <template #actions>
        <UButton
          to="/apartments"
          color="neutral"
          variant="ghost"
          icon="i-lucide-arrow-left"
          class="min-h-11 transition-transform duration-150 ease-out active:scale-[0.96]"
        >
          {{ t('nav.apartments') }}
        </UButton>
      </template>
    </PageHeader>

    <div v-if="loading" class="grid w-full gap-5">
      <USkeleton class="h-72 rounded-2xl" />
      <USkeleton class="h-80 rounded-2xl" />
      <USkeleton class="h-52 rounded-2xl" />
    </div>
    <UAlert
      v-else-if="loadError || !apartment"
      color="error"
      variant="soft"
      icon="i-lucide-circle-alert"
      :title="t('apartments.emptyTitle')"
      :description="t('apartments.emptyDescription')"
    />
    <template v-else>
      <UAlert v-if="actionSuccess" color="success" variant="soft" icon="i-lucide-circle-check" :description="actionSuccess" />
      <UAlert v-if="actionError && !deleteOpen" color="error" variant="soft" icon="i-lucide-circle-alert" :description="actionError" />

      <ApartmentPhotoPanel
        v-if="isAdministrator || isApartmentOwner"
        :attachments="photos ?? []"
        :pending-photos="pendingPhotos"
        :loading="photosStatus === 'pending'"
        :uploading="uploadPending"
        :reordering="photoOrderPending"
        :disabled="photoDeletePending || photoOrderPending || uploadPending"
        :order-error="photoOrderError"
        @reorder="reorderPhotos"
        @select="uploadPhotos"
        @remove-pending="removePendingPhoto"
        @remove-attachment="askToDeletePhoto"
        @invalid-files="actionError = t('apartments.photoFormatError')"
      />

      <section v-if="isApartmentOwner" class="apartment-form-section surface">
        <div class="apartment-form-section__header">
          <div class="apartment-form-section__icon"><UIcon name="i-lucide-clock-3" class="size-5" /></div>
          <h2 class="text-lg font-semibold">{{ t('apartments.parameters') }}</h2>
        </div>
        <form class="mt-5 space-y-4" @submit.prevent="saveOwnerTimes">
          <div class="apartment-form-fields apartment-form-fields--two">
            <UFormField name="checkInTime" :label="t('apartments.standardCheckIn')" required>
              <UInput v-model="ownerTimes.checkInTime" class="w-full tabular-nums" size="xl" type="time" />
            </UFormField>
            <UFormField name="checkOutTime" :label="t('apartments.standardCheckOut')" required>
              <UInput v-model="ownerTimes.checkOutTime" class="w-full tabular-nums" size="xl" type="time" />
            </UFormField>
          </div>
          <UButton type="submit" :loading="ownerTimesPending" :disabled="ownerTimesPending" class="min-h-11">
            {{ t('apartments.saveChanges') }}
          </UButton>
        </form>
      </section>

      <ApartmentForm
        v-if="isAdministrator"
        mode="edit"
        :apartment-id="apartmentId"
        :initial-value="initialValue"
        :hotels="hotels ?? []"
        :managers="users ?? []"
        :apartment-types="types ?? []"
      >
        <template #before-actions>
          <ApartmentIntegrationsPanel :apartment-id="apartmentId" :apartment-name="apartment.name" @synced="refreshApartment" />
          <section class="apartment-form-section surface flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between" aria-labelledby="apartment-publication-title">
            <div class="apartment-form-section__header">
              <div class="apartment-form-section__icon"><UIcon name="i-lucide-globe" class="size-5" /></div>
              <h2 id="apartment-publication-title" class="self-center text-lg font-semibold">{{ t('publication.title') }}</h2>
            </div>
            <UButton
              type="button"
              color="neutral"
              variant="outline"
              class="min-h-11 justify-center"
              aria-haspopup="dialog"
              :aria-expanded="publicationOpen"
              @click="publicationOpen = true"
            >
              {{ t('publication.configure') }}
            </UButton>
          </section>
        </template>
      </ApartmentForm>

      <ApartmentPublicationPanel v-if="isAdministrator" v-model:open="publicationOpen" :apartment-id="apartmentId" :apartment-status="apartment.status" :photos="photos ?? []" />

      <ApartmentIntegrationsPanel v-if="!isAdministrator" :apartment-id="apartmentId" :apartment-name="apartment.name" @synced="refreshApartment" />

      <section v-if="isAdministrator" class="apartment-management surface">
        <div class="apartment-danger-zone">
          <div class="min-w-0">
            <h3 class="font-semibold">{{ t('common.deleteForever') }}</h3>
            <p class="mt-1 text-sm text-[var(--color-muted)]">{{ t('common.irreversible') }}</p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <UButton
              v-if="apartment.status !== 'archived'"
              color="neutral"
              variant="outline"
              icon="i-lucide-archive"
              :loading="archivePending"
              class="min-h-11 transition-transform duration-150 ease-out active:scale-[0.96]"
              @click="archiveApartment"
            >
              {{ t('hotels.archive') }}
            </UButton>
            <UButton
              color="error"
              variant="soft"
              icon="i-lucide-trash-2"
              class="min-h-11 transition-transform duration-150 ease-out active:scale-[0.96]"
              @click="askToDelete"
            >
              {{ t('common.deleteForever') }}
            </UButton>
          </div>
        </div>
      </section>
    </template>

    <DeleteConfirmModal
      v-model:open="photoDeleteOpen"
      :title="t('apartments.deletePhoto')"
      :description="t('apartments.deletePhotoDescription')"
      :loading="photoDeletePending"
      :error="actionError"
      @confirm="removePhoto"
    />

    <DeleteConfirmModal
      v-model:open="deleteOpen"
      :title="t('common.deleteForever')"
      :description="t('common.irreversible')"
      :loading="deletePending"
      :error="actionError"
      @confirm="removeApartment"
    />
  </section>
</template>
