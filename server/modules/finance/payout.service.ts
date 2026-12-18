import { and, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { payoutCreate, payoutInput, payoutQuery, type PayoutRow } from '@contracts/payout'
import { requireRole, type Actor } from '../../infrastructure/auth/actor'
import { db } from '../../infrastructure/database/client'
import { payoutEntries } from '../../infrastructure/database/schema'

function missing() {
  return createError({ statusCode: 404, statusMessage: 'Payout record not found' })
}

// Include former performers with history even when their current roles have changed.
function performers(org: string, userId?: string) {
  return sql`SELECT u.id, u.name FROM users u
    WHERE u.organization_id = ${org} ${userId ? sql`AND u.id = ${userId}` : sql``}
      AND (u.roles && ARRAY['cleaner','specialist']::user_role[]
        OR EXISTS (SELECT 1 FROM payout_entries p WHERE p.organization_id = ${org} AND p.user_id = u.id)
        OR EXISTS (SELECT 1 FROM tasks t WHERE t.organization_id = ${org} AND t.assignee_id = u.id
          AND t.status = 'completed' AND t.assignee_payout_eur > 0)
        OR EXISTS (SELECT 1 FROM cleaning_assignments a JOIN cleanings c ON c.id = a.cleaning_id
          WHERE c.organization_id = ${org} AND a.cleaner_id = u.id AND c.status = 'completed'))`
}

export async function listPayouts(actor: Actor, input: unknown): Promise<PayoutRow[]> {
  requireRole(actor, 'administrator')
  const { from, to, userId } = payoutQuery.parse(input)
  const org = actor.organizationId
  // Split integer cents before filtering by performer so detail and summary use the same divisor.
  const rows = await db.execute<PayoutRow>(sql`
    WITH shares AS (
      SELECT c.id, a.cleaner_id, (c.completed_at AT TIME ZONE 'Europe/Sofia')::date AS day,
        h.name || ' · ' || apt.name AS description,
        round((c.tariff_snapshot->>'cleanerPoolEur')::numeric * 100)::bigint AS cents,
        count(*) OVER (PARTITION BY c.id) AS participants,
        row_number() OVER (PARTITION BY c.id ORDER BY a.cleaner_id) AS position
      FROM cleanings c
      JOIN cleaning_assignments a ON c.id = a.cleaning_id
      JOIN users cleaner ON cleaner.id = a.cleaner_id AND cleaner.organization_id = ${org}
      JOIN apartments apt ON apt.id = c.apartment_id AND apt.organization_id = ${org}
      JOIN hotels h ON h.id = apt.hotel_id AND h.organization_id = ${org}
      WHERE c.organization_id = ${org} AND c.status = 'completed' AND c.completed_at IS NOT NULL
    ), ledger (id, user_id, day, description, amount, source) AS (
      SELECT id, cleaner_id, day, description,
        (cents / participants + CASE WHEN position <= cents % participants THEN 1 ELSE 0 END) * 0.01, 'cleaning'
      FROM shares
      UNION ALL
      SELECT id, assignee_id, (completed_at AT TIME ZONE 'Europe/Sofia')::date, title, assignee_payout_eur, 'task'
      FROM tasks WHERE organization_id = ${org} AND status = 'completed' AND completed_at IS NOT NULL
        AND assignee_payout_eur > 0
      UNION ALL
      SELECT id, user_id, occurred_on, description, amount_eur, 'manual'
      FROM payout_entries WHERE organization_id = ${org}
    )
    SELECT u.id AS "userId", u.name,
      coalesce(sum(amount) FILTER (WHERE day < ${from}), 0)::float8 AS opening,
      coalesce(sum(amount) FILTER (WHERE day BETWEEN ${from} AND ${to} AND amount > 0), 0)::float8 AS accrued,
      coalesce(-sum(amount) FILTER (WHERE day BETWEEN ${from} AND ${to} AND amount < 0), 0)::float8 AS paid,
      coalesce(sum(amount) FILTER (WHERE day <= ${to}), 0)::float8 AS balance,
      coalesce(sum(amount), 0)::float8 AS "allTime",
      ${userId ? sql`coalesce(json_agg(json_build_object(
        'id', l.id, 'source', source, 'occurredOn', day, 'description', description, 'amountEur', amount
      ) ORDER BY day, l.id) FILTER (WHERE day BETWEEN ${from} AND ${to}), '[]')` : sql`'[]'::json`} AS lines
    FROM (${performers(org, userId)}) u LEFT JOIN ledger l ON l.user_id = u.id AND amount <> 0
    GROUP BY u.id, u.name ORDER BY balance DESC, u.name, u.id`)
  if (userId && !rows.length) throw missing()
  return rows
}

export async function createPayout(actor: Actor, input: unknown) {
  requireRole(actor, 'administrator')
  const data = payoutCreate.parse(input)
  if (!(await db.execute(performers(actor.organizationId, data.userId))).length) throw missing()
  const [row] = await db.insert(payoutEntries).values({
    ...data, organizationId: actor.organizationId, createdById: actor.id
  }).returning({ id: payoutEntries.id })
  return row
}

function target(actor: Actor, id: string) {
  return and(eq(payoutEntries.organizationId, actor.organizationId), eq(payoutEntries.id, z.uuid().parse(id)))
}

export async function updatePayout(actor: Actor, id: string, input: unknown) {
  requireRole(actor, 'administrator')
  const [row] = await db.update(payoutEntries).set({ ...payoutInput.parse(input), updatedAt: new Date() })
    .where(target(actor, id)).returning({ id: payoutEntries.id })
  if (!row) throw missing()
  return row
}

export async function deletePayout(actor: Actor, id: string) {
  requireRole(actor, 'administrator')
  const [row] = await db.delete(payoutEntries).where(target(actor, id)).returning({ id: payoutEntries.id })
  if (!row) throw missing()
  return row
}
