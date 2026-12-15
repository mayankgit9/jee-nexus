'use client'

// JEE NEXUS 8.0 — companion system components.
//
// - CompanionDock: fixed corner companion with context-aware speech bubble
//   (answers, streaks, results). Desktop-only; the mobile bottom bar leaves
//   no room for it.
// - LevelUpCeremony: full-screen celebration when a level is gained,
//   including companion unlock reveals ("gacha pull" moment).
// - WaifuAvatar / WaifuQuote: small reusable bits for embedding companion
//   presence in any view (leaderboard rows, AI chat, results...).

import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import confetti from 'canvas-confetti'
import { Sparkles, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  WAIFUS, WAIFU_BY_SLUG, RARITY_META, pickQuote, resolveCompanion,
  waifuUnlocksFor, nextWaifuFor, loadCompanionPrefs, saveCompanionPrefs,
  loadAffinity, saveAffinity, awardAffinity, bondProgress, BOND_STAGE_NAMES,
  type WaifuDef, type Rarity,
} from '@/lib/waifu'
import { sparkMultiplierFor, missionTick } from '@/lib/waifuLife'
import { computeLevel, type LevelInfo, type LevelStats } from '@/components/nexus/level'
import { navigate } from '@/lib/client'
import { cn } from '@/lib/utils'

// ---------- tiny bits ----------

export function WaifuAvatar({
  waifu, size = 40, className, ring = true,
}: { waifu: WaifuDef; size?: number; className?: string; ring?: boolean }) {
  return (
    <span
      className={cn('relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full', className)}
      style={{
        width: size, height: size,
        boxShadow: ring ? `0 0 0 2px color-mix(in srgb, ${RARITY_META[waifu.rarity].ring} 60%, transparent)` : undefined,
      }}
      aria-hidden={false}
      role="img"
      aria-label={`${waifu.name} companion avatar`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- static public asset */}
      <img src={waifu.avatar} alt="" width={size} height={size} className="h-full w-full object-cover" loading="lazy" />
    </span>
  )
}

export function WaifuQuote({ waifu, children, className }: { waifu: WaifuDef | null; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('flex items-start gap-3', className)}>
      {waifu && <WaifuAvatar waifu={waifu} size={36} />}
      <div className="relative min-w-0 flex-1 rounded-xl border border-border/70 bg-card/80 px-3.5 py-2.5 text-sm leading-relaxed backdrop-blur">
        <span className="bubble-pop block">{children}</span>
      </div>
    </div>
  )
}

// ---------- companion dock ----------

export type CompanionEvent =
  | { kind: 'answer'; correct: boolean }
  | { kind: 'streak'; days: number }
  | { kind: 'result'; good: boolean }
  | { kind: 'mock-intro' }

/** One global dock instance lives in the shell; views dispatch events to it
 *  via window CustomEvent ('companion-event'), avoiding prop drilling
 *  through 15+ view components. */
export function dispatchCompanionEvent(ev: CompanionEvent) {
  window.dispatchEvent(new CustomEvent('companion-event', { detail: ev }))
}

