'use client'

// JEE NEXUS 8.1 — WaifuDex: the companion collection.
//
// Every companion's unlock gate is displayed honestly (level + XP math),
// locked cards show a teaser portrait behind frosted glass, unlocked cards
// get the full rarity frame + holo treatment + portrait gallery. Selecting
// an unlocked companion makes them the global dock/bubble companion
// (localStorage only). XP numbers derive from the shared level engine, so
// "how far to the next companion" is always truthful.
//
// 8.1 additions:
//  - BOND: per-companion affinity meter (grows with study actions while the
//    companion is active) with 5 named stages and voiced reactions.
//  - GIFTS: spend sparks (earned from correct answers/mocks) on gifts; each
//    gift raises affinity and plays a character-voiced reaction line.
//  - DAILY PAT: one interaction per companion per day — a voiced line that
//    deepens with bond stage. Purely flavor.

import { useEffect, useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import { CalendarDays, CheckCircle2, Crown, Gift, Heart, Lock, MessageCircle, Sparkles, Trophy, Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  WAIFUS, WAIFU_RANK, RARITY_META, nextWaifuFor, waifuUnlocksFor,
  loadCompanionPrefs, saveCompanionPrefs, loadAffinity, saveAffinity,
  bondProgress, bondLevelFor, awardAffinity, patReaction, giftStageFor,
  GIFTS, giftById, BOND_STAGE_NAMES,
  type WaifuDef, type AffinityState,
} from '@/lib/waifu'
import { toast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'
import {
  DATE_COST, canDate, takeDate, waifuOfTheDay, activePerkFor, sparkMultiplierFor,
  todayMissions, claimMission, missionTick, chatReplyFor,
  loadMissions, saveMissions, type MissionState,
} from '@/lib/waifuLife'

const EASE: [number, number, number, number] = [0.2, 0.8, 0.2, 1]

/** XP required to reach a level (mirror of level.ts: BASE*(l-1)^2). */
function xpForLevel(level: number): number {
  return 45 * (level - 1) * (level - 1)
}

function todayStr(): string {
  return new Date().toISOString().slice(0, 10)
}

export function WaifuDexView({ level, activeSlug }: { level: number; activeSlug: string }) {
  const [chosen, setChosen] = useState<string>(activeSlug)
  const [inspect, setInspect] = useState<WaifuDef | null>(null)
  const [affinity, setAffinity] = useState<AffinityState>({ points: {}, lastPat: {}, giftsOwned: {}, sparks: 0 })
  const [toastLine, setToastLine] = useState<string | null>(null)

  useEffect(() => { setAffinity(loadAffinity()) }, [])

  const unlocked = useMemo(() => waifuUnlocksFor(level), [level])
  const next = useMemo(() => nextWaifuFor(level), [level])

  const persist = (a: AffinityState) => { setAffinity(a); saveAffinity(a) }

  const select = (w: WaifuDef) => {
    if (w.level > level) return
    saveCompanionPrefs({ active: w.slug })
    setChosen(w.slug)
    toast({ title: `${w.name} is now your companion`, description: w.quotes.greet[0] })
  }

  /** Daily pat: once per companion per day; +2 affinity, voiced reaction. */
  const pat = (w: WaifuDef) => {
    if (w.level > level) return
    if (affinity.lastPat[w.slug] === todayStr()) return
    const a: AffinityState = {
      ...affinity,
      points: { ...affinity.points, [w.slug]: (affinity.points[w.slug] ?? 0) + 2 },
      lastPat: { ...affinity.lastPat, [w.slug]: todayStr() },
    }
    persist(a)
    setToastLine(patReaction(w, a))
    try { missionTick('pat') } catch { /* optional flavor */ }
  }

  /** Buy + give a gift: spends sparks, grants affinity, voiced reaction. */
  const giveGift = (w: WaifuDef, giftId: string) => {
    if (w.level > level) return
    const g = giftById(giftId)
    if (!g) return
    if (affinity.sparks < g.cost) {
      toast({ title: 'Not enough sparks', description: `Earn sparks from correct answers. Need ${g.cost - affinity.sparks} more.` })
      return
    }
    const a: AffinityState = {
      ...affinity,
      sparks: affinity.sparks - g.cost,
      points: { ...affinity.points, [w.slug]: (affinity.points[w.slug] ?? 0) + g.affinity },
      giftsOwned: { ...affinity.giftsOwned, [w.slug]: [...(affinity.giftsOwned[w.slug] ?? []), g.id] },
    }
    persist(a)
    try { missionTick('gift') } catch { /* optional flavor */ }
    const stage = giftStageFor(a, w.slug)
    setToastLine(w.giftLines?.[Math.min(stage, (w.giftLines?.length ?? 1)) - 1] ?? `${g.emoji} ${w.name} loves it!`)
  }

  // ---------- 9.0: study dates ----------
  const [dateScene, setDateScene] = useState<{ waifu: WaifuDef; line: string } | null>(null)
  const date = (w: WaifuDef) => {
    const gate = canDate(affinity, w.slug)
    if (!gate.ok) { toast({ title: 'Not yet', description: gate.reason, variant: 'destructive' }); return }
    const r = takeDate(affinity, w.slug)
    if (!r) return
    persist(r.state)
    missionTick('date')
    setDateScene({ waifu: w, line: r.line })
  }

  // ---------- 9.0: daily missions ----------
  const [missions, setMissions] = useState<MissionState | null>(null)
  useEffect(() => { setMissions(loadMissions()) }, [])
  const doClaim = (id: string) => {
    const r = claimMission(id)
    if (r.reward > 0) {
      persist({ ...affinity, sparks: affinity.sparks + r.reward })
      setMissions(r.state)
    }
  }

  // ---------- 9.0: companion chat ----------
  const [chatWith, setChatWith] = useState<WaifuDef | null>(null)
  const [chatTurn, setChatTurn] = useState(0)
  const [chatLog, setChatLog] = useState<{ from: 'you' | 'her'; text: string }[]>([])
  const openChat = (w: WaifuDef) => { setChatWith(w); setChatTurn(0); setChatLog([]) }
  const say = (bucket: 'study' | 'her' | 'us') => {
    if (!chatWith) return
    const you = { study: 'How should I study?', her: 'Tell me about yourself', us: 'About us...' }[bucket]
    setChatLog((l) => [...l, { from: 'you', text: you }, { from: 'her', text: chatReplyFor(chatWith.slug, bucket, chatTurn) }])
    setChatTurn((t) => t + 1)
  }

  // ---------- 9.0: shared derived ----------
  const wotd = useMemo(() => waifuOfTheDay(), [])
  const today3 = useMemo(() => todayMissions(), [])

  return (
    <div className="space-y-6">
      {/* reaction line toast (character voice) */}
      {toastLine && (
        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          className="fixed left-1/2 top-4 z-[60] max-w-md -translate-x-1/2 rounded-xl border border-border/70 bg-card/95 px-4 py-3 text-sm shadow-[var(--shadow-pop)] backdrop-blur"
          role="status"
        >
          <span className="bubble-pop block">💬 {toastLine}</span>
          <button
            type="button"
            onClick={() => setToastLine(null)}
            className="absolute right-2 top-1.5 rounded p-1 text-muted-foreground hover:text-foreground"
            aria-label="Dismiss"
          >
            ✕
          </button>
        </motion.div>
      )}

      {/* header */}
      <div className="relative overflow-hidden rounded-2xl border border-border/70 bg-card/60 p-6 backdrop-blur">
        <div className="nexus-orb nexus-orb-1" aria-hidden />
        <div className="relative z-10">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.22em] text-primary">
            <Heart className="h-3.5 w-3.5" /> Companion collection
          </div>
          <h1 className="mt-2 font-display text-3xl font-bold tracking-tight sm:text-4xl">WaifuDex</h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
            The top 20 waifus of anime, ranked from web research — study partners who unlock at diligence levels.
            Levels come from real graded work — <span className="font-semibold text-foreground">12 XP per correct answer, 3 XP per attempt</span> — so every companion is genuine grind.
            Answer questions with your companion active to build <span className="font-semibold text-foreground">Bond</span>, earn <span className="font-semibold text-foreground">Sparks</span>, and give gifts.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Badge variant="secondary" className="gap-1.5">
              <Trophy className="h-3 w-3" /> Current level: {level}
            </Badge>
            <Badge variant="outline" className="gap-1.5">
              <Heart className="h-3 w-3" /> Unlocked: {unlocked.length}/{WAIFUS.length}
            </Badge>
            <Badge variant="outline" className="gap-1.5 border-[var(--rar-ur)]/40 text-[var(--rar-ur)]">
              <Zap className="h-3 w-3" /> Sparks: {affinity.sparks.toLocaleString('en-IN')}
            </Badge>
            {next && (
              <Badge variant="outline" className="gap-1.5 border-[var(--rar-sr)]/40 text-[var(--rar-sr)]">
                <Lock className="h-3 w-3" /> Next: {next.name} · Lv {next.level} · {xpForLevel(next.level).toLocaleString('en-IN')} XP
              </Badge>
            )}
            <Badge variant="outline" className="gap-1.5 border-amber-500/40 text-amber-500">
              <Crown className="h-3 w-3" /> Waifu of the Day: {wotd.name} · 1.5× sparks
            </Badge>
          </div>
        </div>
      </div>

      {/* 9.0: daily missions + relationship stats (side-by-side cards) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="lg:col-span-2 rounded-2xl border border-border/70 bg-card/60 p-5 backdrop-blur">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.22em] text-primary">
            <CalendarDays className="h-3.5 w-3.5" /> Daily missions
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">Three per day (IST rollover). Complete study + companion actions, claim spark rewards.</p>
          <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {today3.map((m) => {
              const prog = missions?.progress[m.id] ?? 0
              const done = prog >= m.target
              const claimed = missions?.claimed.includes(m.id)
              return (
                <div key={m.id} className={cn('rounded-xl border border-border/60 bg-card/80 p-3', claimed && 'opacity-60')}>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold">{m.name}</span>
                    {claimed ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-500" aria-label="Claimed" />
                    ) : (
                      <span className="text-[10px] font-bold text-[var(--rar-ur)]">⚡{m.reward}</span>
                    )}
                  </div>
                  <p className="mt-1 text-[11px] leading-snug text-muted-foreground">{m.desc}</p>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span className="text-[10px] tabular-nums text-muted-foreground">{prog}/{m.target}</span>
                    {claimed ? (
                      <span className="text-[10px] font-semibold text-emerald-500">Claimed</span>
                    ) : (
                      <Button
                        size="sm"
                        variant={done ? 'default' : 'outline'}
                        className="h-6 px-2 text-[11px]"
                        disabled={!done}
                        onClick={() => doClaim(m.id)}
                      >
                        {done ? 'Claim' : 'Locked'}
                      </Button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
        <div className="rounded-2xl border border-border/70 bg-card/60 p-5 backdrop-blur">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.22em] text-primary">
            <Sparkles className="h-3.5 w-3.5" /> Relationship stats
          </div>
          <dl className="mt-3 space-y-2 text-sm">
            <div className="flex items-center justify-between"><dt className="text-muted-foreground">Lifetime gifts</dt><dd className="font-bold tabular-nums">{Object.values(affinity.giftsOwned).reduce((n, l) => n + l.length, 0)}</dd></div>
            <div className="flex items-center justify-between"><dt className="text-muted-foreground">Study dates</dt><dd className="font-bold tabular-nums">{affinity.datesTotal ?? 0}</dd></div>
            <div className="flex items-center justify-between"><dt className="text-muted-foreground">Pats today</dt><dd className="font-bold tabular-nums">{Object.values(affinity.lastPat).filter((d) => d === todayStr()).length}/20</dd></div>
            <div className="flex items-center justify-between"><dt className="text-muted-foreground">Sparks</dt><dd className="font-bold tabular-nums">⚡ {affinity.sparks.toLocaleString('en-IN')}</dd></div>
          </dl>
        </div>
      </div>

      {/* gallery grid */}
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
        {WAIFUS.map((w, i) => {
          const isUnlocked = w.level <= level
          const isActive = chosen === w.slug && isUnlocked
          const meta = RARITY_META[w.rarity]
          const bond = bondProgress(affinity.points[w.slug] ?? 0)
          const pattedToday = affinity.lastPat[w.slug] === todayStr()
          const isWotd = wotd.slug === w.slug
          const perk = activePerkFor(affinity, w.slug)
          const datedToday = affinity.lastDate?.[w.slug] === todayStr()
          const mult = sparkMultiplierFor(affinity, w.slug)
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
                <span className="absolute left-3 top-3 z-10 flex items-center gap-1">
                  <span className="rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-white/90">
                    #{WAIFU_RANK[w.slug]}
                  </span>
                  {isWotd && (
                    <span className="rounded-full bg-amber-500/90 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-black">
                      ★ WOTD 1.5×
                    </span>
                  )}
                </span>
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
              {/* bond meter (8.1) */}
              {isUnlocked && (
                <div className="relative z-10 border-t border-border/50 bg-card/80 px-3 pt-2.5">
                  <div className="flex items-baseline justify-between text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                    <span>Bond · {BOND_STAGE_NAMES[bond.level - 1]}</span>
                    <span className="tabular-nums">{bond.into}/{bond.need}</span>
                  </div>
                  <div className="xp-meter mt-1" role="progressbar" aria-valuenow={Math.round((bond.into / bond.need) * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={`${w.name} bond progress`}>
                    <div className="xp-meter-fill" style={{ width: `${Math.max(4, Math.round((bond.into / bond.need) * 100))}%` }} />
                  </div>
                </div>
              )}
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
                {isUnlocked && perk && (
                  <Badge variant="outline" className="hidden gap-1 border-primary/30 text-[10px] text-primary sm:inline-flex" title={`${perk.name}: ${perk.desc}`}>
                    <Sparkles className="h-3 w-3" /> {perk.name} ×{mult.toFixed(2)}
                  </Badge>
                )}
                {isUnlocked && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-8 gap-1.5"
                    disabled={pattedToday}
                    onClick={() => pat(w)}
                    title={pattedToday ? 'Come back tomorrow' : `Pat ${w.name} (+2 bond)`}
                  >
                    <Heart className={cn('h-3.5 w-3.5', pattedToday ? 'text-muted-foreground' : 'fill-current text-primary')} />
                    {pattedToday ? 'Patted today' : 'Pat'}
                  </Button>
                )}
                {isUnlocked && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-8 gap-1.5"
                    onClick={() => openChat(w)}
                    title={`Chat with ${w.name}`}
                  >
                    <MessageCircle className="h-3.5 w-3.5" /> Chat
                  </Button>
                )}
                {isUnlocked && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className={cn('h-8 gap-1.5', !datedToday && 'text-rose-400')}
                    onClick={() => date(w)}
                    title={`Take ${w.name} on a study date — ${DATE_COST} sparks, +40 bond`}
                  >
                    <CalendarDays className="h-3.5 w-3.5" /> {datedToday ? 'Dated today' : 'Date'}
                  </Button>
                )}
              </div>
            </motion.div>
          )
        })}
      </div>

      {/* 9.0: date scene modal */}
      {dateScene && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label={`Study date with ${dateScene.waifu.name}`}
          onClick={() => setDateScene(null)}
        >
          <motion.div
            initial={{ scale: 0.92, y: 18 }}
            animate={{ scale: 1, y: 0 }}
            transition={{ type: 'spring', stiffness: 240, damping: 24 }}
            className="waifu-card max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-border bg-card"
            data-rarity={dateScene.waifu.rarity}
            onClick={(e) => e.stopPropagation()}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- static public asset */}
            <img src={dateScene.waifu.images[1] ?? dateScene.waifu.images[0]} alt={`${dateScene.waifu.name} on a study date`} className="h-56 w-full object-cover" />
            <div className="space-y-3 p-5">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.22em] text-primary">
                <CalendarDays className="h-3.5 w-3.5" /> Study date · {dateScene.waifu.name}
              </div>
              <p className="text-sm leading-relaxed">{dateScene.line}</p>
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span>−{DATE_COST} sparks · +40 bond</span>
                <span>Together again tomorrow (IST)</span>
              </div>
              <Button className="w-full" onClick={() => setDateScene(null)}>
                <Heart className="h-3.5 w-3.5" /> A perfect evening
              </Button>
            </div>
          </motion.div>
        </div>
      )}

      {/* 9.0: companion chat drawer */}
      {chatWith && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-4 backdrop-blur-sm sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-label={`Chat with ${chatWith.name}`}
          onClick={() => setChatWith(null)}
        >
          <motion.div
            initial={{ y: 40, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={{ type: 'spring', stiffness: 260, damping: 26 }}
            className="waifu-card w-full max-w-md overflow-hidden rounded-2xl border border-border bg-card"
            data-rarity={chatWith.rarity}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 border-b border-border/60 p-3">
              {/* eslint-disable-next-line @next/next/no-img-element -- static public asset */}
              <img src={chatWith.avatar} alt={chatWith.name} className="h-11 w-11 rounded-full border border-border/60 object-cover" />
              <div className="min-w-0 flex-1">
                <div className="truncate font-display text-sm font-bold">{chatWith.name}</div>
                <div className="truncate text-[11px] text-muted-foreground">{chatWith.title}</div>
              </div>
              <Button size="sm" variant="ghost" className="h-8" onClick={() => setChatWith(null)} aria-label="Close chat">✕</Button>
            </div>
            <div className="flex max-h-[46vh] flex-col gap-2 overflow-y-auto p-4">
              {chatLog.length === 0 && (
                <p className="text-center text-xs text-muted-foreground">“{chatWith.quotes.greet[0]}” — pick a topic below.</p>
              )}
              {chatLog.map((m, i) => (
                <div
                  key={i}
                  className={cn(
                    'max-w-[85%] rounded-2xl px-3.5 py-2 text-sm leading-relaxed',
                    m.from === 'you' ? 'self-end bg-primary/15 text-foreground' : 'self-start bg-muted/60 text-foreground',
                  )}
                >
                  {m.text}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-3 gap-2 border-t border-border/60 p-3">
              {(['study', 'her', 'us'] as const).map((b) => (
                <Button key={b} size="sm" variant="outline" className="h-8 text-[11px]" onClick={() => say(b)}>
                  {b === 'study' ? 'Study talk' : b === 'her' ? 'About her' : 'About us'}
                </Button>
              ))}
            </div>
          </motion.div>
        </div>
      )}

      {/* inspect dialog (gallery + gifts) */}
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
            className="waifu-card max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-border bg-card"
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
            <div className="space-y-2 p-4">
              <div className="flex items-baseline justify-between">
                <h2 className="font-display text-2xl font-bold">{inspect.name} <span className="text-sm text-muted-foreground">#{WAIFU_RANK[inspect.slug]}</span></h2>
                <span className="text-[10px] font-bold uppercase tracking-[0.2em]" style={{ color: RARITY_META[inspect.rarity].ring }}>
                  {RARITY_META[inspect.rarity].label}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">{inspect.title} · unlocked at level {inspect.level}</p>
              <p className="text-sm italic leading-relaxed text-muted-foreground">“{inspect.quotes.greet[0]}”</p>

              {/* gifts */}
              <div className="mt-2 space-y-2">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.18em] text-muted-foreground">
                  <Gift className="h-3.5 w-3.5" /> Gift shop · <Zap className="h-3 w-3 text-[var(--rar-ur)]" /> {affinity.sparks} sparks
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {GIFTS.map((g) => {
                    const afford = affinity.sparks >= g.cost
                    return (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => giveGift(inspect, g.id)}
                        disabled={!afford}
                        className={cn(
                          'flex items-start gap-2 rounded-lg border border-border/60 bg-card/70 p-2.5 text-left transition-colors',
                          afford ? 'hover:border-primary/50 hover:bg-primary/5' : 'cursor-not-allowed opacity-50',
                        )}
                        aria-label={`Gift ${g.name} to ${inspect.name} — costs ${g.cost} sparks`}
                      >
                        <span className="text-xl leading-none" aria-hidden>{g.emoji}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-semibold">{g.name}</span>
                          <span className="block truncate text-[10px] text-muted-foreground">{g.desc}</span>
                          <span className="mt-0.5 block text-[10px] font-bold text-[var(--rar-ur)]">⚡ {g.cost} · +{g.affinity} bond</span>
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>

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

export { bondLevelFor, giftStageFor }
