'use client'

// JEE NEXUS — client-side helpers: hash router + API hooks
import { useCallback, useEffect, useState } from 'react'

// ---------- hash router ----------
export interface Route {
  view: string
  params: Record<string, string>
}

export function parseHash(hash: string): Route {
  const clean = hash.replace(/^#\/?/, '')
  const [path, query] = clean.split('?')
  const parts = path.split('/').filter(Boolean)
  const view = parts[0] || 'home'
  const params: Record<string, string> = {}
  parts.slice(1).forEach((p, i) => {
    try {
      params[['year', 'subject', 'chapter'][i] ?? `p${i}`] = decodeURIComponent(p)
    } catch {
      params[['year', 'subject', 'chapter'][i] ?? `p${i}`] = p // malformed % escape in a pasted link
    }
  })
  if (query) {
    new URLSearchParams(query).forEach((v, k) => (params[k] = v))
  }
  return { view, params }
}

export function useHashRoute(): Route {
  // Always start with the SSR-safe default so server and client hydration agree;
  // the real hash is applied in an effect right after mount.
  const [route, setRoute] = useState<Route>(() => ({ view: 'home', params: {} }))
  useEffect(() => {
    const onChange = () => setRoute(parseHash(window.location.hash))
    onChange() // adopt the real hash post-hydration
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  const navigate = useCallback((to: string) => {
    window.location.hash = to.startsWith('#') ? to : `#/${to.replace(/^\//, '')}`
    window.scrollTo({ top: 0 })
  }, [])
  return { ...route, navigate } as Route & { navigate: (to: string) => void }
}

export function navigate(to: string) {
  window.location.hash = to.startsWith('#') ? to : `#/${to.replace(/^\//, '')}`
  window.scrollTo({ top: 0 })
}

// ---------- API ----------
export async function api<T = unknown>(
  path: string,
  body?: unknown,
  method?: 'POST' | 'PATCH' | 'PUT' | 'DELETE'
): Promise<T> {
  const isGet = (method ?? (body !== undefined ? 'POST' : 'GET')) === 'GET'
  const res = await fetch(path, {
    method: method ?? (body !== undefined ? 'POST' : 'GET'),
    // count-bearing / personalised GETs must never come from HTTP cache:
    // a stale taxonomy copy is how the hero showed 14,673 vs footer 13,950
    ...(isGet && /^\/api\/(taxonomy|pyq|formulas|exam\/pyq-papers)(\?|$)/.test(path)
      ? { cache: 'no-store' as const }
      : {}),
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    // carry the HTTP status so retry logic doesn't have to pattern-match
    // the message (a JSON 503 body previously defeated the 5xx retry regex)
    const err = new Error(
      (data as { error?: string }).error ?? `Request failed (${res.status})`
    ) as Error & { status?: number }
    err.status = res.status
    throw err
  }
  return data as T
}

/** Transient = worker resource flap (5xx, incl. Cloudflare 503 HTML) or a
 *  dropped connection (fetch TypeError, no status). 4xx — including 429 —
 *  is never transient for retry purposes. */
function isTransientApiError(e: unknown): boolean {
  const status = (e as { status?: number } | null)?.status
  return status === undefined || status >= 500
}

/**
 * api() with bounded retry for IDEMPOTENT calls only (GETs, solution
 * reveal, answer submit carrying a stable clientKey). Never use for
 * writes that would double-apply on a second attempt.
 */
export async function apiWithRetry<T = unknown>(
  path: string,
  body?: unknown,
  method?: 'POST' | 'PATCH' | 'PUT' | 'DELETE'
): Promise<T> {
  let lastError: unknown
  for (let n = 0; n < 3; n++) {
    try {
      return await api<T>(path, body, method)
    } catch (e) {
      lastError = e
      if (!isTransientApiError(e) || n === 2) throw e
      await new Promise((res) => setTimeout(res, 700 * (n + 1)))
    }
  }
  throw lastError
}

export function useApi<T>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(() => !!path)
  const [nonce, setNonce] = useState(0)
  useEffect(() => {
    let alive = true
    const run = () => {
      if (!path) {
        setData(null)
        setLoading(false)
        return
      }
      setLoading(true)
      setError(null)
      // 2026-12-14 bug hunt: the live worker flaps (503/500 resource
      // exhaustion) — a single transient failure used to leave stats null and
      // silently blank the whole XP/level layer until manual reload.
      // Retry transient 5xx with backoff; auth failures fail fast.
      const attempt = (n: number): Promise<T> =>
        api<T>(path).catch((e) => {
          if (isTransientApiError(e) && n < 2 && alive) {
            return new Promise<T>((res, rej) => {
              setTimeout(() => attempt(n + 1).then(res, rej), 700 * (n + 1))
            })
          }
          throw e
        })
      attempt(0)
        .then((d) => alive && setData(d))
        .catch((e) => alive && setError(e.message))
        .finally(() => alive && setLoading(false))
    }
    // defer to microtask: avoids synchronous setState inside the effect body
    Promise.resolve().then(run)
    return () => {
      alive = false
    }
  }, [path, nonce, ...deps])
  return { data, error, loading, reload: () => setNonce((n) => n + 1) } as {
    data: T | null
    error: string | null
    loading: boolean
    reload: () => void
  }
}

// ---------- misc ----------
export function formatDuration(seconds: number): string {
  if (!seconds || seconds < 1) return '—'
  const m = Math.floor(seconds / 60)
  const s = Math.round(seconds % 60)
  if (m >= 60) {
    const h = Math.floor(m / 60)
    return `${h}h ${m % 60}m`
  }
  return m > 0 ? `${m}m ${s}s` : `${s}s`
}

export const SUBJECT_COLORS: Record<string, string> = {
  physics: 'var(--subj-physics)',
  chemistry: 'var(--subj-chemistry)',
  mathematics: 'var(--subj-mathematics)',
}
