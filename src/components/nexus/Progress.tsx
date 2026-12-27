'use client'

// JEE NEXUS — progress components: XP meter, level watch, level-up ceremony.

import { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Sparkles, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { computeLevel, type LevelInfo, type LevelStats } from '@/components/nexus/level'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/lib/i18n'

export type StatsEvent =
  | { kind: 'answer'; correct: boolean }
  | { kind: 'result'; good: boolean }

export function dispatchStatsEvent(ev: StatsEvent) {
  window.dispatchEvent(new CustomEvent('stats-event', { detail: ev }))
}

export function LevelUpCeremony({ level, onClose }: { level: number; onClose: () => void }) {
  const { t } = useLanguage()
  const reduce = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  useEffect(() => {
    if (reduce) return
    // canvas-confetti loads on demand — it is not needed for first paint.
    let alive = true
    void import('canvas-confetti').then(({ default: confetti }) => {
      if (!alive) return
      confetti({
        particleCount: 120, spread: 78, origin: { y: 0.55 },
        colors: ['#6d4aff', '#00e5ff', '#f5a623', '#ffd700'],
        disableForReducedMotion: true,
      })
    }).catch(() => {})
    return () => { alive = false }
  }, [reduce])
  // modal dialog: Escape closes (focus already lands on Continue via autoFocus)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <motion.div
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog" aria-modal="true" aria-label={t('progress.levelAria', { level })}
    >
      <motion.div
        initial={{ scale: 0.86, y: 24 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.92, opacity: 0 }}
        transition={{ type: 'spring', stiffness: 260, damping: 22 }}
        className="levelup-ring relative w-full max-w-md overflow-hidden rounded-2xl border border-primary/40 bg-card p-6 text-center"
      >
        <div className="text-xs font-bold uppercase tracking-[0.22em] text-primary">{t('progress.rankUp')}</div>
        <div className="mt-2 font-display text-6xl font-extrabold tabular-nums text-gradient-nexus">{level}</div>
        <div className="mt-1 text-sm text-muted-foreground">{t('progress.levelReached')}</div>
        <p className="mt-4 text-sm text-muted-foreground">{t('progress.keepGoing')}</p>
        <Button className="mt-5 w-full" onClick={onClose} autoFocus>
          <Sparkles className="h-4 w-4" /> {t('progress.continue')}
        </Button>
        <button type="button" onClick={onClose} aria-label={t('progress.close')}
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
  const { t } = useLanguage()
  if (!info) return null
  const pct = Math.round(info.progress * 100)
  return (
    <div className={cn('w-40 select-none', className)} aria-label={t('progress.xpAria', { level: info.level, pct })}>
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
