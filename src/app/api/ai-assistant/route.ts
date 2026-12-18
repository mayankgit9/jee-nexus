import { NextRequest } from 'next/server'
import { getSessionUser, jsonError, rateLimit, clientIp } from '@/lib/auth'
import {
  assertNotInTest,
  buildSystemPrompt,
  readGeminiKey,
  resolveModel,
  sanitizeContext,
  streamGeminiChat,
  type AiAction,
  type ChatTurn,
} from './_shared'

/**
 * POST /api/ai-assistant — context-aware Gemini assistant (streaming).
 *
 * Headers: x-gemini-key (student's own key, per-request, never stored or
 * logged), x-gemini-model (optional; default gemini-2.0-flash or
 * GEMINI_MODEL env).
 * Body: { messages: [{role, content}], context: AiContextState,
 *         action?: 'chat'|'hint'|'explain'|'why-wrong'|'similar'|'formula' }
 * Response: text/plain token stream.
 *
 * Disabled during tests: 403 when context.inTest is set OR the signed-in
 * student has a live (in_progress, unexpired, non-paused) exam attempt.
 */
const ACTIONS: AiAction[] = ['chat', 'hint', 'explain', 'why-wrong', 'similar', 'formula']

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      messages?: ChatTurn[]
      context?: unknown
      action?: string
    }
    const context = sanitizeContext(body.context)

    // Test lockout first — cheapest check, and no quota spent on refusals.
    await assertNotInTest(context.inTest)

    const key = readGeminiKey(req)
    const model = resolveModel(req)

    const turns = Array.isArray(body.messages) ? body.messages : []
    const history = turns
      .filter(
        (t) =>
          t && (t.role === 'user' || t.role === 'assistant') &&
          typeof t.content === 'string' && t.content.trim()
      )
      .slice(-20)
      .map((t) => ({ role: t.role, content: t.content.slice(0, 4000) }))
    if (history.length === 0) {
      return Response.json({ error: 'messages is required' }, { status: 400 })
    }
    const action: AiAction = ACTIONS.includes(body.action as AiAction)
      ? (body.action as AiAction)
      : 'chat'

    // Rate limits protect the proxy itself (the quota spent is the
    // student's own): generous for signed-in, tighter per-IP for guests.
    const user = await getSessionUser().catch(() => null)
    if (user) {
      await rateLimit(`ai-assistant:${user.id}`, 60, 60 * 60 * 1000)
    } else {
      await rateLimit(`ai-assistant-ip:${clientIp(req)}`, 20, 60 * 60 * 1000)
    }

    const systemPrompt = buildSystemPrompt(context, action)
    return streamGeminiChat(key, model, systemPrompt, history)
  } catch (err) {
    return jsonError(err)
  }
}
