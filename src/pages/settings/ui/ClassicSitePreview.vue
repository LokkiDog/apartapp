<script setup lang="ts">
import type { PublicSiteColor } from '@contracts/public-site'
import bansko from './assets/classic-bansko.webp'
import pirin from './assets/classic-pirin.webp'

defineProps<{ accent: PublicSiteColor }>()
const { t, locale } = useI18n()
</script>

<template>
  <span class="preview" :data-accent="accent" aria-hidden="true">
    <span class="preview-nav">
      <strong>Villa Rosa</strong>
      <span>{{ t('nav.apartments') }} · {{ locale.toUpperCase() }}</span>
    </span>
    <span class="preview-hero" dir="ltr">Villa Rosa</span>
    <span class="preview-catalogue">
      {{ t('nav.apartments') }}
      <span class="preview-photos">
        <img :src="bansko" alt="" width="280" height="120">
        <img :src="pirin" alt="" width="280" height="120">
      </span>
    </span>
  </span>
</template>

<style scoped>
.preview {
  --preview-accent: #bfa46f;
  display: block;
  overflow: hidden;
  border-radius: 7px;
  background: #0a1410;
  color: #eee9dd;
}

.preview[data-accent='blue'] { --preview-accent: #a5c9fa; }
.preview[data-accent='rose'] { --preview-accent: #edb0bf; }
.preview[data-accent='green'] { --preview-accent: #a8cf9c; }

.preview-nav {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  border-bottom: 1px solid #344a3f;
  font-size: 10px;
}

.preview-nav strong { color: var(--preview-accent); }

.preview-hero {
  display: block;
  padding: 14px 10px;
  border-bottom: 1px solid #344a3f;
  background: #10251f;
  color: var(--preview-accent);
  font: 25px/1.1 Georgia, serif;
}

.preview-catalogue {
  display: grid;
  gap: 4px;
  padding: 7px 10px 9px;
  font-size: 11px;
}

.preview-photos {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 5px;
}

.preview-photos img {
  width: 100%;
  height: 36px;
  border-radius: 3px;
  object-fit: cover;
}
</style>
