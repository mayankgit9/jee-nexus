import { NextRequest } from 'next/server'
import { getSessionUser, jsonError, rateLimit, clientIp } from '@/lib/auth'
import { readAiConfig, testAiConfig } from '../_shared'

/** POST /api/ai-assistant/test — validate provider+key+model (minimal
 *  request; auto-falls-back from dead models and reports model used). */
export async function POST(req: NextRequest) {
  try {
    const cfg = readAiConfig(req)
    const user = await getSessionUser().catch(() => null)
    if (user) await rateLimit(`ai-assistant-test:${user.id}`, 30, 60 * 60 * 1000)
    else await rateLimit(`ai-assistant-test-ip:${clientIp(req)}`, 15, 60 * 60 * 1000)
    return testAiConfig(cfg)
  } catch (err) { return jsonError(err) }
}
