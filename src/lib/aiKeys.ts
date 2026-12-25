'use client'

// Multi-provider BYO API keys, encrypted at rest in this browser.
// Keys leave the device only per-request over HTTPS to our proxy, which
// forwards to the chosen provider and never stores/logs them.

export type AiProvider = 'gemini' | 'openai' | 'groq' | 'openrouter' | 'custom'

export interface AiProviderMeta {
  id: AiProvider
  label: string
  defaultModel: string
  models: string[]
  keyUrl?: string
  keyPlaceholder: string
  vision: boolean
}

export const AI_PROVIDERS: AiProviderMeta[] = [
  {
    id: 'gemini', label: 'Google Gemini', defaultModel: 'gemini-3.8-flash',
    models: ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
    keyUrl: 'https://aistudio.google.com/apikey', keyPlaceholder: 'Paste Gemini API key (AIza…)', vision: true,
  },
  {
    id: 'openai', label: 'OpenAI', defaultModel: 'gpt-4o-mini',
    models: ['gpt-4o-mini', 'gpt-4o'],
    keyUrl: 'https://platform.openai.com/api-keys', keyPlaceholder: 'Paste OpenAI API key (sk-…)', vision: true,
  },
  {
    id: 'groq', label: 'Groq', defaultModel: 'llama-3.3-70b-versatile',
    models: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
    keyUrl: 'https://console.groq.com/keys', keyPlaceholder: 'Paste Groq API key (gsk_…)', vision: false,
  },
  {
    id: 'openrouter', label: 'OpenRouter', defaultModel: 'google/gemini-3.8-flash',
    models: ['google/gemini-3.8-flash', 'google/gemini-3.5-flash-lite', 'openai/gpt-4o-mini'],
    keyUrl: 'https://openrouter.ai/keys', keyPlaceholder: 'Paste OpenRouter API key (sk-or-…)', vision: true,
  },
  {
    id: 'custom', label: 'Custom (OpenAI-compatible)', defaultModel: '',
    models: [], keyPlaceholder: 'Paste API key', vision: true,
  },
]

export const providerMeta = (id: AiProvider): AiProviderMeta =>
  AI_PROVIDERS.find((p) => p.id === id) ?? AI_PROVIDERS[0]

export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash'
// Models Google shut down / rerouted — silently upgrade saved values.
const DEAD_GEMINI = new Set([
  'gemini-2.0-flash', 'gemini-2.0-flash-001', 'gemini-2.0-flash-lite',
  'gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-1.5-flash', 'gemini-1.5-pro',
])
export function normalizeModel(provider: AiProvider, model?: string): string {
  const m = (model ?? '').trim()
  if (provider === 'gemini' && (!m || DEAD_GEMINI.has(m.toLowerCase()))) return DEFAULT_GEMINI_MODEL
  return m || providerMeta(provider).defaultModel
}

const STORE_KEY = 'jee_ai_keys_v2'
const OLD_GEMINI_KEY = 'jee_gemini_key_v1'
const LEGACY_BYOK_KEY = 'jee_ai_tutor_byok_v1'
const IDB_NAME = 'jee-nexus-ai'
const IDB_STORE = 'keys'
const IDB_DEVICE_KEY = 'gemini-device-key'
const CHANGE_EVENT = 'jee-ai-keys-changed'

interface StoredEntry {
  id: string
  provider: AiProvider
  label: string
  enc: 'aes-gcm' | 'none'
  data: string
  iv?: string
  last4: string
  model: string
  baseUrl: string
  savedAt: number
}
interface Store { v: 2; activeId: string | null; entries: StoredEntry[] }

export interface AiKeyInfo {
  id: string; provider: AiProvider; label: string; last4: string
  model: string; baseUrl: string; encrypted: boolean; active: boolean
}
export interface LoadedAiKey {
  id: string; provider: AiProvider; label: string; key: string; model: string; baseUrl: string
}

const isProvider = (v: unknown): v is AiProvider =>
  v === 'gemini' || v === 'openai' || v === 'groq' || v === 'openrouter' || v === 'custom'

