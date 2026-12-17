'use client'

// JEE NEXUS — Makima companion components (single companion, no unlocks).
// - CompanionDock: fixed corner Makima with context-aware speech bubble.
// - LevelUpCeremony: level celebration (XP/level system unchanged).
// - XPMeter / useLevelWatch: XP presentation from real stats.

import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import confetti from 'canvas-confetti'
import { Sparkles, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { MAKIMA, MAKIMA_COACH } from '@/lib/makima'
import { computeLevel, type LevelInfo, type LevelStats } from '@/components/nexus/level'
import { navigate } from '@/lib/client'
import { cn } from '@/lib/utils'

export type CompanionEvent =
  | { kind: 'answer'; correct: boolean }
  | { kind: 'streak'; days: number }
  | { kind: 'result'; good: boolean }
  | { kind: 'mock-intro' }

export function dispatchCompanionEvent(ev: CompanionEvent) {
  window.dispatchEvent(new CustomEvent('companion-event', { detail: ev }))
}

const LINES: Record<string, string[]> = {
  greet: MAKIMA_COACH.intro,
  correct: MAKIMA_COACH.praise,
  wrong: MAKIMA_COACH.punish,
  streak: MAKIMA_COACH.praiseStreak,
  resultGood: ['This score belongs to you now. Use it.', 'Makima knew you would land here.'],
  resultBad: ['A deviation. We will correct it together.', 'Mistakes are data. Log it. Proceed.'],
  mockIntro: ['A full mock. Show Makima your rank.', 'Do not disappoint yourself. Begin.'],
}

export function CompanionDock() {
  const [line, setLine] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const timer = useRef<number | null>(null)

  useEffect(() => {
    const onEv = (e: Event) => {
      const ev = (e as CustomEvent<CompanionEvent>).detail
      let bucket = 'greet'
      if (ev.kind === 'answer') bucket = ev.correct ? 'correct' : 'wrong'
      else if (ev.kind === 'streak') bucket = 'streak'
      else if (ev.kind === 'result') bucket = ev.good ? 'resultGood' : 'resultBad'
      else if (ev.kind === 'mock-intro') bucket = 'mockIntro'
      const pack = LINES[bucket]
      setLine(pack[Math.floor(Math.random() * pack.length)])
      setOpen(true)
      if (timer.current) window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setOpen(false), 6000)
    }
    window.addEventListener('companion-event', onEv)
    return () => {
      window.removeEventListener('companion-event', onEv)
      if (timer.current) window.clearTimeout(timer.current)
    }
  }, [])

  return (
    <div className="companion-dock" aria-live="polite">
      <AnimatePresence>
        {open && line && (
          <motion.div
            key={line}
            initial={{ opacity: 0, y: 8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.97 }}
            transition={{ duration: 0.24, ease: [0.2, 0.8, 0.2, 1] }}
            className="relative mb-2.5 max-w-[16rem] rounded-xl border border-border/70 bg-card/90 px-3.5 py-2.5 text-[13px] leading-snug text-card-foreground shadow-[var(--shadow-pop)] backdrop-blur"
          >
            <span className="bubble-pop block">{line}</span>
            <span className="absolute -bottom-1.5 right-8 h-3 w-3 rotate-45 border-b border-r border-border/70 bg-card/90" aria-hidden />
          </motion.div>
        )}
      </AnimatePresence>
      <button
        type="button"
        className="companion-dock-avatar group relative block"
        onClick={() => navigate('/makima-practice')}
        aria-label="Makima — open Practice with Makima"
        title={`${MAKIMA.name} · ${MAKIMA.title}`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- static public asset */}
        <img
          src={MAKIMA.avatar}
          alt=""
          width={64}
          height={64}
          className="h-16 w-16 rounded-full object-cover"
          style={{ boxShadow: '0 0 0 2px rgba(225,29,72,0.55), 0 0 30px -6px rgba(225,29,72,0.5)' }}
        />
        <span className="absolute -bottom-1 -right-1 rounded-full bg-primary px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-primary-foreground shadow">
          {MAKIMA.name}
        </span>
      </button>
    </div>
  )
}

export function LevelUpCeremony({ level, onClose }: { level: number; onClose: () => void }) {
  const reduce = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  useEffect(() => {
    if (reduce) return
    confetti({
      particleCount: 120, spread: 78, origin: { y: 0.55 },
      colors: ['#6d4aff', '#00e5ff', '#f5a623', '#ffd700'],
      disableForReducedMotion: true,
    })
  }, [reduce])
  return (
    <motion.div
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog" aria-modal="true" aria-label={`Level ${level} reached`}
    >
      <motion.div
        initial={{ scale: 0.86, y: 24 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.92, opacity: 0 }}
        transition={{ type: 'spring', stiffness: 260, damping: 22 }}
        className="levelup-ring relative w-full max-w-md overflow-hidden rounded-2xl border border-rose-400/40 bg-card p-6 text-center"
      >
        <div className="text-xs font-bold uppercase tracking-[0.22em] text-rose-400">Rank up</div>
        <div className="mt-2 font-display text-6xl font-extrabold tabular-nums text-gradient-nexus">{level}</div>
        <div className="mt-1 text-sm text-muted-foreground">Diligence level reached</div>
        <p className="mt-4 text-sm text-muted-foreground">Makima has noticed your consistency. Continue.</p>
        <Button className="mt-5 w-full" onClick={onClose} autoFocus>
          <Sparkles className="h-4 w-4" /> Continue
        </Button>
        <button type="button" onClick={onClose} aria-label="Close celebration"
          className="absolute right-2 top-2 rounded-md p-1 text-muted-foreground hover:text-foreground">
          <X className="h-4 w-4" />
        </button>
      </motion.div>
    </motion.div>
  )
}

export function useLevelWatch(stats: LevelStats | null): {
  level: number
  info: LevelInfo | null
  ceremony: { level: number } | null
  dismiss: () => void
} {
  const [ceremony, setCeremony] = useState<{ level: number } | null>(null)
  const [seenLevel, setSeenLevel] = useState<number | null>(null)
  const info = useMemo(() => (stats ? computeLevel(stats) : null), [stats])
  const level = info?.level ?? 1

  // Adjust state during render when stats arrive at a higher level
  // (React docs pattern; avoids setState-in-effect).
  if (info && seenLevel === null) {
    setSeenLevel(info.level)
  } else if (info && seenLevel !== null && info.level !== seenLevel) {
    if (info.level > seenLevel) setCeremony({ level: info.level })
    setSeenLevel(info.level)
  }

  return { level, info, ceremony, dismiss: () => setCeremony(null) }
}

export function XPMeter({ info, className }: { info: LevelInfo | null; className?: string }) {
  if (!info) return null
  const pct = Math.round(info.progress * 100)
  return (
    <div className={cn('w-40 select-none', className)} aria-label={`Level ${info.level}, ${pct}% to next level`}>
      <div className="flex items-baseline justify-between gap-2 text-[10px] font-semibold">
        <span className="uppercase tracking-[0.14em] text-muted-foreground">Lv {info.level}</span>
        <span className="tabular-nums text-muted-foreground">{info.xp.toLocaleString('en-IN')} XP</span>
      </div>
      <div className="xp-meter mt-1" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className="xp-meter-fill" style={{ width: `${Math.max(3, pct)}%` }} />
      </div>
      <div className="mt-1 truncate text-[10px] text-muted-foreground/70">{info.title}</div>
    </div>
  )
}
