import { NextRequest } from 'next/server'
import { getSessionUser, jsonError, rateLimit, clientIp } from '@/lib/auth'
import { readAiConfig, listAiModels } from '../_shared'

/** POST /api/ai-assistant/models — list models this key can use. */
export async function POST(req: NextRequest) {
  try {
    const cfg = readAiConfig(req)
    const user = await getSessionUser().catch(() => null)
    if (user) await rateLimit(`ai-assistant-models:${user.id}`, 30, 60 * 60 * 1000)
    else await rateLimit(`ai-assistant-models-ip:${clientIp(req)}`, 15, 60 * 60 * 1000)
    return listAiModels(cfg)
  } catch (err) { return jsonError(err) }
}
