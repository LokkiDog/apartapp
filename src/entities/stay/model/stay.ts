import type { NameTranslations } from '#shared/utils/localized-name'

export interface Stay {
  id: string
  checkInOn: string
  checkOutOn: string
  adultCount: number | null
  childCount: number | null
  source?: 'manual' | 'ical'
  state?: 'active' | 'canceled' | 'superseded' | 'hidden'
  icalSummary?: string | null
  specialRequests?: string
  guestName?: string
  guestPhone?: string
  guestEmail?: string
  guestId?: string | null
  guestComment?: string
  cashAmountEur?: number | null
  cashTaskState?: 'none' | 'pending' | 'collected'
  apartmentId: string
  apartment: { name: string; hotel: { id: string; name: string }; managers?: Array<{ id: string; name: string }> }
  hasCleaning?: boolean
  cleaning?: { id: string; status: string; scheduledOn: string } | null
  services?: Array<{
    id: string
    specialServiceId: string
    nameSnapshot: string
    nameTranslationsSnapshot?: NameTranslations
    iconNameSnapshot: string
    priceEurSnapshot: number
    managerSharePercentSnapshot: number
  }>
}
