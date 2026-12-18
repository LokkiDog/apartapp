<script setup lang="ts">
import { PayoutsPage } from '#fsd/pages/payouts'

definePageMeta({ middleware: 'auth' })
</script>

<template>
  <PayoutsPage />
</template>
