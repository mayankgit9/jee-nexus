'use client'

// JEE NEXUS — AI Doubt Solver chat (session 16; BYO-key in session 17).
// A dedicated tutor conversation inside the Community section. History is
// client-side (localStorage) — the /api/ai-chat route is stateless.
// Students can plug in their own API key (Gemini / OpenRouter / OpenAI /
// Groq / any OpenAI-compatible endpoint) — stored only in this browser and
// sent per-request; without a key the built-in Workers AI tutor is used.

import { useEffect, useRef, useState } from 'react'
import { Bot, Send, Sparkles, Trash2, User, Loader2, AlertTriangle, KeyRound, X } from 'lucide-react'
import { MathText } from '@/components/MathText'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { useToast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'
import { loadCompanionPrefs, resolveCompanion, type WaifuDef } from '@/lib/waifu'
import { computeLevel } from '@/components/nexus/level'

const HISTORY_KEY = 'jee_ai_tutor_history_v1'
const MAX_HISTORY = 60
const BYOK_KEY = 'jee_ai_tutor_byok_v1'

interface TutorTurn {
  role: 'user' | 'assistant'
  content: string
}

interface Byok {
  provider: string // '' = built-in | gemini | openrouter | openai | groq | custom
  apiKey: string
  model: string
  baseUrl: string
}

const PROVIDERS: { value: string; label: string; hint: string; keyUrl: string; model: string }[] = [
  { value: 'gemini', label: 'Google Gemini', hint: 'Free tier available from Google AI Studio', keyUrl: 'https://aistudio.google.com/apikey', model: 'gemini-2.0-flash' },
  { value: 'openrouter', label: 'OpenRouter', hint: 'One key, many models (some free)', keyUrl: 'https://openrouter.ai/keys', model: 'google/gemini-2.0-flash-001' },
  { value: 'openai', label: 'OpenAI', hint: 'Uses the Chat Completions API', keyUrl: 'https://platform.openai.com/api-keys', model: 'gpt-4o-mini' },
  { value: 'groq', label: 'Groq', hint: 'Very fast open models, free tier', keyUrl: 'https://console.groq.com/keys', model: 'llama-3.3-70b-versatile' },
  { value: 'custom', label: 'Custom (OpenAI-compatible)', hint: 'Any /v1/chat/completions endpoint', keyUrl: '', model: '' },
]

function loadByok(): Byok {
  try {
    const raw = localStorage.getItem(BYOK_KEY)
    const v = raw ? JSON.parse(raw) : {}
    return {
      provider: typeof v.provider === 'string' ? v.provider : '',
      apiKey: typeof v.apiKey === 'string' ? v.apiKey : '',
      model: typeof v.model === 'string' ? v.model : '',
      baseUrl: typeof v.baseUrl === 'string' ? v.baseUrl : '',
    }
  } catch {
    return { provider: '', apiKey: '', model: '', baseUrl: '' }
  }
}

/** Fetch the streamed tutor reply (text/plain chunk stream). */
async function fetchTutorReply(
  history: TutorTurn[],
  byok: Byok,
  companionSlug: string,
  onDelta: (partial: string) => void
): Promise<string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (byok.provider && byok.apiKey.trim()) {
    headers['x-ai-provider'] = byok.provider
    headers['x-ai-key'] = byok.apiKey.trim()
    if (byok.model.trim()) headers['x-ai-model'] = byok.model.trim()
    if (byok.baseUrl.trim()) headers['x-ai-base-url'] = byok.baseUrl.trim()
  }
  if (companionSlug) headers['x-companion'] = companionSlug
  const res = await fetch('/api/ai-chat', {
    method: 'POST',
    headers,
    body: JSON.stringify({ messages: history.slice(-20).map((t) => ({ role: t.role, content: t.content })) }),
  })
  const contentType = res.headers.get('content-type') ?? ''
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    throw new Error(data?.error ?? `Request failed (${res.status})`)
  }
  if (!res.body || !contentType.includes('text/plain')) {
    // non-streaming JSON fallback
    const data = await res.json().catch(() => ({}))
    return String(data.reply ?? '')
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let full = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    const delta = decoder.decode(value, { stream: true })
    if (delta) {
      full += delta
      onDelta(full)
    }
  }
  return full
}

const STARTERS = [
  'Explain rotational inertia with a JEE-level example',
  'Why does the hybridisation of NH3 differ from BF3?',
  'Give me a 5-step method for definite-integral area questions',
  'Common mistakes in thermodynamics first-law problems?',
]

function loadHistory(): TutorTurn[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY)
    const arr = raw ? JSON.parse(raw) : []
    return Array.isArray(arr) ? arr.filter((t) => t && typeof t.content === 'string') : []
  } catch {
    return []
  }
}

