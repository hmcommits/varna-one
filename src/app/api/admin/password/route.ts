import { NextResponse } from 'next/server'
import fs from 'fs'
import path from 'path'
import { getMongoDb } from '@/lib/mongodb'
import { ADMIN_SESSION_COOKIE } from '@/lib/adminAuth'
import {
  authenticateAdminRequest,
  createAdminCookieValue,
  getAdminCookieOptions,
  hashPasscode,
  verifyAgainstStoredPasscode,
} from '@/lib/adminServerAuth'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const LOCAL_STORE_FILE = path.join(process.cwd(), 'src', 'data', 'store.json')
const isVercel = Boolean(process.env.VERCEL)

/**
 * POST /api/admin/password
 * Authenticated server-side password update.
 * Verifies current password on the server, hashes the new password with scrypt,
 * persists it to MongoDB/local store, and refreshes the HttpOnly session cookie.
 */
export async function POST(req: Request) {
  try {
    const db = await getMongoDb(8000)
    const { isAdmin, session, storePasscode } = await authenticateAdminRequest(req, { db })

    if (!isAdmin) {
      return NextResponse.json(
        { error: 'Unauthorized: Please sign in again to change the vault password.' },
        { status: 401 }
      )
    }

    const body = await req.json()
    const currentPassword = typeof body?.currentPassword === 'string' ? body.currentPassword.trim() : ''
    const newPassword = typeof body?.newPassword === 'string' ? body.newPassword.trim() : ''

    if (!currentPassword || !newPassword) {
      return NextResponse.json(
        { error: 'Current password and new password are required.' },
        { status: 400 }
      )
    }

    if (newPassword.length < 4) {
      return NextResponse.json(
        { error: 'New password must be at least 4 characters long.' },
        { status: 400 }
      )
    }

    if (!verifyAgainstStoredPasscode(currentPassword, storePasscode)) {
      return NextResponse.json(
        { error: 'Current password is incorrect. Please enter your existing passcode.' },
        { status: 400 }
      )
    }

    const hashed = hashPasscode(newPassword)
    const nowIso = new Date().toISOString()

    if (db) {
      await db.collection('config').updateOne(
        { _id: 'store_config' as any },
        {
          $set: {
            'settings.passcode': hashed,
            lastUpdated: nowIso,
          },
        }
      )
    } else if (isVercel) {
      return NextResponse.json(
        { error: 'Cloud database unavailable. Unable to update password.' },
        { status: 503 }
      )
    }

    if (!isVercel && fs.existsSync(LOCAL_STORE_FILE)) {
      try {
        const localData = JSON.parse(fs.readFileSync(LOCAL_STORE_FILE, 'utf-8'))
        localData.settings = {
          ...(localData.settings || {}),
          passcode: hashed,
        }
        localData.lastUpdated = nowIso
        fs.writeFileSync(LOCAL_STORE_FILE, JSON.stringify(localData, null, 2), 'utf-8')
      } catch (err) {
        console.warn('Could not update local store.json password:', err)
      }
    }

    // Re-sign the HttpOnly cookie with the new passcode fingerprint so this admin stays signed in
    const rememberMe = session ? session.rememberMe : true
    const nextCookie = await createAdminCookieValue(hashed, rememberMe)
    const response = NextResponse.json(
      { success: true },
      { headers: { 'Cache-Control': 'private, no-store, max-age=0' } }
    )
    response.cookies.set(
      ADMIN_SESSION_COOKIE,
      nextCookie,
      getAdminCookieOptions(rememberMe, req)
    )

    return response
  } catch (err: any) {
    console.error('Password update error:', err)
    return NextResponse.json(
      { error: err?.message || 'Failed to update password.' },
      { status: 500 }
    )
  }
}
