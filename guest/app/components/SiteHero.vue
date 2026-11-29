<script setup lang="ts">
const { copy, branding, settings } = useSite()
const failedPhoto = ref<string>()
const customPhoto = computed(() => {
  const photo = settings.value?.heroPhoto
  return photo !== failedPhoto.value ? photo : undefined
})
</script>
<template>
  <section class="hero" :class="{ 'hero--client': branding && !customPhoto }" aria-labelledby="hero-title">
    <img v-if="customPhoto" :key="customPhoto" :src="customPhoto" alt="" fetchpriority="high" @error="failedPhoto = customPhoto">
    <img v-else-if="!branding" src="/images/bansko-panorama-reference.webp" :alt="copy.heroAlt" width="2172" height="724" fetchpriority="high">
    <div class="hero-copy">
      <h1 id="hero-title">{{ copy.headline }}</h1>
      <p v-if="copy.intro">{{ copy.intro }}</p>
    </div>
  </section>
</template>
