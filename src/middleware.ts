import { NextRequest, NextResponse } from 'next/server'
import { isCrossSiteMutation } from '@/lib/csrf'

/**
 * CSRF gate for every mutating /api/* request (see lib/csrf for the
 * rules). Runs before the route handler; reads and same-origin writes
 * pass untouched. Kept dependency-free and DB-free so it stays cheap on
 * Workers and can never take the API down with it.
 */
export function middleware(req: NextRequest) {
  const crossSite = isCrossSiteMutation({
    method: req.method,
    origin: req.headers.get('origin'),
    referer: req.headers.get('referer'),
    secFetchSite: req.headers.get('sec-fetch-site'),
    // Host is set by Cloudflare to the public hostname; x-forwarded-host
    // is only a fallback for local proxies (never trusted over Host).
    host: req.headers.get('host') ?? req.headers.get('x-forwarded-host'),
  })
  if (crossSite) {
    return NextResponse.json({ error: 'Cross-site request blocked' }, { status: 403 })
  }
  return NextResponse.next()
}

export const config = {
  matcher: '/api/:path*',
}