export function CompanionDock({ waifu }: { waifu: WaifuDef | null }) {
  const [line, setLine] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [bond, setBond] = useState<{ level: number; into: number; need: number } | null>(null)
  const timer = useRef<number | null>(null)

  useEffect(() => {
    if (waifu) setBond(bondProgress(loadAffinity().points[waifu.slug] ?? 0))
  }, [waifu])

  useEffect(() => {
    const onEv = (e: Event) => {
      const ev = (e as CustomEvent<CompanionEvent>).detail
      if (!waifu) return
      // 8.1: study actions while this companion is active build affinity
      // (answer events fire from graded practice; result fires post-mock).
      try {
        const a = loadAffinity()
        // 2026-12-15 bug-hunt fix: a WRONG answer used to fire the full
        // 'answer' award (+3 bond +2 sparks) — sparks are "earned from correct
        // answers" per the WaifuDex copy; wrong answers map to 'attempt'
        // (+1 bond, no sparks), matching the XP engine's answer/attempt split.
        const kind = ev.kind === 'answer' ? (ev.correct ? 'answer' : 'attempt') : ev.kind === 'result' ? 'mock' : ev.kind === 'streak' ? 'streak' : 'attempt'
        // 9.0: spark multiplier — bond perk (stage 3+) × waifu-of-the-day,
        // capped at 2× (see waifuLife.ts).
        const mult = sparkMultiplierFor(a, waifu.slug)
        const updated = awardAffinity(a, waifu.slug, kind, mult)
        saveAffinity(updated)
        setBond(bondProgress(updated.points[waifu.slug] ?? 0))
        // 9.0: daily mission ticks — every graded answer/mock flows through
        // here, so the dock is the single event hub.
        try {
          if (ev.kind === 'answer') missionTick('answer')
          if (ev.kind === 'answer' && ev.correct) missionTick('correct')
          if (ev.kind === 'result') missionTick('mock')
        } catch { /* missions are optional flavor */ }
      } catch { /* storage blocked — affinity is optional flavor */ }
      let bucket: Parameters<typeof pickQuote>[1] = 'greet'
      if (ev.kind === 'answer') bucket = ev.correct ? 'correct' : 'wrong'
      else if (ev.kind === 'streak') bucket = 'streak'
      else if (ev.kind === 'result') bucket = ev.good ? 'resultGood' : 'resultBad'
      else if (ev.kind === 'mock-intro') bucket = 'mockIntro'
      setLine(pickQuote(waifu, bucket))
      setOpen(true)
      if (timer.current) window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setOpen(false), 6000)
    }
    window.addEventListener('companion-event', onEv)
    return () => {
      window.removeEventListener('companion-event', onEv)
      if (timer.current) window.clearTimeout(timer.current)
    }
  }, [waifu])

  if (!waifu) return null
  const bondPct = bond ? Math.round((bond.into / bond.need) * 100) : 0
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
            {bond && (
              <span className="mt-1.5 block text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                Bond {BOND_STAGE_NAMES[bond.level - 1]} · {bond.into}/{bond.need}
              </span>
            )}
            <span className="absolute -bottom-1.5 right-8 h-3 w-3 rotate-45 border-b border-r border-border/70 bg-card/90" aria-hidden />
          </motion.div>
        )}
      </AnimatePresence>
      <button
        type="button"
        className="companion-dock-avatar group relative block"
        onClick={() => navigate('/waifudex')}
        aria-label={`Companion: ${waifu.name} — open WaifuDex`}
        title={`${waifu.name} · ${waifu.title}`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- static public asset */}
        <img
          src={waifu.avatar}
          alt=""
          width={64}
          height={64}
          className="h-16 w-16 rounded-full object-cover"
          style={{ boxShadow: `0 0 0 2px color-mix(in srgb, ${RARITY_META[waifu.rarity].ring} 55%, transparent), 0 0 30px -6px ${RARITY_META[waifu.rarity].glow}` }}
        />
        <span className="absolute -bottom-1 -right-1 rounded-full bg-primary px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-primary-foreground shadow">
          {waifu.name}
        </span>
        {bond && (
          <span className="absolute -bottom-6 left-1/2 hidden w-20 -translate-x-1/2 md:block" aria-hidden>
            <span className="xp-meter" role="progressbar" aria-label={`${waifu.name} bond`}>
              <span className="xp-meter-fill block" style={{ width: `${Math.max(6, bondPct)}%` }} />
            </span>
          </span>
        )}
      </button>
    </div>
  )
}

// ---------- level-up ceremony ----------

