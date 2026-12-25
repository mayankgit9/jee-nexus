'use client'

// Shared streaming client for the AI assistant + photo doubt solver.
//
// The server already retries once and walks the model fallback chain
// before the first token (see src/app/api/ai-assistant/_shared.ts), so
// this layer adds the last fallback the server cannot do: if a saved
// key times out / hits quota / is rejected, try the NEXT saved key
// (active first, then saved order). It never retries after tokens have
// arrived — that would duplicate the reply; instead the partial text is
// handed back on the error so the UI can show it with a Retry button.
//
// Client deadlines sit just outside the server budget (145s to first
// token across attempts, 45s idle mid-stream) so the server's own
// retry/fallback always gets its chance before the client gives up.

import { aiKeyHeaders, loadAiKeysInOrder } from '@/lib/aiKeys'

export type AiStreamPhase = 'waiting' | 'next-key' | 'streaming'

export interface AiStreamStatus {
  phase: AiStreamPhase
  /** Label of the key currently being tried. */
  keyLabel: string
  keyIndex: number
  keysTotal: number
}

export class AiStreamError extends Error {
  status?: number
  code?: string
  /** Text received before the failure (mid-stream cut-off), if any. */
  partial: string
  constructor(message: string, opts: { status?: number; code?: string; partial?: string } = {}) {
    super(message)
    this.name = 'AiStreamError'
    this.status = opts.status
    this.code = opts.code
    this.partial = opts.partial ?? ''
  }
}

const FIRST_TOKEN_DEADLINE_MS = 170_000
const IDLE_DEADLINE_MS = 60_000

export async function streamAiReply(opts: {
  url: string
  body: unknown
  /** User stop / in-test lockout abort. */
  signal: AbortSignal
  onDelta: (fullText: string) => void
  onStatus?: (status: AiStreamStatus) => void
}): Promise<string> {
  const keys = await loadAiKeysInOrder()
  if (keys.length === 0) {
    throw new AiStreamError('No AI API key found on this device. Add one in Settings to chat.', { code: 'no-key' })
  }

  let lastError: AiStreamError | null = null

  for (let i = 0; i < keys.length; i++) {
    const loaded = keys[i]
    opts.onStatus?.({
      phase: i === 0 ? 'waiting' : 'next-key',
      keyLabel: loaded.label,
      keyIndex: i,
      keysTotal: keys.length,
    })

    const attempt = new AbortController()
    const onUserAbort = () => attempt.abort()
    if (opts.signal.aborted) attempt.abort()
    else opts.signal.addEventListener('abort', onUserAbort, { once: true })

    let timedOut = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const arm = (ms: number) => {
      clearTimeout(timer)
      timer = setTimeout(() => { timedOut = true; attempt.abort() }, ms)
    }

    let full = ''
    try {
      arm(FIRST_TOKEN_DEADLINE_MS)
      const res = await fetch(opts.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...aiKeyHeaders(loaded) },
        signal: attempt.signal,
        body: JSON.stringify(opts.body),
      })
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          error?: string; code?: string; tryNextKey?: boolean
        }
        const err = new AiStreamError(data.error ?? `Request failed (${res.status})`, {
          status: res.status, code: data.code,
        })
        // Only failures the server flags (auth/quota/timeout/upstream…)
        // move to the next key. In-test 403 / config errors carry no
        // flag, so the lockout is never retried around.
        if (data.tryNextKey && i < keys.length - 1) { lastError = err; continue }
        throw err
      }
      if (res.body && (res.headers.get('content-type') ?? '').includes('text/plain')) {
        const reader = res.body.getReader()
        const decoder = new TextDecoder()
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          const delta = decoder.decode(value, { stream: true })
          if (delta) {
            if (!full) {
              opts.onStatus?.({ phase: 'streaming', keyLabel: loaded.label, keyIndex: i, keysTotal: keys.length })
            }
            full += delta
            arm(IDLE_DEADLINE_MS)
            opts.onDelta(full)
          }
        }
      } else {
        const data = (await res.json().catch(() => ({}))) as { reply?: string }
        full = String(data.reply ?? '')
        if (full) opts.onDelta(full)
      }
      if (!full.trim()) {
        const err = new AiStreamError('AI returned an empty reply — try again.', { code: 'empty' })
        if (i < keys.length - 1) { lastError = err; continue }
        throw err
      }
      return full
    } catch (e) {
      if (opts.signal.aborted) {
        const err = new Error('Aborted')
        err.name = 'AbortError'
        throw err
      }
      if (e instanceof AiStreamError) throw e
      // Network drop / client deadline / mid-stream server error.
      const message = timedOut
        ? 'AI took too long to respond. Tap Retry — or switch key/model in Settings if it keeps happening.'
        : full
          ? 'The connection dropped while the AI was replying.'
          : 'Could not reach the AI service — check your connection and tap Retry.'
      const err = new AiStreamError(message, {
        code: timedOut ? 'timeout' : 'network', partial: full,
      })
      // Next key only helps before any token arrived.
      if (!full && i < keys.length - 1) { lastError = err; continue }
      throw err
    } finally {
      clearTimeout(timer)
      opts.signal.removeEventListener('abort', onUserAbort)
    }
  }
  throw lastError ?? new AiStreamError('Something went wrong — try again.')
}
