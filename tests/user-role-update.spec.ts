import { beforeEach, expect, it, vi } from 'vitest'
import type { Actor } from '../server/infrastructure/auth/actor'
import { apartmentManagers, auditLogs, users } from '../server/infrastructure/database/schema'
import { updateUserRole } from '../server/modules/auth/user-settings.service'

const { transaction } = vi.hoisted(() => ({ transaction: vi.fn() }))
vi.mock('../server/infrastructure/database/client', () => ({ db: { transaction } }))
vi.mock('../server/infrastructure/auth/actor', () => ({ requireRole: vi.fn() }))

const actor: Actor = {
  id: 'administrator', organizationId: 'organization', email: 'admin@example.test',
  name: 'Administrator', roles: ['administrator'], locale: 'ru'
}

const target = {
  roles: ['administrator'], status: 'active', isSuperuser: false, isVika: true
}

function database(member = target) {
  const update = vi.fn()
  const remove = vi.fn().mockResolvedValue([{ apartmentId: 'apartment' }])
  const audit = vi.fn()
  const findUser = vi.fn().mockResolvedValue({ id: actor.id })
  const tx = {
    execute: vi.fn(),
    query: { users: { findFirst: findUser } },
    select: vi.fn(() => ({ from: () => ({ where: () => ({ for: async () => [member] }) }) })),
    update: vi.fn(() => ({ set: (values: unknown) => ({ where: () => update(values) }) })),
    delete: vi.fn(() => ({ where: () => ({ returning: remove }) })),
    insert: vi.fn(() => ({ values: audit }))
  }
  transaction.mockImplementation(callback => callback(tx))
  return { tx, findUser, update, remove, audit }
}

beforeEach(() => {
  transaction.mockReset()
})

it('rejects a role change on the current administrator’s own account', async () => {
  await expect(updateUserRole(actor, actor.id, 'cleaner')).rejects.toMatchObject({ statusCode: 403 })
  expect(transaction).not.toHaveBeenCalled()
})

it('protects the last active administrator even when a superuser initiates the change', async () => {
  const { tx, findUser } = database()
  findUser.mockResolvedValue(null)
  await expect(updateUserRole({ ...actor, isSuperuser: true }, 'member', 'manager')).rejects.toMatchObject({
    statusCode: 409, data: { code: 'LAST_ACTIVE_ADMINISTRATOR' }
  })
  expect(tx.update).not.toHaveBeenCalled()
  expect(tx.delete).not.toHaveBeenCalled()
})

it('clears incompatible ownership settings and records the change in the role transaction', async () => {
  const { tx, update, remove, audit } = database()
  await expect(updateUserRole(actor, 'member', 'cleaner')).resolves.toEqual({ roles: ['cleaner'], isVika: false })
  expect(tx.update).toHaveBeenCalledWith(users)
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ roles: ['cleaner'], isVika: false }))
  expect(tx.delete).toHaveBeenCalledWith(apartmentManagers)
  expect(remove).toHaveBeenCalledOnce()
  expect(tx.insert).toHaveBeenCalledWith(auditLogs)
  expect(audit).toHaveBeenCalledWith(expect.objectContaining({
    action: 'user.role_updated',
    payload: { previousRoles: ['administrator'], roles: ['cleaner'], isVika: false, removedApartmentIds: ['apartment'] }
  }))
})

it('preserves owner assignments and the Vika designation for an eligible replacement role', async () => {
  const { tx } = database()
  await expect(updateUserRole(actor, 'member', 'manager')).resolves.toEqual({ roles: ['manager'], isVika: true })
  expect(tx.delete).not.toHaveBeenCalled()
})

it('rejects role changes to archived users and system accounts', async () => {
  const archived = database({ ...target, status: 'archived' })
  await expect(updateUserRole(actor, 'member', 'manager')).rejects.toMatchObject({ statusCode: 404 })
  expect(archived.tx.update).not.toHaveBeenCalled()

  const system = database({ ...target, isSuperuser: true })
  await expect(updateUserRole(actor, 'member', 'manager')).rejects.toMatchObject({ statusCode: 403 })
  expect(system.tx.update).not.toHaveBeenCalled()
})
