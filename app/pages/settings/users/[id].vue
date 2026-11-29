<script setup lang="ts">
import { UserSettingsPage } from '#fsd/pages/settings'

definePageMeta({ middleware: 'auth', key: route => route.path })
</script>

<template><UserSettingsPage /></template>