function readStore(): Store {
  try {
    const raw = localStorage.getItem(STORE_KEY)
    if (!raw) return { v: 2, activeId: null, entries: [] }
    const v = JSON.parse(raw) as Partial<Store>
    const entries = (Array.isArray(v.entries) ? v.entries : [])
      .filter((e): e is StoredEntry => !!e && typeof e.id === 'string' && isProvider(e.provider) && typeof e.data === 'string' && !!e.data)
      .map((e) => ({ ...e, model: normalizeModel(e.provider, e.model), baseUrl: e.baseUrl ?? '', label: e.label ?? providerMeta(e.provider).label }))
    const activeId = entries.some((e) => e.id === v.activeId) ? (v.activeId as string) : entries[0]?.id ?? null
    return { v: 2, activeId, entries }
  } catch { return { v: 2, activeId: null, entries: [] } }
}
function writeStore(s: Store) {
  localStorage.setItem(STORE_KEY, JSON.stringify(s))
  try { window.dispatchEvent(new Event(CHANGE_EVENT)) } catch { /* noop */ }
}
const toInfo = (s: Store, e: StoredEntry): AiKeyInfo => ({
  id: e.id, provider: e.provider, label: e.label, last4: e.last4,
  model: e.model, baseUrl: e.baseUrl, encrypted: e.enc === 'aes-gcm', active: e.id === s.activeId,
})

export function listAiKeys(): AiKeyInfo[] {
  const s = readStore(); return s.entries.map((e) => toInfo(s, e))
}
export function getActiveAiKeyInfo(): AiKeyInfo | null {
  const s = readStore(); const e = s.entries.find((x) => x.id === s.activeId); return e ? toInfo(s, e) : null
}
export function subscribeAiKeys(cb: () => void): () => void {
  const onStorage = (e: StorageEvent) => { if (e.key === STORE_KEY || e.key === OLD_GEMINI_KEY || e.key === null) cb() }
  window.addEventListener(CHANGE_EVENT, cb)
  window.addEventListener('storage', onStorage)
  return () => { window.removeEventListener(CHANGE_EVENT, cb); window.removeEventListener('storage', onStorage) }
}

// ---- crypto (same device key as the old Gemini store, so v1 ciphertext migrates as-is)
function toB64(bytes: Uint8Array): string {
  let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(bin)
}
function fromB64(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64); const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out
}
function idbOpen(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1)
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(IDB_STORE)) req.result.createObjectStore(IDB_STORE) }
    req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error)
  })
}
async function deviceKey(create: boolean): Promise<CryptoKey | null> {
  if (!window.isSecureContext || !window.crypto?.subtle || typeof indexedDB === 'undefined') return null
  try {
    const db = await idbOpen()
    try {
      const existing = await new Promise<CryptoKey | undefined>((resolve, reject) => {
        const req = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(IDB_DEVICE_KEY)
        req.onsuccess = () => resolve(req.result as CryptoKey | undefined); req.onerror = () => reject(req.error)
      })
      if (existing) return existing
      if (!create) return null
      const key = await window.crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readwrite'); tx.objectStore(IDB_STORE).put(key, IDB_DEVICE_KEY)
        tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error)
      })
      return key
    } finally { db.close() }
  } catch { return null }
}
async function encryptKey(key: string): Promise<Pick<StoredEntry, 'enc' | 'data' | 'iv'>> {
  const dev = await deviceKey(true)
  if (!dev) return { enc: 'none', data: key }
  const iv = window.crypto.getRandomValues(new Uint8Array(12))
  const cipher = await window.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, dev, new TextEncoder().encode(key))
  return { enc: 'aes-gcm', data: toB64(new Uint8Array(cipher)), iv: toB64(iv) }
}
async function decryptEntry(e: StoredEntry): Promise<string | null> {
  if (e.enc === 'none') return e.data
  const dev = await deviceKey(false)
  if (!dev || !e.iv) return null
  try {
    const plain = await window.crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(e.iv) }, dev, fromB64(e.data))
    return new TextDecoder().decode(plain)
  } catch { return null }
}

