'use client'
// Back-compat wrapper over the multi-provider store (src/lib/aiKeys.ts).
import {
  DEFAULT_GEMINI_MODEL, ensureAiKeysMigrated, getActiveAiKeyInfo, loadActiveAiKey,
  removeAiKey, saveAiKey, subscribeAiKeys, testAiKey,
} from './aiKeys'

export { DEFAULT_GEMINI_MODEL }
export interface GeminiKeyInfo { hasKey: boolean; last4: string | null; model: string; encrypted: boolean }

export function getGeminiKeyInfo(): GeminiKeyInfo {
  const info = getActiveAiKeyInfo()
  if (!info) return { hasKey: false, last4: null, model: DEFAULT_GEMINI_MODEL, encrypted: true }
  return { hasKey: true, last4: info.last4, model: info.model, encrypted: info.encrypted }
}
export const subscribeGeminiKey = subscribeAiKeys
export const ensureGeminiKeyMigrated = ensureAiKeysMigrated
export async function saveGeminiKey(rawKey: string, model?: string): Promise<GeminiKeyInfo> {
  await saveAiKey({ provider: 'gemini', key: rawKey, model, makeActive: true })
  return getGeminiKeyInfo()
}
export async function loadGeminiKey(): Promise<{ key: string; model: string } | null> {
  const loaded = await loadActiveAiKey()
  return loaded ? { key: loaded.key, model: loaded.model } : null
}
export function removeGeminiKey() {
  const info = getActiveAiKeyInfo()
  if (info) removeAiKey(info.id)
}
export const testGeminiKey = (key: string, model?: string) =>
  testAiKey({ provider: 'gemini', key, model: model ?? DEFAULT_GEMINI_MODEL })
