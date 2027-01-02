'use client'
import { useState } from 'react'
import { Network, AlertTriangle, Sigma, ChevronDown } from 'lucide-react'
import type { ChapterNotes } from '@/lib/shortNotes'
import { topicBranchFor } from '@/lib/mindmaps'
import { cn } from '@/lib/utils'

const COLORS = ['#34d399','#fbbf24','#60a5fa','#f472b6','#a78bfa','#22d3ee','#fb923c','#4ade80']

/** Spider-web mind map: chapter centre, topic branches radiating out.
 *  Desktop: radial web with SVG spokes; mobile: centre card + stacked branches. */
export function MindMap({ chapter, focusTopic }: { chapter: ChapterNotes; focusTopic?: string | null }) {
  const focused = focusTopic ? topicBranchFor(chapter.chapterKey, focusTopic)?.branch.title ?? null : null
  const [open, setOpen] = useState<string | null>(focused)
  const n = chapter.branches.length
  return (
    <div>
      {/* web (sm+) */}
      <div className="relative mx-auto hidden aspect-[16/10] max-w-4xl sm:block" role="img" aria-label={`Mind map of ${chapter.title}`}>
        <svg className="absolute inset-0 h-full w-full" viewBox="0 0 100 62.5" preserveAspectRatio="none" aria-hidden>
          {chapter.branches.map((b, i) => {
            const a = (i / n) * Math.PI * 2 - Math.PI / 2
            const x = 50 + Math.cos(a) * 38, y = 31.25 + Math.sin(a) * 24
            return <line key={b.title} x1="50" y1="31.25" x2={x} y2={y} stroke={COLORS[i % 8]} strokeWidth={open === b.title ? 0.7 : 0.35} opacity={open === b.title ? 0.95 : 0.45} />
          })}
          <ellipse cx="50" cy="31.25" rx="38" ry="24" fill="none" stroke="currentColor" strokeWidth="0.2" opacity="0.15" />
          <ellipse cx="50" cy="31.25" rx="24" ry="15" fill="none" stroke="currentColor" strokeWidth="0.2" opacity="0.12" />
        </svg>
        <div className="absolute left-1/2 top-1/2 w-44 -translate-x-1/2 -translate-y-1/2 rounded-[1.5rem] border border-primary/40 bg-card p-4 text-center shadow-[var(--shadow-card)]">
          <Network className="mx-auto h-5 w-5 text-primary" />
          <p className="mt-1 font-display text-sm font-bold leading-tight">{chapter.title}</p>
          <p className="mt-1 text-[11px] leading-snug text-muted-foreground">{chapter.hook}</p>
        </div>
        {chapter.branches.map((b, i) => {
          const a = (i / n) * Math.PI * 2 - Math.PI / 2
          const x = 50 + Math.cos(a) * 38, y = 50 + Math.sin(a) * 38.4
          return (
            <button key={b.title} type="button" onClick={() => setOpen(open === b.title ? null : b.title)}
              aria-expanded={open === b.title}
              className={cn('absolute w-36 -translate-x-1/2 -translate-y-1/2 rounded-2xl border bg-card px-3 py-2 text-xs font-semibold leading-tight shadow-sm transition hover:scale-[1.03]',
                open === b.title ? 'ring-2' : '')}
              style={{ left: `${x}%`, top: `${y}%`, borderColor: COLORS[i % 8], ['--tw-ring-color' as string]: COLORS[i % 8] }}>
              <span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: COLORS[i % 8] }} />{b.title}
            </button>
          )
        })}
      </div>
      {/* mobile centre */}
      <div className="rounded-[1.5rem] border border-primary/40 bg-card p-4 text-center sm:hidden">
        <Network className="mx-auto h-5 w-5 text-primary" />
        <p className="mt-1 font-display font-bold">{chapter.title}</p>
        <p className="text-xs text-muted-foreground">{chapter.hook}</p>
      </div>
      {/* branch detail cards */}
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        {chapter.branches.map((b, i) => {
          const isOpen = open === b.title
          return (
            <div key={b.title} className={cn('rounded-[1.4rem] border bg-card p-4', isOpen && 'ring-2')}
              style={{ borderColor: COLORS[i % 8] + '88', ['--tw-ring-color' as string]: COLORS[i % 8] }}>
              <button type="button" className="flex w-full items-center justify-between gap-2 text-left font-display text-sm font-bold"
                onClick={() => setOpen(isOpen ? null : b.title)} aria-expanded={isOpen}>
                <span><span className="mr-2 inline-block h-2.5 w-2.5 rounded-full" style={{ background: COLORS[i % 8] }} />{b.title}
                  {focused === b.title && <span className="ml-2 rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-300">YOUR TOPIC</span>}</span>
                <ChevronDown className={cn('h-4 w-4 shrink-0 transition', isOpen && 'rotate-180')} />
              </button>
              {isOpen && (
                <ul className="mt-2.5 space-y-1.5 text-sm leading-relaxed">
                  {b.points.map((p) => <li key={p} className="flex gap-2"><span aria-hidden style={{ color: COLORS[i % 8] }}>▸</span><span>{p}</span></li>)}
                </ul>
              )}
            </div>
          )
        })}
      </div>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <div className="rounded-[1.4rem] border border-primary/30 bg-primary/[0.06] p-4">
          <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-primary"><Sigma className="h-4 w-4" /> Formula / key reactions</p>
          <ul className="mt-2 space-y-1 text-sm">{chapter.formulas.map((f) => <li key={f} className="rounded-lg bg-card px-2.5 py-1.5 font-medium">{f}</li>)}</ul>
        </div>
        <div className="rounded-[1.4rem] border border-rose-500/35 bg-rose-500/[0.06] p-4">
          <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-rose-700 dark:text-rose-300"><AlertTriangle className="h-4 w-4" /> Common traps</p>
          <ul className="mt-2 space-y-1.5 text-sm">{chapter.traps.map((t) => <li key={t}>• {t}</li>)}</ul>
        </div>
      </div>
    </div>
  )
}

