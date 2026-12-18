'use client'

// JEE NEXUS — floating Gemini AI assistant.
//
// Available on every page EXCEPT while giving a test: the exam runner
// (and its instructions screen) render as a fixed z-[60] overlay and the
// guest mock shows its own runner heading — both are detected via a
// MutationObserver (MockView/ExamRunner are deliberately not edited for
// this). While detected, the button/panel unmount, any in-flight stream
// is aborted, and the global inTest flag is set; the server proxy also
// 403s on that flag and on a live non-paused attempt for signed-in users.
//
// Context comes from src/lib/aiContext.ts: current page + the question on
// screen (selection included; correct answer/solution only after submit).
// The student's Gemini key is decrypted locally per request and sent to
// /api/ai-assistant — see src/lib/geminiKey.ts for the storage design.

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Bot, KeyRound, Lightbulb, ListChecks, Loader2, Send, Settings, Sigma,
  Sparkles, Square, Trash2, User, X,
} from 'lucide-react'
import { MathText } from '@/components/MathText'
import { Button } from '@/components/ui/button'
import { navigate } from '@/lib/client'
import { getAiContext, setAiInTest, useAiContext } from '@/lib/aiContext'
import {
  ensureGeminiKeyMigrated,
  getGeminiKeyInfo,
  loadGeminiKey,
  subscribeGeminiKey,
} from '@/lib/geminiKey'
import { cn } from '@/lib/utils'

interface Turn {
  role: 'user' | 'assistant'
  content: string
}

type Action = 'chat' | 'hint' | 'explain' | 'why-wrong' | 'similar' | 'formula'

const HISTORY_KEY = 'jee_gemini_assistant_history_v1'
const MAX_HISTORY = 60

/** Is a test interface on screen right now?
 *  - Signed-in mock / reattempt / instructions: ExamRunner and
 *    ExamInstructions both render `fixed inset-0 z-[60]`.
 *  - Guest mock: inline runner with a "Guest sample mock" heading until
 *    graded ("Your guest score" appears). */
function detectInTest(): boolean {
  if (document.querySelector('div.fixed.inset-0[class~="z-[60]"]')) return true
  const headings = document.querySelectorAll('h1')
  for (const h of headings) {
    if (h.textContent?.includes('Guest sample mock')) {
      const main = document.querySelector('main')
      return !(main?.textContent ?? '').includes('Your guest score')
    }
  }
  return false
}

function loadHistory(): Turn[] {
  try {
    const raw = sessionStorage.getItem(HISTORY_KEY)
    const arr = raw ? JSON.parse(raw) : []
    return Array.isArray(arr)
      ? arr.filter((t) => t && (t.role === 'user' || t.role === 'assistant') && typeof t.content === 'string')
      : []
  } catch {
    return []
  }
}

