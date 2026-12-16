import { z } from 'zod'
import { amenityCodes, type AmenityCode } from './amenities'

const ids = z.array(z.uuid()).default([])
export const availabilitySchema = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  mode: z.enum(['exact', 'flexible']),
  shift: z.union([z.literal(0), z.literal(3), z.literal(7), z.literal(14)]).default(0),
  nights: z.number().int().positive().optional(),
  adultCount: z.number().int().min(1).max(50),
  childCount: z.number().int().min(0).max(50),
  rooms: z.number().int().nonnegative().default(0),
  apartmentIds: ids,
  hotelIds: ids,
  typeIds: ids,
  amenities: z.array(z.enum(amenityCodes)).default([]),
  onlyMine: z.boolean().default(true),
  onlyVika: z.boolean().default(false)
}).refine(q => q.to > q.from && (q.mode === 'exact' ? !q.nights : !q.shift && (q.nights ?? 1) <= nightCount(q.from, q.to)))

export type AvailabilityQuery = z.infer<typeof availabilitySchema>
export type FreeWindow = { from: string; to: string; nights: number }
export type AvailabilityResult = {
  id: string; name: string; hotel: string; type: string; capacity: number; rooms: number
  amenities: AmenityCode[]; url: string | null; windows: FreeWindow[]
}
export type AvailabilityBooking = {
  apartmentId: string; checkInOn: string; checkOutOn: string; adultCount: number; childCount: number; window: FreeWindow
}

export function nightCount(from: string, to: string) {
  return (Date.parse(to) - Date.parse(from)) / 86400000
}
export function offsetDate(date: string, days: number) {
  return new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10)
}
