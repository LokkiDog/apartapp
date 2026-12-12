import { createError, createEvent, defineEventHandler, getHeader, getQuery, getRouterParam, setHeader, setResponseStatus } from 'h3'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import { randomUUID } from 'node:crypto'
import { PgDialect } from 'drizzle-orm/pg-core'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { Actor } from '../server/infrastructure/auth/actor'

const { findCleaning, findPhoto, findPhotos, requireActor, readFile } = vi.hoisted(() => ({
  findCleaning: vi.fn(),
  findPhoto: vi.fn(),
  findPhotos: vi.fn(),
  requireActor: vi.fn(),
  readFile: vi.fn()
}))
vi.mock('../server/infrastructure/database/client', () => ({
  db: { query: { cleanings: { findFirst: findCleaning }, attachments: { findFirst: findPhoto, findMany: findPhotos } } }
}))
vi.mock('../server/infrastructure/auth/actor', async importOriginal => ({
  ...await importOriginal<typeof import('../server/infrastructure/auth/actor')>(),
  requireActor
}))
vi.mock('../server/infrastructure/storage/local', () => ({ fileStorage: { get: readFile } }))

const [organizationId, otherOrganizationId, cleaningId, apartmentId, photoId, cleanerId] = Array.from({ length: 6 }, () => randomUUID()) as [string, string, string, string, string, string]
const actor: Actor = { id: cleanerId, organizationId, email: 'cleaner@example.test', name: 'Cleaner', roles: ['cleaner'], locale: 'ru' }
const photo = { id: photoId, fileName: 'room.jpg', storageKey: 'private/room.jpg', mimeType: 'image/jpeg' }
const dialect = new PgDialect()
let list: typeof import('../server/api/cleanings/[id]/apartment-photos.get').default
let file: typeof import('../server/api/attachments/[id]/file.get').default

function event(id: string, query = '') {
  const request = new IncomingMessage(new Socket())
  request.url = `/${id}${query}`
  const result = createEvent(request, new ServerResponse(request))
  result.context.params = { id }
  return result
}

beforeAll(async () => {
  for (const [name, helper] of Object.entries({ createError, defineEventHandler, getHeader, getQuery, getRouterParam, setHeader, setResponseStatus })) {
    vi.stubGlobal(name, helper)
  }
  list = (await import('../server/api/cleanings/[id]/apartment-photos.get')).default
  file = (await import('../server/api/attachments/[id]/file.get')).default
})

beforeEach(() => {
  vi.resetAllMocks()
  requireActor.mockResolvedValue(actor)
  findCleaning.mockImplementation(({ where }) => dialect.sqlToQuery(where).params.includes(organizationId)
    ? { apartmentId, assignments: [{ cleanerId }] }
    : undefined)
  findPhotos.mockResolvedValue([{ id: photo.id, fileName: photo.fileName }])
  findPhoto.mockImplementation(({ where }) => {
    const params = dialect.sqlToQuery(where).params
    return [photoId, organizationId, 'apartment', apartmentId].every(value => params.includes(value)) ? photo : undefined
  })
})

afterAll(() => vi.unstubAllGlobals())

it('allows the assigned cleaner to list only apartment photos and read the original', async () => {
  await expect(list(event(cleaningId))).resolves.toEqual([{ id: photo.id, fileName: photo.fileName }])
  const [query] = findPhotos.mock.lastCall!
  expect(dialect.sqlToQuery(query.where).params).toEqual([organizationId, 'apartment', apartmentId])
  expect(query.columns).toEqual({ id: true, fileName: true })
  expect(query.orderBy.map((order: Parameters<typeof dialect.sqlToQuery>[0]) => dialect.sqlToQuery(order).sql)).toEqual([
    '"attachments"."position" asc', '"attachments"."created_at" asc', '"attachments"."id" asc'
  ])
  const bytes = Buffer.from('original')
  readFile.mockResolvedValue(bytes)
  await expect(file(event(photoId, `?cleaningId=${cleaningId}`))).resolves.toBe(bytes)
  expect(readFile).toHaveBeenCalledWith(photo.storageKey)
})

it.each([
  ['unassigned cleaner', { ...actor, id: randomUUID() }],
  ['another organization', { ...actor, organizationId: otherOrganizationId }]
])('denies both routes for %s', async (_description, caller) => {
  requireActor.mockResolvedValue(caller)
  await expect(list(event(cleaningId))).rejects.toMatchObject({ statusCode: 404 })
  await expect(file(event(photoId, `?cleaningId=${cleaningId}`))).rejects.toMatchObject({ statusCode: 404 })
  expect(findPhotos).not.toHaveBeenCalled()
  expect(findPhoto).not.toHaveBeenCalled()
  expect(readFile).not.toHaveBeenCalled()
})

it('does not serve a photo from another apartment via an accessible cleaning', async () => {
  findCleaning.mockResolvedValue({ apartmentId: randomUUID(), assignments: [{ cleanerId }] })
  await expect(file(event(photoId, `?cleaningId=${cleaningId}`))).rejects.toMatchObject({ statusCode: 404 })
  expect(readFile).not.toHaveBeenCalled()
})