// ---- CRUD
export interface SaveAiKeyInput {
  id?: string; provider: AiProvider; label?: string; key?: string; model?: string; baseUrl?: string; makeActive?: boolean
}
export async function saveAiKey(input: SaveAiKeyInput): Promise<AiKeyInfo> {
  const s = readStore()
  const existing = input.id ? s.entries.find((e) => e.id === input.id) : undefined
  const key = (input.key ?? '').trim()
  if (!existing && !key) throw new Error('Enter an API key first.')
  if (input.provider === 'custom' && !(input.baseUrl ?? existing?.baseUrl ?? '').trim()) {
    throw new Error('Enter the custom base URL (https://…/v1).')
  }
  const enc = key ? await encryptKey(key) : { enc: existing!.enc, data: existing!.data, iv: existing!.iv }
  const entry: StoredEntry = {
    id: existing?.id ?? (crypto.randomUUID?.() ?? `k${Date.now()}${Math.random().toString(36).slice(2)}`),
    provider: input.provider,
    label: (input.label ?? existing?.label ?? '').trim() || providerMeta(input.provider).label,
    ...enc,
    last4: key ? key.slice(-4) : existing!.last4,
    model: normalizeModel(input.provider, input.model ?? existing?.model),
    baseUrl: input.provider === 'custom' ? (input.baseUrl ?? existing?.baseUrl ?? '').trim() : '',
    savedAt: Date.now(),
  }
  if (!entry.model) throw new Error('Enter a model name for this provider.')
  const entries = existing ? s.entries.map((e) => (e.id === entry.id ? entry : e)) : [...s.entries, entry]
  const next: Store = { v: 2, entries, activeId: input.makeActive || !s.activeId ? entry.id : s.activeId }
  writeStore(next)
  return toInfo(next, entry)
}
export function setActiveAiKey(id: string) {
  const s = readStore(); if (s.entries.some((e) => e.id === id)) writeStore({ ...s, activeId: id })
}
export function removeAiKey(id: string) {
  const s = readStore()
  const entries = s.entries.filter((e) => e.id !== id)
  writeStore({ v: 2, entries, activeId: s.activeId === id ? entries[0]?.id ?? null : s.activeId })
}
export async function loadAiKey(id?: string): Promise<LoadedAiKey | null> {
  await ensureAiKeysMigrated()
  const s = readStore()
  const e = s.entries.find((x) => x.id === (id ?? s.activeId))
  if (!e) return null
  const key = await decryptEntry(e)
  if (!key) return null
  return { id: e.id, provider: e.provider, label: e.label, key, model: e.model, baseUrl: e.baseUrl }
}
export const loadActiveAiKey = () => loadAiKey()

/** All saved keys, active first then the rest in saved order — used to
 *  fall back to the next saved key when one times out / hits quota /
 *  is rejected. Undecryptable entries are skipped. */
export async function loadAiKeysInOrder(): Promise<LoadedAiKey[]> {
  await ensureAiKeysMigrated()
  const s = readStore()
  const ordered = [
    ...s.entries.filter((e) => e.id === s.activeId),
    ...s.entries.filter((e) => e.id !== s.activeId),
  ]
  const out: LoadedAiKey[] = []
  for (const e of ordered) {
    const key = await decryptEntry(e)
    if (key) out.push({ id: e.id, provider: e.provider, label: e.label, key, model: e.model, baseUrl: e.baseUrl })
  }
  return out
}

/** Headers for our proxy routes. */
export function aiKeyHeaders(loaded: LoadedAiKey): Record<string, string> {
  return {
    'x-ai-provider': loaded.provider,
    'x-ai-key': loaded.key,
    'x-ai-model': loaded.model,
    ...(loaded.baseUrl ? { 'x-ai-base-url': loaded.baseUrl } : {}),
  }
}

