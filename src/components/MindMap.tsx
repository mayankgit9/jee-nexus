'use client'
import { useState } from 'react'
import { Network, AlertTriangle, Sigma, ChevronDown } from 'lucide-react'
import type { ChapterNotes, NoteBranch } from '@/lib/shortNotes'
import { topicBranchFor } from '@/lib/mindmaps'
import { MathText } from '@/components/MathText'
import { cn } from '@/lib/utils'

const COLORS = ['#059669','#d97706','#2563eb','#db2777','#7c3aed','#0891b2','#ea580c','#16a34a']

function BranchCard({ b, i, open, focused, side, onToggle }: {
  b: NoteBranch; i: number; open: boolean; focused: boolean; side: 'left' | 'right' | 'stack'; onToggle: () => void
}) {
  const color = COLORS[i % COLORS.length]
  return (
    <div className="relative">
      {side !== 'stack' && (
        <span aria-hidden className={cn('absolute top-7 hidden h-0.5 w-6 lg:block', side === 'left' ? '-right-6' : '-left-6')}
          style={{ background: `linear-gradient(${side === 'left' ? '90deg' : '270deg'}, ${color}, transparent)` }} />
      )}
      <div className={cn('overflow-hidden rounded-2xl border bg-card text-card-foreground shadow-sm', open && 'ring-2')}
        style={{ borderColor: color + '99', ['--tw-ring-color' as string]: color }}>
        <button type="button" onClick={onToggle} aria-expanded={open}
          className="flex min-h-12 w-full items-center justify-between gap-2 px-4 py-3 text-left">
          <span className="min-w-0 font-display text-sm font-bold leading-snug">
            <span className="mr-2 inline-block h-2.5 w-2.5 shrink-0 rounded-full align-middle" style={{ background: color }} />
            {b.title}
            {focused && <span className="ml-2 whitespace-nowrap rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-300">YOUR TOPIC</span>}
          </span>
          <ChevronDown className={cn('h-4 w-4 shrink-0 transition', open && 'rotate-180')} />
        </button>
        {open && (
          <ul className="space-y-2 border-t border-border/60 px-4 py-3 text-sm leading-relaxed">
            {b.points.map((p) => (
              <li key={p} className="flex gap-2">
                <span aria-hidden className="mt-0.5 shrink-0 font-bold" style={{ color }}>▸</span>
                <span className="min-w-0 break-words"><MathText text={p} /></span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

/** Mind map: chapter centre with topic branches flowing out left/right
 *  (stacked on small screens). Flow layout — branches can never overlap
 *  or clip, whatever the title lengths or branch count. */
export function MindMap({ chapter, focusTopic }: { chapter: ChapterNotes; focusTopic?: string | null }) {
  const focusHit = focusTopic ? topicBranchFor(chapter.chapterKey, focusTopic) : null
  const focused = focusHit && focusHit.confidence !== 'chapter' ? focusHit.branch.title : null
  const [open, setOpen] = useState<string | null>(focused ?? chapter.branches[0]?.title ?? null)
  const toggle = (t: string) => setOpen(open === t ? null : t)
  const left = chapter.branches.filter((_, i) => i % 2 === 0)
  const right = chapter.branches.filter((_, i) => i % 2 === 1)
  const centre = (
    <div className="rounded-[1.5rem] border border-primary/40 bg-card p-5 text-center text-card-foreground shadow-[var(--shadow-card)]">
      <Network className="mx-auto h-6 w-6 text-primary" />
      <p className="mt-2 font-display text-lg font-bold leading-tight">{chapter.title}</p>
      <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{chapter.hook}</p>
      <p className="mt-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{chapter.branches.length} topics · tap to expand</p>
    </div>
  )
  return (
    <div>
      {/* desktop/tablet web: branches left + centre + branches right */}
      <div className="hidden items-start gap-6 lg:grid lg:grid-cols-[1fr_15rem_1fr]">
        <div className="space-y-3">
          {left.map((b) => { const i = chapter.branches.indexOf(b); return (
            <BranchCard key={b.title} b={b} i={i} side="left" open={open === b.title} focused={focused === b.title} onToggle={() => toggle(b.title)} />) })}
        </div>
        <div className="sticky top-24">{centre}</div>
        <div className="space-y-3">
          {right.map((b) => { const i = chapter.branches.indexOf(b); return (
            <BranchCard key={b.title} b={b} i={i} side="right" open={open === b.title} focused={focused === b.title} onToggle={() => toggle(b.title)} />) })}
        </div>
      </div>
      {/* mobile / tablet portrait: centre on top, branches stacked */}
      <div className="lg:hidden">
        {centre}
        <div className="mt-4 space-y-3">
          {chapter.branches.map((b, i) => (
            <BranchCard key={b.title} b={b} i={i} side="stack" open={open === b.title} focused={focused === b.title} onToggle={() => toggle(b.title)} />
          ))}
        </div>
      </div>
      <div className="mt-5 grid gap-3 md:grid-cols-2">
        <div className="rounded-[1.4rem] border border-primary/30 bg-primary/[0.06] p-4 text-card-foreground">
          <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-primary"><Sigma className="h-4 w-4" /> Formula / key reactions</p>
          <ul className="mt-2.5 space-y-1.5 text-sm">
            {chapter.formulas.map((f) => (
              <li key={f} className="break-words rounded-lg bg-card px-3 py-2 font-medium leading-relaxed"><MathText text={f} /></li>
            ))}
          </ul>
        </div>
        <div className="rounded-[1.4rem] border border-rose-500/35 bg-rose-500/[0.06] p-4 text-card-foreground">
          <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-rose-700 dark:text-rose-300"><AlertTriangle className="h-4 w-4" /> Common traps</p>
          <ul className="mt-2.5 space-y-2 text-sm leading-relaxed">
            {chapter.traps.map((t) => <li key={t} className="flex gap-2"><span aria-hidden className="text-rose-500">•</span><span className="min-w-0 break-words"><MathText text={t} /></span></li>)}
          </ul>
        </div>
      </div>
    </div>
  )
}
