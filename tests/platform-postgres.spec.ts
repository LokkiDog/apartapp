import { defaultAppearance } from '../shared/contracts/appearance'
import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { createError, createEvent, getResponseHeader, defineEventHandler, getQuery, getRouterParam } from 'h3'
import webpush from 'web-push'

import { getCrmBrand } from '../shared/config/crm-brand'
import { clientUpdateSchema } from '../shared/contracts/platform'
import { changelog } from '../shared/config/changelog'
import { authenticator } from './helpers/passkey'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import { eq, sql as querySql } from 'drizzle-orm'
import { fetchIcal } from '../server/modules/calendar-import/ical'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import * as tables from '../server/infrastructure/database/schema'
import { sendAccountLink, sendRegistrationLink, sendNotificationEmail } from '../server/infrastructure/mail/send'

vi.mock('../server/modules/calendar-import/ical', () => ({ fetchIcal: vi.fn() }))
vi.mock('../server/infrastructure/mail/send', () => ({ sendAccountLink: vi.fn(), sendRegistrationLink: vi.fn(), sendNotificationEmail: vi.fn() }))
vi.mock('web-push', () => ({ default: { setVapidDetails: vi.fn(), sendNotification: vi.fn() } }))
const url = process.env.PLATFORM_TEST_DATABASE_URL
let db: typeof import('../server/infrastructure/database/client').db
let connection: typeof import('../server/infrastructure/database/client').sql
let registration: typeof import('../server/modules/auth/registration.service')
let platform: typeof import('../server/modules/platform/platform.service')
let auth: typeof import('../server/infrastructure/auth/platform')
let actors: typeof import('../server/infrastructure/auth/actor')
let accounts: typeof import('../server/modules/auth/account.service')
let passkeyService: typeof import('../server/modules/auth/passkey.service')
let passwords: typeof import('../server/modules/auth/password.service')
let profiles: typeof import('../server/modules/auth/profile.service')
let sessionUser: Record<string, unknown> | undefined