export function AiTutorChat({ onBack }: { onBack: () => void }) {
  const { toast } = useToast()
  const [turns, setTurns] = useState<TutorTurn[]>([])
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  /** partial assistant text while streaming (null = not streaming) */
  const [streamingReply, setStreamingReply] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const composerRef = useRef<HTMLTextAreaElement | null>(null)
  const [available, setAvailable] = useState<boolean | null>(null)
  const [byok, setByok] = useState<Byok>({ provider: '', apiKey: '', model: '', baseUrl: '' })
  const [showSettings, setShowSettings] = useState(false)
  const [keyDraft, setKeyDraft] = useState('')
  const [modelDraft, setModelDraft] = useState('')
  const [baseUrlDraft, setBaseUrlDraft] = useState('')
  const byokRef = useRef<Byok>(byok)
  // 8.0: the active companion "explains doubts" — its slug rides every
  // tutor request and the server styles the tutor voice with its persona.
  const [companion, setCompanion] = useState<WaifuDef | null>(null)
  const companionRef = useRef<string>('')
  useEffect(() => {
    // level from live stats when signed in; anonymous visitors keep level 1
    // (no companion) — the API keeps XP server-side truth.
    fetch('/api/stats').then((r) => (r.ok ? r.json() : null)).then((d) => {
      const st = d?.stats
      if (st && typeof st.totalAttempts === 'number') {
        const lvl = computeLevel({ totalAttempts: st.totalAttempts, correct: st.correct ?? 0 }).level
        const w = resolveCompanion(lvl, loadCompanionPrefs())
        setCompanion(w)
        companionRef.current = w?.slug ?? ''
      }
    }).catch(() => {})
  }, [])

  useEffect(() => {
    setTurns(loadHistory())
    const b = loadByok()
    setByok(b)
    byokRef.current = b
    setKeyDraft(b.apiKey)
    setModelDraft(b.model)
    setBaseUrlDraft(b.baseUrl)
    fetch('/api/ai-chat')
      .then((r) => r.json())
      .then((d) => setAvailable(Boolean(d?.available) || Boolean(b.apiKey)))
      .catch(() => setAvailable(false))
  }, [])

  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [turns, sending, streamingReply])

  const persist = (next: TutorTurn[]) => {
    setTurns(next)
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(next.slice(-MAX_HISTORY)))
    } catch { /* storage full/blocked — session-only fallback */ }
  }

  const send = async (text?: string) => {
    const content = (text ?? draft).trim()
    if (!content || sending) return
    const next = [...turns, { role: 'user' as const, content }]
    persist(next)
    setDraft('')
    setSending(true)
    // live-updating assistant bubble while tokens stream in
    setStreamingReply('')
    try {
      const reply = await fetchTutorReply(next, byokRef.current, companionRef.current, (partial) => setStreamingReply(partial))
      setStreamingReply(null)
      persist([...next, { role: 'assistant', content: reply }])
    } catch (e) {
      setStreamingReply(null)
      toast({ title: 'Tutor unavailable', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setSending(false)
      composerRef.current?.focus()
    }
  }

  const clearAll = () => {
    persist([])
    toast({ title: 'Conversation cleared' })
  }

  const saveByok = () => {
    const next: Byok = {
      provider: byok.provider,
      apiKey: byok.provider ? keyDraft.trim() : '',
      model: byok.provider ? modelDraft.trim() : '',
      baseUrl: byok.provider ? baseUrlDraft.trim() : '',
    }
    setByok(next)
    byokRef.current = next
    try {
      localStorage.setItem(BYOK_KEY, JSON.stringify(next))
    } catch { /* storage blocked */ }
    setShowSettings(false)
    if (next.provider && next.apiKey) {
      toast({ title: `${PROVIDERS.find((p) => p.value === next.provider)?.label ?? next.provider} key saved`, description: 'Stored only in this browser and sent only with your tutor requests.' })
      setAvailable(true)
    } else {
      toast({ title: 'Using the built-in tutor' })
    }
  }

  const clearByok = () => {
    const next: Byok = { provider: '', apiKey: '', model: '', baseUrl: '' }
    setByok(next)
    byokRef.current = next
    setKeyDraft('')
    setModelDraft('')
    setBaseUrlDraft('')
    try {
      localStorage.removeItem(BYOK_KEY)
    } catch { /* ignore */ }
    toast({ title: 'Back to the built-in tutor' })
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* header */}
      <header className="flex items-center gap-3 border-b px-3 py-2.5 sm:px-4">
        <button
          type="button"
          onClick={onBack}
          className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted md:hidden"
          aria-label="Back to conversations"
        >
          <Send className="h-5 w-5 rotate-180" />
        </button>
        {companion ? (
          <span className="relative flex h-9 w-9 shrink-0 items-center justify-center">
            {/* eslint-disable-next-line @next/next/no-img-element -- static public asset */}
            <img
              src={companion.avatar}
              alt={`${companion.name} companion`}
              className="h-9 w-9 rounded-full object-cover"
              style={{ boxShadow: '0 0 0 2px color-mix(in srgb, var(--primary) 45%, transparent)' }}
            />
            <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full bg-emerald-400 ring-2 ring-card" title="AI tutor" />
          </span>
        ) : (
          <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-violet-400/90 to-fuchsia-500/90 text-foreground dark:from-violet-600/90 dark:to-fuchsia-700/90">
            <Bot className="h-4 w-4" />
            <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full bg-violet-500 ring-2 ring-card dark:bg-violet-400" title="AI tutor" />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">
            AI Doubt Solver{companion ? ` · ${companion.name}` : ''}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {byok.provider && byok.apiKey
              ? `Your ${PROVIDERS.find((p) => p.value === byok.provider)?.label ?? byok.provider} key${byok.model ? ` · ${byok.model}` : ''}`
              : available === false
                ? 'Temporarily offline'
                : companion
                  ? `${companion.name} explains your doubts — physics, chemistry, maths`
                  : 'Expert JEE Main tutor — physics, chemistry, maths'}
          </p>
        </div>
        <Button
          variant="ghost" size="sm"
          onClick={() => setShowSettings((s) => !s)}
          title="Use your own AI API key (Gemini, OpenRouter, OpenAI, Groq…)"
          className={cn('gap-1.5', byok.provider && byok.apiKey ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground')}
        >
          <KeyRound className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">AI key</span>
        </Button>
        {turns.length > 0 && (
          <Button variant="ghost" size="sm" onClick={clearAll} className="gap-1.5 text-muted-foreground">
            <Trash2 className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Clear</span>
          </Button>
        )}
      </header>

      {/* bring-your-own-key settings */}
      {showSettings && (
        <div className="border-b bg-muted/30 p-4">
          <div className="mx-auto max-w-lg space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold">Use your own AI provider</p>
              <button type="button" onClick={() => setShowSettings(false)} className="rounded-md p-1 text-muted-foreground hover:bg-muted" aria-label="Close settings">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Paste an API key from Google Gemini, OpenRouter, OpenAI, Groq or any
              OpenAI-compatible endpoint. It is stored <strong>only in this browser</strong> and sent only
              with your tutor requests. Without a key, the built-in tutor is used.
            </p>
            <div className="grid gap-1.5">
              <Label htmlFor="byok-provider" className="text-xs">Provider</Label>
              <Select
                value={byok.provider || 'builtin'}
                onValueChange={(v) => {
                  const p = v === 'builtin' ? '' : v
                  const meta = PROVIDERS.find((x) => x.value === p)
                  setByok((b) => ({ ...b, provider: p }))
                  if (!modelDraft && meta) setModelDraft(meta.model)
                }}
              >
                <SelectTrigger id="byok-provider" className="text-sm">
                  <SelectValue placeholder="Built-in tutor" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="builtin">Built-in tutor (no key needed)</SelectItem>
                  {PROVIDERS.map((p) => (
                    <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {byok.provider && PROVIDERS.find((p) => p.value === byok.provider) && (
                <p className="text-[11px] text-muted-foreground">
                  {PROVIDERS.find((p) => p.value === byok.provider)!.hint}
                  {PROVIDERS.find((p) => p.value === byok.provider)!.keyUrl && (
                    <> · <a href={PROVIDERS.find((p) => p.value === byok.provider)!.keyUrl} target="_blank" rel="noreferrer" className="underline hover:text-foreground">get a key</a></>
                  )}
                </p>
              )}
            </div>
            {byok.provider && (
              <>
                <div className="grid gap-1.5">
                  <Label htmlFor="byok-key" className="text-xs">API key</Label>
                  <Input
                    id="byok-key" type="password" autoComplete="off" spellCheck={false}
                    value={keyDraft} onChange={(e) => setKeyDraft(e.target.value)}
                    placeholder="Paste your key — stays on this device"
                    className="text-sm"
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="byok-model" className="text-xs">Model <span className="text-muted-foreground/70">(optional)</span></Label>
                  <Input
                    id="byok-model" type="text" autoComplete="off" spellCheck={false}
                    value={modelDraft} onChange={(e) => setModelDraft(e.target.value)}
                    placeholder={PROVIDERS.find((p) => p.value === byok.provider)?.model || 'model id'}
                    className="text-sm"
                  />
                </div>
                {byok.provider === 'custom' && (
                  <div className="grid gap-1.5">
                    <Label htmlFor="byok-baseurl" className="text-xs">Base URL</Label>
                    <Input
                      id="byok-baseurl" type="text" autoComplete="off" spellCheck={false}
                      value={baseUrlDraft} onChange={(e) => setBaseUrlDraft(e.target.value)}
                      placeholder="https://your-endpoint.example.com/v1"
                      className="text-sm"
                    />
                  </div>
                )}
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button size="sm" onClick={saveByok} disabled={!keyDraft.trim()} className="h-8">Save key</Button>
                  <Button size="sm" variant="ghost" onClick={clearByok} className="h-8 text-muted-foreground">Use built-in tutor</Button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* messages */}
      <div ref={listRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        {available === false && (
          <div className="mx-auto flex max-w-md items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <p>The tutor service is being configured. Your conversation is saved locally and will work once it&apos;s back.</p>
          </div>
        )}
        {turns.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-violet-500/10">
              <Sparkles className="h-7 w-7 text-violet-500 dark:text-violet-400" />
            </div>
            <div>
              <p className="font-semibold">Ask anything about JEE Main</p>
              <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
                Step-by-step solutions, concept explanations, mistake analysis — with proper math rendering.
              </p>
            </div>
            <div className="grid w-full max-w-md gap-2 sm:grid-cols-2">
              {STARTERS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => void send(s)}
                  className="rounded-xl border border-border bg-background/60 p-3 text-left text-xs transition-colors hover:border-violet-400/50 hover:bg-violet-500/5"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {turns.map((t, i) => (
          <div key={i} className={cn('flex w-full gap-2.5', t.role === 'user' ? 'justify-end' : 'justify-start')}>
            {t.role === 'assistant' && (
              <span className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-violet-500/15 text-violet-600 dark:text-violet-300">
                <Bot className="h-3.5 w-3.5" />
              </span>
            )}
            <div
              className={cn(
                'max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed sm:max-w-[75%]',
                t.role === 'user'
                  ? 'rounded-br-md bg-primary text-primary-foreground'
                  : 'rounded-bl-md border bg-background'
              )}
            >
              {t.role === 'user' ? (
                <p className="whitespace-pre-wrap break-words">{t.content}</p>
              ) : (
                <MathText text={t.content} className="[&>*:first-child]:mt-0 [&>*:last-child]:mb-0" />
              )}
            </div>
            {t.role === 'user' && (
              <span className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
                <User className="h-3.5 w-3.5" />
              </span>
            )}
          </div>
        ))}
        {sending && streamingReply !== null && (
          <div className="flex gap-2.5">
            <span className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-violet-500/15 text-violet-600 dark:text-violet-300">
              <Bot className="h-3.5 w-3.5" />
            </span>
            <div className="max-w-[85%] rounded-2xl rounded-bl-md border bg-background px-3.5 py-2.5 text-sm leading-relaxed sm:max-w-[75%]">
              {streamingReply.trim()
                ? <MathText text={streamingReply} className="[&>*:first-child]:mt-0 [&>*:last-child]:mb-0" />
                : (
                  <span className="flex items-center gap-1.5 py-1">
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground/60 [animation-delay:0ms]" />
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground/60 [animation-delay:150ms]" />
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground/60 [animation-delay:300ms]" />
                  </span>
                )}
            </div>
          </div>
        )}
        {sending && streamingReply === null && (
          <div className="flex gap-2.5">
            <span className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-violet-500/15 text-violet-600 dark:text-violet-300">
              <Bot className="h-3.5 w-3.5" />
            </span>
            <div className="flex items-center gap-1.5 rounded-2xl rounded-bl-md border bg-background px-4 py-3">
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground/60 [animation-delay:0ms]" />
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground/60 [animation-delay:150ms]" />
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground/60 [animation-delay:300ms]" />
            </div>
          </div>
        )}
      </div>

      {/* composer */}
      <div className="border-t p-3">
        <div className="flex items-end gap-2">
          <textarea
            ref={composerRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void send()
              }
            }}
            rows={Math.min(4, draft.split('\n').length)}
            placeholder="Ask a doubt — e.g. why is angular momentum conserved here?"
            className="max-h-28 min-h-[42px] flex-1 resize-none rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm outline-none transition-colors placeholder:text-muted-foreground/70 focus:border-violet-400/60"
            aria-label="Message the AI tutor"
          />
          <Button
            onClick={() => void send()}
            disabled={sending || !draft.trim()}
            size="icon"
            className="h-[42px] w-[42px] shrink-0 rounded-xl bg-violet-600 hover:bg-violet-500 dark:bg-violet-500 dark:hover:bg-violet-400"
            aria-label="Send message"
          >
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </Button>
        </div>
        <p className="mt-1.5 text-center text-[11px] text-muted-foreground">
          AI-generated explanations — verify against your textbooks. History stays on this device.
        </p>
      </div>
    </div>
  )
}
