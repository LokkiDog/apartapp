import { and, eq, gt, lt, ne } from 'drizzle-orm'
import { apartments, stays } from '../../infrastructure/database/schema'
import type { Connection } from '../auth/email-reservation'

// All booking writes for an apartment use the same lock, including conflict decisions and iCal sync.
export async function lockBookingApartment(tx: Connection, organizationId: string, apartmentId: string) {
  const [apartment] = await tx.select({ id: apartments.id }).from(apartments)
    .where(and(eq(apartments.organizationId, organizationId), eq(apartments.id, apartmentId)))
    .for('no key update')
  return Boolean(apartment)
}

export async function assertNoStayOverlap(tx: Connection, organizationId: string, apartmentId: string, checkInOn: string, checkOutOn: string, exceptId?: string) {
  const conflict = await tx.query.stays.findFirst({
    columns: { id: true },
    where: and(
      eq(stays.organizationId, organizationId), eq(stays.apartmentId, apartmentId), eq(stays.state, 'active'),
      lt(stays.checkInOn, checkOutOn), gt(stays.checkOutOn, checkInOn), exceptId ? ne(stays.id, exceptId) : undefined
    )
  })
  if (conflict) throw createError({ statusCode: 409, statusMessage: 'Заезд пересекается с существующим бронированием', data: { code: 'STAY_OVERLAP' } })
}
