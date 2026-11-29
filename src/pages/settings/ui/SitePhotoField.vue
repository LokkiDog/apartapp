<script setup lang="ts">
defineProps<{ label: string; url: string; defaultUrl: string; fallback: string; disabled: boolean; loading: boolean }>()
const emit = defineEmits<{ select: [file: File]; reset: [] }>()
const input = useTemplateRef<HTMLInputElement>('input')
const { t } = useI18n()

function selectPhoto(event: Event) {
  const field = event.target as HTMLInputElement
  const file = field.files?.[0]
  field.value = ''
  if (file) emit('select', file)
}
</script>

<template>
  <div class="grid content-start gap-2">
    <h3 class="text-sm font-medium">{{ label }}</h3>
    <img v-if="url || defaultUrl" :src="url || defaultUrl" :alt="label" class="aspect-[3/1] w-full rounded-lg object-cover">
    <p v-else class="text-sm text-muted">{{ fallback }}</p>
    <input ref="input" type="file" accept="image/jpeg,image/png,image/webp" class="sr-only" tabindex="-1" :aria-label="label" :disabled="disabled" @change="selectPhoto">
    <div class="flex flex-wrap items-center gap-2">
      <UButton type="button" icon="i-lucide-image-up" color="neutral" variant="outline" class="min-h-11" :loading="loading" :disabled="disabled" @click="input?.click()">
        {{ t(url || defaultUrl ? 'siteSettings.photoReplace' : 'siteSettings.photoUpload') }}
      </UButton>
      <UButton v-if="url" type="button" color="neutral" variant="ghost" class="min-h-11" :disabled="disabled" @click="emit('reset')">
        {{ t('siteSettings.photoResetAction') }}
      </UButton>
    </div>
  </div>
</template>
