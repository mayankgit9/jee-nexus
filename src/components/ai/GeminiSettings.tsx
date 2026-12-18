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
      className="rounded-lg border border-border/60 px-4 py-3 text-sm"
    >
      <div className="flex items-center gap-2">
        <Sparkles className="h-4 w-4 text-primary" />
        <span className="font-semibold">Settings · Gemini AI Assistant</span>
        {info?.hasKey && !editing && (
          <span className="ml-auto inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="h-3 w-3" /> Key saved
          </span>
        )}
      </div>
      <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
        Powers the floating AI assistant (available everywhere except during a test). Get a free
        key from{' '}
        <a
          href="https://aistudio.google.com/apikey"
          target="_blank"
          rel="noopener noreferrer"
          className="text-primary hover:underline"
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
        <div className="mt-3 space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="gemini-api-key" className="flex items-center gap-1.5 text-xs">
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
                className="pr-10 font-mono text-xs"
              />
              <button
                type="button"
                onClick={() => setShowDraft((s) => !s)}
                className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label={showDraft ? 'Hide API key' : 'Show API key'}
              >
                {showDraft ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="gemini-model" className="text-xs">Model (optional)</Label>
            <Input
              id="gemini-model"
              value={draftModel}
              onChange={(e) => setDraftModel(e.target.value)}
              placeholder={DEFAULT_GEMINI_MODEL}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              className="font-mono text-xs"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy || !draftKey.trim()} onClick={() => void save(false)}>
              {busy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
              Save key
            </Button>
            <Button size="sm" variant="outline" disabled={busy || !draftKey.trim()} onClick={() => void save(true)}>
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
        <div className="mt-3 space-y-3">
          <div className="flex min-w-0 items-center gap-2 rounded-md border border-border/60 bg-muted/30 px-3 py-2">
            <KeyRound className="h-3.5 w-3.5 shrink-0 text-primary" />
            <span className="min-w-0 flex-1 truncate font-mono text-xs" title={revealed ?? undefined}>
              {revealed ?? `••••••••••••${info.last4 ?? ''}`}
            </span>
            <button
              type="button"
              onClick={() => void toggleReveal()}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              aria-label={revealed ? 'Hide API key' : 'Show API key'}
            >
              {revealed ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          <p className="text-xs text-muted-foreground">
            Model: <span className="font-mono text-foreground">{info.model}</span>
            {!info.encrypted && (
              <span className="text-amber-700 dark:text-amber-400">
                {' '}· stored unencrypted on this device (secure storage unavailable here)
              </span>
            )}
          </p>
          <div className="flex flex-wrap gap-2">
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
              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Remove
            </Button>
          </div>
        </div>
      )}

      {test.status === 'ok' && (
        <p className="mt-3 flex items-start gap-1.5 text-xs text-emerald-700 dark:text-emerald-300" role="status">
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {test.message}
        </p>
      )}
      {test.status === 'error' && (
        <p className={cn('mt-3 flex items-start gap-1.5 text-xs text-destructive')} role="alert">
          <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {test.message}
        </p>
      )}
    </div>
  )
}