export function GeminiAssistant() {
  const ctx = useAiContext()
  const [open, setOpen] = useState(false)
  const [hasKey, setHasKey] = useState<boolean | null>(null)
  const [turns, setTurns] = useState<Turn[]>([])
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [streaming, setStreaming] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)

  // key presence (metadata only — the key itself is loaded per request)
  useEffect(() => {
    const refresh = () => setHasKey(getGeminiKeyInfo().hasKey)
    refresh()
    void ensureGeminiKeyMigrated().then(refresh)
    return subscribeGeminiKey(refresh)
  }, [])

  // session-scoped history
  useEffect(() => {
    setTurns(loadHistory())
  }, [])

  const persist = useCallback((next: Turn[]) => {
    setTurns(next)
    try {
      sessionStorage.setItem(HISTORY_KEY, JSON.stringify(next.slice(-MAX_HISTORY)))
    } catch { /* private mode */ }
  }, [])

  // ---- test-interface detection (hide + disable + abort) ----
  useEffect(() => {
    let raf = 0
    const check = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => setAiInTest(detectInTest()))
    }
    check()
    const observer = new MutationObserver(check)
    observer.observe(document.body, { childList: true, subtree: true })
    window.addEventListener('hashchange', check)
    return () => {
      observer.disconnect()
      window.removeEventListener('hashchange', check)
      cancelAnimationFrame(raf)
      setAiInTest(false)
    }
  }, [])

  useEffect(() => {
    if (ctx.inTest) {
      abortRef.current?.abort()
      setOpen(false)
      setSending(false)
      setStreaming(null)
    }
  }, [ctx.inTest])

  // keep the latest message in view
  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [turns, streaming, open])

  const send = useCallback(
    async (text: string, action: Action = 'chat') => {
      const content = text.trim()
      if (!content || sending) return
      const snapshot = getAiContext()
      if (snapshot.inTest) return
      setError(null)
      const loaded = await loadGeminiKey()
      if (!loaded) {
        setHasKey(false)
        setError('No Gemini API key found on this device. Add one in Settings to chat.')
        return
      }
      const history: Turn[] = [...turns, { role: 'user', content }]
      persist(history)
      setDraft('')
      setSending(true)
      setStreaming('')
      const controller = new AbortController()
      abortRef.current = controller
      try {
        const res = await fetch('/api/ai-assistant', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-gemini-key': loaded.key,
            'x-gemini-model': loaded.model,
          },
          signal: controller.signal,
          body: JSON.stringify({
            messages: history.slice(-20),
            action,
            context: {
              page: snapshot.page,
              pageLabel: snapshot.pageLabel,
              inTest: snapshot.inTest,
              question: snapshot.question,
            },
          }),
        })
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { error?: string }
          throw new Error(data.error ?? `Request failed (${res.status})`)
        }
        let full = ''
        if (res.body && (res.headers.get('content-type') ?? '').includes('text/plain')) {
          const reader = res.body.getReader()
          const decoder = new TextDecoder()
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            const delta = decoder.decode(value, { stream: true })
            if (delta) {
              full += delta
              setStreaming(full)
            }
          }
        } else {
          const data = (await res.json().catch(() => ({}))) as { reply?: string }
          full = String(data.reply ?? '')
        }
        if (full.trim()) persist([...history, { role: 'assistant', content: full }])
        else setError('Gemini returned an empty reply — try again.')
      } catch (e) {
        if ((e as Error)?.name !== 'AbortError') {
          setError((e as Error).message || 'Something went wrong — try again.')
        }
      } finally {
        abortRef.current = null
        setSending(false)
        setStreaming(null)
      }
    },
    [sending, turns, persist]
  )

  if (ctx.inTest) return null

  const q = ctx.question
  const quickActions: { action: Action; label: string; prompt: string; icon: typeof Lightbulb; disabled?: boolean; title?: string }[] = [
    {
      action: 'hint', label: 'Hint', icon: Lightbulb,
      prompt: 'Give me a hint for this question — nudge me without revealing the answer.',
      disabled: !q, title: q ? undefined : 'Open a question first',
    },
    {
      action: 'explain', label: q?.submitted ? 'Explain solution' : 'Explain fully', icon: ListChecks,
      prompt: 'Explain this question fully, step by step.',
      disabled: !q, title: q ? undefined : 'Open a question first',
    },
    {
      action: 'why-wrong', label: 'Why wrong?', icon: X,
      prompt: 'Why was my answer wrong? Show me where my thinking went off track.',
      disabled: !(q?.submitted && q.isCorrect === false),
      title: q?.submitted && q.isCorrect === false ? undefined : 'Available after a wrong submission',
    },
    {
      action: 'formula', label: 'Formula', icon: Sigma,
      prompt: 'Which formulas and concepts does this question need?',
      disabled: !q, title: q ? undefined : 'Open a question first',
    },
    {
      action: 'similar', label: 'Similar question', icon: Sparkles,
      prompt: 'Give me a similar practice question on this concept (don’t reveal its answer).',
      disabled: !q, title: q ? undefined : 'Open a question first',
    },
  ]

  return (
    <div className="fixed bottom-[5.5rem] right-4 z-50 flex flex-col items-end gap-3 lg:bottom-6">
      {open && (
        <section
          aria-label="Gemini AI assistant"
          className="flex h-[min(620px,calc(100dvh-10rem))] w-[min(400px,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl"
        >
          {/* header */}
          <header className="flex items-center gap-2 border-b border-border px-4 py-3">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/15 text-primary ring-1 ring-primary/30">
              <Sparkles className="h-4 w-4" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold leading-tight">Gemini Assistant</p>
              <p className="truncate text-[11px] text-muted-foreground" title={q ? `${q.subject} · ${q.chapter}` : ctx.pageLabel}>
                {q
                  ? `Seeing this question · ${q.subject}${q.chapter ? ` · ${q.chapter}` : ''}${q.submitted ? ' · submitted' : ''}`
                  : ctx.pageLabel || 'Ask any JEE doubt'}
              </p>
            </div>
            {turns.length > 0 && (
              <button
                type="button"
                onClick={() => { persist([]); setError(null) }}
                className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label="Clear chat history"
                title="Clear chat"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => { setOpen(false); navigate('/settings') }}
              className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              aria-label="AI assistant settings"
              title="Settings"
            >
              <Settings className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              aria-label="Close AI assistant"
            >
              <X className="h-4 w-4" />
            </button>
          </header>

          {hasKey === false ? (
            /* setup CTA */
            <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary ring-1 ring-primary/30">
                <KeyRound className="h-5 w-5" />
              </span>
              <p className="text-sm font-semibold">Add your Gemini API key</p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                The assistant runs on your own free Gemini key and can see the question
                you&apos;re on. It stays stored only in this browser — and it switches
                itself off while you&apos;re giving a test.
              </p>
              <Button
                size="sm"
                onClick={() => { setOpen(false); navigate('/settings') }}
              >
                Open Settings
              </Button>
            </div>
          ) : (
            <>
              {/* messages */}
              <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
                {turns.length === 0 && !streaming && (
                  <div className="space-y-2 pt-2 text-center">
                    <p className="text-sm font-medium">
                      {q ? 'Stuck on this question?' : 'Ask any JEE doubt'}
                    </p>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {q
                        ? 'I can see the question on your screen. Ask for a hint, the formula, or a full explanation.'
                        : 'Open a practice or PYQ question and I’ll see it automatically — or just ask a concept doubt.'}
                    </p>
                  </div>
                )}
                {turns.map((t, i) => (
                  <div key={i} className={cn('flex w-full gap-2', t.role === 'user' ? 'justify-end' : 'justify-start')}>
                    {t.role === 'assistant' && (
                      <span className="mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
                        <Bot className="h-3.5 w-3.5" />
                      </span>
                    )}
                    <div
                      className={cn(
                        'max-w-[85%] rounded-2xl px-3 py-2 text-sm leading-relaxed',
                        t.role === 'user'
                          ? 'rounded-br-md bg-primary text-primary-foreground'
                          : 'rounded-bl-md border border-border bg-background'
                      )}
                    >
                      {t.role === 'user' ? (
                        <p className="whitespace-pre-wrap break-words">{t.content}</p>
                      ) : (
                        <MathText text={t.content} className="[&>*:first-child]:mt-0 [&>*:last-child]:mb-0" />
                      )}
                    </div>
                    {t.role === 'user' && (
                      <span className="mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                        <User className="h-3.5 w-3.5" />
                      </span>
                    )}
                  </div>
                ))}
                {sending && (
                  <div className="flex gap-2">
                    <span className="mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
                      <Bot className="h-3.5 w-3.5" />
                    </span>
                    <div className="max-w-[85%] rounded-2xl rounded-bl-md border border-border bg-background px-3 py-2 text-sm leading-relaxed">
                      {streaming?.trim() ? (
                        <MathText text={streaming} className="[&>*:first-child]:mt-0 [&>*:last-child]:mb-0" />
                      ) : (
                        <span className="flex items-center gap-1 py-1" aria-label="Gemini is thinking">
                          <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground/60 [animation-delay:0ms]" />
                          <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground/60 [animation-delay:150ms]" />
                          <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground/60 [animation-delay:300ms]" />
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {error && (
                <p className="border-t border-destructive/30 bg-destructive/10 px-4 py-2 text-xs text-destructive" role="alert">
                  {error}
                </p>
              )}

              {/* quick actions */}
              <div className="flex flex-wrap gap-1.5 border-t border-border px-3 pt-2.5">
                {quickActions.map((a) => (
                  <button
                    key={a.action}
                    type="button"
                    disabled={a.disabled || sending || hasKey === null}
                    title={a.title}
                    onClick={() => void send(a.prompt, a.action)}
                    className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <a.icon className="h-3 w-3" /> {a.label}
                  </button>
                ))}
              </div>

              {/* composer */}
              <div className="p-3">
                <div className="flex items-end gap-2">
                  <textarea
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault()
                        void send(draft)
                      }
                    }}
                    rows={Math.min(4, draft.split('\n').length)}
                    placeholder={q ? 'Ask about this question…' : 'Ask a doubt…'}
                    className="max-h-28 min-h-[42px] flex-1 resize-none rounded-xl border border-border bg-background px-3 py-2.5 text-sm outline-none transition-colors placeholder:text-muted-foreground/70 focus:border-primary/50"
                    aria-label="Message the Gemini assistant"
                  />
                  {sending ? (
                    <Button
                      size="icon"
                      variant="outline"
                      onClick={() => abortRef.current?.abort()}
                      className="h-[42px] w-[42px] shrink-0 rounded-xl"
                      aria-label="Stop generating"
                    >
                      <Square className="h-4 w-4" />
                    </Button>
                  ) : (
                    <Button
                      size="icon"
                      onClick={() => void send(draft)}
                      disabled={!draft.trim() || hasKey === null}
                      className="h-[42px] w-[42px] shrink-0 rounded-xl"
                      aria-label="Send message"
                    >
                      {hasKey === null ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                    </Button>
                  )}
                </div>
                <p className="mt-1.5 text-center text-[10px] text-muted-foreground">
                  Powered by your Gemini key · off during tests · verify AI answers
                </p>
              </div>
            </>
          )}
        </section>
      )}

      {/* floating button */}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={open ? 'Close Gemini AI assistant' : 'Open Gemini AI assistant'}
        aria-expanded={open}
        className="flex h-12 w-12 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg shadow-primary/25 transition-transform hover:scale-105 active:scale-95"
      >
        {open ? <X className="h-5 w-5" /> : <Sparkles className="h-5 w-5" />}
      </button>
    </div>
  )
}
