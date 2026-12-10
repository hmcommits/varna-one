import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { ADMIN_SESSION_COOKIE, verifyAdminSessionToken } from '@/lib/adminAuth'

function buildRedirectUrl(request: NextRequest, targetPathname: string): URL {
  const url = request.nextUrl.clone()
  url.pathname = targetPathname
  url.search = ''

  const hostHeader =
    request.headers.get('x-forwarded-host') || request.headers.get('host')
  if (hostHeader) {
    url.host = hostHeader.split(',')[0].trim()
  }

  const protoHeader = request.headers.get('x-forwarded-proto')
  if (protoHeader) {
    url.protocol = `${protoHeader.split(',')[0].trim()}:`
  }

  return url
}

/**
 * Edge Middleware: Enforces signed HttpOnly session cookies for all /admin routes.
 * Prevents unauthenticated browsers from receiving the /admin dashboard bundle or page.
 */
export async function middleware(request: NextRequest) {
  const { pathname, searchParams } = request.nextUrl

  if (pathname.startsWith('/_next/') || pathname.startsWith('/api/')) {
    return NextResponse.next()
  }

  const sessionCookie = request.cookies.get(ADMIN_SESSION_COOKIE)?.value
  const session = await verifyAdminSessionToken(sessionCookie)

  // /admin/login: if already signed in (and not explicitly logging out), redirect straight into /admin
  if (pathname === '/admin/login' || pathname.startsWith('/admin/login/')) {
    if (session && searchParams.get('logged_out') !== '1') {
      const targetUrl = buildRedirectUrl(request, '/admin')
      const redirectRes = NextResponse.redirect(targetUrl)
      redirectRes.headers.set('Cache-Control', 'private, no-store, max-age=0')
      return redirectRes
    }
    const res = NextResponse.next()
    res.headers.set('Cache-Control', 'private, no-store, max-age=0')
    return res
  }

  // Protected /admin routes: require valid HMAC-signed HttpOnly session cookie
  if (pathname.startsWith('/admin')) {
    if (!session) {
      const loginUrl = buildRedirectUrl(request, '/admin/login')
      const redirectRes = NextResponse.redirect(loginUrl)
      redirectRes.headers.set('Cache-Control', 'private, no-store, max-age=0')
      return redirectRes
    }

    const res = NextResponse.next()
    res.headers.set('Cache-Control', 'private, no-store, max-age=0')
    return res
  }

  return NextResponse.next()
}

export const config = {
  matcher: ['/admin/:path*'],
}
