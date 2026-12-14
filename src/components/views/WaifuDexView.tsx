'use client'

// JEE NEXUS 8.0 — WaifuDex: the companion collection.
//
// Every companion's unlock gate is displayed honestly (level + XP math),
// locked cards show a teaser portrait behind frosted glass, unlocked cards
// get the full rarity frame + holo treatment + portrait gallery. Selecting
// an unlocked companion makes them the global dock/bubble companion
// (localStorage only). XP numbers derive from the shared level engine, so
// "how far to the next companion" is always truthful.

import { useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import { Heart, Lock, Sparkles, Trophy } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  WAIFUS, RARITY_META, nextWaifuFor, waifuUnlocksFor,
  loadCompanionPrefs, saveCompanionPrefs, type WaifuDef,
} from '@/lib/waifu'
import { toast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'

const EASE: [number, number, number, number] = [0.2, 0.8, 0.2, 1]

/** XP required to reach a level (mirror of level.ts: BASE*(l-1)^2). */
function xpForLevel(level: number): number {
  return 45 * (level - 1) * (level - 1)
}

export function WaifuDexView({ level, activeSlug }: { level: number; activeSlug: string }) {
  const [chosen, setChosen] = useState<string>(activeSlug)
  const [inspect, setInspect] = useState<WaifuDef | null>(null)

  const unlocked = useMemo(() => waifuUnlocksFor(level), [level])
  const next = useMemo(() => nextWaifuFor(level), [level])
  // level.ts derives XP from attempts; the view receives the level directly,
  // so the gate math (xpForLevel below) is shown instead of fabricated stats.

  const select = (w: WaifuDef) => {
    if (w.level > level) return
    saveCompanionPrefs({ active: w.slug })
    setChosen(w.slug)
    toast({ title: `${w.name} is now your companion`, description: w.quotes.greet[0] })
  }

  return (
    <div className="space-y-6">
      {/* header */}
      <div className="relative overflow-hidden rounded-2xl border border-border/70 bg-card/60 p-6 backdrop-blur">
        <div className="nexus-orb nexus-orb-1" aria-hidden />
        <div className="relative z-10">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.22em] text-primary">
            <Heart className="h-3.5 w-3.5" /> Companion collection
          </div>
          <h1 className="mt-2 font-display text-3xl font-bold tracking-tight sm:text-4xl">WaifuDex</h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
            Study partners who unlock at diligence levels. Levels come from real graded work —
            {' '}
            <span className="font-semibold text-foreground">{12} XP per correct answer, {3} XP per attempt</span>
            , so every companion below is genuine grind. Your companion cheers you on in practice, mocks and the AI Doubt Solver.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Badge variant="secondary" className="gap-1.5">
              <Trophy className="h-3 w-3" /> Current level: {level}
            </Badge>
            <Badge variant="outline" className="gap-1.5">
              <Heart className="h-3 w-3" /> Unlocked: {unlocked.length}/{WAIFUS.length}
            </Badge>
            {next && (
              <Badge variant="outline" className="gap-1.5 border-[var(--rar-sr)]/40 text-[var(--rar-sr)]">
                <Lock className="h-3 w-3" /> Next: {next.name} · Lv {next.level} · {xpForLevel(next.level).toLocaleString('en-IN')} XP
              </Badge>
            )}
          </div>
        </div>
      </div>

      {/* gallery grid */}
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
        {WAIFUS.map((w, i) => {
          const isUnlocked = w.level <= level
          const isActive = chosen === w.slug && isUnlocked
          const meta = RARITY_META[w.rarity]
          return (
            <motion.div
              key={w.slug}
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: Math.min(i * 0.05, 0.4), duration: 0.4, ease: EASE }}
              className={cn('waifu-card group relative flex flex-col overflow-hidden rounded-2xl border border-border/60 bg-card/70 backdrop-blur', isActive && 'ring-2 ring-primary/60')}
              data-rarity={w.rarity}
            >
              {(w.rarity === 'SSR' || w.rarity === 'UR') && isUnlocked && (
                <span className="waifu-holo waifu-holo-anim" aria-hidden />
              )}
              {/* portrait */}
              <button
                type="button"
                className={cn('relative block aspect-[3/4] w-full overflow-hidden', !isUnlocked && 'cursor-not-allowed')}
                onClick={() => isUnlocked && setInspect(w)}
                aria-label={isUnlocked ? `Inspect ${w.name}` : `${w.name} locked at level ${w.level}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- static public asset */}
                <img
                  src={w.images[0]}
                  alt={isUnlocked ? w.name : 'Locked companion'}
                  className={cn('h-full w-full object-cover transition-transform duration-500', isUnlocked ? 'group-hover:scale-105' : 'blur-md scale-110 saturate-50')}
                  loading="lazy"
                />
                <span className="waifu-scrim" aria-hidden />
                <span className="rarity-sigil z-10" style={{ color: meta.ring }}>{meta.sigil}</span>
                {!isUnlocked && (
                  <span className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-black/35">
                    <Lock className="h-8 w-8 text-white/70" />
                    <span className="rounded-full bg-black/55 px-3 py-1 text-xs font-bold uppercase tracking-widest text-white/85">
                      Level {w.level}
                    </span>
                    <span className="text-[11px] text-white/60">{xpForLevel(w.level).toLocaleString('en-IN')} XP required</span>
                  </span>
                )}
                <span className="absolute inset-x-3 bottom-3 z-10 text-left">
                  <span className={cn('block text-[10px] font-bold uppercase tracking-[0.2em]', !isUnlocked && 'opacity-80')} style={{ color: meta.ring }}>
                    {meta.label}
                  </span>
                  <span className="mt-0.5 block font-display text-xl font-bold text-white drop-shadow-lg">{w.name}</span>
                  <span className="block text-xs text-white/70">{w.title}</span>
                </span>
              </button>
              {/* footer */}
              <div className="relative z-10 flex items-center gap-2 border-t border-border/50 bg-card/80 p-3">
                {isActive ? (
                  <Badge className="gap-1"><Heart className="h-3 w-3 fill-current" /> Active companion</Badge>
                ) : isUnlocked ? (
                  <Button size="sm" className="h-8 gap-1.5" onClick={() => select(w)}>
                    <Sparkles className="h-3.5 w-3.5" /> Make companion
                  </Button>
                ) : (
                  <span className="text-xs text-muted-foreground">Locked · grind to Lv {w.level}</span>
                )}
                {w.gif && isUnlocked && (
                  <Badge variant="outline" className="ml-auto gap-1 border-primary/40 text-primary">ANIMATED</Badge>
                )}
              </div>
            </motion.div>
          )
        })}
      </div>

      {/* inspect dialog (unlocked companion gallery) */}
      {inspect && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label={`${inspect.name} gallery`}
          onClick={() => setInspect(null)}
        >
          <motion.div
            initial={{ scale: 0.92, y: 18 }}
            animate={{ scale: 1, y: 0 }}
            transition={{ type: 'spring', stiffness: 240, damping: 24 }}
            className="waifu-card w-full max-w-lg overflow-hidden rounded-2xl border border-border bg-card"
            data-rarity={inspect.rarity}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="grid grid-cols-2 gap-2 p-3">
              {inspect.images.map((src, i) => (
                // eslint-disable-next-line @next/next/no-img-element -- static public asset
                <img key={src} src={src} alt={`${inspect.name} portrait ${i + 1}`} className="aspect-[3/4] w-full cursor-zoom-in rounded-lg object-cover" loading="lazy" />
              ))}
            </div>
            {inspect.gif && (
              // eslint-disable-next-line @next/next/no-img-element -- static public asset (animated)
              <img src={inspect.gif} alt={`${inspect.name} animated`} className="mx-auto max-h-64 w-auto rounded-lg" />
            )}
            <div className="space-y-1 p-4">
              <div className="flex items-baseline justify-between">
                <h2 className="font-display text-2xl font-bold">{inspect.name}</h2>
                <span className="text-[10px] font-bold uppercase tracking-[0.2em]" style={{ color: RARITY_META[inspect.rarity].ring }}>
                  {RARITY_META[inspect.rarity].label}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">{inspect.title} · unlocked at level {inspect.level}</p>
              <p className="pt-2 text-sm italic leading-relaxed text-muted-foreground">
                “{inspect.quotes.greet[0]}”
              </p>
              <Button size="sm" className="mt-2 w-full" onClick={() => { select(inspect); setInspect(null) }}>
                <Heart className="h-3.5 w-3.5" /> Make {inspect.name} your companion
              </Button>
            </div>
          </motion.div>
        </div>
      )}
    </div>
  )
}
