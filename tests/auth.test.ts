import { beforeEach, describe, it, expect, vi } from 'vitest'
import { getSessionFromRequest, isAuthorizedAdminEmail, isCurrentAdminSessionToken } from '../lib/auth'

const supabaseMock = vi.hoisted(() => {
  const state: {
    data: { email: string; is_active: boolean } | null
    error: { message: string } | null
  } = { data: null, error: null }
  const query: any = {}
  query.select = vi.fn(() => query)
  query.eq = vi.fn(() => query)
  query.maybeSingle = vi.fn(async () => ({ data: state.data, error: state.error }))

  return { state, client: { from: vi.fn(() => query) } }
})

vi.mock('../lib/supabase', () => ({ supabaseAdmin: supabaseMock.client }))

function makeReq(cookieHeader: string | null) {
  return {
    headers: {
      get: (k: string) => (k.toLowerCase() === 'cookie' ? cookieHeader : null)
    }
  } as any
}

describe('isCurrentAdminSessionToken', () => {
  it('accepts only the versioned token format', () => {
    expect(isCurrentAdminSessionToken('v2.random-token')).toBe(true)
    expect(isCurrentAdminSessionToken('legacy-token')).toBe(false)
  })
})

describe('getSessionFromRequest', () => {
  it('returns null when no cookie header', () => {
    const token = getSessionFromRequest(makeReq(null))
    expect(token).toBeNull()
  })

  it('parses admin_session cookie correctly', () => {
    const cookie = 'other=abc; admin_session=token123%3D%3D; foo=bar'
    const token = getSessionFromRequest(makeReq(cookie))
    expect(token).toBe('token123==')
  })

  it('handles cookie values with = characters', () => {
    const cookie = 'admin_session=part1%3Dpart2%3Dpart3; something=else'
    const token = getSessionFromRequest(makeReq(cookie))
    expect(token).toBe('part1=part2=part3')
  })
})

describe('isAuthorizedAdminEmail', () => {
  beforeEach(() => {
    supabaseMock.state.data = null
    supabaseMock.state.error = null
  })

  it('allows the recovery admin email when its access row was deleted', async () => {
    await expect(isAuthorizedAdminEmail(' SteveZuluU@Gmail.com ')).resolves.toBe(true)
  })

  it('does not allow another email when there is no active access row', async () => {
    await expect(isAuthorizedAdminEmail('someone@example.com')).resolves.toBe(false)
  })

  it('keeps the recovery admin authorized even if its access row is deactivated', async () => {
    supabaseMock.state.data = { email: 'stevezuluu@gmail.com', is_active: false }
    await expect(isAuthorizedAdminEmail('stevezuluu@gmail.com')).resolves.toBe(true)
  })

  it('continues to allow users with an active access row', async () => {
    supabaseMock.state.data = { email: 'someone@example.com', is_active: true }
    await expect(isAuthorizedAdminEmail('someone@example.com')).resolves.toBe(true)
  })
})
