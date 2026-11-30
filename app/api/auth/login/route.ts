import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import { cookies } from 'next/headers'
import { NextRequest, NextResponse } from 'next/server'
import { createSession, isAuthorizedAdminEmail, normalizeAdminEmail } from '@/lib/auth'
import { checkRateLimit, adminLoginLimiter } from '@/lib/rate-limit'

const SESSION_COOKIE = 'admin_session'
const SESSION_MAX_AGE = 24 * 60 * 60
const INVALID_CREDENTIALS = 'Invalid email or password.'

export async function POST(request: NextRequest) {
  let body: { email?: unknown; password?: unknown }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 })
  }

  const email = typeof body.email === 'string' ? normalizeAdminEmail(body.email) : ''
  const password = typeof body.password === 'string' ? body.password : ''
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !password || password.length > 1024) {
    return NextResponse.json({ error: INVALID_CREDENTIALS }, { status: 400 })
  }

  try {
    if (!checkRateLimit(adminLoginLimiter, email).allowed) {
      return NextResponse.json({ error: 'Too many sign-in attempts. Try again later.' }, { status: 429 })
    }

    if (!(await isAuthorizedAdminEmail(email))) {
      return NextResponse.json({ error: INVALID_CREDENTIALS }, { status: 401 })
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    if (!supabaseUrl || !supabaseAnonKey) {
      throw new Error('Supabase Auth is not configured.')
    }

    const supabase = createSupabaseClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
    })
    const { data, error } = await supabase.auth.signInWithPassword({ email, password })

    if (error) {
      console.error('[LOGIN] Supabase password sign-in failed', error)
      if (error.code === 'email_not_confirmed') {
        return NextResponse.json({ error: 'Confirm this account’s email before signing in.' }, { status: 403 })
      }
      if (error.status === 429) {
        return NextResponse.json({ error: 'Too many sign-in attempts. Try again later.' }, { status: 429 })
      }
      if (error.code === 'invalid_credentials' || error.status === 400) {
        return NextResponse.json({ error: INVALID_CREDENTIALS }, { status: 401 })
      }
      return NextResponse.json({ error: 'Sign-in is temporarily unavailable. Please try again later.' }, { status: 503 })
    }

    const authenticatedEmail = data.user?.email ? normalizeAdminEmail(data.user.email) : ''
    if (!authenticatedEmail || !data.user?.email_confirmed_at) {
      return NextResponse.json({ error: 'Confirm this account’s email before signing in.' }, { status: 403 })
    }
    if (authenticatedEmail !== email || !(await isAuthorizedAdminEmail(authenticatedEmail))) {
      return NextResponse.json({ error: INVALID_CREDENTIALS }, { status: 401 })
    }

    const token = await createSession(authenticatedEmail)
    const cookieStore = await cookies()
    cookieStore.set({
      name: SESSION_COOKIE,
      value: token,
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: SESSION_MAX_AGE,
    })

    return NextResponse.json({ success: true, email: authenticatedEmail })
  } catch (error) {
    console.error('[LOGIN] Admin password sign-in failed', error)
    return NextResponse.json({ error: 'Sign-in is temporarily unavailable. Please try again later.' }, { status: 503 })
  }
}
