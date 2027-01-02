'use client'

// JEE NEXUS — admin render-check harness.
// Renders EVERY question of a year+subject through the real student-facing
// components (QuestionCard + MathText + figure images) directly in the
// browser and DOM-asserts the render: stem visible, options rendered,
// every figure image actually loads, no garbage text.
// Driven headlessly by Playwright through window.__renderCheck.
import { useCallback, useEffect, useRef, useState } from 'react'
import { QuestionCard } from '@/components/QuestionCard'
import { MathText } from '@/components/MathText'
import type { PublicQuestion } from '@/lib/types'
import { isAdminUser } from '@/lib/adminAccess'

interface Issue { pid: string; kind: string; detail?: string }

function PUAcheck(s: string): boolean {
  return /[\uE000-\uF8FF\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(s)
}

// PUA outside KaTeX math rendering (KaTeX/MathML annotation layers carry
// private-use glyphs for math symbols legitimately)
function puaOutsideKatex(el: HTMLElement): boolean {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let node: Node | null
  while ((node = walker.nextNode())) {
    let p: HTMLElement | null = node.parentElement
    let inKatex = false
    while (p) {
      if (p.classList && (p.classList.contains('katex') || p.classList.contains('katex-mathml'))) { inKatex = true; break }
      p = p.parentElement
    }
    if (!inKatex && PUAcheck(node.nodeValue ?? '')) return true
  }
  return false
}

async function api<T>(path: string): Promise<T> {
  const r = await fetch(path, { headers: { accept: 'application/json' } })
  if (!r.ok) throw new Error(`${path} -> ${r.status}`)
  return r.json() as Promise<T>
}

interface AdminDetail {
  question: {
    id: string; publicId: string; type: string; text: string;
    options: { idx: number; text: string; isCorrect: boolean }[];
    solution: { body: string | null } | null;
  }
}

export default function RenderCheckPage() {
  const [params, setParams] = useState<URLSearchParams | null>(null)
  const [auth, setAuth] = useState<'checking' | 'admin' | 'denied'>('checking')
  const [current, setCurrent] = useState<PublicQuestion | null>(null)
  const [currentSol, setCurrentSol] = useState<string | null>(null)
  const [status, setStatus] = useState('idle')
  const stateRef = useRef({
    checked: 0, failed: 0, issues: [] as Issue[], done: false, running: false, stop: false,
  })

  useEffect(() => {
    setParams(new URLSearchParams(window.location.search))
    ;(window as unknown as { __renderCheck: object }).__renderCheck = {
      get state() { return { ...stateRef.current, issues: [...stateRef.current.issues] } },
      stop() { stateRef.current.stop = true },
    }
    ;(async () => {
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          const r = await api<{ user: { role: string; email: string | null } | null }>('/api/auth/me')
          setAuth(isAdminUser(r.user) ? 'admin' : 'denied')
          if (isAdminUser(r.user)) return
          return // non-admin: stop retrying
        } catch {
          await new Promise((res) => setTimeout(res, 8000 + attempt * 6000))
        }
      }
      setAuth('denied')
    })()
  }, [])

  const waitImages = useCallback(async (root: HTMLElement): Promise<string[]> => {
    const bad: string[] = []
    const imgs = Array.from(root.querySelectorAll('img'))
    const deadline = Date.now() + 12_000
    while (Date.now() < deadline) {
      const pending = imgs.filter((im) => !(im as HTMLImageElement).complete)
      if (!pending.length) break
      await new Promise((r) => setTimeout(r, 250))
    }
    for (const im0 of imgs) {
      const im = im0 as HTMLImageElement
      if (!im.complete || im.naturalWidth === 0) bad.push(`image not loaded: ${im.getAttribute('src')}`)
    }
    return bad
  }, [])

  const checkOne = useCallback(async (q: PublicQuestion, solBody: string | null, cardEl: HTMLElement) => {
    const issues: Issue[] = []
    const text = (cardEl.innerText ?? '').trim()
    if (text.length < 15) issues.push({ pid: q.publicId, kind: 'text_missing' })
    if (/\bundefined\b|\bNaN\b|\[object/.test(text)) issues.push({ pid: q.publicId, kind: 'garbage_text', detail: text.slice(0, 80) })
    if (puaOutsideKatex(cardEl)) issues.push({ pid: q.publicId, kind: 'pua_chars' })
    const isMcq = q.type === 'mcq_single' || q.type === 'mcq_multi'
    if (isMcq) {
      const rows = cardEl.querySelectorAll('[role="radio"], [role="checkbox"], button, label').length
      if (rows < q.options.length) issues.push({ pid: q.publicId, kind: 'options_missing', detail: `${rows} < ${q.options.length}` })
      if (q.options.length < 2) issues.push({ pid: q.publicId, kind: 'options_too_few' })
    }
    for (const bad of await waitImages(cardEl)) {
      issues.push({ pid: q.publicId, kind: 'image_broken', detail: bad })
    }
    if (solBody !== null && solBody.length >= 20) {
      const solEl2 = document.getElementById('rc-sol')
      const solText = (solEl2?.innerText ?? '').trim()
      if (solText.length < 15) issues.push({ pid: q.publicId, kind: 'solution_render_missing' })
      if (/\bundefined\b|\bNaN\b|\[object/.test(solText)) issues.push({ pid: q.publicId, kind: 'solution_garbage' })
    }
    return issues
  }, [waitImages])

  const startedRef = useRef(false)
  useEffect(() => {
    if (auth !== 'admin' || !params) return
    if (startedRef.current) return // exactly one sweep loop ever
    startedRef.current = true
    const year = params.get('year')
    const singlePid = params.get('pid')
    const subject = params.get('subject') ?? 'physics'
    const maxPages = Number(params.get('pages') ?? 9999)
    const withSolutions = params.get('solutions') === '1'
    if (!year && !singlePid) { setStatus('missing ?year= or ?pid= param'); return }
    let cancelled = false
    ;(async () => {
      stateRef.current.running = true
      const st = stateRef.current
      try {
        // ---- single-question mode (?pid=PYQ…&solutions=1): render one card for screenshot QA ----
        if (singlePid) {
          const d = await api<{ question: PublicQuestion }>(`/api/questions/detail?publicId=${encodeURIComponent(singlePid)}`)
          const q = d.question
          let solBody: string | null = null
          try {
            const a = await api<AdminDetail>(`/api/admin/questions?id=${encodeURIComponent(q.id)}`)
            solBody = a.question.solution?.body ?? null
          } catch { solBody = null }
          setCurrent(q)
          setCurrentSol(solBody)
          setStatus(`single ${q.publicId}`)
          await new Promise((r) => setTimeout(r, 1500))
          const cardEl = document.getElementById('rc-card') as HTMLElement | null
          if (cardEl) {
            const solEl = document.getElementById('rc-sol')
            if (solEl && solBody !== null) solEl.dataset.solText = solEl.innerText
            const issues = await checkOne(q, solBody, cardEl)
            st.issues.push(...issues)
            if (issues.length) st.failed++
            st.checked++
          }
          stateRef.current.done = true
          stateRef.current.running = false
          setStatus(`done: single ${q.publicId}, ${st.failed} issues`)
          return
        }
        let page = 1, pagesDone = 0
        while (!cancelled && !st.stop && pagesDone < maxPages) {
          let d: { questions: PublicQuestion[]; pageCount: number; page: number } | null = null
          for (let attempt = 0; attempt < 5 && !d; attempt++) {
            try {
              d = await api<{ questions: PublicQuestion[]; pageCount: number; page: number }>(
                `/api/pyq?year=${year}&subject=${subject}&page=${page}`)
            } catch {
              await new Promise((r) => setTimeout(r, 12000 + attempt * 10000))
            }
          }
          if (!d) { st.issues.push({ pid: '-', kind: 'api_flap_gave_up', detail: `page ${page}` }); break }
          if (!d.questions.length) break
          for (const q of d.questions) {
            if (cancelled || st.stop) break
            let solBody: string | null = null
            if (withSolutions) {
              try {
                const a = await api<AdminDetail>(`/api/admin/questions?id=${encodeURIComponent(q.id)}`)
                solBody = a.question.solution?.body ?? null
              } catch { solBody = null }
            }
            setCurrent(q)
            setCurrentSol(solBody)
            setStatus(`render ${q.publicId} (${st.checked + 1} checked)`)
            await new Promise((r) => setTimeout(r, solBody !== null ? 900 : 420))
            const cardEl = document.getElementById('rc-card') as HTMLElement | null
            if (cardEl) {
              const solEl = document.getElementById('rc-sol')
              if (solEl && solBody !== null) solEl.dataset.solText = solEl.innerText
              const issues = await checkOne(q, solBody, cardEl)
              st.issues.push(...issues)
              if (issues.length) { st.failed++; console.warn('ISSUES', q.publicId, issues) }
              st.checked++
            } else {
              st.issues.push({ pid: q.publicId, kind: 'card_not_mounted' })
              st.failed++
            }
          }
          pagesDone++
          if (page >= d.pageCount) break
          page++
        }
      } catch (e) {
        st.issues.push({ pid: '-', kind: 'fatal', detail: String(e).slice(0, 160) })
      } finally {
        stateRef.current.done = true
        stateRef.current.running = false
        setStatus(`done: ${st.checked} checked, ${st.failed} with issues`)
      }
    })()
    return () => { cancelled = true }
  }, [auth, params, checkOne])

  return (
    <div className="min-h-screen bg-background p-4 text-foreground">
      <div className="mb-3 rounded-lg border border-border bg-card p-3 text-sm">
        <b>Render check</b> — {params?.get('year') ?? '…'} {params?.get('subject') ?? ''} · status: {status} ·
        auth: {auth}
      </div>
      {auth === 'denied' && <div className="p-6 text-center text-muted-foreground">admin session required</div>}
      <div id="rc-card" className="mx-auto max-w-3xl">
        {current && (
          <QuestionCard
            question={current}
            loggedIn
            readOnly
            enableHints={false}
            onSubmit={() => {}}
          />
        )}
      </div>
      {currentSol !== null && currentSol.length >= 20 && (
        <div id="rc-sol" className="mx-auto mt-4 max-w-3xl rounded-xl border border-primary/25 bg-primary/[0.04] p-5">
          <h4 className="mb-2 text-sm font-semibold text-primary">Detailed Solution (render check)</h4>
          <MathText text={currentSol} />
        </div>
      )}
    </div>
  )
}
