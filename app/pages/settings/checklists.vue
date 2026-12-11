<script setup lang="ts">
import { ChecklistsSettingsPage } from '#fsd/pages/settings'

definePageMeta({ middleware: 'auth' })
</script>

<template>
  <ChecklistsSettingsPage />
</template>
