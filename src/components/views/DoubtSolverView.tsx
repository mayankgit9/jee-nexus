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
  ensureAiKeysMigrated, getActiveAiKeyInfo, subscribeAiKeys,
} from '@/lib/aiKeys'
import { AiStreamError, streamAiReply, type AiStreamStatus } from '@/lib/aiStream'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/lib/i18n'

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
  const { t } = useLanguage()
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
  const [status, setStatus] = useState<AiStreamStatus | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const fileRef = useRef<HTMLInputElement | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    const refresh = () => setHasKey(!!getActiveAiKeyInfo())
    refresh()
    void ensureAiKeysMigrated().then(refresh)
    return subscribeAiKeys(refresh)
  }, [])

  useEffect(() => () => abortRef.current?.abort(), [])

  useEffect(() => {
    if (!busy) { setElapsed(0); return }
    const started = Date.now()
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000)
    return () => clearInterval(id)
  }, [busy])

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
    setBusy(true)
    setAnswer('')
    setStreaming('')
    setStatus(null)
    const controller = new AbortController()
    abortRef.current = controller
    try {
      const full = await streamAiReply({
        url: '/api/ai-assistant/image',
        signal: controller.signal,
        onStatus: setStatus,
        onDelta: setStreaming,
        body: {
          image: { mimeType: image.mimeType, data: image.data },
          prompt: prompt.trim() || undefined,
          mode,
          context: { inTest: ctx.inTest },
        },
      })
      setAnswer(full)
      setStreaming('')
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') {
        const err = e as AiStreamError
        if (err.code === 'no-key') setHasKey(false)
        // Keep a cut-off partial visible above the error + Retry.
        if (err.partial?.trim()) setAnswer(err.partial)
        setStreaming('')
        setError(
          err.partial?.trim()
            ? `${t('ai.cutOff')} ${err.message}`
            : err.message || 'Something went wrong — try again.'
        )
      }
    } finally {
      abortRef.current = null
      setBusy(false)
      setStatus(null)
    }
  }, [image, busy, ctx.inTest, prompt, mode, t])

  const shown = streaming || answer

  return (
    <div className="mx-auto w-full min-w-0 max-w-4xl overflow-x-clip">
      <PageHeader
        hud={t('doubt.hud')}
        title={<>{t('doubt.title')}</>}
        sub={t('doubt.sub')}
      />

      {hasKey === false && (
        <div className="mb-5 flex flex-col items-start gap-3 rounded-[1.5rem] border border-amber-400/30 bg-amber-500/[0.07] p-5 sm:flex-row sm:items-center">
          <KeyRound className="h-5 w-5 shrink-0 text-amber-500" />
          <p className="flex-1 text-sm leading-relaxed text-muted-foreground">
            {t('doubt.keyNoteA')}<strong className="text-foreground">{t('doubt.keyNoteStrong')}</strong>{t('doubt.keyNoteB')}
          </p>
          <Button onClick={() => navigate('/settings')} className="shrink-0 rounded-full">
            {t('doubt.addKey')}
          </Button>
        </div>
      )}

      {ctx.inTest && (
        <div className="mb-5 rounded-[1.5rem] border border-destructive/30 bg-destructive/[0.06] p-5 text-sm text-muted-foreground">
          {t('doubt.inTest')}
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        {/* upload column */}
        <section className="rounded-[1.75rem] border border-border/70 bg-card p-5 text-card-foreground shadow-[var(--shadow-card)]">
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
              <img src={image.previewUrl} alt={t('doubt.uploadedAlt')} className="max-h-[420px] w-full object-contain bg-white" />
              <button
                type="button"
                aria-label={t('doubt.removePhoto')}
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
              <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-700 to-cyan-700 text-white shadow-lg shadow-indigo-500/25">
                <Camera className="h-6 w-6" />
              </span>
              <span className="font-display text-base font-bold">{t('doubt.upload')}</span>
              <span className="max-w-xs text-sm leading-relaxed text-muted-foreground">
                {t('doubt.uploadHint')}
              </span>
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary">
                <ImagePlus className="h-3.5 w-3.5" /> JPG · PNG · WebP
              </span>
            </button>
          )}

          <label className="mt-4 block text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground" htmlFor="doubt-prompt">
            {t('doubt.specific')}
          </label>
          <textarea
            id="doubt-prompt"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value.slice(0, 1000))}
            rows={2}
            placeholder={t('doubt.specificPlaceholder')}
            className="mt-1.5 w-full resize-none rounded-xl border border-border bg-background/60 px-3.5 py-2.5 text-base outline-none placeholder:text-muted-foreground/70 sm:text-sm focus-visible:ring-2 focus-visible:ring-ring"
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
              <ListChecks className="h-4 w-4" /> {t('doubt.fullSolution')}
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
              <Lightbulb className="h-4 w-4" /> {t('doubt.hintOnly')}
            </button>
          </div>

          {busy ? (
            <Button
              variant="outline"
              onClick={() => abortRef.current?.abort()}
              className="mt-4 h-11 w-full rounded-full"
            >
              <Square className="mr-2 h-4 w-4" /> {t('doubt.stop')}
            </Button>
          ) : (
            <Button
              onClick={() => void solve()}
              disabled={!image || ctx.inTest}
              className="mt-4 h-11 w-full rounded-full bg-gradient-to-r from-indigo-700 to-cyan-700 font-semibold text-white shadow-lg shadow-indigo-500/25 disabled:opacity-50"
            >
              <Sparkles className="mr-2 h-4 w-4" />
              {answer ? t('doubt.solveAgain') : mode === 'hint' ? t('doubt.getHint') : t('doubt.solve')}
            </Button>
          )}
          {image && !busy && (
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="mt-2.5 flex w-full items-center justify-center gap-1.5 text-xs font-semibold text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <RotateCcw className="h-3.5 w-3.5" /> {t('doubt.differentPhoto')}
            </button>
          )}
        </section>

        {/* answer column */}
        <section
          aria-live="polite"
          className="min-h-[320px] rounded-[1.75rem] border border-border/70 bg-card p-5 text-card-foreground shadow-[var(--shadow-card)] sm:p-6"
        >
          {error && (
            <div className="mb-4 rounded-xl border border-destructive/30 bg-destructive/[0.06] px-4 py-3 text-sm text-destructive" role="alert">
              <p>{error}</p>
              {image && !busy && !ctx.inTest && (
                <button
                  type="button"
                  onClick={() => void solve()}
                  className="mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-full bg-destructive/10 px-3.5 py-1.5 text-xs font-bold transition hover:bg-destructive/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive/50"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> {t('common.retry')}
                </button>
              )}
            </div>
          )}
          {busy && !shown && (
            <div className="flex items-center gap-2.5 text-sm text-muted-foreground" aria-live="polite">
              <Loader2 className="h-4 w-4 animate-spin" />
              {status?.phase === 'next-key'
                ? t('ai.tryingNextKey', { label: status.keyLabel })
                : elapsed >= 15
                  ? t('ai.stillWorking')
                  : t('doubt.reading')}
              {elapsed > 0 && <span>· {t('ai.elapsed', { s: elapsed })}</span>}
            </div>
          )}
          {shown ? (
            <>
              <MathText text={shown} className="[&>*:first-child]:mt-0 [&>*:last-child]:mb-0" />
              {busy && (
                <span className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground" aria-live="polite">
                  <span aria-hidden className="inline-block h-3.5 w-[2px] animate-pulse bg-primary motion-reduce:animate-none" />
                  {t('ai.typing')}
                </span>
              )}
            </>
          ) : (
            !busy && (
              <div className="flex h-full min-h-[260px] flex-col items-center justify-center gap-2 text-center">
                <Sparkles className="h-6 w-6 text-muted-foreground/60" />
                <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
{t('doubt.answerPlaceholder')}
                </p>
              </div>
            )
          )}
        </section>
      </div>
    </div>
  )
}