export function LevelUpCeremony({
  level, unlocked, onClose,
}: { level: number; unlocked: WaifuDef[]; onClose: () => void }) {
  const reduce = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  useEffect(() => {
    if (reduce) return
    confetti({
      particleCount: 120,
      spread: 78,
      origin: { y: 0.55 },
      colors: ['#6d4aff', '#00e5ff', '#f5a623', '#ffd700'],
      disableForReducedMotion: true,
    })
  }, [reduce])
  const w = unlocked[0]
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={`Level ${level} reached`}
    >
      <motion.div
        initial={{ scale: 0.86, y: 24 }}
        animate={{ scale: 1, y: 0 }}
        exit={{ scale: 0.92, opacity: 0 }}
        transition={{ type: 'spring', stiffness: 260, damping: 22 }}
        className="levelup-ring relative w-full max-w-md overflow-hidden rounded-2xl border border-[var(--rar-ssr)]/40 bg-card p-6 text-center"
      >
        <div className="text-xs font-bold uppercase tracking-[0.22em] text-[var(--subj-mathematics)]">
          {unlocked.length ? 'Companion unlocked' : 'Rank up'}
        </div>
        <div className="mt-2 font-display text-6xl font-extrabold tabular-nums text-gradient-nexus">{level}</div>
        <div className="mt-1 text-sm text-muted-foreground">Diligence level reached</div>

        {unlocked.length > 0 && (
          <div className="mt-5 space-y-3">
            {unlocked.map((uw) => (
              <div key={uw.slug} className="waifu-card waifu-shine mx-auto flex max-w-[19rem] items-stretch overflow-hidden rounded-xl border border-border/60" data-rarity={uw.rarity}>
                {(uw.rarity === 'SSR' || uw.rarity === 'UR') && <span className="waifu-holo waifu-holo-anim" aria-hidden />}
                {/* eslint-disable-next-line @next/next/no-img-element -- static public asset */}
                <img src={uw.gif ?? uw.images[0]} alt="" className="h-28 w-24 shrink-0 object-cover" />
                <div className="relative z-10 min-w-0 flex-1 p-3 text-left">
                  <div className="flex items-center gap-2">
                    <span className="rarity-sigil" style={{ color: RARITY_META[uw.rarity].ring }}>{RARITY_META[uw.rarity].sigil}</span>
                    <span className="text-[10px] font-bold uppercase tracking-[0.18em]" style={{ color: RARITY_META[uw.rarity].ring }}>
                      {RARITY_META[uw.rarity].label}
                    </span>
                  </div>
                  <div className="truncate text-lg font-bold">{uw.name}</div>
                  <div className="truncate text-xs text-muted-foreground">{uw.title}</div>
                  <div className="mt-1 line-clamp-2 text-[11px] text-muted-foreground/80">{uw.quotes.greet[0]}</div>
                </div>
              </div>
            ))}
          </div>
        )}
        {!unlocked.length && w === undefined && (
          <p className="mt-4 text-sm text-muted-foreground">
            {(() => { const nw = nextWaifuFor(level); return nw ? `Next companion: ${nw.name} at level ${nw.level}.` : 'All companions unlocked.' })()}
          </p>
        )}
        <Button className="mt-5 w-full" onClick={onClose} autoFocus>
          <Sparkles className="h-4 w-4" /> Continue
        </Button>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close celebration"
          className="absolute right-2 top-2 rounded-md p-1 text-muted-foreground hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>
      </motion.div>
    </motion.div>
  )
}

// ---------- shell-level hook: watch level changes, fire ceremony ----------

export function useLevelWatch(stats: LevelStats | null): {
  level: number
  info: LevelInfo | null
  waifu: WaifuDef | null
  ceremony: { level: number; unlocked: WaifuDef[] } | null
  dismiss: () => void
} {
  const [prefs, setPrefs] = useState({ active: '' })
  const [ceremony, setCeremony] = useState<{ level: number; unlocked: WaifuDef[] } | null>(null)
  const prevLevel = useRef<number | null>(null)

  useEffect(() => { setPrefs(loadCompanionPrefs()) }, [])

  const info = useMemo(() => (stats ? computeLevel(stats) : null), [stats])
  const level = info?.level ?? 1
  const waifu = useMemo(() => (info ? resolveCompanion(level, prefs) : null), [level, prefs, info])

  useEffect(() => {
    if (!info) return
    if (prevLevel.current === null) {
      prevLevel.current = info.level
      return
    }
    if (info.level > prevLevel.current) {
      const gained = info.level - prevLevel.current
      const unlocked = WAIFUS.filter((w) => w.level > prevLevel.current! && w.level <= info.level)
      prevLevel.current = info.level
      if (gained > 0) setCeremony({ level: info.level, unlocked })
    } else {
      prevLevel.current = info.level
    }
  }, [info])

  return {
    level,
    info,
    waifu,
    ceremony,
    dismiss: () => setCeremony(null),
  }
}

/** Save the user's chosen companion (from WaifuDex). */
export function setActiveCompanion(slug: string) {
  saveCompanionPrefs({ active: slug })
}

// ---------- XP meter ----------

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

export { WAIFUS, WAIFU_BY_SLUG, RARITY_META, waifuUnlocksFor, nextWaifuFor, computeLevel }
export type { WaifuDef, Rarity }