// This suite intentionally refuses every DB name except the disposable test DB.
describe.skipIf(!url)('platform PostgreSQL integration', () => {
  beforeAll(async () => {
    if (new URL(url!).pathname !== '/aparts_platform_test') throw new Error('Use the isolated aparts_platform_test database only')
    process.env.DATABASE_URL = url
    const database = await import('../server/infrastructure/database/client')
    db = database.db; connection = database.sql
    await db.execute(querySql`SET client_min_messages TO WARNING`)
    await db.execute(querySql`DROP SCHEMA IF EXISTS public CASCADE`)
    await db.execute(querySql`DROP SCHEMA IF EXISTS drizzle CASCADE`)
    await db.execute(querySql`CREATE SCHEMA public`)
    await migrate(db, { migrationsFolder: 'server/infrastructure/database/migrations' })
    registration = await import('../server/modules/auth/registration.service')
    platform = await import('../server/modules/platform/platform.service')
    auth = await import('../server/infrastructure/auth/platform')
    actors = await import('../server/infrastructure/auth/actor')
    accounts = await import('../server/modules/auth/account.service')
    passkeyService = await import('../server/modules/auth/passkey.service')
    passwords = await import('../server/modules/auth/password.service')
    profiles = await import('../server/modules/auth/profile.service')
  }, 30000)
  afterAll(async () => { vi.unstubAllGlobals(); await connection?.end() })
  beforeEach(async () => {
    vi.clearAllMocks()
    vi.mocked(fetchIcal).mockResolvedValue([])
    vi.mocked(sendAccountLink).mockResolvedValue(undefined)
    vi.mocked(sendRegistrationLink).mockResolvedValue(undefined)
    vi.mocked(sendNotificationEmail).mockReset().mockResolvedValue(undefined)
    vi.mocked(webpush.sendNotification).mockReset().mockResolvedValue({} as any)
    vi.stubGlobal('defineEventHandler', defineEventHandler)
    vi.stubGlobal('getQuery', getQuery)
    vi.stubGlobal('getRouterParam', getRouterParam)
    vi.stubGlobal('createError', createError)
    vi.stubGlobal('hashPassword', async (password: string) => `hashed:${password}`)
    vi.stubGlobal('verifyPassword', async (hash: string, password: string) => hash === `hashed:${password}`)
    vi.stubGlobal('requireUserSession', async () => ({ user: sessionUser }))
    vi.stubGlobal('getUserSession', async () => ({ user: sessionUser }))
    // Renewal transport is separately covered by auth-session.spec.ts.
    vi.stubGlobal('setUserSession', async () => undefined)
    vi.stubGlobal('useRuntimeConfig', () => ({ session: { password: 'platform-test-password-more-than-32-chars' }, public: { appUrl: 'https://aparts.example', brand: getCrmBrand('aparts') } }))
    await db.execute(querySql`SET client_min_messages TO WARNING`)
    await db.execute(querySql`TRUNCATE organizations, pending_registrations, registration_attempts, platform_audit_logs CASCADE`)
    await db.update(tables.systemSettings).set({ registrationMode: 'superuser_only' })
    sessionUser = undefined
  })
  async function fixture(isSuperuser = false, email = 'admin@example.com') {
    const [client] = await db.insert(tables.organizations).values({ name: 'Company' }).returning()
    const [other] = await db.insert(tables.organizations).values({ name: 'Company' }).returning()
    const [user] = await db.insert(tables.users).values({ organizationId: client!.id, name: 'Admin', email, passwordHash: 'hashed:password123', status: 'active', roles: ['administrator'], isSuperuser }).returning()
    const [session] = await db.insert(tables.platformSessions).values({ userId: user!.id, organizationId: isSuperuser ? null : client!.id, expiresAt: auth.sessionExpiry() }).returning()
    sessionUser = { id: user!.id, platformSessionId: session!.id, sessionVersion: auth.SESSION_VERSION }
    const principal = await auth.requirePrincipal(event(), false)
    return { client: client!, other: other!, user: user!, session: session!, principal }
  }
  function event(context?: string) {
    const request = new IncomingMessage(new Socket()); request.method = 'GET'; request.url = '/api/hotels'
    if (context) request.headers['x-client-context'] = context
    return createEvent(request, new ServerResponse(request))
  }
  function passkeyEvent(cookie?: string, origin = 'https://aparts.example') {
    const request = event()
    request.node.req.headers.origin = origin
    if (cookie) request.node.req.headers.cookie = cookie
    return request
  }
  function challengeCookie(request: ReturnType<typeof event>) {
    const headers = getResponseHeader(request, 'set-cookie')
    const cookie = (Array.isArray(headers) ? headers : [String(headers)]).find(value => value.startsWith('aparts-passkey-'))!
    return cookie.split(';')[0]!
  }
  async function enrolledPasskey() {
    const account = await fixture()
    const device = authenticator()
    const request = passkeyEvent()
    const registration = await passkeyService.passkeyRegistrationOptions(request, 'password123')
    await passkeyService.registerPasskey(passkeyEvent(challengeCookie(request)), registration.attemptId, device.registration(registration.options.challenge), 'Phone')
    return { ...account, device }
  }

  it.each(['administrator', 'manager', 'cleaner', 'specialist'] as const)('updates only the %s own name and refreshes the session principal', async role => {
    const { user, principal, other } = await fixture()
    await db.update(tables.users).set({ roles: [role] }).where(eq(tables.users.id, user.id))
    const [foreign] = await db.insert(tables.users).values({ organizationId: other.id, name: 'Foreign', email: 'foreign@example.com', passwordHash: 'foreign-hash', status: 'active' }).returning()
    await expect(profiles.updateOwnProfile({ ...principal, organizationId: other.id }, { name: 'Changed' })).rejects.toMatchObject({ statusCode: 404 })
    await expect(profiles.updateOwnProfile(principal, { name: 'Changed', userId: foreign!.id })).rejects.toThrow()
    expect(await profiles.updateOwnProfile(principal, { name: '  New Name  ' })).toEqual({ name: 'New Name' })
    expect(await db.query.users.findFirst({ where: eq(tables.users.id, user.id) })).toMatchObject({ name: 'New Name', email: user.email, roles: [role], passwordHash: user.passwordHash, organizationId: user.organizationId })
    expect((await db.query.users.findFirst({ where: eq(tables.users.id, foreign!.id) }))!.name).toBe('Foreign')
    expect(await auth.requirePrincipal(event(), false)).toMatchObject({ name: 'New Name', roles: [role], platformSessionId: principal.platformSessionId })
  })
  it('isolates appearance settings and restores defaults on reset', async () => {
    const { principal, other } = await fixture()
    const custom = { ...defaultAppearance, primary: '#A1782C', scale: 115 }
    expect(await profiles.getOwnAppearance(principal)).toEqual(defaultAppearance)
    await expect(profiles.updateOwnAppearance(principal, { ...custom, userId: principal.id })).rejects.toMatchObject({ statusCode: 400 })
    await expect(profiles.updateOwnAppearance({ ...principal, organizationId: other.id }, custom)).rejects.toMatchObject({ statusCode: 404 })
    await profiles.updateOwnAppearance(principal, custom)
    expect(await profiles.getOwnAppearance(await auth.requirePrincipal(event(), false))).toEqual(custom)
    await profiles.updateOwnAppearance(principal, defaultAppearance)
    expect(await profiles.getOwnAppearance(principal)).toEqual(defaultAppearance)
    expect((await db.query.users.findFirst({ where: eq(tables.users.id, principal.id) }))?.appearance).toBeNull()
  })

  it('persists the profile currency across sessions for the selected account only', async () => {
    const { user, principal, other } = await fixture()
    const [foreign] = await db.insert(tables.users).values({
      organizationId: other.id, name: 'Other', email: 'other@example.com', passwordHash: 'hash', status: 'active'
    }).returning()
    expect(principal.currency).toBe('EUR')
    await expect(profiles.updateOwnCurrency(principal, { currency: 'GBP' })).rejects.toMatchObject({ statusCode: 400 })
    await expect(profiles.updateOwnCurrency(principal, { currency: 'USD', userId: foreign!.id })).rejects.toMatchObject({ statusCode: 400 })
    await expect(profiles.updateOwnCurrency({ ...principal, organizationId: other.id }, { currency: 'USD' })).rejects.toMatchObject({ statusCode: 404 })
    await expect(profiles.updateOwnCurrency(principal, { currency: 'THB' })).resolves.toEqual({ currency: 'THB' })

    const [newSession] = await db.insert(tables.platformSessions).values({
      userId: user.id, organizationId: user.organizationId, expiresAt: auth.sessionExpiry()
    }).returning()
    sessionUser = { id: user.id, platformSessionId: newSession!.id, sessionVersion: auth.SESSION_VERSION }
    expect(await auth.requirePrincipal(event(), false)).toMatchObject({ currency: 'THB' })
    expect(await db.query.users.findFirst({ where: eq(tables.users.id, foreign!.id) })).toMatchObject({ currency: 'EUR' })
  })

  it('edits the superuser profile independently of client context', async () => {
    const { user, principal, other } = await fixture(true)
    await profiles.updateOwnAppearance({ ...principal, organizationId: other.id }, { ...defaultAppearance, scale: 110 })
    expect((await profiles.getOwnAppearance(principal)).scale).toBe(110)
    await profiles.updateOwnProfile({ ...principal, organizationId: other.id }, { name: 'Support Admin' })
    expect((await db.query.users.findFirst({ where: eq(tables.users.id, user.id) }))!.name).toBe('Support Admin')
  })

  it('changes only the account password, preserves its current session and keys, and revokes other sessions and old reset/enrollment attempts', async () => {
    const { user, other, session, principal } = await enrolledPasskey()
    const [otherSession] = await db.insert(tables.platformSessions).values({ userId: user.id, organizationId: user.organizationId, expiresAt: auth.sessionExpiry() }).returning()
    const [foreign] = await db.insert(tables.users).values({ organizationId: other.id, name: 'Other', email: 'other@example.com', passwordHash: 'hashed:foreign-password', status: 'active' }).returning()
    const [foreignSession] = await db.insert(tables.platformSessions).values({ userId: foreign!.id, organizationId: other.id, expiresAt: auth.sessionExpiry() }).returning()
    await db.insert(tables.authTokens).values({ userId: user.id, type: 'password_reset', tokenHash: 'old-reset', expiresAt: auth.sessionExpiry() })
    const enrollment = await passkeyService.passkeyRegistrationOptions(passkeyEvent(), 'password123')

    await expect(passwords.changeOwnPassword(principal, 'wrong-password', 'new-password')).rejects.toMatchObject({ statusCode: 400, data: { code: 'INCORRECT_PASSWORD' } })
    expect((await db.query.users.findFirst({ where: eq(tables.users.id, user.id) }))!.passwordHash).toBe('hashed:password123')
    expect(await db.query.platformSessions.findFirst({ where: eq(tables.platformSessions.id, otherSession!.id) })).toBeDefined()
    expect(await db.query.authTokens.findFirst({ where: eq(tables.authTokens.userId, user.id) })).toBeDefined()

    await passwords.changeOwnPassword(principal, 'password123', 'new-password')
    expect((await db.query.users.findFirst({ where: eq(tables.users.id, user.id) }))!.passwordHash).toBe('hashed:new-password')
    expect((await db.query.users.findFirst({ where: eq(tables.users.id, foreign!.id) }))!.passwordHash).toBe('hashed:foreign-password')
    expect(await db.query.platformSessions.findFirst({ where: eq(tables.platformSessions.id, session.id) })).toBeDefined()
    expect(await db.query.platformSessions.findFirst({ where: eq(tables.platformSessions.id, otherSession!.id) })).toBeUndefined()
    expect(await db.query.platformSessions.findFirst({ where: eq(tables.platformSessions.id, foreignSession!.id) })).toBeDefined()
    expect(await db.query.authTokens.findFirst({ where: eq(tables.authTokens.userId, user.id) })).toBeUndefined()
    expect(await db.query.passkeyChallenges.findFirst({ where: eq(tables.passkeyChallenges.id, enrollment.attemptId) })).toBeUndefined()
    expect(await passkeyService.listPasskeys(passkeyEvent())).toMatchObject([{ name: 'Phone' }])
    await expect(passwords.changeOwnPassword(principal, 'password123', 'another-password')).rejects.toMatchObject({ statusCode: 400 })
  })

  it.each(['administrator', 'manager', 'cleaner', 'specialist'] as const)('allows an active %s to change their own password and rejects a foreign organization', async role => {
    const { user, principal, other } = await fixture()
    await db.update(tables.users).set({ roles: [role] }).where(eq(tables.users.id, user.id))
    await expect(passwords.changeOwnPassword({ ...principal, roles: [role], organizationId: other.id }, 'password123', 'new-password')).rejects.toMatchObject({ statusCode: 400 })
    await passwords.changeOwnPassword({ ...principal, roles: [role] }, 'password123', 'new-password')
    expect((await db.query.users.findFirst({ where: eq(tables.users.id, user.id) }))!.passwordHash).toBe('hashed:new-password')
  })

  it('keeps password ownership with a superuser while supporting a different client', async () => {
    const { user, principal, other } = await fixture(true)
    await passwords.changeOwnPassword({ ...principal, organizationId: other.id }, 'password123', 'new-password')
    expect((await db.query.users.findFirst({ where: eq(tables.users.id, user.id) }))!.passwordHash).toBe('hashed:new-password')
  })

  it('requires an active session and password to enroll a key and scopes key management to its owner', async () => {
    await expect(passkeyService.passkeyRegistrationOptions(passkeyEvent(), 'password123')).rejects.toMatchObject({ statusCode: 401 })
    const { user, other } = await enrolledPasskey()
    await expect(passkeyService.passkeyRegistrationOptions(passkeyEvent(), 'wrong')).rejects.toMatchObject({ statusCode: 401 })
    expect(await passkeyService.listPasskeys(passkeyEvent())).toMatchObject([{ name: 'Phone' }])
    const [foreign] = await db.insert(tables.users).values({ organizationId: other.id, name: 'Other', email: 'other@example.com', passwordHash: 'hash', status: 'active' }).returning()
    await db.insert(tables.passkeys).values({ id: 'foreign', userId: foreign!.id, publicKey: 'key', name: 'Other phone' })
    await expect(passkeyService.deletePasskey(passkeyEvent(), 'foreign')).rejects.toMatchObject({ statusCode: 404 })
    const [own] = await passkeyService.listPasskeys(passkeyEvent())
    await passkeyService.deletePasskey(passkeyEvent(), own!.id)
    expect(await passkeyService.listPasskeys(passkeyEvent())).toEqual([])
    expect((await db.query.passkeys.findFirst())!.userId).not.toBe(user.id)
  })
  it('authenticates a real signed assertion, replaces the session and consumes the challenge once', async () => {
    const { user, session, device } = await enrolledPasskey()
    const request = passkeyEvent()
    const attempt = await passkeyService.passkeyAuthenticationOptions(request)
    const cookie = challengeCookie(request)
    const response = device.assertion(attempt.options.challenge, user.id)
    vi.stubGlobal('setUserSession', async (_event: unknown, data: { user: Record<string, unknown> }) => { sessionUser = data.user })
    const result = await passkeyService.authenticatePasskey(passkeyEvent(cookie), attempt.attemptId, response)
    expect(result.user.id).toBe(user.id)
    expect(result.user.platformSessionId).not.toBe(session.id)
    expect(await db.query.platformSessions.findFirst({ where: eq(tables.platformSessions.id, session.id) })).toBeUndefined()
    expect((await db.query.passkeys.findFirst())!.counter).toBe(1)
    await expect(passkeyService.authenticatePasskey(passkeyEvent(cookie), attempt.attemptId, response)).rejects.toMatchObject({ statusCode: 400 })
    // The deleted key cannot be used again, even with a fresh valid assertion.
    await passkeyService.deletePasskey(passkeyEvent(), device.id)
    const next = passkeyEvent(); const options = await passkeyService.passkeyAuthenticationOptions(next)
    await expect(passkeyService.authenticatePasskey(passkeyEvent(challengeCookie(next)), options.attemptId, device.assertion(options.options.challenge, user.id, { counter: 2 }))).rejects.toMatchObject({ statusCode: 400 })
  })
  it('rejects foreign origins, RP IDs, missing verification, wrong challenges and invalid signatures', async () => {
    const { user, device } = await enrolledPasskey()
    await expect(passkeyService.passkeyAuthenticationOptions(passkeyEvent(undefined, 'https://evil.example'))).rejects.toMatchObject({ statusCode: 403 })
    for (const alteration of [{ origin: 'https://evil.example' }, { rpID: 'evil.example' }, { flags: 1 }, { challenge: 'wrong-challenge' }, { signature: true }, { userHandle: true }]) {
      const request = passkeyEvent(); const attempt = await passkeyService.passkeyAuthenticationOptions(request)
      const response = device.assertion('challenge' in alteration ? alteration.challenge! : attempt.options.challenge, user.id, alteration)
      if ('signature' in alteration) response.response.signature = Buffer.alloc(64).toString('base64url')
      if ('userHandle' in alteration) response.response.userHandle = Buffer.from('foreign-user').toString('base64url')
      await expect(passkeyService.authenticatePasskey(passkeyEvent(challengeCookie(request)), attempt.attemptId, response)).rejects.toMatchObject({ statusCode: 400 })
    }
    expect((await db.query.passkeys.findFirst())!.counter).toBe(0)
  })
  it('binds challenges to the initiating browser and account, expires them and rejects a blocked client', async () => {
    const { user, client, device } = await enrolledPasskey()
    const request = passkeyEvent(); const attempt = await passkeyService.passkeyAuthenticationOptions(request)
    const response = device.assertion(attempt.options.challenge, user.id)
    await expect(passkeyService.authenticatePasskey(passkeyEvent(), attempt.attemptId, response)).rejects.toMatchObject({ statusCode: 400 })
    await expect(passkeyService.consumePasskeyChallenge(passkeyEvent(challengeCookie(request)), 'register', attempt.attemptId, user.id)).rejects.toMatchObject({ statusCode: 400 })
    const enrollment = passkeyEvent()
    const registration = await passkeyService.passkeyRegistrationOptions(enrollment, 'password123')
    await expect(passkeyService.consumePasskeyChallenge(passkeyEvent(challengeCookie(enrollment)), 'register', registration.attemptId, client.id)).rejects.toMatchObject({ statusCode: 400 })
    await db.update(tables.passkeyChallenges).set({ expiresAt: new Date(0) }).where(eq(tables.passkeyChallenges.id, attempt.attemptId))
    await expect(passkeyService.authenticatePasskey(passkeyEvent(challengeCookie(request)), attempt.attemptId, response)).rejects.toMatchObject({ statusCode: 400 })
    const next = passkeyEvent(); const options = await passkeyService.passkeyAuthenticationOptions(next)
    await db.update(tables.organizations).set({ status: 'blocked' }).where(eq(tables.organizations.id, client.id))
    await expect(passkeyService.authenticatePasskey(passkeyEvent(challengeCookie(next)), options.attemptId, device.assertion(options.options.challenge, user.id))).rejects.toMatchObject({ statusCode: 401 })
    await db.update(tables.organizations).set({ status: 'active' }).where(eq(tables.organizations.id, client.id))
    for (const status of ['blocked', 'archived', 'invited'] as const) {
      const request = passkeyEvent(); const attempt = await passkeyService.passkeyAuthenticationOptions(request)
      await db.update(tables.users).set({ status }).where(eq(tables.users.id, user.id))
      await expect(passkeyService.authenticatePasskey(passkeyEvent(challengeCookie(request)), attempt.attemptId, device.assertion(attempt.options.challenge, user.id, { counter: 2 + ['blocked', 'archived', 'invited'].indexOf(status) }))).rejects.toMatchObject({ statusCode: 401 })
    }
  })
  const registrationInput = { companyName: 'New Company', name: 'New Admin', email: 'new@example.com', password: 'password123' }
  async function openRegistration() { await db.update(tables.systemSettings).set({ registrationMode: 'self_service' }) }
  function lastToken() { return vi.mocked(sendRegistrationLink).mock.calls.at(-1)![0].token }

  it('closes existing self-service registration after migration, including pending confirmation and resend', async () => {
    expect(await registration.registrationMode()).toBe('superuser_only')
    await openRegistration()
    await registration.registerCompany(registrationInput)
    const token = lastToken()
    await db.execute(querySql.raw(readFileSync('server/infrastructure/database/migrations/0047_invitation_only_registration.sql', 'utf8')))
    expect(await registration.registrationMode()).toBe('superuser_only')
    await expect(registration.registerCompany(registrationInput)).rejects.toMatchObject({ statusCode: 403 })
    await expect(registration.resendRegistration('new@example.com')).rejects.toMatchObject({ statusCode: 403 })
    await expect(registration.confirmRegistration(token)).rejects.toMatchObject({ statusCode: 403 })
    expect(await db.query.organizations.findMany()).toHaveLength(0)
  })
  it('creates the client only on email confirmation and consumes the token once', async () => {
    await openRegistration(); await registration.registerCompany(registrationInput)
    expect(await db.query.organizations.findMany()).toHaveLength(0)
    const pending = await db.query.pendingRegistrations.findFirst()
    expect(pending!.passwordHash).not.toBe(registrationInput.password)
    const token = lastToken(); expect(pending!.tokenHash).not.toBe(token)
    await registration.confirmRegistration(token)
    const users = await db.query.users.findMany()
    expect(users).toHaveLength(1); expect(users[0]!.roles).toEqual(['administrator']); expect(users[0]!.isSuperuser).toBe(false)
    await expect(registration.confirmRegistration(token)).rejects.toMatchObject({ statusCode: 400 })
    expect(await db.query.organizations.findMany()).toHaveLength(1)
  })
  it('rejects expired tokens and confirmations after registration is closed', async () => {
    await openRegistration(); await registration.registerCompany(registrationInput)
    const token = lastToken()
    await db.update(tables.pendingRegistrations).set({ expiresAt: new Date(0) })
    await expect(registration.confirmRegistration(token)).rejects.toMatchObject({ statusCode: 400 })
    await db.update(tables.systemSettings).set({ registrationMode: 'superuser_only' })
    await expect(registration.confirmRegistration(token)).rejects.toMatchObject({ statusCode: 403 })
  })
  it('serializes concurrent registrations and confirmations for one email', async () => {
    await openRegistration()
    const results = await Promise.allSettled([registration.registerCompany(registrationInput), registration.registerCompany(registrationInput)])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    const token = lastToken()
    const confirmations = await Promise.allSettled([registration.confirmRegistration(token), registration.confirmRegistration(token)])
    expect(confirmations.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(await db.query.organizations.findMany()).toHaveLength(1)
  })
  it('retains failed mail requests and lets the user resend with a new token', async () => {
    await openRegistration(); vi.mocked(sendRegistrationLink).mockRejectedValueOnce(new Error('mail offline'))
    await expect(registration.registerCompany(registrationInput)).rejects.toThrow('mail offline')
    const oldToken = lastToken()
    await db.update(tables.pendingRegistrations).set({ sentAt: new Date(Date.now() - 61_000) })
    await registration.resendRegistration(registrationInput.email)
    await expect(registration.confirmRegistration(oldToken)).rejects.toMatchObject({ statusCode: 400 })
    await registration.confirmRegistration(lastToken())
    expect(await db.query.users.findMany()).toHaveLength(1)
  })
  it('creates clients through the superuser while public registration is closed', async () => {
    const { principal } = await fixture(true)
    vi.mocked(sendAccountLink).mockRejectedValueOnce(new Error('mail offline'))
    const client = await platform.createClient(principal, { name: 'Client', timezone: 'Europe/Sofia', administratorName: 'Admin', email: 'other@example.com' })
    expect(client.invitationSent).toBe(false)
    const invited = await db.query.users.findFirst({ where: eq(tables.users.organizationId, client.id) })
    expect(invited!.status).toBe('invited')
    expect(await db.query.authTokens.findMany()).toHaveLength(1)
    expect(await db.query.platformAuditLogs.findMany()).toHaveLength(1)
  })
  it('rolls back the client when the administrator email is already taken', async () => {
    const { principal } = await fixture(true)
    await expect(platform.createClient(principal, { name: 'Client', timezone: 'Europe/Sofia', administratorName: 'Admin', email: 'admin@example.com' })).rejects.toMatchObject({ statusCode: 409 })
    expect(await db.query.organizations.findMany()).toHaveLength(2)
  })
  it('prevents ordinary accounts from choosing another client or using platform APIs', async () => {
    const { session, other } = await fixture()
    await expect(auth.requireSuperuser(event())).rejects.toMatchObject({ statusCode: 403 })
    const principal = await auth.requirePrincipal(event(), false)
    await expect(platform.selectClient(principal, other.id)).rejects.toMatchObject({ statusCode: 403 })
    await expect(platform.listClients(principal)).rejects.toMatchObject({ statusCode: 403 })
    await db.update(tables.platformSessions).set({ organizationId: other.id }).where(eq(tables.platformSessions.id, session.id))
    await expect(auth.requirePrincipal(event(), false)).rejects.toMatchObject({ statusCode: 403 })
  })
  it('rejects old cookies and expired or revoked server sessions', async () => {
    const { session } = await fixture()
    sessionUser!.sessionVersion = 1
    await expect(auth.requirePrincipal(event(), false)).rejects.toMatchObject({ statusCode: 401 })
    sessionUser!.sessionVersion = auth.SESSION_VERSION
    await db.update(tables.platformSessions).set({ expiresAt: new Date(0) }).where(eq(tables.platformSessions.id, session.id))
    await expect(auth.requirePrincipal(event(), false)).rejects.toMatchObject({ statusCode: 401 })
  })
  it('rejects stale superuser requests and supports blocked clients with the real author ID', async () => {
    const { principal, other, user } = await fixture(true)
    await expect(actors.requireActor(event())).rejects.toMatchObject({ statusCode: 409 })
    await platform.selectClient(principal, other.id)
    const current = await auth.requirePrincipal(event(), false)
    await db.update(tables.organizations).set({ status: 'blocked' }).where(eq(tables.organizations.id, other.id))
    await expect(actors.requireActor(event(`${other.id}:old-revision`))).rejects.toMatchObject({ statusCode: 409 })
    const actor = await actors.requireActor(event(`${other.id}:${current.contextRevision}`))
    expect(actor.id).toBe(user.id); expect(actor.organizationId).toBe(other.id); expect(actor.roles).toEqual(['administrator'])
    await platform.selectClient(actor, null)
    await expect(actors.requireActor(event(`${other.id}:${current.contextRevision}`))).rejects.toMatchObject({ statusCode: 409 })
  })
  it('revokes client access and password links on block, preserves data and restores access on unblock', async () => {
    const { client, principal } = await fixture()
    await db.update(tables.organizations).set({ status: 'blocked' }).where(eq(tables.organizations.id, client.id))
    await expect(auth.requirePrincipal(event(), false)).rejects.toMatchObject({ statusCode: 401 })
    await accounts.requestPasswordReset('admin@example.com')
    expect(sendAccountLink).not.toHaveBeenCalled()
    expect(await db.query.users.findMany()).toHaveLength(1)
    await db.update(tables.organizations).set({ status: 'active' }).where(eq(tables.organizations.id, client.id))
    expect((await auth.requirePrincipal(event(), false)).id).toBe(principal.id)
  })
  async function sendPasswordResetFor(id: string) {
    const handler = (await import('../server/api/users/[id]/send-password-reset.post')).default
    const request = event()
    request.node.req.method = 'POST'
    request.context.params = { id }
    return handler(request)
  }

  it('sends an audited, one-time password reset to the current account email', async () => {
    const { client, user } = await fixture()
    const [target] = await db.insert(tables.users).values({ organizationId: client.id, name: 'Cleaner', email: 'old@example.com', roles: ['cleaner'], passwordHash: 'hashed:old-password', status: 'active', locale: 'he' }).returning()
    await db.update(tables.users).set({ email: 'current@example.com' }).where(eq(tables.users.id, target!.id))

    const attempts = await Promise.allSettled([sendPasswordResetFor(target!.id), sendPasswordResetFor(target!.id)])
    expect(attempts).toEqual(expect.arrayContaining([
      { status: 'fulfilled', value: { ok: true } },
      { status: 'rejected', reason: expect.objectContaining({ statusCode: 429, data: { retryAfterSeconds: expect.any(Number) } }) }
    ]))
    expect(sendAccountLink).toHaveBeenCalledTimes(1)
    const [message] = vi.mocked(sendAccountLink).mock.calls[0]!
    expect(message).toMatchObject({ to: 'current@example.com', type: 'password_reset', locale: 'he' })
    expect(await db.query.auditLogs.findFirst({ where: eq(tables.auditLogs.entityId, target!.id) })).toMatchObject({ action: 'user.password_reset_sent', actorId: user.id, organizationId: client.id })
    expect((await db.query.users.findFirst({ where: eq(tables.users.id, target!.id) }))?.passwordHash).toBe('hashed:old-password')

    await accounts.setPassword(message.token, 'new-password')
    await expect(accounts.setPassword(message.token, 'second-password')).rejects.toMatchObject({ statusCode: 400 })
    expect((await db.query.users.findFirst({ where: eq(tables.users.id, target!.id) }))?.passwordHash).toBe('hashed:new-password')

    await db.update(tables.authTokens).set({ createdAt: new Date(Date.now() - 31_000) }).where(eq(tables.authTokens.userId, target!.id))
    await expect(sendPasswordResetFor(target!.id)).resolves.toEqual({ ok: true })
    expect(vi.mocked(sendAccountLink).mock.calls[1]?.[0].token).not.toBe(message.token)
  })

  it('rejects password reset requests for ineligible targets and from non-administrators', async () => {
    const { client, other, user } = await fixture()
    const [target, foreign, invited, archived, system] = await db.insert(tables.users).values([
      { organizationId: client.id, name: 'Active', email: 'active@example.com', roles: ['manager'], passwordHash: 'hash', status: 'active' },
      { organizationId: other.id, name: 'Foreign', email: 'foreign@example.com', roles: ['manager'], passwordHash: 'hash', status: 'active' },
      { organizationId: client.id, name: 'Invited', email: 'invited@example.com', roles: ['manager'], passwordHash: 'hash', status: 'invited' },
      { organizationId: client.id, name: 'Archived', email: 'archived@example.com', roles: ['manager'], passwordHash: 'hash', status: 'archived' },
      { organizationId: client.id, name: 'System', email: 'system@example.com', roles: ['administrator'], passwordHash: 'hash', status: 'active', isSuperuser: true }
    ]).returning()

    await expect(sendPasswordResetFor(foreign!.id)).rejects.toMatchObject({ statusCode: 404 })
    await expect(sendPasswordResetFor(invited!.id)).rejects.toMatchObject({ statusCode: 409 })
    await expect(sendPasswordResetFor(archived!.id)).rejects.toMatchObject({ statusCode: 409 })
    await expect(sendPasswordResetFor(system!.id)).rejects.toMatchObject({ statusCode: 403 })
    await expect(sendPasswordResetFor(user.id)).rejects.toMatchObject({ statusCode: 403 })
    await db.update(tables.users).set({ roles: ['manager'] }).where(eq(tables.users.id, user.id))
    await expect(sendPasswordResetFor(target!.id)).rejects.toMatchObject({ statusCode: 403 })
    expect(sendAccountLink).not.toHaveBeenCalled()
  })

  it('invalidates a failed reset link and allows an immediate retry', async () => {
    const { client } = await fixture()
    const [target] = await db.insert(tables.users).values({ organizationId: client.id, name: 'Cleaner', email: 'cleaner@example.com', roles: ['cleaner'], passwordHash: 'hash', status: 'active' }).returning()
    vi.mocked(sendAccountLink).mockRejectedValueOnce(new Error('mail offline'))
    await expect(sendPasswordResetFor(target!.id)).rejects.toMatchObject({ statusCode: 502 })
    const [failedMessage] = vi.mocked(sendAccountLink).mock.calls[0]!
    await expect(accounts.setPassword(failedMessage.token, 'new-password')).rejects.toMatchObject({ statusCode: 400 })
    expect(await db.query.auditLogs.findFirst({ where: eq(tables.auditLogs.entityId, target!.id) })).toBeUndefined()

    await expect(sendPasswordResetFor(target!.id)).resolves.toEqual({ ok: true })
    const [retryMessage] = vi.mocked(sendAccountLink).mock.calls[1]!
    await expect(accounts.setPassword(retryMessage.token, 'new-password')).resolves.toBeUndefined()
  })
  it('does not announce unpublished releases or accept their viewing acknowledgements', async () => {
    const { principal, user } = await fixture()
    const announcements = await import('../server/modules/auth/release-announcement.service')
    expect(await announcements.getReleaseAnnouncementState(principal)).toEqual({ version: null, seen: true })
    await expect(announcements.markReleaseAnnouncementSeen(principal, { version: '2026.10.26' })).rejects.toMatchObject({ statusCode: 409 })
    expect((await db.query.users.findFirst({ where: eq(tables.users.id, user.id) }))!.lastSeenReleaseVersion).toBeNull()
  })

  it('persists viewing per account across devices, isolates other accounts and never moves the marker backwards', async () => {
    const { principal, user, other } = await fixture()
    const announcements = await import('../server/modules/auth/release-announcement.service')
    const release = changelog.find(item => item.announcement?.enabled)!
    const original = release.status
    release.status = 'released'
    try {
      expect(await announcements.getReleaseAnnouncementState(principal)).toEqual({ version: release.version, seen: false })
      await expect(announcements.markReleaseAnnouncementSeen(principal, { version: release.version, userId: 'foreign' })).rejects.toThrow()
      await expect(announcements.markReleaseAnnouncementSeen({ ...principal, organizationId: other.id }, { version: release.version })).rejects.toMatchObject({ statusCode: 404 })
      await announcements.markReleaseAnnouncementSeen(principal, { version: release.version })
      const [device] = await db.insert(tables.platformSessions).values({ userId: user.id, organizationId: user.organizationId, expiresAt: auth.sessionExpiry() }).returning()
      sessionUser = { id: user.id, platformSessionId: device!.id, sessionVersion: auth.SESSION_VERSION }
      const secondDevice = await auth.requirePrincipal(event(), false)
      expect(await announcements.getReleaseAnnouncementState(secondDevice)).toEqual({ version: release.version, seen: true })
      expect((await db.query.users.findFirst({ where: eq(tables.users.id, user.id) }))!).toMatchObject({ name: user.name, email: user.email, roles: user.roles })
      const [foreign] = await db.insert(tables.users).values({ organizationId: other.id, name: 'Other', email: 'other-release@example.com', passwordHash: 'hash', status: 'active' }).returning()
      expect(await announcements.getReleaseAnnouncementState({ ...principal, id: foreign!.id, organizationId: other.id })).toEqual({ version: release.version, seen: false })
      await db.update(tables.users).set({ lastSeenReleaseVersion: '2027.01.01' }).where(eq(tables.users.id, user.id))
      await announcements.markReleaseAnnouncementSeen(principal, { version: release.version })
      expect((await db.query.users.findFirst({ where: eq(tables.users.id, user.id) }))!.lastSeenReleaseVersion).toBe('2027.01.01')
      await expect(announcements.markReleaseAnnouncementSeen(principal, { version: '2026.10.04' })).rejects.toMatchObject({ statusCode: 409 })
    } finally { release.status = original }
  })

  it('keeps a superuser viewing marker with the real account while supporting another client', async () => {
    const { principal, user, other } = await fixture(true)
    const announcements = await import('../server/modules/auth/release-announcement.service')
    const release = changelog.find(item => item.announcement?.enabled)!
    const original = release.status
    release.status = 'released'
    try {
      await announcements.markReleaseAnnouncementSeen({ ...principal, organizationId: other.id }, { version: release.version })
      expect((await db.query.users.findFirst({ where: eq(tables.users.id, user.id) }))!.lastSeenReleaseVersion).toBe(release.version)
    } finally { release.status = original }
  })

  it('defaults preferences, scopes updates and preserves preferences hidden by a role change', async () => {
    const { principal, other } = await fixture()
    const preferences = await import('../server/infrastructure/notification/preferences')
    const initial = await preferences.getNotificationPreferences(principal)
    expect(initial.find(row => row.event === 'booking_created')).toEqual({ event: 'booking_created', crm: true, push: true, email: false })
    await preferences.updateNotificationPreferences(principal, { changes: [{ event: 'manual', crm: false, push: false, email: true }] })
    expect((await preferences.getNotificationPreferences(principal)).find(row => row.event === 'manual')!.email).toBe(true)
    expect((await preferences.getNotificationPreferences({ ...principal, organizationId: other.id })).find(row => row.event === 'manual')!.email).toBe(false)
    const cleaner = { ...principal, roles: ['cleaner'] as typeof principal.roles }
    await expect(preferences.updateNotificationPreferences(cleaner, { changes: [{ event: 'booking_created', crm: false, push: false, email: false }] })).rejects.toMatchObject({ statusCode: 403 })
    await preferences.updateNotificationPreferences(principal, { changes: [{ event: 'booking_created', crm: false, push: false, email: true }] })
    await preferences.updateNotificationPreferences(cleaner, { changes: [{ event: 'manual', crm: true, push: false, email: false }] })
    expect((await preferences.getNotificationPreferences(principal)).find(row => row.event === 'booking_created')!.email).toBe(true)
  })

  it.each(Array.from({ length: 8 }, (_, mask) => ({ crm: !!(mask & 1), push: !!(mask & 2), email: !!(mask & 4) })))('delivers channels independently: %j', async channels => {
    const { principal, user, client } = await fixture()
    const preferences = await import('../server/infrastructure/notification/preferences')
    const publisher = await import('../server/infrastructure/notification/publish')
    const realtime = await import('../server/infrastructure/notification/realtime')
    const queue = await import('../server/infrastructure/notification/email-queue')
    await preferences.updateNotificationPreferences(principal, { changes: [{ event: 'manual', ...channels }] })
    await db.update(tables.users).set({ locale: 'en' }).where(eq(tables.users.id, user.id))
    await db.insert(tables.pushSubscriptions).values({ userId: user.id, endpoint: 'https://push.example/endpoint', p256dh: 'key', auth: 'auth' })
    vi.stubGlobal('useRuntimeConfig', () => ({ session: { password: 'platform-test-password-more-than-32-chars' }, public: { appUrl: 'https://aparts.example', brand: getCrmBrand('aparts') }, vapidPublicKey: 'public', vapidPrivateKey: 'private', vapidSubject: 'mailto:push@example.com' }))
    const received = vi.fn()
    realtime.registerNotificationPeer(user.id, { id: 'channel-test', send: received })
    try {
      expect(await publisher.notifyUsers({ organizationId: client.id, userIds: [user.id], type: 'manual', eventKey: 'manual', title: { ru: 'Сообщение', en: 'Message', he: 'הודעה' }, body: { ru: 'Текст', en: 'Body', he: 'תוכן' }, href: null })).toBe(1)
      expect(received).toHaveBeenCalledTimes(channels.crm ? 1 : 0)
      expect(webpush.sendNotification).toHaveBeenCalledTimes(channels.push ? 1 : 0)
      const list = (await import('../server/api/notifications/index.get')).default
      const count = (await import('../server/api/notifications/unread-count.get')).default
      const markAll = (await import('../server/api/notifications/read-all.post')).default
      expect(await list(event())).toHaveLength(channels.crm ? 1 : 0)
      expect(await count(event())).toEqual({ count: channels.crm ? 1 : 0 })
      const markOne = (await import('../server/api/notifications/[id]/read.post')).default
      const one = event(); one.context.params = { id: (await db.query.notifications.findFirst())!.id }
      await markOne(one)
      await markAll(event())
      expect((await db.query.notifications.findFirst())!.readAt !== null).toBe(channels.crm)
      await queue.processNotificationEmails()
      expect(sendNotificationEmail).toHaveBeenCalledTimes(channels.email ? 1 : 0)
      if (channels.email) {
        expect(sendNotificationEmail).toHaveBeenCalledWith(expect.objectContaining({ to: user.email, subject: 'Message', text: expect.stringContaining('Body') }))
        const text = vi.mocked(sendNotificationEmail).mock.calls[0]![0].text
        expect(text.includes('/notifications')).toBe(channels.crm)
      }
    } finally { realtime.unregisterNotificationPeer(user.id, { id: 'channel-test', send: received }) }
  })

  it('keeps one open messaging setup request and emails the platform superuser across organizations', async () => {
    const { principal, client, other, user } = await fixture()
    const [superuser] = await db.insert(tables.users).values({
      organizationId: other.id, name: 'Platform admin', email: 'platform@example.com',
      passwordHash: 'hashed:password123', status: 'active', roles: ['administrator'], isSuperuser: true,
    }).returning()
    await db.update(tables.organizations).set({ messagingEnabled: true }).where(eq(tables.organizations.id, client.id))
    const requests = await import('../server/modules/messaging/setup-requests')
    const results = await Promise.all([
      requests.requestMessagingSetup(principal, 'line'),
      requests.requestMessagingSetup(principal, 'line'),
    ])
    expect(results.map(result => result.alreadyRequested).sort()).toEqual([false, true])

    const inbox = await requests.listMessagingSetupRequests(superuser!.id)
    expect(inbox).toHaveLength(1)
    expect(inbox[0]).toMatchObject({ organizationId: client.id })
    expect(inbox[0]!.body).toContain(user.email)
    await requests.acknowledgeMessagingSetupRequest(user.id, inbox[0]!.id)
    expect(await requests.listMessagingSetupRequests(user.id)).toEqual([])
    expect(await requests.listMessagingSetupRequests(superuser!.id)).toEqual(inbox)

    const queue = await import('../server/infrastructure/notification/email-queue')
    await queue.processNotificationEmails()
    expect(sendNotificationEmail).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      to: superuser!.email,
      text: expect.stringContaining('https://aparts.example/system/clients'),
    }))

    await requests.acknowledgeMessagingSetupRequest(superuser!.id, inbox[0]!.id)
    expect(await requests.listMessagingSetupRequests(superuser!.id)).toEqual([])
  })

  it('shares setup notifications across both views and applies each superuser email preference at delivery', async () => {
    const { principal, client, other, user } = await fixture()
    const admins = await db.insert(tables.users).values(['first', 'second'].map(name => ({
      organizationId: other.id, name, email: `${name}@example.com`, passwordHash: 'hash',
      status: 'active' as const, isSuperuser: true
    }))).returning()
    const [first, second] = admins
    const system = await import('../server/infrastructure/notification/system')
    const requests = await import('../server/modules/messaging/setup-requests')
    const queue = await import('../server/infrastructure/notification/email-queue')
    const unread = (await import('../server/api/system/notifications/unread.get')).default
    await expect(unread(event())).rejects.toMatchObject({ statusCode: 403 })
    await db.update(tables.organizations).set({ messagingEnabled: true }).where(eq(tables.organizations.id, client.id))
    await requests.requestMessagingSetup(principal, 'telegram')
    expect(await requests.requestMessagingSetup(principal, 'telegram')).toEqual({ alreadyRequested: true })

    const [item] = (await system.listSystemNotifications(first!.id)).items
    expect(item).toMatchObject({ company: client.name, organizationId: client.id, readAt: null })
    expect((await requests.listMessagingSetupRequests(first!.id))[0]?.id).toBe(item!.id)
    await expect(system.readSystemNotification(second!.id, item!.id)).rejects.toMatchObject({ statusCode: 404 })
    await system.readSystemNotification(first!.id, item!.id)
    expect(await requests.listMessagingSetupRequests(first!.id)).toEqual([])
    const [secondItem] = await requests.listMessagingSetupRequests(second!.id)
    await requests.acknowledgeMessagingSetupRequest(second!.id, secondItem!.id)
    expect(await system.countUnreadSystemNotifications(second!.id)).toBe(0)
    expect((await system.listSystemNotifications(second!.id)).items[0]?.readAt).toBeInstanceOf(Date)
    expect((await system.listSystemNotifications(user.id)).items).toEqual([])

    await system.setSystemEmailPreference(first!.id, 'setup', false)
    await queue.processNotificationEmails()
    expect(sendNotificationEmail).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ to: second!.email }))
    expect(await system.getSystemEmailPreferences(first!.id)).toEqual({ setup: false, registration: false, invitationFailure: false })
  })

  it('notifies on confirmed registrations and invitation delivery failures only', async () => {
    const { principal, user } = await fixture(true)
    const system = await import('../server/infrastructure/notification/system')
    const queue = await import('../server/infrastructure/notification/email-queue')
    await system.setSystemEmailPreference(user.id, 'registration', true)
    await openRegistration()
    await registration.registerCompany(registrationInput)
    expect((await system.listSystemNotifications(user.id)).items).toEqual([])
    await registration.confirmRegistration(lastToken())
    const input = { name: 'Invited Company', timezone: 'Europe/Sofia', administratorName: 'Admin', email: 'invite@example.com' }
    const company = await platform.createClient(principal, input)
    await expect(platform.createClient(principal, input)).rejects.toMatchObject({ statusCode: 409 })
    expect((await system.listSystemNotifications(user.id)).items).toHaveLength(1)
    vi.mocked(sendAccountLink).mockRejectedValueOnce(new Error('SMTP unavailable'))
    const invited = await platform.inviteClientAdministrator(principal, company.id, { name: 'Backup', email: 'backup@example.com' })
    expect(invited.invitationSent).toBe(false)
    await expect(platform.resendClientInvitation(principal, company.id, invited.id)).rejects.toMatchObject({ statusCode: 429 })
    await db.update(tables.authTokens).set({ createdAt: new Date(0) }).where(eq(tables.authTokens.userId, invited.id))
    vi.mocked(sendAccountLink).mockRejectedValueOnce(new Error('SMTP unavailable'))
    await expect(platform.resendClientInvitation(principal, company.id, invited.id)).rejects.toThrow('SMTP unavailable')
    const { items } = await system.listSystemNotifications(user.id)
    expect(items).toHaveLength(3)
    expect(items.filter(item => item.organizationId === company.id)).toHaveLength(2)
    expect(items.find(item => item.company === registrationInput.companyName)).toMatchObject({ title: 'Новая компания' })
    expect(JSON.stringify(items)).not.toContain(vi.mocked(sendAccountLink).mock.calls.at(-1)![0].token)
    await queue.processNotificationEmails()
    expect(sendNotificationEmail).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ to: user.email, subject: 'Новая компания' }))
  })

  it('pages notification history without skipping rows with the same timestamp', async () => {
    const { user, client } = await fixture(true)
    const system = await import('../server/infrastructure/notification/system')
    await db.insert(tables.notifications).values(Array.from({ length: 31 }, (_, i) => ({
      organizationId: client.id, sourceOrganizationId: client.id, userId: user.id, type: 'manual' as const,
      crmVisible: false, eventKey: 'system.client_registered', title: String(i), body: '', createdAt: new Date(0)
    })))
    const first = await system.listSystemNotifications(user.id)
    expect(first.items).toHaveLength(30)
    expect(first.nextCursor).toBeTruthy()
    const last = await system.listSystemNotifications(user.id, first.nextCursor!)
    expect(last.items).toHaveLength(1)
    expect(last.nextCursor).toBeNull()
    expect(new Set([...first.items, ...last.items].map(item => item.id)).size).toBe(31)
  })

  it('retries failed email delivery, limits attempts, prevents parallel sends and rechecks opt-outs', async () => {
    const { principal, user, client } = await fixture()
    const preferences = await import('../server/infrastructure/notification/preferences')
    const publisher = await import('../server/infrastructure/notification/publish')
    const queue = await import('../server/infrastructure/notification/email-queue')
    const input = { organizationId: client.id, userIds: [user.id], type: 'manual' as const, eventKey: 'manual' as const, title: 'Title', body: 'Body', href: '/work' }
    await preferences.updateNotificationPreferences(principal, { changes: [{ event: 'manual', crm: false, push: false, email: true }] })
    await publisher.notifyUsers(input)
    vi.mocked(sendNotificationEmail).mockRejectedValueOnce(new Error('transport unavailable'))
    await queue.processNotificationEmails()
    let job = (await db.query.notificationEmailQueue.findFirst())!
    expect(job).toMatchObject({ status: 'pending', attempts: 1, leaseToken: null, lastError: 'delivery_failed' })
    expect(job.availableAt.getTime()).toBeGreaterThan(Date.now())
    await queue.processNotificationEmails()
    expect(sendNotificationEmail).toHaveBeenCalledTimes(1)
    await db.update(tables.notificationEmailQueue).set({ availableAt: new Date(0) })
    await Promise.all([queue.processNotificationEmails(), queue.processNotificationEmails()])
    expect(sendNotificationEmail).toHaveBeenCalledTimes(2)
    expect((await db.query.notificationEmailQueue.findFirst())!.status).toBe('sent')

    await publisher.notifyUsers(input)
    await preferences.updateNotificationPreferences(principal, { changes: [{ event: 'manual', crm: false, push: false, email: false }] })
    await queue.processNotificationEmails()
    expect(sendNotificationEmail).toHaveBeenCalledTimes(2)
    expect((await db.query.notificationEmailQueue.findMany()).some(row => row.status === 'skipped')).toBe(true)

    await preferences.updateNotificationPreferences(principal, { changes: [{ event: 'manual', crm: false, push: false, email: true }] })
    await publisher.notifyUsers(input)
    await db.update(tables.notificationEmailQueue).set({ attempts: 4 }).where(eq(tables.notificationEmailQueue.status, 'pending'))
    vi.mocked(sendNotificationEmail).mockRejectedValueOnce(new Error('unavailable'))
    await queue.processNotificationEmails()
    expect((await db.query.notificationEmailQueue.findMany()).some(row => row.status === 'failed' && row.attempts === 5)).toBe(true)
  })

  it('recovers expired email leases and keeps pre-preference notifications in the inbox', async () => {
    const { principal, user, client } = await fixture()
    const preferences = await import('../server/infrastructure/notification/preferences')
    const publisher = await import('../server/infrastructure/notification/publish')
    const queue = await import('../server/infrastructure/notification/email-queue')
    await db.insert(tables.notifications).values({ organizationId: client.id, userId: user.id, type: 'manual', title: 'Earlier message', body: 'History' })
    await preferences.updateNotificationPreferences(principal, { changes: [{ event: 'manual', crm: false, push: false, email: true }] })
    await publisher.notifyUsers({ organizationId: client.id, userIds: [user.id], type: 'manual', eventKey: 'manual', title: 'New message', body: 'Body', href: null })
    const list = (await import('../server/api/notifications/index.get')).default
    expect(await list(event())).toMatchObject([{ title: 'Earlier message' }])
    const job = (await db.query.notificationEmailQueue.findFirst())!
    await expect(db.insert(tables.notificationEmailQueue).values({ notificationId: job.notificationId })).rejects.toThrow()
    await db.update(tables.notificationEmailQueue).set({ leaseUntil: new Date(Date.now() + 60_000), leaseToken: '00000000-0000-4000-8000-000000000001' })
    expect(await queue.processNotificationEmails()).toBe(0)
    await db.update(tables.notificationEmailQueue).set({ leaseUntil: new Date(0) })
    expect(await queue.processNotificationEmails()).toBe(1)
    expect(sendNotificationEmail).toHaveBeenCalledTimes(1)
    expect((await db.query.notificationEmailQueue.findFirst())!.status).toBe('sent')
  })

  it.each(['user', 'organization'] as const)('suppresses queued email after blocking the %s', async target => {
    const { principal, user, client } = await fixture()
    const preferences = await import('../server/infrastructure/notification/preferences')
    const publisher = await import('../server/infrastructure/notification/publish')
    const queue = await import('../server/infrastructure/notification/email-queue')
    await preferences.updateNotificationPreferences(principal, { changes: [{ event: 'manual', crm: true, push: true, email: true }] })
    await publisher.notifyUsers({ organizationId: client.id, userIds: [user.id], type: 'manual', eventKey: 'manual', title: 'Title', body: 'Body', href: null })
    if (target === 'user') await db.update(tables.users).set({ status: 'archived' }).where(eq(tables.users.id, user.id))
    else await db.update(tables.organizations).set({ status: 'blocked' }).where(eq(tables.organizations.id, client.id))
    await queue.processNotificationEmails()
    expect(sendNotificationEmail).not.toHaveBeenCalled()
    expect((await db.query.notificationEmailQueue.findFirst())!.status).toBe('skipped')
  })

  it('scopes notification recipients and suppresses delivery for blocked clients', async () => {
    const { client, other, user } = await fixture()
    const [foreign] = await db.insert(tables.users).values({ organizationId: other.id, name: 'Other Admin', email: 'foreign@example.com', passwordHash: 'hash', status: 'active', roles: ['administrator'] }).returning()
    const notifications = await import('../server/infrastructure/notification/publish')
    const input = { organizationId: client.id, userIds: [user.id, foreign!.id], type: 'manual' as const, eventKey: 'manual' as const, title: 'Title', body: 'Body', href: null }
    expect(await notifications.notifyUsers(input)).toBe(1)
    expect((await db.query.notifications.findMany()).map(row => row.userId)).toEqual([user.id])
    await db.update(tables.organizations).set({ status: 'blocked' }).where(eq(tables.organizations.id, client.id))
    expect(await notifications.notifyUsers(input)).toBe(0)
    expect(await db.query.notifications.findMany()).toHaveLength(1)
  })
  it('stops migration on normalized legacy email conflicts without merging or changing accounts', async () => {
    const { other } = await fixture()
    const preflight = readFileSync('server/infrastructure/database/migrations/0043_platform_clients.sql', 'utf8').split('--> statement-breakpoint')[0]!
    const error = await db.transaction(async tx => {
      await tx.execute(querySql`DROP INDEX users_email_unique`)
      await tx.insert(tables.users).values({ organizationId: other.id, name: 'Duplicate', email: ' ADMIN@EXAMPLE.COM ', passwordHash: 'hash' })
      await tx.execute(querySql.raw(preflight))
    }).catch(cause => cause)
    expect(error.cause.message).toContain('Resolve duplicate user emails before migration: admin@example.com')
    expect(await db.query.users.findMany()).toHaveLength(1)
    await expect(db.insert(tables.users).values({ organizationId: other.id, name: 'Duplicate', email: 'ADMIN@EXAMPLE.COM', passwordHash: 'hash' })).rejects.toThrow()
  })
  it('enforces the database-wide normalized email constraint and the rate limit', async () => {
    const { client } = await fixture()
    await expect(db.insert(tables.users).values({ organizationId: client.id, name: 'Duplicate', email: ' ADMIN@EXAMPLE.COM ', passwordHash: 'hashed' })).rejects.toThrow()
    for (let i = 0; i < 10; i++) await registration.limitRegistration('test-ip')
    await expect(registration.limitRegistration('test-ip')).rejects.toMatchObject({ statusCode: 429 })
  })
  async function apartmentFixture(organizationId: string) {
    const [hotel] = await db.insert(tables.hotels).values({ organizationId, name: 'Same Hotel', address: 'Address', latitude: '42', longitude: '23' }).returning()
    const [type] = await db.insert(tables.apartmentTypes).values({ organizationId, name: 'Same Type', ownerTotalEur: 0, cleanerPoolEur: 0, laundryEur: 0, serviceEur: 0 }).returning()
    const [apartment] = await db.insert(tables.apartments).values({ organizationId, hotelId: hotel!.id, apartmentTypeId: type!.id, name: 'A1', capacity: 2, rooms: 1, checkInTime: '14:00', checkOutTime: '11:00' }).returning()
    return { hotel: hotel!, apartment: apartment! }
  }
  it('enables Vika for existing clients during migration and defaults new clients to off', async () => {
    const migration = readFileSync('server/infrastructure/database/migrations/0079_client_vika.sql', 'utf8')
    await db.transaction(async tx => {
      await tx.execute(querySql`CREATE TEMP TABLE organizations (name text NOT NULL) ON COMMIT DROP`)
      await tx.execute(querySql`INSERT INTO pg_temp.organizations (name) VALUES ('existing')`)
      for (const statement of migration.split('--> statement-breakpoint')) {
        await tx.execute(querySql.raw(statement))
      }
      await tx.execute(querySql`INSERT INTO pg_temp.organizations (name) VALUES ('new')`)
      const rows = await tx.execute(querySql`SELECT name, vika_enabled FROM pg_temp.organizations ORDER BY name`)
      expect([...rows]).toEqual([{ name: 'existing', vika_enabled: true }, { name: 'new', vika_enabled: false }])
    })
  })
  it('lets only a superuser enable Vika per client and preserves the designation when disabled', async () => {
    const { client, other, user, principal } = await fixture()
    const system = await fixture(true, 'vika-superuser@example.com')
    const { apartment } = await apartmentFixture(client.id)
    const [anotherApartment] = await db.insert(tables.apartments).values({
      organizationId: client.id, hotelId: apartment.hotelId, apartmentTypeId: apartment.apartmentTypeId,
      name: 'A2', capacity: 2, rooms: 1, checkInTime: '14:00', checkOutTime: '11:00'
    }).returning()
    await db.insert(tables.apartmentManagers).values({ organizationId: client.id, apartmentId: apartment.id, userId: user.id })
    await db.insert(tables.stays).values([apartment.id, anotherApartment!.id].map(apartmentId => ({
      organizationId: client.id, apartmentId, checkInOn: '2026-12-15', checkOutOn: '2026-12-18'
    })))
    const { listStays } = await import('../server/modules/stay/stay.service')
    const { getUserSettings } = await import('../server/modules/auth/user-settings.service')
    const update = clientUpdateSchema.parse({ vikaEnabled: true })
    const disabled = { statusCode: 409, data: { code: 'VIKA_DISABLED' } }
    expect(principal.vikaEnabled).toBe(false)
    await expect(platform.updateClient(principal, client.id, update)).rejects.toMatchObject({ statusCode: 403 })
    await expect(accounts.setVikaUser(principal, user.id, true)).rejects.toMatchObject(disabled)

    await platform.updateClient(system.principal, client.id, update)
    sessionUser = { id: principal.id, platformSessionId: principal.platformSessionId, sessionVersion: auth.SESSION_VERSION }
    const enabledActor = await auth.requirePrincipal(event(), false)
    expect(enabledActor.vikaEnabled).toBe(true)
    const clients = await platform.listClients(system.principal)
    expect(clients.find(row => row.id === other.id)?.vikaEnabled).toBe(false)
    await expect(accounts.setVikaUser(enabledActor, user.id, true)).resolves.toMatchObject({ isVika: true })
    expect((await listStays(enabledActor, { onlyVika: true })).map(stay => stay.apartmentId)).toEqual([apartment.id])

    await platform.updateClient(system.principal, client.id, { vikaEnabled: false })
    const disabledActor = await auth.requirePrincipal(event(), false)
    expect(disabledActor.vikaEnabled).toBe(false)
    await expect(accounts.setVikaUser(enabledActor, user.id, false)).rejects.toMatchObject(disabled)
    expect(await getUserSettings(disabledActor, user.id)).toMatchObject({ isVika: false })
    expect(await listStays(disabledActor, { onlyVika: true })).toHaveLength(2)

    await platform.updateClient(system.principal, client.id, update)
    expect(await getUserSettings(await auth.requirePrincipal(event(), false), user.id)).toMatchObject({ isVika: true })
    const audit = await db.query.platformAuditLogs.findMany({ where: eq(tables.platformAuditLogs.organizationId, client.id) })
    expect(audit).toEqual(expect.arrayContaining([
      expect.objectContaining({ actorId: system.user.id, action: 'client.vika_enabled' }),
      expect.objectContaining({ actorId: system.user.id, action: 'client.vika_disabled' })
    ]))
  })
  it('lets only a superuser change a client’s automatic linen collection, with audit and tenant isolation', async () => {
    const { client, other, principal } = await fixture()
    const disable = clientUpdateSchema.parse({ automaticLinenCollectionEnabled: false })
    expect(principal.automaticLinenCollectionEnabled).toBe(true)
    await expect(platform.updateClient(principal, client.id, disable)).rejects.toMatchObject({ statusCode: 403 })

    const system = await fixture(true, 'linen-superuser@example.com')
    await platform.updateClient(system.principal, client.id, disable)
    const clients = await platform.listClients(system.principal)
    expect(clients.find(row => row.id === client.id)?.automaticLinenCollectionEnabled).toBe(false)
    expect(clients.find(row => row.id === other.id)?.automaticLinenCollectionEnabled).toBe(true)
    // Restore the organization administrator's session to read the new availability.
    sessionUser = { id: principal.id, platformSessionId: principal.platformSessionId, sessionVersion: auth.SESSION_VERSION }
    expect((await auth.requirePrincipal(event(), false)).automaticLinenCollectionEnabled).toBe(false)

    await platform.updateClient(system.principal, client.id, { automaticLinenCollectionEnabled: true })
    expect((await auth.requirePrincipal(event(), false)).automaticLinenCollectionEnabled).toBe(true)
    const audit = await db.query.platformAuditLogs.findMany({ where: eq(tables.platformAuditLogs.organizationId, client.id) })
    expect(audit).toEqual(expect.arrayContaining([
      expect.objectContaining({ actorId: system.user.id, action: 'client.automatic_linen_collection_disabled' }),
      expect.objectContaining({ actorId: system.user.id, action: 'client.automatic_linen_collection_enabled' })
    ]))
  })
  it('preserves apartment preferences and manual linen marks when client automation is paused', async () => {
    const { client, other, principal } = await fixture()
    const { apartment } = await apartmentFixture(client.id)
    const foreign = await apartmentFixture(other.id)
    const { createApartment, updateApartment } = await import('../server/modules/apartment/apartment.service')
    const { startCleaning, updateCleaningLinen } = await import('../server/modules/cleaning/cleaning.service')
    const input = {
      hotelId: apartment.hotelId, apartmentTypeId: apartment.apartmentTypeId,
      name: 'A2', capacity: 2, rooms: 1, checkInTime: '14:00', checkOutTime: '11:00'
    }
    const newCleaning = async (organizationId = client.id, apartmentId = apartment.id) => {
      const [cleaning] = await db.insert(tables.cleanings).values({ organizationId, apartmentId, scheduledOn: '2026-10-26', status: 'assigned', tariffSnapshot: {} }).returning()
      return cleaning!.id
    }
    const system = await fixture(true, 'linen-superuser@example.com')
    await updateApartment(principal, apartment.id, { automaticLinenCollection: true })
    expect(await startCleaning(principal, await newCleaning())).toMatchObject({ status: 'in_progress', linenCollected: true })

    await platform.updateClient(system.principal, client.id, { automaticLinenCollectionEnabled: false })
    const rejected = { statusCode: 409, data: { code: 'AUTOMATIC_LINEN_COLLECTION_DISABLED' } }
    await expect(createApartment(principal, { ...input, automaticLinenCollection: true })).rejects.toMatchObject(rejected)
    await expect(updateApartment(principal, apartment.id, { automaticLinenCollection: false })).rejects.toMatchObject(rejected)
    const created = await createApartment(principal, input)
    expect(created.automaticLinenCollection).toBe(false)
    expect(await updateApartment(principal, apartment.id, { name: 'Renamed' })).toMatchObject({ name: 'Renamed', automaticLinenCollection: true })

    const paused = await newCleaning()
    expect(await startCleaning(principal, paused)).toMatchObject({ status: 'in_progress', linenCollected: false })
    const manual = await newCleaning()
    await updateCleaningLinen(principal, manual, { collected: true })
    expect((await startCleaning(principal, manual)).linenCollected).toBe(true)

    const [otherUser] = await db.insert(tables.users).values({ organizationId: other.id, name: 'Foreign Admin', email: 'foreign-linen@example.com', passwordHash: 'hash', status: 'active', roles: ['administrator'] }).returning()
    const otherAdmin = { ...principal, id: otherUser!.id, organizationId: other.id }
    await updateApartment(otherAdmin, foreign.apartment.id, { automaticLinenCollection: true })
    expect((await startCleaning(otherAdmin, await newCleaning(other.id, foreign.apartment.id))).linenCollected).toBe(true)

    await platform.updateClient(system.principal, client.id, { automaticLinenCollectionEnabled: true })
    expect((await startCleaning(principal, paused)).linenCollected).toBe(false)
    expect((await startCleaning(principal, await newCleaning())).linenCollected).toBe(true)
    expect((await startCleaning(principal, await newCleaning(client.id, created.id))).linenCollected).toBe(false)
  })
  it('isolates operational dashboard data between organizations', async () => {
    const { client, other, principal, user } = await fixture()
    const own = await apartmentFixture(client.id)
    const foreign = await apartmentFixture(other.id)
    const { dashboardOperations } = await import('../server/modules/dashboard/operations.service')
    const now = new Date('2026-10-26T09:00:00Z')
    const [worker] = await db.insert(tables.users).values({ organizationId: client.id, name: 'Worker', email: 'worker@example.com', passwordHash: 'hash', status: 'active', roles: ['cleaner'] }).returning()
    for (const [organizationId, apartmentId] of [[client.id, own.apartment.id], [other.id, foreign.apartment.id]]) {
      const [stay] = await db.insert(tables.stays).values({ organizationId, apartmentId, checkInOn: '2026-10-26', checkOutOn: '2026-10-29', source: 'ical', adultCount: null, childCount: null }).returning()
      const [cleaning] = await db.insert(tables.cleanings).values({ organizationId, apartmentId, scheduledOn: '2026-10-26', status: 'completed', tariffSnapshot: {}, completedAt: now }).returning()
      await db.insert(tables.cleaningGuestPreparations).values({ organizationId, cleaningId: cleaning!.id, source: 'booking', stayId: stay!.id, checkInOn: '2026-10-26', guestCount: 2, capturedAt: now })
      // Prepare the foreign organization first-class data without relying on labels to distinguish it.
      await db.insert(tables.cleaningProblems).values({ organizationId, apartmentId, cleaningId: cleaning!.id, description: organizationId === client.id ? 'Own problem' : 'Foreign problem' })
    }
    const [foreignAdmin] = await db.insert(tables.users).values({ organizationId: other.id, name: 'Foreign Admin', email: 'foreign-dashboard@example.com', passwordHash: 'hash', status: 'active', roles: ['administrator'] }).returning()
    const [foreignTask] = await db.insert(tables.tasks).values({ organizationId: other.id, apartmentId: foreign.apartment.id, createdById: foreignAdmin!.id, assigneeId: foreignAdmin!.id, title: 'Foreign review', status: 'resolved', dueOn: '2026-10-26' }).returning()
    const [assigned] = await db.insert(tables.cleanings).values({ organizationId: client.id, apartmentId: own.apartment.id, scheduledOn: '2026-10-26', status: 'assigned', tariffSnapshot: {} }).returning()
    await db.insert(tables.cleaningAssignments).values({ cleaningId: assigned!.id, cleanerId: worker!.id })
    await db.insert(tables.tasks).values({ organizationId: client.id, apartmentId: own.apartment.id, createdById: user.id, assigneeId: worker!.id, title: 'Own task', dueOn: '2026-10-26' })
    const [withoutArrivals] = await db.insert(tables.apartments).values({ organizationId: client.id, hotelId: own.hotel.id, apartmentTypeId: own.apartment.apartmentTypeId, name: 'A2', capacity: 2, rooms: 1, checkInTime: '14:00', checkOutTime: '11:00' }).returning()
    await db.insert(tables.cleaningProblems).values([
      { organizationId: client.id, apartmentId: withoutArrivals!.id, description: 'No upcoming arrivals' },
      { organizationId: client.id, apartmentId: withoutArrivals!.id, description: 'Already resolved', resolvedAt: now }
    ])
    const result = await dashboardOperations(principal, now)
    expect(result.summary).toMatchObject({ total: 2, completed: 1, notStarted: 1, arrivals: 1 })
    expect(result.problems.openCount).toBe(2)
    expect(result.attention.some(item => item.id === `task:${foreignTask!.id}`)).toBe(false)
    expect(result.arrivals).toHaveLength(1)
    expect(result.arrivals[0]?.problems.map(p => p.description)).toEqual(['Own problem'])
    expect(result.team).toEqual([{ id: worker!.id, name: 'Worker', completed: 0, remaining: 1, urgent: 0, unaccepted: 1, tasks: 1 }])
  })
  it('isolates lists, lookup, edits and deletion when two clients have identically named hotels', async () => {
    const { client, other, principal } = await fixture()
    const own = await apartmentFixture(client.id); const foreign = await apartmentFixture(other.id)
    const hotels = await import('../server/modules/hotel/hotel.service')
    expect((await hotels.listHotels(principal)).map(hotel => hotel.id)).toEqual([own.hotel.id])
    expect(await actors.canManageApartment(principal, foreign.apartment.id)).toBe(false)
    await expect(hotels.getHotel(principal, foreign.hotel.id)).rejects.toMatchObject({ statusCode: 404 })
    await expect(hotels.updateHotel(principal, foreign.hotel.id, { name: 'Changed', address: 'Address', latitude: 42, longitude: 23 })).rejects.toMatchObject({ statusCode: 404 })
    await expect(hotels.deleteHotel(principal, foreign.hotel.id)).rejects.toMatchObject({ statusCode: 404 })
    expect((await db.query.hotels.findFirst({ where: eq(tables.hotels.id, foreign.hotel.id) }))!.name).toBe('Same Hotel')
  })
  it('skips blocked background feeds and rechecks status after fetching a feed', async () => {
    const { client, user } = await fixture()
    const { apartment } = await apartmentFixture(client.id)
    const [feed] = await db.insert(tables.icalFeeds).values({ organizationId: client.id, apartmentId: apartment.id, url: 'https://example.com/feed', createdById: user.id }).returning()
    const ical = await import('../server/modules/calendar-import/ical.service')
    await db.update(tables.organizations).set({ status: 'blocked' }).where(eq(tables.organizations.id, client.id))
    expect(await ical.syncIcalFeed(feed!.id)).toEqual({ skipped: true }); expect(fetchIcal).not.toHaveBeenCalled()
    await db.update(tables.organizations).set({ status: 'active' }).where(eq(tables.organizations.id, client.id))
    vi.mocked(fetchIcal).mockImplementationOnce(async () => {
      await db.update(tables.organizations).set({ status: 'blocked' }).where(eq(tables.organizations.id, client.id))
      return [{ uid: 'booking', checkInOn: '2026-10-04', checkOutOn: '2026-10-06', summary: '' }]
    })
    expect(await ical.syncIcalFeed(feed!.id)).toEqual({ skipped: true })
    expect(await db.query.stays.findMany()).toHaveLength(0)
    expect((await db.query.icalFeeds.findFirst())!.lastSyncedAt).toBeNull()
  })
  it('does not reactivate invited accounts through password tokens while the client is blocked', async () => {
    const { principal } = await fixture(true)
    const client = await platform.createClient(principal, { name: 'Client', timezone: 'Europe/Sofia', administratorName: 'Admin', email: 'invited@example.com' })
    const token = vi.mocked(sendAccountLink).mock.calls.at(-1)![0].token
    await platform.updateClient(principal, client.id, { status: 'blocked' })
    await expect(accounts.setPassword(token, 'new-password')).rejects.toMatchObject({ statusCode: 400 })
    expect((await db.query.users.findFirst({ where: eq(tables.users.email, 'invited@example.com') }))!.status).toBe('invited')
    expect((await db.query.authTokens.findFirst())!.usedAt).toBeNull()
    await platform.updateClient(principal, client.id, { status: 'active' })
    await accounts.setPassword(token, 'new-password')
    expect((await db.query.users.findFirst({ where: eq(tables.users.email, 'invited@example.com') }))!.status).toBe('active')
  })
  it('allows cross-client authorship only for a real superuser', async () => {
    const { client, other, user } = await fixture(true)
    const { apartment } = await apartmentFixture(other.id)
    const [ordinary] = await db.insert(tables.users).values({ organizationId: client.id, name: 'Ordinary', email: 'ordinary@example.com', passwordHash: 'hash' }).returning()
    const task = { organizationId: other.id, apartmentId: apartment.id, title: 'Support task' }
    await expect(db.insert(tables.tasks).values({ ...task, createdById: ordinary!.id })).rejects.toThrow()
    const [created] = await db.insert(tables.tasks).values({ ...task, createdById: user.id }).returning()
    expect(created!.createdById).toBe(user.id)
    await db.update(tables.users).set({ isSuperuser: false }).where(eq(tables.users.id, user.id))
    await db.update(tables.tasks).set({ title: 'Updated support task' }).where(eq(tables.tasks.id, created!.id))
    expect((await db.query.tasks.findFirst({ where: eq(tables.tasks.id, created!.id) }))!.title).toBe('Updated support task')
    await expect(db.update(tables.users).set({ organizationId: other.id }).where(eq(tables.users.id, ordinary!.id))).rejects.toThrow()
  })
  it('blocks cross-client parent and assignee references, including child tables without organizationId', async () => {
    const { client, other, user } = await fixture()
    const [hotel] = await db.insert(tables.hotels).values({ organizationId: client.id, name: 'Hotel', address: 'Address', latitude: '42', longitude: '23' }).returning()
    const [type] = await db.insert(tables.apartmentTypes).values({ organizationId: client.id, name: 'Type', ownerTotalEur: 0, cleanerPoolEur: 0, laundryEur: 0, serviceEur: 0 }).returning()
    const apartment = { organizationId: client.id, hotelId: hotel!.id, apartmentTypeId: type!.id, name: 'A1', capacity: 2, rooms: 1, checkInTime: '14:00', checkOutTime: '11:00' }
    await expect(db.insert(tables.apartments).values({ ...apartment, organizationId: other.id })).rejects.toThrow()
    const [ownApartment] = await db.insert(tables.apartments).values(apartment).returning()
    const [foreignConsumable] = await db.insert(tables.consumables).values({ organizationId: other.id, name: 'Item', category: 'General', unit: 'шт' }).returning()
    await expect(db.insert(tables.inventoryLots).values({ apartmentId: ownApartment!.id, consumableId: foreignConsumable!.id, remainingQuantity: '1', unitCostEur: 1 })).rejects.toThrow()
    const [foreignUser] = await db.insert(tables.users).values({ organizationId: other.id, name: 'Cleaner', email: 'cleaner@example.com', passwordHash: 'hashed', roles: ['cleaner'] }).returning()
    await expect(db.insert(tables.tasks).values({ organizationId: client.id, apartmentId: ownApartment!.id, title: 'Task', createdById: user.id, assigneeId: foreignUser!.id })).rejects.toThrow()
  })
})
