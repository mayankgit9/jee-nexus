import { NextRequest } from 'next/server'
import { getSessionUser, jsonError, rateLimit, clientIp } from '@/lib/auth'
import { readGeminiKey, resolveModel, testGeminiKey } from '../_shared'

/**
 * POST /api/ai-assistant/test — validate a Gemini API key with a minimal
 * upstream request. Headers: x-gemini-key, x-gemini-model (optional).
 * The key is used only for this call; never stored or logged.
 * Response: { ok: boolean, model: string, error?: string }
 *
 * No test-lockout here: validating a key leaks no answers, and Settings
 * is unreachable from inside the exam runner anyway.
 */
export async function POST(req: NextRequest) {
  try {
    const key = readGeminiKey(req)
    const model = resolveModel(req)
    const user = await getSessionUser().catch(() => null)
    if (user) {
      await rateLimit(`ai-assistant-test:${user.id}`, 20, 60 * 60 * 1000)
    } else {
      await rateLimit(`ai-assistant-test-ip:${clientIp(req)}`, 10, 60 * 60 * 1000)
    }
    return testGeminiKey(key, model)
  } catch (err) {
    return jsonError(err)
  }
}
