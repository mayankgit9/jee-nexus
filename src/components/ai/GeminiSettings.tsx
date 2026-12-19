'use client'

// JEE NEXUS — Settings: Gemini API key for the AI assistant.
// Local-only storage (AES-GCM encrypted in this browser — see
// src/lib/geminiKey.ts). Rendered inside Profile/Settings for both
// signed-in and guest students, since the key is per-device, not
// per-account.

import { useEffect, useRef, useState } from 'react'
import {
  CheckCircle2, Eye, EyeOff, KeyRound, Loader2, PlugZap, Sparkles, Trash2, XCircle,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'
import {
  DEFAULT_GEMINI_MODEL,
  ensureGeminiKeyMigrated,
  getGeminiKeyInfo,
  loadGeminiKey,
  removeGeminiKey,
  saveGeminiKey,
  subscribeGeminiKey,
  testGeminiKey,
  type GeminiKeyInfo,
} from '@/lib/geminiKey'

type TestState = { status: 'idle' | 'testing' | 'ok' | 'error'; message?: string }

export function GeminiSettings() {
  const [info, setInfo] = useState<GeminiKeyInfo | null>(null)
  const [editing, setEditing] = useState(false)
  const [draftKey, setDraftKey] = useState('')
  const [draftModel, setDraftModel] = useState(DEFAULT_GEMINI_MODEL)
  const [showDraft, setShowDraft] = useState(false)
  const [revealed, setRevealed] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [test, setTest] = useState<TestState>({ status: 'idle' })
  const rootRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    let alive = true
    const refresh = () => {
      if (alive) setInfo(getGeminiKeyInfo())
    }
    refresh()
    void ensureGeminiKeyMigrated().then(refresh)
    const unsub = subscribeGeminiKey(refresh)
    // Arriving via the assistant's "Open Settings" CTA (#/settings):
    // bring the card into view instead of leaving it below the fold.
    if (window.location.hash.startsWith('#/settings')) {
      const t = setTimeout(
        () => rootRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
        350
      )
      return () => {
        alive = false
        unsub()
        clearTimeout(t)
      }
    }
    return () => {
      alive = false
      unsub()
    }
  }, [])

  const startEdit = () => {
    setDraftKey('')
    setDraftModel(info?.model ?? DEFAULT_GEMINI_MODEL)
    setShowDraft(false)
    setTest({ status: 'idle' })
    setEditing(true)
  }

  const save = async (thenTest: boolean) => {
    const key = draftKey.trim()
    if (!key || busy) return
    setBusy(true)
    try {
      const next = await saveGeminiKey(key, draftModel)
      setInfo(next)
      setEditing(false)
      setDraftKey('')
      setRevealed(null)
      toast({ title: 'Gemini API key saved', description: `Stored encrypted in this browser (••••${next.last4}).` })
      if (thenTest) await runTest(key, draftModel.trim() || DEFAULT_GEMINI_MODEL)
    } catch (e) {
      toast({ title: 'Could not save key', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const runTest = async (key: string, model: string) => {
    setTest({ status: 'testing' })
    try {
      const r = await testGeminiKey(key, model)
      setTest(
        r.ok
          ? { status: 'ok', message: `Connected — ${r.model} responded.` }
          : { status: 'error', message: r.error ?? 'Key test failed.' }
      )
    } catch {
      setTest({ status: 'error', message: 'Could not reach the server to test the key.' })
    }
  }

  const testSaved = async () => {
    if (busy) return
    setBusy(true)
    try {
      const loaded = await loadGeminiKey()
      if (!loaded) {
        setTest({
          status: 'error',
          message: 'Saved key could not be decrypted on this device (browser storage was cleared?). Paste it again.',
        })
        return
      }
      await runTest(loaded.key, loaded.model)
    } finally {
      setBusy(false)
    }
  }

  const toggleReveal = async () => {
    if (revealed) {
      setRevealed(null)
      return
    }
    const loaded = await loadGeminiKey()
    if (loaded) setRevealed(loaded.key)
    else toast({ title: 'Could not decrypt the saved key', description: 'Paste it again to replace it.', variant: 'destructive' })
  }

  const remove = () => {
    removeGeminiKey()
    setInfo(getGeminiKeyInfo())
    setRevealed(null)
    setEditing(false)
    setTest({ status: 'idle' })
    toast({ title: 'Gemini API key removed', description: 'Deleted from this browser.' })
  }

  return (
    <div
      ref={rootRef}
      id="gemini-settings"
      className="relative overflow-hidden rounded-[1.75rem] border border-border/70 bg-gradient-to-br from-primary/[0.08] via-card/85 to-subj-physics/[0.06] p-5 text-sm shadow-[var(--shadow-card)] backdrop-blur-xl before:absolute before:inset-x-8 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-primary/60 before:to-transparent before:content-[''] sm:p-6"
    >
      <div className="flex flex-wrap items-center gap-2.5">
        <span aria-hidden className="flex size-10 items-center justify-center rounded-2xl bg-[image:var(--nx-grad)] text-white shadow-[0_10px_24px_-10px] shadow-primary/70"><Sparkles className="h-4.5 w-4.5" /></span>
        <span className="font-display text-base font-semibold tracking-tight">Settings · Gemini AI Assistant</span>
        {info?.hasKey && !editing && (
          <span className="ml-auto inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-200">
            <CheckCircle2 className="h-3 w-3" /> Key saved
          </span>
        )}
      </div>
      <p className="mt-3 text-xs leading-[1.75] text-muted-foreground">
        Powers the floating AI assistant (available everywhere except during a test). Get a free
        key from{' '}
        <a
          href="https://aistudio.google.com/apikey"
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-primary underline decoration-primary/40 underline-offset-2 transition hover:decoration-primary"
        >
          Google AI Studio
        </a>
        . Your key is stored <strong className="text-foreground">only in this browser</strong>{' '}
        (encrypted at rest), sent per-request over HTTPS through the JEE NEXUS server to Google,
        and never stored or logged on our server. It does not sync across devices.
      </p>

      {info === null ? (
        <p className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…
        </p>
      ) : editing || !info.hasKey ? (
        <div className="mt-5 space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="gemini-api-key" className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.13em] text-muted-foreground">
              <KeyRound className="h-3.5 w-3.5 text-primary" /> Gemini API key
            </Label>
            <div className="relative">
              <Input
                id="gemini-api-key"
                type={showDraft ? 'text' : 'password'}
                value={draftKey}
                onChange={(e) => setDraftKey(e.target.value)}
                placeholder="Paste your Gemini API key (AIza…)"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                className="h-12 rounded-2xl border-border/80 bg-background/65 pl-4 pr-12 font-mono text-[13px] backdrop-blur placeholder:text-muted-foreground/70"
              />
              <button
                type="button"
                onClick={() => setShowDraft((s) => !s)}
                className="absolute right-1.5 top-1/2 flex size-9 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                aria-label={showDraft ? 'Hide API key' : 'Show API key'}
              >
                {showDraft ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="gemini-model" className="text-[11px] font-semibold uppercase tracking-[0.13em] text-muted-foreground">Model (optional)</Label>
            <Input
              id="gemini-model"
              value={draftModel}
              onChange={(e) => setDraftModel(e.target.value)}
              placeholder={DEFAULT_GEMINI_MODEL}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              className="h-12 rounded-2xl border-border/80 bg-background/65 px-4 font-mono text-[13px] backdrop-blur placeholder:text-muted-foreground/70"
            />
          </div>
          <div className="flex flex-wrap gap-2.5 [&>button]:h-11 [&>button]:rounded-full [&>button]:px-5">
            <Button size="sm" disabled={busy || !draftKey.trim()} onClick={() => void save(false)} className="bg-[image:var(--nx-grad)] text-white shadow-[0_12px_30px_-12px] shadow-primary/60 hover:brightness-110">
              {busy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
              Save key
            </Button>
            <Button size="sm" variant="outline" disabled={busy || !draftKey.trim()} onClick={() => void save(true)} className="border-primary/40 bg-background/60 text-primary backdrop-blur hover:bg-primary/[0.09] hover:text-primary">
              <PlugZap className="mr-1.5 h-3.5 w-3.5" /> Save &amp; test connection
            </Button>
            {info.hasKey && (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEditing(false)}>
                Cancel
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div className="mt-5 space-y-4">
          <div className="flex min-w-0 items-center gap-2.5 rounded-2xl border border-border/70 bg-background/60 py-2 pl-4 pr-2 backdrop-blur">
            <KeyRound className="h-3.5 w-3.5 shrink-0 text-primary" />
            <span className="min-w-0 flex-1 truncate font-mono text-[13px] tracking-wide" title={revealed ?? undefined}>
              {revealed ?? `••••••••••••${info.last4 ?? ''}`}
            </span>
            <button
              type="button"
              onClick={() => void toggleReveal()}
              className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
              aria-label={revealed ? 'Hide API key' : 'Show API key'}
            >
              {revealed ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          <p className="inline-flex flex-wrap items-center gap-1.5 rounded-full border border-border/70 bg-background/50 px-3 py-1.5 text-xs text-muted-foreground backdrop-blur">
            Model: <span className="font-mono text-foreground">{info.model}</span>
            {!info.encrypted && (
              <span className="text-amber-700 dark:text-amber-400">
                {' '}· stored unencrypted on this device (secure storage unavailable here)
              </span>
            )}
          </p>
          <div className="flex flex-wrap gap-2.5 [&>button]:h-11 [&>button]:rounded-full [&>button]:px-5">
            <Button size="sm" variant="outline" disabled={busy || test.status === 'testing'} onClick={() => void testSaved()}>
              {test.status === 'testing'
                ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                : <PlugZap className="mr-1.5 h-3.5 w-3.5" />}
              Test connection
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={startEdit}>
              Replace key
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={remove}
              className="text-rose-600 hover:bg-rose-500/10 hover:text-rose-700 dark:text-rose-300 dark:hover:text-rose-200"
            >
              <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Remove
            </Button>
          </div>
        </div>
      )}

      {test.status === 'ok' && (
        <p className="mt-4 flex items-start gap-2 rounded-2xl border border-emerald-500/30 bg-emerald-500/[0.09] px-4 py-3 text-xs font-medium leading-relaxed text-emerald-700 dark:text-emerald-200" role="status">
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {test.message}
        </p>
      )}
      {test.status === 'error' && (
        <p className={cn('mt-4 flex items-start gap-2 rounded-2xl border border-rose-500/30 bg-rose-500/[0.09] px-4 py-3 text-xs font-medium leading-relaxed text-rose-700 dark:text-rose-200')} role="alert">
          <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {test.message}
        </p>
      )}
    </div>
  )
}
