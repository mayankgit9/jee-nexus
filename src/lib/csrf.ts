// JEE NEXUS — CSRF origin check for mutating API requests.
//
// The session cookie is SameSite=Lax, which already stops classic
// cross-site POST form CSRF in modern browsers. This is the second layer
// (and covers same-site-but-cross-origin, older browsers, and any future
// cookie-policy change): a browser mutation must prove it came from our
// own origin via Origin / Referer / Sec-Fetch-Site.
//
// Non-browser callers (GitHub Actions cron with a bearer secret, curl)
// send no Origin/Referer and are allowed through — they carry no ambient
// cookie authority, and their own auth (bearer / session) still applies.
// A cross-site browser request always sends Origin on POST/PATCH/DELETE,
// so "no origin headers at all" is not a browser CSRF shape.

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

function hostOf(url: string | null): string | null {
  if (!url) return null
  try {
    return new URL(url).host.toLowerCase()
  } catch {
    return null // includes Origin: null (sandboxed iframe / file://)
  }
}

export interface CsrfHeaders {
  method: string
  origin: string | null
  referer: string | null
  secFetchSite: string | null
  host: string | null
}

/** True when the request must be rejected as cross-site. */
export function isCrossSiteMutation(h: CsrfHeaders): boolean {
  if (SAFE_METHODS.has(h.method.toUpperCase())) return false
  const host = h.host?.toLowerCase() ?? null
  if (!host) return false // no authority to compare against; auth still applies

  // Fetch Metadata: the browser's own verdict. cross-site is definitive;
  // same-origin / none (typed URL, bookmark) need no further check.
  const site = h.secFetchSite?.toLowerCase()
  if (site === 'cross-site') return true
  if (site === 'same-origin' || site === 'none') return false
  // 'same-site' (a sibling subdomain) falls through to the Origin check:
  // only our exact host may mutate with the session cookie.

  if (h.origin !== null) return hostOf(h.origin) !== host
  if (h.referer !== null) return hostOf(h.referer) !== host
  return false
}
