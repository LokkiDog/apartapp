<script setup lang="ts">
import type { ChecklistTemplateEntry } from '@contracts/crm'

defineProps<{ entries: readonly ChecklistTemplateEntry[] }>()
</script>

<template>
  <ul class="space-y-1 text-sm text-[var(--color-muted)]">
    <li v-for="(entry, index) in entries" :key="index" class="break-words">
      <template v-if="typeof entry === 'string'">{{ entry }}</template>
      <template v-else>
        <p class="mt-2 font-medium text-[var(--color-ink)]">{{ entry.name }}</p>
        <ol class="mt-1 list-decimal space-y-1 ps-5">
          <li v-for="(item, itemIndex) in entry.items" :key="itemIndex">{{ item }}</li>
        </ol>
      </template>
    </li>
  </ul>
</template>