// ---- migration: v1 single Gemini key + legacy plaintext BYOK slot
let migrationDone = false
export async function ensureAiKeysMigrated(): Promise<void> {
  if (migrationDone) return
  migrationDone = true
  try {
    const s = readStore()
    let changed = false
    // Persist dead-model upgrades (gemini-2.0-flash -> gemini-3.8-flash).
    const rawStore = localStorage.getItem(STORE_KEY)
    if (rawStore && /gemini-(2\.0|2\.5|1\.5)-/.test(rawStore)) changed = true
    if (s.entries.length === 0) {
      const oldRaw = localStorage.getItem(OLD_GEMINI_KEY)
      if (oldRaw) {
        const v = JSON.parse(oldRaw) as { enc?: string; data?: string; iv?: string; last4?: string; model?: string }
        if (v.data) {
          s.entries.push({
            id: 'migrated-gemini', provider: 'gemini', label: 'Google Gemini',
            enc: v.enc === 'aes-gcm' ? 'aes-gcm' : 'none', data: v.data, iv: v.iv,
            last4: v.last4 ?? '••••', model: normalizeModel('gemini', v.model), baseUrl: '', savedAt: Date.now(),
          })
          s.activeId = 'migrated-gemini'; changed = true
          localStorage.removeItem(OLD_GEMINI_KEY)
        }
      }
    }
    const legacyRaw = localStorage.getItem(LEGACY_BYOK_KEY)
    if (legacyRaw) {
      const v = JSON.parse(legacyRaw) as { provider?: string; apiKey?: string; model?: string; baseUrl?: string }
      if (isProvider(v.provider) && v.apiKey?.trim() &&
          !s.entries.some((e) => e.provider === v.provider && e.last4 === v.apiKey!.trim().slice(-4))) {
        const key = v.apiKey.trim()
        const enc = await encryptKey(key)
        const entry: StoredEntry = {
          id: `migrated-${v.provider}`, provider: v.provider, label: providerMeta(v.provider).label,
          ...enc, last4: key.slice(-4), model: normalizeModel(v.provider, v.model),
          baseUrl: v.provider === 'custom' ? (v.baseUrl ?? '') : '', savedAt: Date.now(),
        }
        if (entry.model && (v.provider !== 'custom' || entry.baseUrl)) {
          s.entries.push(entry); if (!s.activeId) s.activeId = entry.id; changed = true
        }
      }
      // Scrub plaintext key from the legacy slot either way.
      localStorage.setItem(LEGACY_BYOK_KEY, JSON.stringify({ ...v, provider: '', apiKey: '' }))
    }
    if (changed) writeStore(s)
  } catch { /* best-effort */ }
}

// ---- proxy calls: test + model list
export interface AiTestResult { ok: boolean; model: string; error?: string; fallbackFrom?: string }
async function proxyPost(path: string, cfg: { provider: AiProvider; key: string; model: string; baseUrl?: string }) {
  const res = await fetch(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-ai-provider': cfg.provider, 'x-ai-key': cfg.key.trim(), 'x-ai-model': cfg.model.trim(),
      ...(cfg.baseUrl?.trim() ? { 'x-ai-base-url': cfg.baseUrl.trim() } : {}),
    },
    body: '{}',
  })
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
  return { res, data }
}
export async function testAiKey(cfg: { provider: AiProvider; key: string; model: string; baseUrl?: string }): Promise<AiTestResult> {
  const { res, data } = await proxyPost('/api/ai-assistant/test', cfg)
  if (!res.ok || !data.ok) {
    return { ok: false, model: String(data.model ?? cfg.model), error: String(data.error ?? `Test failed (${res.status})`) }
  }
  return { ok: true, model: String(data.model ?? cfg.model), fallbackFrom: data.fallbackFrom ? String(data.fallbackFrom) : undefined }
}
export async function fetchAiModels(cfg: { provider: AiProvider; key: string; model: string; baseUrl?: string }): Promise<string[]> {
  const { res, data } = await proxyPost('/api/ai-assistant/models', cfg)
  if (!res.ok || !Array.isArray(data.models)) throw new Error(String(data.error ?? `Could not fetch models (${res.status})`))
  return (data.models as unknown[]).filter((m): m is string => typeof m === 'string')
}
