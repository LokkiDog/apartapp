import { z } from 'zod'
import { stayListQuerySchema } from './crm'
import type { PreparationState } from './dashboard-operations'

export const dashboardPreferenceSchema = z.object({ view: z.enum(['cleanings', 'bookings']) }).strict()
export type DashboardPreference = z.infer<typeof dashboardPreferenceSchema>
export const dashboardBookingsQuery = z.strictObject({ onlyMine: stayListQuerySchema.shape.onlyMine, onlyVika: stayListQuerySchema.shape.onlyVika })

export type BookingApartment = { id: string; name: string; hotel: string }
export type BookingStay = {
  id: string
  apartment: BookingApartment
  checkInOn: string
  checkOutOn: string
  guestName: string
  guestCount: number | null
  preparation: PreparationState
  turnover: boolean
}
export type BookingDay = { date: string; arrivals: number; departures: number; occupied: number; occupancy: number }
export type DashboardBookings = {
  generatedAt: string
  today: string
  total: number
  days: BookingDay[]
  stays: BookingStay[]
  available: Array<BookingApartment & { next: string | null; nights: number | null }>
  conflicts: Array<{ id: string; apartment: BookingApartment }>
  showVika: boolean
}
