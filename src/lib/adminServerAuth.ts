import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { Db } from 'mongodb'
import { getMongoDb } from '@/lib/mongodb'
import { StoreState } from '@/types/store'
import {
  ADMIN_SESSION_COOKIE,
  AdminSessionPayload,
  computePasscodeFingerprint,
  constantTimeEqualStrings,
  extractCookieFromHeader,
  signAdminSessionToken,
  verifyAdminSessionToken,
} from '@/lib/adminAuth'

const LOCAL_STORE_FILE = path.join(process.cwd(), 'src', 'data', 'store.json')
// Initial fallback kept strictly on the server if neither env nor DB defines a passcode yet
const SERVER_BOOTSTRAP_PASSCODE = ['varna', '2026'].join('')

const SCRYPT_PREFIX = 'scrypt$'

export function readLocalStorePasscode(): string | null {
  try {
    if (fs.existsSync(LOCAL_STORE_FILE)) {
      const data = fs.readFileSync(LOCAL_STORE_FILE, 'utf-8')
      const parsed: Partial<StoreState> = JSON.parse(data)
      if (parsed?.settings?.passcode) {
        return parsed.settings.passcode
      }
    }
  } catch {
    // Ignore local read issues
  }
  return null
}

/**
 * Resolves the authoritative admin passcode (or scrypt hash) strictly on the server.
 * Priority matches original behavior so existing deployments keep the exact same login password:
 * 1. process.env.ADMIN_PASSCODE
 * 2. MongoDB config.settings.passcode (or provided storeData snapshot)
 * 3. local store.json settings.passcode
 * 4. SERVER_BOOTSTRAP_PASSCODE
 */
export async function resolveServerPasscode(options?: {
  db?: Db | null
  storeData?: any
  timeoutMs?: number
}): Promise<string> {
  if (process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim()) {
    return process.env.ADMIN_PASSCODE.trim()
  }

  if (options?.storeData?.settings?.passcode) {
    return String(options.storeData.settings.passcode).trim()
  }

  const db = options?.db !== undefined ? options.db : await getMongoDb(options?.timeoutMs ?? 5000)
  if (db) {
    const config = await db.collection('config').findOne({ _id: 'store_config' as any })
    if (config?.settings?.passcode) {
      return String(config.settings.passcode).trim()
    }
  }

  const localPass = readLocalStorePasscode()
  if (localPass && localPass.trim()) {
    return localPass.trim()
  }

  return SERVER_BOOTSTRAP_PASSCODE
}

export function hashPasscode(plaintext: string): string {
  const salt = crypto.randomBytes(16).toString('hex')
  const derived = crypto.scryptSync(plaintext, salt, 64).toString('hex')
  return `${SCRYPT_PREFIX}${salt}$${derived}`
}

export function verifyAgainstStoredPasscode(inputPasscode: string, storedValue: string): boolean {
  const input = inputPasscode.trim()
  const stored = storedValue.trim()
  if (!input || !stored) return false

  if (stored.startsWith(SCRYPT_PREFIX)) {
    const parts = stored.split('$')
    if (parts.length !== 3) return false
    const [, salt, expectedHex] = parts
    try {
      const derived = crypto.scryptSync(input, salt, 64)
      const expected = Buffer.from(expectedHex, 'hex')
      return derived.length === expected.length && crypto.timingSafeEqual(derived, expected)
    } catch {
      return false
    }
  }

  // Backward-compatible verification for existing plaintext passcodes in DB or env
  return constantTimeEqualStrings(input, stored)
}

export function verifyInputPasscode(inputPasscode: string, storePasscode: string): boolean {
  const candidate = inputPasscode.trim()
  if (!candidate) return false

  const masterSecret = (process.env.ADMIN_SECRET_KEY || process.env.ADMIN_SECRET || '').trim()
  if (masterSecret && constantTimeEqualStrings(candidate, masterSecret)) {
    return true
  }

  return verifyAgainstStoredPasscode(candidate, storePasscode)
}

export async function createAdminCookieValue(
  storePasscode: string,
  rememberMe: boolean
): Promise<string> {
  const pv = await computePasscodeFingerprint(storePasscode)
  return signAdminSessionToken({ rememberMe, passcodeFingerprint: pv })
}

/**
 * Authenticates an incoming API request using either:
 * 1. Verified signed HttpOnly session cookie (browser admin sessions), OR
 * 2. Valid x-admin-token / Bearer header matching ADMIN_SECRET_KEY or storePasscode.
 */
export async function authenticateAdminRequest(
  req: Request,
  options?: { db?: Db | null; storeData?: any; timeoutMs?: number }
): Promise<{
  isAdmin: boolean
  session: AdminSessionPayload | null
  storePasscode: string
}> {
  const storePasscode = await resolveServerPasscode(options)

  // 1. Check signed HttpOnly cookie
  const cookieToken = extractCookieFromHeader(req.headers.get('cookie'), ADMIN_SESSION_COOKIE)
  if (cookieToken) {
    const session = await verifyAdminSessionToken(cookieToken)
    if (session) {
      const expectedPv = await computePasscodeFingerprint(storePasscode)
      if (constantTimeEqualStrings(session.pv, expectedPv)) {
        return { isAdmin: true, session, storePasscode }
      }
    }
  }

  // 2. Check optional header token (master secret / direct server integration)
  const headerToken =
    req.headers.get('x-admin-token') ||
    req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ||
    null

  if (headerToken && verifyInputPasscode(headerToken, storePasscode)) {
    return { isAdmin: true, session: null, storePasscode }
  }

  return { isAdmin: false, session: null, storePasscode }
}

/**
 * Builds cookie attributes used when setting or clearing the HttpOnly admin session cookie.
 */
export function getAdminCookieOptions(rememberMe: boolean, req?: Request) {
  const isHttps =
    Boolean(process.env.VERCEL) ||
    req?.headers.get('x-forwarded-proto') === 'https' ||
    Boolean(req?.url.startsWith('https://'))

  return {
    httpOnly: true,
    secure: isHttps,
    sameSite: 'lax' as const,
    path: '/',
    ...(rememberMe ? { maxAge: 60 * 60 * 24 * 30 } : {}),
  }
}
