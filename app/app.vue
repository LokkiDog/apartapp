<script setup lang="ts">
import { en, he, ru } from '@nuxt/ui/locale'

import { appearanceKey, appearanceStyle, createAppearance } from '#fsd/shared/appearance'
import { setFormatLocale } from '#fsd/shared/lib'
import { useCurrentUser } from '#fsd/shared/auth'

const user = useCurrentUser()
const route = useRoute()
const identity = computed(() => import.meta.client && route.meta.layout !== 'auth' ? user.value?.id ?? '' : '')
const appearance = createAppearance(identity)
provide(appearanceKey, appearance)
if (import.meta.client) {
  watchEffect(cleanup => {
    if (!identity.value || appearance.status.value !== 'ready') return
    const root = document.documentElement.style
    const vars = appearanceStyle(appearance.current.value)
    for (const [key, value] of Object.entries(vars)) root.setProperty(key, value)
    cleanup(() => Object.keys(vars).forEach(key => root.removeProperty(key)))
  }, { flush: 'sync' })
}

const { locale, setLocale } = useI18n()
if (import.meta.client) {
  watch(locale, value => setFormatLocale(value), { immediate: true, flush: 'sync' })
  watch(() => identity.value && user.value?.locale, value => {
    if (value && value !== locale.value) void setLocale(value)
  }, { immediate: true })
}
const uiLocales = { en, he, ru }
const uiLocale = computed(() => uiLocales[locale.value as keyof typeof uiLocales] ?? ru)
const i18nHead = useLocaleHead({ dir: true, lang: true, seo: false })
const overlayDefaults = {
  dropdownMenu: { modal: false },
  select: { content: { bodyLock: false } },
  selectMenu: { content: { bodyLock: false } }
} as const
const toasterDefaults = {
  position: 'top-center',
  progress: false,
  portal: 'body',
  ui: { viewport: 'app-toast-viewport' }
} as const

useHead(() => ({ htmlAttrs: i18nHead.value.htmlAttrs }))
</script>

<template>
  <UApp :locale="uiLocale" :toaster="toasterDefaults">
    <UTheme :props="overlayDefaults">
      <VitePwaManifest />
      <NuxtLayout><NuxtPage /></NuxtLayout>
    </UTheme>
  </UApp>
</template>
