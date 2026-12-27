'use client'

// Settings: multiple BYO API keys (Gemini/OpenAI/Groq/OpenRouter/custom),
// encrypted in this browser. Active key powers assistant + photo doubt.

import { useEffect, useRef, useState } from 'react'
import {
  CheckCircle2, Eye, EyeOff, KeyRound, Loader2, Pencil, PlugZap, Plus, RefreshCw, Sparkles, Trash2, XCircle,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from '@/hooks/use-toast'
import { useLanguage } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import {
  AI_PROVIDERS, ensureAiKeysMigrated, fetchAiModels, listAiKeys, loadAiKey,
  normalizeModel, providerMeta, removeAiKey, saveAiKey, setActiveAiKey,
  subscribeAiKeys, testAiKey, type AiKeyInfo, type AiProvider,
} from '@/lib/aiKeys'

type TestState = { status: 'idle' | 'testing' | 'ok' | 'error'; message?: string }
const CUSTOM = '__custom__'
const inputCls = 'h-12 w-full min-w-0 max-w-full rounded-2xl border-border/80 bg-background/65 px-4 text-[13px] backdrop-blur placeholder:text-muted-foreground/70'
const labelCls = 'text-[11px] font-semibold uppercase tracking-[0.13em] text-muted-foreground'

export function GeminiSettings() {
  const { t } = useLanguage()
  const [keys, setKeys] = useState<AiKeyInfo[] | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null) // 'new' | id | null
  const [provider, setProvider] = useState<AiProvider>('gemini')
  const [label, setLabel] = useState('')
  const [draftKey, setDraftKey] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [modelSel, setModelSel] = useState(providerMeta('gemini').defaultModel)
  const [customModel, setCustomModel] = useState('')
  const [fetched, setFetched] = useState<string[]>([])
  const [fetching, setFetching] = useState(false)
  const [showDraft, setShowDraft] = useState(false)
  const [busy, setBusy] = useState(false)
  const [test, setTest] = useState<TestState>({ status: 'idle' })
  const rootRef = useRef<HTMLDivElement | null>(null)

  const refresh = () => setKeys(listAiKeys())
  useEffect(() => {
    refresh()
    void ensureAiKeysMigrated().then(refresh)
    const unsub = subscribeAiKeys(refresh)
    if (window.location.hash.startsWith('#/settings')) {
      const timer = setTimeout(() => rootRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 350)
      return () => { unsub(); clearTimeout(timer) }
    }
    return unsub
  }, [])

  const meta = providerMeta(provider)
  const modelOptions = [...new Set([...fetched, ...meta.models])]
  const chosenModel = modelSel === CUSTOM ? customModel.trim() : modelSel

  const startAdd = () => {
    setEditingId('new'); setProvider('gemini'); setLabel(''); setDraftKey(''); setBaseUrl('')
    setModelSel(providerMeta('gemini').defaultModel); setCustomModel(''); setFetched([]); setTest({ status: 'idle' })
  }
  const startEdit = (info: AiKeyInfo) => {
    setEditingId(info.id); setProvider(info.provider); setLabel(info.label); setDraftKey('')
    setBaseUrl(info.baseUrl); setFetched([]); setTest({ status: 'idle' })
    if (providerMeta(info.provider).models.includes(info.model)) { setModelSel(info.model); setCustomModel('') }
    else { setModelSel(CUSTOM); setCustomModel(info.model) }
  }
  const changeProvider = (p: AiProvider) => {
    setProvider(p); setFetched([])
    setModelSel(providerMeta(p).defaultModel || CUSTOM); setCustomModel('')
  }

  const draftConfig = async () => {
    let key = draftKey.trim()
    if (!key && editingId && editingId !== 'new') {
      const loaded = await loadAiKey(editingId)
      key = loaded?.key ?? ''
    }
    return { provider, key, model: normalizeModel(provider, chosenModel), baseUrl: baseUrl.trim() }
  }

  const runFetchModels = async () => {
    if (fetching) return
    const cfg = await draftConfig()
    if (!cfg.key) { setTest({ status: 'error', message: t('ai.needKeyForModels') }); return }
    setFetching(true)
    try {
      const models = await fetchAiModels(cfg)
      setFetched(models)
      if (models.length && !models.includes(chosenModel)) setModelSel(models[0])
      setTest({ status: 'ok', message: t('ai.modelsFetched', { n: models.length }) })
    } catch (e) {
      setTest({ status: 'error', message: (e as Error).message })
    } finally { setFetching(false) }
  }

  const save = async (thenTest: boolean) => {
    if (busy) return
    setBusy(true)
    try {
      const saved = await saveAiKey({
        id: editingId && editingId !== 'new' ? editingId : undefined,
        provider, label, key: draftKey, model: chosenModel, baseUrl,
        makeActive: editingId === 'new',
      })
      refresh(); setEditingId(null); setDraftKey('')
      toast({ title: t('ai.saved'), description: t('ai.savedDesc', { last4: saved.last4 }) })
      if (thenTest) {
        const loaded = await loadAiKey(saved.id)
        if (loaded) await runTest(loaded, saved.id)
      }
    } catch (e) {
      toast({ title: 'Could not save key', description: (e as Error).message, variant: 'destructive' })
    } finally { setBusy(false) }
  }

  const runTest = async (cfg: { provider: AiProvider; key: string; model: string; baseUrl?: string }, savedId?: string) => {
    setTest({ status: 'testing' })
    try {
      const r = await testAiKey(cfg)
      if (r.ok) {
        // Persist fallback model so the dead model never bites again.
        if (savedId && r.model !== cfg.model) {
          await saveAiKey({ id: savedId, provider: cfg.provider, model: r.model, baseUrl: cfg.baseUrl })
          refresh()
        }
        setTest({
          status: 'ok',
          message: r.fallbackFrom
            ? `${t('ai.fallback', { from: r.fallbackFrom, model: r.model })} ${t('ai.connected', { model: r.model })}`
            : t('ai.connected', { model: r.model }),
        })
      } else setTest({ status: 'error', message: r.error ?? 'Key test failed.' })
    } catch {
      setTest({ status: 'error', message: 'Could not reach the server to test the key.' })
    }
  }
  const testSaved = async (info: AiKeyInfo) => {
    const loaded = await loadAiKey(info.id)
    if (!loaded) { setTest({ status: 'error', message: 'Saved key could not be decrypted on this device. Paste it again.' }); return }
    await runTest(loaded, info.id)
  }

  return (
    <div ref={rootRef} id="gemini-settings"
      className="relative w-full min-w-0 max-w-full scroll-mt-24 overflow-hidden rounded-[1.75rem] border border-border/70 bg-gradient-to-br from-primary/[0.08] via-card/85 to-subj-physics/[0.06] p-4 text-sm shadow-[var(--shadow-card)] backdrop-blur-xl min-[420px]:p-5 sm:p-6">
      <div className="flex min-w-0 flex-wrap items-center gap-2.5">
        <span aria-hidden className="flex size-10 items-center justify-center rounded-2xl bg-[image:var(--nx-grad)] text-white"><Sparkles className="h-4.5 w-4.5" /></span>
        <span className="min-w-0 flex-1 break-words font-display text-base font-semibold tracking-tight">{t('ai.title')}</span>
        {keys && keys.length > 0 && (
          <span className="ml-auto inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-200">
            <CheckCircle2 className="h-3 w-3" /> {keys.length} key{keys.length > 1 ? 's' : ''}
          </span>
        )}
      </div>
      <p className="mt-3 break-words text-xs leading-[1.75] text-muted-foreground [overflow-wrap:anywhere]">{t('ai.sub')} {t('ai.visionNote')}</p>

      {keys === null ? (
        <p className="mt-3 flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /> {t('common.loading')}</p>
      ) : (
        <div className="mt-5 min-w-0 space-y-3">
          {keys.length === 0 && !editingId && <p className="text-xs text-muted-foreground">{t('ai.noKeys')}</p>}
          {keys.map((info) => (
            <div key={info.id} className={cn('min-w-0 max-w-full rounded-2xl border p-3.5 backdrop-blur', info.active ? 'border-primary/50 bg-primary/[0.07]' : 'border-border/70 bg-background/55')}>
              <div className="flex flex-wrap items-center gap-2">
                <KeyRound className="h-4 w-4 shrink-0 text-primary" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{info.label}</span>
                  <span className="block truncate font-mono text-[11px] text-muted-foreground">
                    {providerMeta(info.provider).label} · ••••{info.last4} · {info.model}
                    {!info.encrypted && ' · unencrypted on this device'}
                  </span>
                </span>
                {info.active
                  ? <span className="rounded-full bg-primary px-2.5 py-1 text-[11px] font-bold text-white">{t('ai.active')}</span>
                  : <Button size="sm" variant="outline" className="h-9 rounded-full" onClick={() => { setActiveAiKey(info.id); refresh() }}>{t('ai.useThis')}</Button>}
              </div>
              <div className="mt-2.5 flex min-w-0 flex-wrap gap-2 [&>button]:h-auto [&>button]:min-h-9 [&>button]:max-w-full [&>button]:whitespace-normal [&>button]:rounded-full [&>button]:py-1.5 [&>button]:text-center">
                <Button size="sm" variant="outline" disabled={test.status === 'testing'} onClick={() => void testSaved(info)}>
                  <PlugZap className="mr-1.5 h-3.5 w-3.5" /> {t('ai.test')}
                </Button>
                <Button size="sm" variant="outline" onClick={() => startEdit(info)}>
                  <Pencil className="mr-1.5 h-3.5 w-3.5" /> {t('ai.edit')}
                </Button>
                <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-500/10 dark:text-rose-300"
                  onClick={() => { removeAiKey(info.id); refresh(); toast({ title: t('ai.removed') }) }}>
                  <Trash2 className="mr-1.5 h-3.5 w-3.5" /> {t('ai.remove')}
                </Button>
              </div>
            </div>
          ))}

          {!editingId && (
            <Button size="sm" onClick={startAdd} className="h-auto min-h-11 max-w-full whitespace-normal rounded-full bg-[image:var(--nx-grad)] px-5 py-2 text-center text-white hover:brightness-110">
              <Plus className="mr-1.5 h-4 w-4" /> {t('ai.addKey')}
            </Button>
          )}

          {editingId && (
            <div className="min-w-0 max-w-full space-y-4 rounded-2xl border border-border/70 bg-background/55 p-3.5 backdrop-blur min-[420px]:p-4">
              <div className="grid min-w-0 gap-3 [&>*]:min-w-0 sm:grid-cols-2">
                <div className="min-w-0 space-y-1.5">
                  <Label className={labelCls}>{t('ai.provider')}</Label>
                  <select value={provider} onChange={(e) => changeProvider(e.target.value as AiProvider)}
                    className={cn(inputCls, 'w-full')} aria-label={t('ai.provider')}>
                    {AI_PROVIDERS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                  </select>
                  {meta.keyUrl && (
                    <a href={meta.keyUrl} target="_blank" rel="noopener noreferrer" className="text-[11px] font-medium text-primary underline underline-offset-2">
                      {t('ai.getKey')} — {meta.label}
                    </a>
                  )}
                </div>
                <div className="min-w-0 space-y-1.5">
                  <Label className={labelCls}>{t('ai.label')}</Label>
                  <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={t('ai.labelPlaceholder')} className={inputCls} />
                </div>
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label className={labelCls}>{t('ai.apiKey')}</Label>
                <div className="relative min-w-0">
                  <Input type={showDraft ? 'text' : 'password'} value={draftKey} onChange={(e) => setDraftKey(e.target.value)}
                    placeholder={editingId !== 'new' ? '•••••••• (leave blank to keep saved key)' : meta.keyPlaceholder}
                    autoComplete="off" autoCapitalize="off" spellCheck={false} className={cn(inputCls, 'pr-12 font-mono')} />
                  <button type="button" onClick={() => setShowDraft((s) => !s)} aria-label={showDraft ? 'Hide API key' : 'Show API key'}
                    className="absolute right-1.5 top-1/2 flex size-9 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-primary/10 hover:text-primary">
                    {showDraft ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
              {provider === 'custom' && (
                <div className="min-w-0 space-y-1.5">
                  <Label className={labelCls}>{t('ai.baseUrl')}</Label>
                  <Input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder={t('ai.baseUrlPlaceholder')}
                    autoComplete="off" autoCapitalize="off" spellCheck={false} className={cn(inputCls, 'font-mono')} />
                </div>
              )}
              <div className="min-w-0 space-y-1.5">
                <Label className={labelCls}>{t('ai.model')}</Label>
                <div className="flex min-w-0 flex-col gap-2 min-[480px]:flex-row">
                  <select value={modelSel} onChange={(e) => setModelSel(e.target.value)}
                    className={cn(inputCls, 'min-w-0 flex-1 truncate font-mono')} aria-label={t('ai.model')}>
                    {modelOptions.map((m) => <option key={m} value={m}>{m}</option>)}
                    <option value={CUSTOM}>{t('ai.customModel')}…</option>
                  </select>
                  <Button type="button" size="sm" variant="outline" disabled={fetching} onClick={() => void runFetchModels()}
                    className="h-12 w-full shrink-0 whitespace-normal rounded-2xl px-3.5 text-center min-[480px]:w-auto">
                    {fetching ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1.5 h-3.5 w-3.5" />}
                    {fetching ? t('ai.fetching') : t('ai.fetchModels')}
                  </Button>
                </div>
                {modelSel === CUSTOM && (
                  <Input value={customModel} onChange={(e) => setCustomModel(e.target.value)} placeholder="model-name"
                    autoComplete="off" autoCapitalize="off" spellCheck={false} className={cn(inputCls, 'font-mono')} />
                )}
              </div>
              <div className="flex min-w-0 flex-wrap gap-2.5 [&>button]:h-auto [&>button]:min-h-11 [&>button]:max-w-full [&>button]:flex-1 [&>button]:whitespace-normal [&>button]:rounded-full [&>button]:px-4 [&>button]:py-2 [&>button]:text-center min-[480px]:[&>button]:flex-none min-[480px]:[&>button]:px-5">
                <Button size="sm" disabled={busy || (editingId === 'new' && !draftKey.trim()) || !chosenModel} onClick={() => void save(false)}
                  className="bg-[image:var(--nx-grad)] text-white hover:brightness-110">
                  {busy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}{t('ai.saveKey')}
                </Button>
                <Button size="sm" variant="outline" disabled={busy || (editingId === 'new' && !draftKey.trim()) || !chosenModel} onClick={() => void save(true)}>
                  <PlugZap className="mr-1.5 h-3.5 w-3.5" /> {t('ai.saveTest')}
                </Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEditingId(null)}>{t('ai.cancel')}</Button>
              </div>
            </div>
          )}
        </div>
      )}

      {test.status === 'testing' && (
        <p className="mt-4 flex items-center gap-2 text-xs text-muted-foreground" role="status">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> {t('ai.testing')}
        </p>
      )}
      {test.status === 'ok' && (
        <p className="mt-4 flex items-start gap-2 rounded-2xl border border-emerald-500/30 bg-emerald-500/[0.09] px-4 py-3 min-w-0 break-words text-xs font-medium text-emerald-700 [overflow-wrap:anywhere] dark:text-emerald-200" role="status">
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {test.message}
        </p>
      )}
      {test.status === 'error' && (
        <p className="mt-4 flex items-start gap-2 rounded-2xl border border-rose-500/30 bg-rose-500/[0.09] px-4 py-3 min-w-0 break-words text-xs font-medium text-rose-700 [overflow-wrap:anywhere] dark:text-rose-200" role="alert">
          <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {test.message}
        </p>
      )}
    </div>
  )
}
