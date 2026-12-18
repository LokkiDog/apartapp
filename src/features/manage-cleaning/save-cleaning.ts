import type { CleaningDraft } from './ui/CleaningFormSlideover.vue'

export function saveCleaningDraft(draft: CleaningDraft, cleaningId?: string) {
  return $fetch(cleaningId ? `/api/cleanings/${cleaningId}` : '/api/cleanings', {
    method: cleaningId ? 'PATCH' : 'POST',
    body: {
      ...draft,
      ownerTotalEur: Number(draft.cleanerPoolEur + draft.laundryEur + draft.serviceEur)
    }
  })
}
