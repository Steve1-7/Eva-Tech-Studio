import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const loginMocks = vi.hoisted(() => ({
  state: {
    authorized: true,
    rateLimitAllowed: true,
    user: { email: 'admin@example.com', email_confirmed_at: '2026-11-30T00:00:00.000Z' } as {
      email: string
      email_confirmed_at: string | null
    } | null,
    authError: null as { code?: string; status?: number; message?: string } | null,
  },
  isAuthorizedAdminEmail: vi.fn(),
  checkRateLimit: vi.fn(),
  createSession: vi.fn(),
  signInWithPassword: vi.fn(),
  createClient: vi.fn(),
  cookies: vi.fn(),
  setCookie: vi.fn(),
}))

vi.mock('@/lib/auth', () => ({
  createSession: loginMocks.createSession,
  isAuthorizedAdminEmail: loginMocks.isAuthorizedAdminEmail,
  normalizeAdminEmail: (email: string) => email.trim().toLowerCase(),
}))

vi.mock('@/lib/rate-limit', () => ({
  adminLoginLimiter: {},
  checkRateLimit: loginMocks.checkRateLimit,
}))

vi.mock('@supabase/supabase-js', () => ({ createClient: loginMocks.createClient }))
vi.mock('next/headers', () => ({ cookies: loginMocks.cookies }))

import { POST } from '../app/api/auth/login/route'

const envKeys = ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY'] as const
const previousEnv = new Map<(typeof envKeys)[number], string | undefined>()

function makeRequest(payload: unknown) {
  return new NextRequest('http://localhost:3000/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  for (const key of envKeys) previousEnv.set(key, process.env[key])
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co'
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'public-test-key'
  loginMocks.state.authorized = true
  loginMocks.state.rateLimitAllowed = true
  loginMocks.state.user = { email: 'admin@example.com', email_confirmed_at: '2026-11-30T00:00:00.000Z' }
  loginMocks.state.authError = null
  loginMocks.isAuthorizedAdminEmail.mockImplementation(async () => loginMocks.state.authorized)
  loginMocks.checkRateLimit.mockImplementation(() => ({ allowed: loginMocks.state.rateLimitAllowed }))
  loginMocks.createSession.mockResolvedValue('v2.mock-session')
  loginMocks.signInWithPassword.mockImplementation(async () => ({
    data: { user: loginMocks.state.user },
    error: loginMocks.state.authError,
  }))
  loginMocks.createClient.mockImplementation(() => ({
    auth: { signInWithPassword: loginMocks.signInWithPassword },
  }))
  loginMocks.cookies.mockResolvedValue({ set: loginMocks.setCookie })
})

afterEach(() => {
  for (const key of envKeys) {
    const value = previousEnv.get(key)
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  vi.restoreAllMocks()
})

describe('POST /api/auth/login', () => {
  it('authenticates an authorized Supabase user and creates an admin session', async () => {
    const response = await POST(makeRequest({ email: ' ADMIN@example.com ', password: 'private-test-password' }))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toEqual({ success: true, email: 'admin@example.com' })
    expect(loginMocks.createClient).toHaveBeenCalledWith(
      'https://example.supabase.co',
      'public-test-key',
      { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } },
    )
    expect(loginMocks.signInWithPassword).toHaveBeenCalledWith({
      email: 'admin@example.com',
      password: 'private-test-password',
    })
    expect(loginMocks.createSession).toHaveBeenCalledWith('admin@example.com')
    expect(loginMocks.setCookie).toHaveBeenCalledWith(expect.objectContaining({
      name: 'admin_session',
      value: 'v2.mock-session',
      httpOnly: true,
      sameSite: 'lax',
    }))
  })

  it('rejects email-only requests without calling Supabase Auth', async () => {
    const response = await POST(makeRequest({ email: 'admin@example.com' }))
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body.error).toBe('Invalid email or password.')
    expect(loginMocks.signInWithPassword).not.toHaveBeenCalled()
    expect(loginMocks.createSession).not.toHaveBeenCalled()
  })

  it('does not create sessions for users who are not on the admin allowlist', async () => {
    loginMocks.state.authorized = false

    const response = await POST(makeRequest({ email: 'other@example.com', password: 'private-test-password' }))
    const body = await response.json()

    expect(response.status).toBe(401)
    expect(body.error).toBe('Invalid email or password.')
    expect(loginMocks.signInWithPassword).not.toHaveBeenCalled()
    expect(loginMocks.createSession).not.toHaveBeenCalled()
  })

  it('returns an actionable message when Supabase requires email confirmation', async () => {
    loginMocks.state.authError = { code: 'email_not_confirmed', status: 400, message: 'Email not confirmed' }
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    const response = await POST(makeRequest({ email: 'admin@example.com', password: 'private-test-password' }))
    const body = await response.json()

    expect(response.status).toBe(403)
    expect(body.error).toBe('Confirm this account’s email before signing in.')
    expect(loginMocks.createSession).not.toHaveBeenCalled()
  })
})
