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
  Bot, KeyRound, Lightbulb, ListChecks, Loader2, RotateCcw, Send, Settings,
  Sigma, Sparkles, Square, Trash2, User, X,
} from 'lucide-react'
import { MathText } from '@/components/MathText'
import { Button } from '@/components/ui/button'
import { navigate } from '@/lib/client'
import { getAiContext, setAiInTest, useAiContext } from '@/lib/aiContext'
import {
  ensureAiKeysMigrated, getActiveAiKeyInfo, subscribeAiKeys,
} from '@/lib/aiKeys'
import { AiStreamError, streamAiReply, type AiStreamStatus } from '@/lib/aiStream'
import { useLanguage } from '@/lib/i18n'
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
  if (document.querySelector('[data-jee-in-test]')) return true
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

interface FailedAsk {
  history: Turn[]
  action: Action
  snapshot: ReturnType<typeof getAiContext>
}

export function GeminiAssistant() {
  const { t } = useLanguage()
  const ctx = useAiContext()
  const [open, setOpen] = useState(false)
  const [hasKey, setHasKey] = useState<boolean | null>(null)
  const [turns, setTurns] = useState<Turn[]>([])
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [streaming, setStreaming] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<AiStreamStatus | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const [partial, setPartial] = useState<string | null>(null)
  const [failedAsk, setFailedAsk] = useState<FailedAsk | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const streamingRef = useRef('')
  const listRef = useRef<HTMLDivElement | null>(null)

  // key presence (metadata only — the key itself is loaded per request)
  useEffect(() => {
    const refresh = () => setHasKey(!!getActiveAiKeyInfo())
    refresh()
    void ensureAiKeysMigrated().then(refresh)
    return subscribeAiKeys(refresh)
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
      setStatus(null)
    }
  }, [ctx.inTest])

  // elapsed-seconds progress while waiting for / streaming a reply
  useEffect(() => {
    if (!sending) { setElapsed(0); return }
    const started = Date.now()
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000)
    return () => clearInterval(id)
  }, [sending])

  // keep the latest message in view
  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [turns, streaming, open])

  const send = useCallback(
    async (text: string, action: Action = 'chat', retryOf?: FailedAsk) => {
      const content = text.trim()
      if ((!content && !retryOf) || sending) return
      const snapshot = retryOf?.snapshot ?? getAiContext()
      // In-test lockout checked fresh even on retry (server also 403s).
      if (getAiContext().inTest) return
      setError(null)
      setPartial(null)
      setFailedAsk(null)
      // On retry the user turn is already in history — never duplicate it.
      const history: Turn[] = retryOf ? retryOf.history : [...turns, { role: 'user', content }]
      if (!retryOf) {
        persist(history)
        setDraft('')
      }
      setSending(true)
      streamingRef.current = ''
      setStreaming('')
      setStatus(null)
      const controller = new AbortController()
      abortRef.current = controller
      try {
        const full = await streamAiReply({
          url: '/api/ai-assistant',
          signal: controller.signal,
          onStatus: setStatus,
          onDelta: (fullText) => { streamingRef.current = fullText; setStreaming(fullText) },
          body: {
            messages: history.slice(-20),
            action,
            context: {
              page: snapshot.page,
              pageLabel: snapshot.pageLabel,
              inTest: snapshot.inTest,
              question: snapshot.question,
            },
          },
        })
        persist([...history, { role: 'assistant', content: full }])
      } catch (e) {
        if ((e as Error)?.name === 'AbortError') {
          // User pressed Stop (or a test started): keep whatever arrived.
          if (streamingRef.current.trim()) {
            persist([...history, { role: 'assistant', content: streamingRef.current }])
          }
        } else {
          const err = e as AiStreamError
          if (err.code === 'no-key') setHasKey(false)
          if (err.partial?.trim()) setPartial(err.partial)
          setError(
            err.partial?.trim()
              ? `${t('ai.cutOff')} ${err.message}`
              : err.message || 'Something went wrong — try again.'
          )
          // Retry re-asks the exact same history/action/context.
          if (err.code !== 'no-key') setFailedAsk({ history, action, snapshot })
        }
      } finally {
        abortRef.current = null
        setSending(false)
        setStreaming(null)
        setStatus(null)
      }
    },
    [sending, turns, persist, t]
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
    <div className="fixed bottom-[6.5rem] right-3 z-50 flex flex-col items-end gap-3 sm:right-4 lg:bottom-6 lg:right-6">
      {open && (
        <section
          aria-label="AI assistant"
          className="flex h-[min(640px,calc(100dvh-10rem))] w-[min(410px,calc(100vw-2rem))] flex-col overflow-hidden rounded-[1.9rem] border border-border/80 bg-card/90 shadow-[0_36px_90px_-28px] shadow-black/70 ring-1 ring-inset ring-white/10 backdrop-blur-2xl"
        >
          {/* header */}
          <header className="relative flex items-center gap-2.5 border-b border-border/70 bg-gradient-to-r from-primary/[0.13] via-transparent to-subj-physics/[0.1] px-4 py-3.5">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-[image:var(--nx-grad)] text-white shadow-[0_10px_24px_-10px] shadow-primary/80">
              <Sparkles className="h-4.5 w-4.5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-display text-[15px] font-semibold leading-tight tracking-tight">AI Assistant</p>
              <p className="truncate text-[11px] text-muted-foreground" title={q ? `${q.subject} · ${q.chapter}` : ctx.pageLabel}>
                {q
                  ? `Seeing this question · ${q.subject}${q.chapter ? ` · ${q.chapter}` : ''}${q.submitted ? ' · submitted' : ''}`
                  : ctx.pageLabel || 'Ask any JEE doubt'}
              </p>
            </div>
            {turns.length > 0 && (
              <button
                type="button"
                onClick={() => { persist([]); setError(null); setPartial(null); setFailedAsk(null) }}
                className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                aria-label="Clear chat history"
                title="Clear chat"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => { setOpen(false); navigate('/settings') }}
              className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
              aria-label="AI assistant settings"
              title="Settings"
            >
              <Settings className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
              aria-label="Close AI assistant"
            >
              <X className="h-4 w-4" />
            </button>
          </header>

          {hasKey === false ? (
            /* setup CTA */
            <div className="relative flex flex-1 flex-col items-center justify-center gap-3 overflow-hidden px-7 text-center">
              <div aria-hidden className="pointer-events-none absolute left-1/2 top-10 h-32 w-56 -translate-x-1/2 rounded-full bg-primary/15 blur-3xl" />
              <span className="relative flex size-16 items-center justify-center rounded-[1.4rem] bg-gradient-to-br from-primary/25 to-subj-physics/15 text-primary ring-1 ring-inset ring-primary/35">
                <KeyRound className="h-6 w-6" />
              </span>
              <p className="relative font-display text-lg font-semibold tracking-tight">Add your AI API key</p>
              <p className="relative text-xs leading-[1.75] text-muted-foreground">
                The assistant runs on your own API key (Gemini, OpenAI, Groq, OpenRouter…) and can see the question
                you&apos;re on. It stays stored only in this browser — and it switches
                itself off while you&apos;re giving a test.
              </p>
              <Button
                size="sm"
                className="relative mt-2 h-11 rounded-full px-6 bg-[image:var(--nx-grad)] text-white shadow-[0_12px_30px_-12px] shadow-primary/60 hover:brightness-110"
                onClick={() => { setOpen(false); navigate('/settings') }}
              >
                Open Settings
              </Button>
            </div>
          ) : (
            <>
              {/* messages */}
              <div ref={listRef} className="flex-1 space-y-3.5 overflow-y-auto bg-gradient-to-b from-primary/[0.045] via-transparent to-subj-physics/[0.04] px-4 py-4">
                {turns.length === 0 && !streaming && (
                  <div className="mx-auto max-w-[290px] space-y-2.5 rounded-[1.5rem] border border-dashed border-border/80 bg-background/45 px-5 py-6 text-center backdrop-blur">
                    <p className="font-display text-base font-semibold tracking-tight">
                      {q ? 'Stuck on this question?' : 'Ask any JEE doubt'}
                    </p>
                    <p className="relative text-xs leading-[1.75] text-muted-foreground">
                      {q
                        ? 'I can see the question on your screen. Ask for a hint, the formula, or a full explanation.'
                        : 'Open a practice or PYQ question and I’ll see it automatically — or just ask a concept doubt.'}
                    </p>
                  </div>
                )}
                {turns.map((t, i) => (
                  <div key={i} className={cn('flex w-full gap-2', t.role === 'user' ? 'justify-end' : 'justify-start')}>
                    {t.role === 'assistant' && (
                      <span className="mt-1 flex size-7 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary/25 to-subj-physics/15 text-primary ring-1 ring-inset ring-primary/30">
                        <Bot className="h-3.5 w-3.5" />
                      </span>
                    )}
                    <div
                      className={cn(
                        'max-w-[85%] rounded-[1.3rem] px-3.5 py-2.5 text-sm leading-[1.7]',
                        t.role === 'user'
                          ? 'rounded-br-md bg-[image:var(--nx-grad)] text-white shadow-[0_14px_30px_-16px] shadow-primary/80'
                          : 'rounded-bl-md border border-border/80 bg-background/70 shadow-sm backdrop-blur'
                      )}
                    >
                      {t.role === 'user' ? (
                        <p className="whitespace-pre-wrap break-words">{t.content}</p>
                      ) : (
                        <MathText text={t.content} className="[&>*:first-child]:mt-0 [&>*:last-child]:mb-0" />
                      )}
                    </div>
                    {t.role === 'user' && (
                      <span className="mt-1 flex size-7 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 ring-1 ring-inset ring-amber-500/30 dark:text-amber-300">
                        <User className="h-3.5 w-3.5" />
                      </span>
                    )}
                  </div>
                ))}
                {sending && (
                  <div className="flex gap-2">
                    <span className="mt-1 flex size-7 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary/25 to-subj-physics/15 text-primary ring-1 ring-inset ring-primary/30">
                      <Bot className="h-3.5 w-3.5" />
                    </span>
                    <div className="max-w-[85%] rounded-[1.3rem] rounded-bl-md border border-border/80 bg-background/70 px-3.5 py-2.5 text-sm leading-[1.7] shadow-sm backdrop-blur">
                      {streaming?.trim() ? (
                        <>
                          <MathText text={streaming} className="[&>*:first-child]:mt-0 [&>*:last-child]:mb-0" />
                          <span className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground" aria-live="polite">
                            <span aria-hidden className="inline-block h-3.5 w-[2px] animate-pulse bg-primary motion-reduce:animate-none" />
                            {t('ai.typing')}
                          </span>
                        </>
                      ) : (
                        <span className="flex flex-col gap-1.5 py-1" aria-live="polite">
                          <span className="flex items-center gap-2">
                            <span className="flex items-center gap-1" aria-hidden>
                              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary [animation-delay:0ms] motion-reduce:animate-none" />
                              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-subj-physics [animation-delay:150ms] motion-reduce:animate-none" />
                              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-amber-400 [animation-delay:300ms] motion-reduce:animate-none" />
                            </span>
                            <span className="text-xs text-muted-foreground">
                              {status?.phase === 'next-key'
                                ? t('ai.tryingNextKey', { label: status.keyLabel })
                                : elapsed >= 15
                                  ? t('ai.stillWorking')
                                  : t('ai.thinking')}
                              {elapsed > 0 && <> · {t('ai.elapsed', { s: elapsed })}</>}
                            </span>
                          </span>
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {partial && !sending && (
                <div className="mx-3 mb-1 max-h-40 overflow-y-auto rounded-2xl border border-border/80 bg-background/70 px-4 py-2.5 text-sm leading-[1.7] opacity-80">
                  <MathText text={partial} className="[&>*:first-child]:mt-0 [&>*:last-child]:mb-0" />
                </div>
              )}
              {error && (
                <div className="mx-3 mb-1 rounded-2xl border border-rose-500/30 bg-rose-500/[0.1] px-4 py-2.5 text-xs font-medium leading-relaxed text-rose-700 dark:text-rose-200" role="alert">
                  <p>{error}</p>
                  {failedAsk && !sending && (
                    <div className="mt-2 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void send('', failedAsk.action, failedAsk)}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-rose-500/15 px-3.5 py-1.5 text-[11px] font-bold text-rose-700 transition hover:bg-rose-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/60 dark:text-rose-100"
                      >
                        <RotateCcw className="h-3 w-3" /> {t('common.retry')}
                      </button>
                      <span className="text-[11px] font-normal opacity-80">{t('ai.retryHint')}</span>
                    </div>
                  )}
                </div>
              )}

              {/* quick actions */}
              <div className="flex flex-wrap gap-1.5 border-t border-border/60 px-3.5 pt-3">
                {quickActions.map((a) => (
                  <button
                    key={a.action}
                    type="button"
                    disabled={a.disabled || sending || hasKey === null}
                    title={a.title}
                    onClick={() => void send(a.prompt, a.action)}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-border/80 bg-background/55 px-3 py-1.5 text-[11px] font-semibold text-muted-foreground backdrop-blur transition-all duration-200 motion-safe:hover:-translate-y-px hover:border-primary/50 hover:bg-primary/[0.09] hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:translate-y-0"
                  >
                    <a.icon className="h-3 w-3" /> {a.label}
                  </button>
                ))}
              </div>

              {/* composer */}
              <div className="p-3.5 pt-2.5">
                <div className="flex items-end gap-1.5 rounded-[1.6rem] border border-border/80 bg-background/65 p-1.5 shadow-[var(--shadow-card)] backdrop-blur-xl transition focus-within:border-primary/55 focus-within:ring-4 focus-within:ring-primary/15">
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
                    className="max-h-28 min-h-[44px] flex-1 resize-none rounded-[1.3rem] border-0 bg-transparent px-3.5 py-3 text-sm leading-relaxed outline-none placeholder:text-muted-foreground/70 focus:ring-0"
                    aria-label="Message the AI assistant"
                  />
                  {sending ? (
                    <Button
                      size="icon"
                      variant="outline"
                      onClick={() => abortRef.current?.abort()}
                      className="size-11 shrink-0 rounded-full border-rose-500/40 bg-rose-500/[0.08] text-rose-600 hover:bg-rose-500/[0.15] hover:text-rose-700 dark:text-rose-300"
                      aria-label="Stop generating"
                    >
                      <Square className="h-4 w-4" />
                    </Button>
                  ) : (
                    <Button
                      size="icon"
                      onClick={() => void send(draft)}
                      disabled={!draft.trim() || hasKey === null}
                      className="size-11 shrink-0 rounded-full bg-[image:var(--nx-grad)] text-white shadow-[0_12px_30px_-12px] shadow-primary/60 hover:brightness-110"
                      aria-label="Send message"
                    >
                      {hasKey === null ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                    </Button>
                  )}
                </div>
                <p className="mt-2 text-center text-[10px] tracking-wide text-muted-foreground">
                  Powered by your selected API key · off during tests · verify AI answers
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
        aria-label={open ? 'Close AI assistant' : 'Open AI assistant'}
        aria-expanded={open}
        className="group relative flex size-12 items-center justify-center rounded-full lg:size-14 bg-[image:var(--nx-grad)] text-white shadow-[0_18px_40px_-14px] shadow-primary/80 ring-1 ring-inset ring-white/25 transition-transform duration-200 motion-safe:hover:scale-105 motion-safe:active:scale-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/40"
      >
        {open ? <X className="h-5.5 w-5.5" /> : <Sparkles className="h-5.5 w-5.5 transition-transform duration-300 motion-safe:group-hover:rotate-12" />}
        {!open && hasKey && <span aria-hidden className="absolute right-0.5 top-0.5 size-3 rounded-full border-2 border-background bg-amber-400 shadow-[0_0_10px_2px] shadow-amber-400/60" />}
      </button>
    </div>
  )
}
