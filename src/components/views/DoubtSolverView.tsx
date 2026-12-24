'use client'

// JEE NEXUS — Photo Doubt Solver: upload a photo of a question, Gemini
// (student's own key from Settings) transcribes + solves it step by step.
// The photo is downscaled in-browser, sent once to /api/ai-assistant/image
// and never stored. Off during tests: this view checks the global in-test
// flag, and the server 403s on it plus any live attempt / peer-room seat.
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Camera, ImagePlus, KeyRound, Lightbulb, ListChecks, Loader2, RotateCcw,
  Sparkles, Square, X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { MathText } from '@/components/MathText'
import { PageHeader } from '@/components/nexus/PageHeader'
import { navigate } from '@/lib/client'
import { useAiContext } from '@/lib/aiContext'
import {
  ensureGeminiKeyMigrated,
  getGeminiKeyInfo,
  loadGeminiKey,
  subscribeGeminiKey,
} from '@/lib/geminiKey'
import { cn } from '@/lib/utils'

const MAX_DIMENSION = 1600

interface PreparedImage {
  mimeType: 'image/jpeg'
  data: string // base64, no prefix
  previewUrl: string
  name: string
}

/** Downscale to ≤1600px JPEG in-browser: keeps handwriting legible, cuts
 *  upload + Gemini token cost, and normalizes HEIC-ish inputs the browser
 *  can decode. Falls back to the raw file if canvas decoding fails. */
async function prepareImage(file: File): Promise<PreparedImage> {
  const bitmap = await createImageBitmap(file).catch(() => null)
  if (!bitmap) throw new Error('That image could not be read — try a JPG or PNG photo.')
  const scale = Math.min(1, MAX_DIMENSION / Math.max(bitmap.width, bitmap.height))
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Image processing is not available in this browser.')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, width, height)
  ctx.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()
  const dataUrl = canvas.toDataURL('image/jpeg', 0.88)
  return {
    mimeType: 'image/jpeg',
    data: dataUrl.split(',')[1] ?? '',
    previewUrl: dataUrl,
    name: file.name,
  }
}

