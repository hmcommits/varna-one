import { NextResponse } from 'next/server'
import { getMongoDb } from '@/lib/mongodb'
import { ADMIN_SESSION_COOKIE } from '@/lib/adminAuth'
import {
  authenticateAdminRequest,
  createAdminCookieValue,
  getAdminCookieOptions,
  verifyInputPasscode,
} from '@/lib/adminServerAuth'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

// Lightweight per-IP brute-force rate limiting (10 attempts per 5 minutes)
const MAX_ATTEMPTS = 10
const WINDOW_MS = 5 * 60 * 1000
const loginAttempts = new Map<string, { count: number; resetAt: number }>()

function getClientIp(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for')
  if (forwarded) return forwarded.split(',')[0].trim()
  return req.headers.get('x-real-ip') || 'local'
}

function isRateLimited(ip: string): boolean {
  const now = Date.now()
  const entry = loginAttempts.get(ip)
  if (!entry || now > entry.resetAt) {
    return false
  }
  return entry.count >= MAX_ATTEMPTS
}

function recordFailedAttempt(ip: string): void {
  const now = Date.now()
  const entry = loginAttempts.get(ip)
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + WINDOW_MS })
  } else {
    entry.count += 1
  }
}

function clearAttempts(ip: string): void {
  loginAttempts.delete(ip)
}

/**
 * GET /api/admin/auth
 * Verifies the caller's HttpOnly session cookie (and passcode fingerprint) on the server.
 */
export async function GET(req: Request) {
  try {
    const db = await getMongoDb(3000)
    const { isAdmin, session } = await authenticateAdminRequest(req, { db })

    return NextResponse.json(
      {
        authenticated: isAdmin,
        rememberMe: Boolean(session?.rememberMe),
      },
      {
        headers: { 'Cache-Control': 'private, no-store, max-age=0' },
      }
    )
  } catch (err) {
    console.error('Auth status check failed:', err)
    return NextResponse.json(
      { authenticated: false, rememberMe: false },
      { headers: { 'Cache-Control': 'private, no-store, max-age=0' } }
    )
  }
}

/**
 * POST /api/admin/auth
 * Server-side passcode verification. Issues a signed HttpOnly session cookie.
 * Never returns the raw passcode or secrets to the browser.
 */
export async function POST(req: Request) {
  try {
    const clientIp = getClientIp(req)
    if (isRateLimited(clientIp)) {
      return NextResponse.json(
        { error: 'Too many login attempts. Please wait a few minutes and try again.' },
        { status: 429 }
      )
    }

    const body = await req.json()
    const passcode = typeof body?.passcode === 'string' ? body.passcode : ''
    const rememberMe = body?.rememberMe !== false

    if (!passcode.trim()) {
      return NextResponse.json({ error: 'Passcode is required' }, { status: 400 })
    }

    const db = await getMongoDb()
    const { storePasscode } = await authenticateAdminRequest(req, { db })
    const isAuthorized = verifyInputPasscode(passcode, storePasscode)

    if (!isAuthorized) {
      recordFailedAttempt(clientIp)
      return NextResponse.json({ error: 'Invalid passcode' }, { status: 401 })
    }

    clearAttempts(clientIp)

    const cookieValue = await createAdminCookieValue(storePasscode, rememberMe)
    const response = NextResponse.json(
      { success: true, rememberMe },
      { headers: { 'Cache-Control': 'private, no-store, max-age=0' } }
    )

    response.cookies.set(
      ADMIN_SESSION_COOKIE,
      cookieValue,
      getAdminCookieOptions(rememberMe, req)
    )

    return response
  } catch (err: any) {
    console.error('Auth error:', err)
    return NextResponse.json({ error: 'Authentication failed' }, { status: 500 })
  }
}

/**
 * DELETE /api/admin/auth
 * Ends the admin session cleanly by expiring the HttpOnly cookie.
 */
export async function DELETE(req: Request) {
  const response = NextResponse.json(
    { success: true },
    { headers: { 'Cache-Control': 'private, no-store, max-age=0' } }
  )
  response.cookies.set(ADMIN_SESSION_COOKIE, '', {
    ...getAdminCookieOptions(false, req),
    maxAge: 0,
  })
  return response
}
