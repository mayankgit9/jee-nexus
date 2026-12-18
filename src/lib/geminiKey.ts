'use client'

// JEE NEXUS — Gemini API key storage (bring-your-own-key, local-only).
//
// Storage design: the key NEVER leaves this browser except per-request,
// over HTTPS, to our own /api/ai-assistant proxy, which forwards it to
// Google and neither stores nor logs it. There is no server-side copy:
// the User model has no key column and the deployment has no encryption
// secret we could safely derive per-user keys from, so server storage
// would mean plaintext (or weakly-obfuscated) keys in Postgres — worse
// than local-only. The Settings UI states this plainly.
//
// At rest the key is AES-GCM encrypted with a non-extractable device key
// kept in IndexedDB; only ciphertext + last-4 + model live in
// localStorage. This protects against casual inspection / storage dumps;
// like any client-side scheme it cannot defend against same-origin script
// compromise (XSS) — the CSP-less SPA threat model is unchanged from the
// existing BYO-key tutor. If WebCrypto/IndexedDB is unavailable (rare,
// non-secure context) we fall back to plaintext with `enc: 'none'` and
// the UI warns.
//
// Migration: the older AI Doubt Solver stored a BYO key in plaintext at
// `jee_ai_tutor_byok_v1`. If that key is a Gemini key and no assistant
// key exists yet, it is imported into this encrypted store and scrubbed
// from the old plaintext slot.

export const DEFAULT_GEMINI_MODEL = 'gemini-2.0-flash'

const STORE_KEY = 'jee_gemini_key_v1'
const LEGACY_BYOK_KEY = 'jee_ai_tutor_byok_v1'
const IDB_NAME = 'jee-nexus-ai'
const IDB_STORE = 'keys'
const IDB_DEVICE_KEY = 'gemini-device-key'
const CHANGE_EVENT = 'jee-gemini-key-changed'

interface StoredKey {
  v: 1
  enc: 'aes-gcm' | 'none'
  /** base64 ciphertext (aes-gcm) or the raw key (none — fallback only) */
  data: string
  iv?: string // base64, aes-gcm only
  last4: string
  model: string
  savedAt: number
}

export interface GeminiKeyInfo {
  hasKey: boolean
  last4: string | null
  model: string
  encrypted: boolean
}

function readStored(): StoredKey | null {
  try {
    const raw = localStorage.getItem(STORE_KEY)
    if (!raw) return null
    const v = JSON.parse(raw) as Partial<StoredKey>
    if (typeof v.data !== 'string' || !v.data) return null
    return {
      v: 1,
      enc: v.enc === 'aes-gcm' ? 'aes-gcm' : 'none',
      data: v.data,
      iv: typeof v.iv === 'string' ? v.iv : undefined,
      last4: typeof v.last4 === 'string' ? v.last4 : '••••',
      model: typeof v.model === 'string' && v.model ? v.model : DEFAULT_GEMINI_MODEL,
      savedAt: typeof v.savedAt === 'number' ? v.savedAt : 0,
    }
  } catch {
    return null
  }
}

/** Synchronous metadata (never the key itself) for UI state. */
export function getGeminiKeyInfo(): GeminiKeyInfo {
  const s = readStored()
  if (!s) return { hasKey: false, last4: null, model: DEFAULT_GEMINI_MODEL, encrypted: true }
  return { hasKey: true, last4: s.last4, model: s.model, encrypted: s.enc === 'aes-gcm' }
}

function notify() {
  try {
    window.dispatchEvent(new Event(CHANGE_EVENT))
  } catch { /* noop */ }
}

/** Subscribe to key save/remove (this tab + other tabs via storage event). */
export function subscribeGeminiKey(cb: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORE_KEY || e.key === null) cb()
  }
  window.addEventListener(CHANGE_EVENT, cb)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(CHANGE_EVENT, cb)
    window.removeEventListener('storage', onStorage)
  }
}

// ------------------------------------------------------------- crypto helpers

function toB64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(bin)
}

function fromB64(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function idbOpen(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1)
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) req.result.createObjectStore(IDB_STORE)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function idbGet<T>(db: IDBDatabase, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const req = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(key)
    req.onsuccess = () => resolve(req.result as T | undefined)
    req.onerror = () => reject(req.error)
  })
}

