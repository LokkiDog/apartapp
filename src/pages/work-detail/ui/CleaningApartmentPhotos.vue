<script setup lang="ts">
import type { ApartmentPhotoSummary } from '@contracts/apartment-photos'
import { clientResourceUrl, useCurrentUserScope } from '#fsd/shared/auth'
import { PhotoViewer } from '#fsd/shared/ui'
import { useI18n } from 'vue-i18n'

const props = defineProps<{ cleaningId: string; apartmentName: string }>()
const { t } = useI18n()
const userScope = useCurrentUserScope()
const open = ref(false)
const cleaningId = encodeURIComponent(props.cleaningId)
const { data, status, execute, clear } = useAsyncData(
  `cleaning-apartment-photos-${cleaningId}`,
  (_app, { signal }) => $fetch<ApartmentPhotoSummary[]>(`/api/cleanings/${cleaningId}/apartment-photos`, { signal }),
  { server: false, immediate: false, default: () => [] }
)

const gallery = computed(() => ({
  photos: (data.value ?? []).map(photo => {
    const url = `/api/attachments/${encodeURIComponent(photo.id)}/file?cleaningId=${cleaningId}`
    return { src: clientResourceUrl(url), thumbnailSrc: clientResourceUrl(`${url}&variant=card`), alt: photo.fileName }
  }),
  apartmentName: props.apartmentName,
  status: status.value,
  emptyLabel: t('apartments.galleryEmpty')
}))

watch(open, (isOpen) => {
  if (isOpen && userScope.value) void execute()
  else clear()
})
watch(userScope, () => {
  open.value = false
  clear()
}, { flush: 'sync' })
onBeforeUnmount(clear)
</script>

<template>
  <PhotoViewer
    v-model:open="open"
    :alt="t('apartments.galleryTitle')"
    :gallery="gallery"
    class="grid size-11 shrink-0 place-items-center rounded-[10px] text-[var(--color-primary)]"
    @retry="execute()"
  >
    <UIcon name="i-lucide-images" class="size-5" aria-hidden="true" />
  </PhotoViewer>
</template>