export function DoubtSolverView() {
  const ctx = useAiContext()
  const [hasKey, setHasKey] = useState<boolean | null>(null)
  const [image, setImage] = useState<PreparedImage | null>(null)
  const [prompt, setPrompt] = useState('')
  const [mode, setMode] = useState<'solve' | 'hint'>('solve')
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [streaming, setStreaming] = useState('')
  const [answer, setAnswer] = useState('')
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    const refresh = () => setHasKey(getGeminiKeyInfo().hasKey)
    refresh()
    void ensureGeminiKeyMigrated().then(refresh)
    return subscribeGeminiKey(refresh)
  }, [])

  useEffect(() => () => abortRef.current?.abort(), [])

  const pickFile = useCallback(async (file: File | undefined | null) => {
    if (!file) return
    if (!file.type.startsWith('image/')) {
      setError('Choose an image file — a photo or screenshot of the question.')
      return
    }
    setError(null)
    try {
      setImage(await prepareImage(file))
      setAnswer('')
      setStreaming('')
    } catch (e) {
      setError((e as Error).message)
    }
  }, [])

  const solve = useCallback(async () => {
    if (!image || busy) return
    if (ctx.inTest) {
      setError('The doubt solver is disabled while you are giving a test.')
      return
    }
    setError(null)
    const loaded = await loadGeminiKey()
    if (!loaded) {
      setHasKey(false)
      setError('No Gemini API key found on this device. Add one in Settings first.')
      return
    }
    setBusy(true)
    setAnswer('')
    setStreaming('')
    const controller = new AbortController()
    abortRef.current = controller
    try {
      const res = await fetch('/api/ai-assistant/image', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-gemini-key': loaded.key,
          'x-gemini-model': loaded.model,
        },
        signal: controller.signal,
        body: JSON.stringify({
          image: { mimeType: image.mimeType, data: image.data },
          prompt: prompt.trim() || undefined,
          mode,
          context: { inTest: ctx.inTest },
        }),
      })
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(data.error ?? `Request failed (${res.status})`)
      }
      let full = ''
      if (res.body) {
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
      }
      if (!full.trim()) throw new Error('Gemini returned an empty reply — try a clearer photo.')
      setAnswer(full)
      setStreaming('')
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') setError((e as Error).message || 'Something went wrong — try again.')
    } finally {
      abortRef.current = null
      setBusy(false)
    }
  }, [image, busy, ctx.inTest, prompt, mode])

  const shown = streaming || answer

  return (
    <div className="mx-auto w-full max-w-4xl">
      <PageHeader
        hud="AI Doubt Solver"
        title={<>Photo doubt solver</>}
        sub="Snap a photo of any Physics, Chemistry or Maths question — Gemini reads it and solves it step by step with your own API key. The photo is never stored."
      />

      {hasKey === false && (
        <div className="mb-5 flex flex-col items-start gap-3 rounded-[1.5rem] border border-amber-400/30 bg-amber-500/[0.07] p-5 sm:flex-row sm:items-center">
          <KeyRound className="h-5 w-5 shrink-0 text-amber-500" />
          <p className="flex-1 text-sm leading-relaxed text-muted-foreground">
            This uses <strong className="text-foreground">your own Gemini API key</strong> — paste it once in
            Settings (free from Google AI Studio) and it stays encrypted on this device.
          </p>
          <Button onClick={() => navigate('/settings')} className="shrink-0 rounded-full">
            Add key in Settings
          </Button>
        </div>
      )}

      {ctx.inTest && (
        <div className="mb-5 rounded-[1.5rem] border border-destructive/30 bg-destructive/[0.06] p-5 text-sm text-muted-foreground">
          You are giving a test right now — the doubt solver is off until you submit.
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        {/* upload column */}
        <section className="rounded-[1.75rem] border border-border/70 bg-card/70 p-5 backdrop-blur-xl">
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              void pickFile(e.target.files?.[0])
              e.target.value = ''
            }}
          />
          {image ? (
            <div className="relative overflow-hidden rounded-[1.25rem] border border-border/70">
              { }
              <img src={image.previewUrl} alt="Uploaded question" className="max-h-[420px] w-full object-contain bg-white" />
              <button
                type="button"
                aria-label="Remove photo"
                onClick={() => { setImage(null); setAnswer(''); setStreaming('') }}
                className="absolute right-2 top-2 flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault()
                setDragging(false)
                void pickFile(e.dataTransfer.files?.[0])
              }}
              className={cn(
                'flex min-h-[240px] w-full flex-col items-center justify-center gap-3 rounded-[1.25rem] border-2 border-dashed p-6 text-center outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                dragging ? 'border-primary bg-primary/10' : 'border-border hover:border-primary/50 hover:bg-primary/[0.04]'
              )}
            >
              <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 to-cyan-500 text-white shadow-lg shadow-indigo-500/25">
                <Camera className="h-6 w-6" />
              </span>
              <span className="font-display text-base font-bold">Upload or take a photo</span>
              <span className="max-w-xs text-sm leading-relaxed text-muted-foreground">
                Printed, handwritten or screenshot — crop tight to one question, straight-on and well lit.
              </span>
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary">
                <ImagePlus className="h-3.5 w-3.5" /> JPG · PNG · WebP
              </span>
            </button>
          )}

          <label className="mt-4 block text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground" htmlFor="doubt-prompt">
            Anything specific? (optional)
          </label>
          <textarea
            id="doubt-prompt"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value.slice(0, 1000))}
            rows={2}
            placeholder='e.g. "Solve Q.14 only" or "Check my working — where did I go wrong?"'
            className="mt-1.5 w-full resize-none rounded-xl border border-border bg-background/60 px-3.5 py-2.5 text-sm outline-none placeholder:text-muted-foreground/70 focus-visible:ring-2 focus-visible:ring-ring"
          />

          <div className="mt-4 grid grid-cols-2 gap-2" role="group" aria-label="Solver mode">
            <button
              type="button"
              onClick={() => setMode('solve')}
              aria-pressed={mode === 'solve'}
              className={cn(
                'flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring',
                mode === 'solve' ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:border-primary/40'
              )}
            >
              <ListChecks className="h-4 w-4" /> Full solution
            </button>
            <button
              type="button"
              onClick={() => setMode('hint')}
              aria-pressed={mode === 'hint'}
              className={cn(
                'flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring',
                mode === 'hint' ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:border-primary/40'
              )}
            >
              <Lightbulb className="h-4 w-4" /> Hint only
            </button>
          </div>

          {busy ? (
            <Button
              variant="outline"
              onClick={() => abortRef.current?.abort()}
              className="mt-4 h-11 w-full rounded-full"
            >
              <Square className="mr-2 h-4 w-4" /> Stop
            </Button>
          ) : (
            <Button
              onClick={() => void solve()}
              disabled={!image || ctx.inTest}
              className="mt-4 h-11 w-full rounded-full bg-gradient-to-r from-indigo-500 to-cyan-500 font-semibold text-white shadow-lg shadow-indigo-500/25 disabled:opacity-50"
            >
              <Sparkles className="mr-2 h-4 w-4" />
              {answer ? 'Solve again' : mode === 'hint' ? 'Get a hint' : 'Solve step by step'}
            </Button>
          )}
          {image && !busy && (
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="mt-2.5 flex w-full items-center justify-center gap-1.5 text-xs font-semibold text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Use a different photo
            </button>
          )}
        </section>

        {/* answer column */}
        <section
          aria-live="polite"
          className="min-h-[320px] rounded-[1.75rem] border border-border/70 bg-card/70 p-5 backdrop-blur-xl sm:p-6"
        >
          {error && (
            <div className="mb-4 rounded-xl border border-destructive/30 bg-destructive/[0.06] px-4 py-3 text-sm text-destructive">
              {error}
            </div>
          )}
          {busy && !shown && (
            <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Reading your photo and solving…
            </div>
          )}
          {shown ? (
            <MathText text={shown} className="[&>*:first-child]:mt-0 [&>*:last-child]:mb-0" />
          ) : (
            !busy && (
              <div className="flex h-full min-h-[260px] flex-col items-center justify-center gap-2 text-center">
                <Sparkles className="h-6 w-6 text-muted-foreground/60" />
                <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
                  Your step-by-step solution will appear here — starting with the question exactly as
                  Gemini read it, so you can spot any misread before trusting the answer.
                </p>
              </div>
            )
          )}
        </section>
      </div>
    </div>
  )
}