function idbPut(db: IDBDatabase, key: string, value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite')
    tx.objectStore(IDB_STORE).put(value, key)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

/** Non-extractable AES-GCM device key, generated once and kept in IDB. */
async function deviceKey(create: boolean): Promise<CryptoKey | null> {
  if (!window.isSecureContext || !window.crypto?.subtle || typeof indexedDB === 'undefined') return null
  try {
    const db = await idbOpen()
    try {
      const existing = await idbGet<CryptoKey>(db, IDB_DEVICE_KEY)
      if (existing) return existing
      if (!create) return null
      const key = await window.crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
        'encrypt',
        'decrypt',
      ])
      await idbPut(db, IDB_DEVICE_KEY, key)
      return key
    } finally {
      db.close()
    }
  } catch {
    return null
  }
}

// ------------------------------------------------------------- public API

export async function saveGeminiKey(rawKey: string, model?: string): Promise<GeminiKeyInfo> {
  const key = rawKey.trim()
  if (!key) throw new Error('Enter your Gemini API key first.')
  const cleanModel = (model ?? '').trim() || DEFAULT_GEMINI_MODEL
  const last4 = key.slice(-4)
  const dev = await deviceKey(true)
  let stored: StoredKey
  if (dev) {
    const iv = window.crypto.getRandomValues(new Uint8Array(12))
    const cipher = await window.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      dev,
      new TextEncoder().encode(key)
    )
    stored = {
      v: 1, enc: 'aes-gcm', data: toB64(new Uint8Array(cipher)), iv: toB64(iv),
      last4, model: cleanModel, savedAt: Date.now(),
    }
  } else {
    stored = { v: 1, enc: 'none', data: key, last4, model: cleanModel, savedAt: Date.now() }
  }
  localStorage.setItem(STORE_KEY, JSON.stringify(stored))
  notify()
  return getGeminiKeyInfo()
}

/** Decrypt and return the key for a single request. Null if none saved or
 *  decryption fails (e.g. IDB was cleared — the ciphertext is then useless
 *  and the student must paste the key again). */
export async function loadGeminiKey(): Promise<{ key: string; model: string } | null> {
  await ensureGeminiKeyMigrated()
  const s = readStored()
  if (!s) return null
  if (s.enc === 'none') return { key: s.data, model: s.model }
  const dev = await deviceKey(false)
  if (!dev || !s.iv) return null
  try {
    const plain = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromB64(s.iv) },
      dev,
      fromB64(s.data)
    )
    return { key: new TextDecoder().decode(plain), model: s.model }
  } catch {
    return null
  }
}

export function removeGeminiKey() {
  try {
    localStorage.removeItem(STORE_KEY)
  } catch { /* noop */ }
  scrubLegacyGeminiKey()
  notify()
}

/** Remove a Gemini key from the legacy plaintext BYO-key slot (other
 *  providers' keys there are left untouched for the Doubt Solver). */
function scrubLegacyGeminiKey() {
  try {
    const raw = localStorage.getItem(LEGACY_BYOK_KEY)
    if (!raw) return
    const v = JSON.parse(raw) as { provider?: string; apiKey?: string }
    if (v.provider === 'gemini' && v.apiKey) {
      localStorage.setItem(LEGACY_BYOK_KEY, JSON.stringify({ ...v, provider: '', apiKey: '' }))
    }
  } catch { /* noop */ }
}

let migrationDone = false

/** One-time import of a legacy plaintext Gemini BYO key into the encrypted
 *  store. Safe to call on every mount. */
export async function ensureGeminiKeyMigrated(): Promise<void> {
  if (migrationDone) return
  migrationDone = true
  try {
    if (readStored()) return
    const raw = localStorage.getItem(LEGACY_BYOK_KEY)
    if (!raw) return
    const v = JSON.parse(raw) as { provider?: string; apiKey?: string; model?: string }
    if (v.provider !== 'gemini' || !v.apiKey?.trim()) return
    await saveGeminiKey(v.apiKey, v.model)
    scrubLegacyGeminiKey()
  } catch { /* migration is best-effort */ }
}

/** Validate a key against Google via our proxy (minimal request server-side). */
export async function testGeminiKey(
  key: string,
  model?: string
): Promise<{ ok: boolean; model: string; error?: string }> {
  const res = await fetch('/api/ai-assistant/test', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-gemini-key': key.trim(),
      ...(model?.trim() ? { 'x-gemini-model': model.trim() } : {}),
    },
    body: '{}',
  })
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; model?: string; error?: string }
  if (!res.ok || !data.ok) {
    return { ok: false, model: data.model ?? model ?? DEFAULT_GEMINI_MODEL, error: data.error ?? `Test failed (${res.status})` }
  }
  return { ok: true, model: data.model ?? model ?? DEFAULT_GEMINI_MODEL }
}
