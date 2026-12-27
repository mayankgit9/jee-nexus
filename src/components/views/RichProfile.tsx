'use client'

// JEE NEXUS — rich profile (GET/PATCH /api/profile, migration 0022).
// Banner + avatar emoji/colour, bio, target college, exam countdown,
// level/XP, weekly league, 14-day activity graph, achievements, stats
// grid and recent mocks, plus the app-download card. Types/constants
// mirror src/lib/profile.ts — that module is server-only (crypto + raw
// SQL), so it must never be imported here.
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Award, CalendarDays, Flame, GraduationCap, Loader2, Lock, MapPin,
  Pencil, RefreshCw, Sparkles, Target, Trophy, X, Zap,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { AppDownload } from '@/components/nexus/AppDownload'
import { api } from '@/lib/client'
import { useLanguage, type I18nKey } from '@/lib/i18n'
import type { SessionUser } from '@/lib/types'
import { cn } from '@/lib/utils'
import { toast } from '@/hooks/use-toast'

// ------------------------------------------------------------------ types
interface UserProfile {
  bio: string | null
  avatarEmoji: string
  avatarColor: string
  banner: string
  targetCollege: string | null
  examDate: string | null
  city: string | null
  classYear: number | null
  updatedAt: string | null
}
interface ProfileLevel {
  level: number
  xp: number
  xpIntoLevel: number
  xpForNext: number
  xpRemaining: number
  progressPct: number
  rankTitle: string
}
interface League {
  season: string
  tier: string
  weeklyXp: number
  rank: number
  totalPlayers: number
  nextTier: string | null
  xpToNextTier: number | null
  weekEndsAt: string
}
interface Achievement {
  id: string
  label: string
  desc: string
  icon: string
  earned: boolean
}
interface RecentMock {
  id: string
  title: string
  marks: number | null
  maxMarks: number | null
  percentile: number | null
  submittedAt: string | null
}
type Num = number | null | undefined
interface RichProfileData {
  user: { id: string; username: string; name: string | null; createdAt: string; isSelf: boolean }
  profile: UserProfile
  level: ProfileLevel | null
  stats: {
    practiceTotal: Num; practiceToday: Num; practiceWeek: Num
    totalAttempts: Num; correct: Num; accuracy: Num; timeMinutes: Num
    mocks: Num; bestMarks: Num; averageMarks: Num; bestPercentile: Num
    streak: Num; bestStreak: Num; activeDays: Num
    subjectAccuracy: { physics: Num; chemistry: Num; mathematics: Num }
  }
  graph14: { date: string; count: number; correct: number }[]
  achievements: Achievement[]
  league: League | null
  recentMocks: RecentMock[]
}

// ------------------------------------------------------- presentation maps
// Full class strings (Tailwind cannot see dynamically built names).
const BANNERS: Record<string, string> = {
  midnight: 'bg-gradient-to-br from-[#0b1026] via-[#1b2350] to-[#0e3a4d]',
  aurora: 'bg-gradient-to-br from-[#06281f] via-[#0b4f3a] to-[#123a6d]',
  sunset: 'bg-gradient-to-br from-[#2b0f2e] via-[#7c1d3f] to-[#b45309]',
  ocean: 'bg-gradient-to-br from-[#041e33] via-[#075985] to-[#0e7490]',
  forest: 'bg-gradient-to-br from-[#0a1f14] via-[#14532d] to-[#3f6212]',
  nebula: 'bg-gradient-to-br from-[#170b33] via-[#4c1d95] to-[#9d174d]',
  dawn: 'bg-gradient-to-br from-[#1e1b4b] via-[#9a3412] to-[#b45309]', // end darkened: white name/edit text sits over it
  mono: 'bg-gradient-to-br from-[#09090b] via-[#27272a] to-[#3f3f46]',
}
const BANNER_NAMES = Object.keys(BANNERS)
const AVATAR_COLORS: Record<string, string> = {
  violet: 'bg-gradient-to-br from-violet-600 to-indigo-700',
  mint: 'bg-gradient-to-br from-teal-400 to-emerald-600',
  gold: 'bg-gradient-to-br from-amber-400 to-orange-600',
  rose: 'bg-gradient-to-br from-rose-500 to-pink-700',
  sky: 'bg-gradient-to-br from-sky-400 to-blue-700',
  emerald: 'bg-gradient-to-br from-emerald-500 to-green-700',
  amber: 'bg-gradient-to-br from-yellow-400 to-amber-600',
  slate: 'bg-gradient-to-br from-slate-500 to-slate-800',
}
const COLOR_NAMES = Object.keys(AVATAR_COLORS)
const EMOJI_CHOICES = [
  '🎯', '🚀', '🔥', '🧠', '📚', '⚡', '🏆', '💪', '🦁', '🐯', '🦉', '🌟',
  '🧪', '📐', '⚛️', '🧮', '🎓', '💎', '🌈', '🍀', '🐼', '🦊', '🤖', '👑',
]
const TIER_STYLES: Record<string, string> = {
  Bronze: 'border-amber-700/50 bg-amber-700/15 text-amber-800 dark:text-amber-300',
  Silver: 'border-slate-400/50 bg-slate-400/15 text-slate-700 dark:text-slate-200',
  Gold: 'border-amber-400/60 bg-amber-400/15 text-amber-700 dark:text-amber-300',
  Platinum: 'border-cyan-400/50 bg-cyan-400/15 text-cyan-700 dark:text-cyan-300',
  Diamond: 'border-sky-400/60 bg-sky-400/15 text-sky-700 dark:text-sky-300',
  Legend: 'border-violet-400/60 bg-violet-400/15 text-violet-700 dark:text-violet-300',
}

const cardCls =
  'rounded-[1.5rem] border border-border/70 bg-card p-5 text-card-foreground shadow-[var(--shadow-card)] sm:p-6'
const inputCls = 'h-11 rounded-xl border-border bg-background px-3.5'

function fmtNum(v: Num): string {
  if (v == null || !isFinite(v)) return '—'
  return (Math.round(v * 10) / 10).toLocaleString('en-IN')
}
function fmtDate(iso: string | null | undefined): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (isNaN(d.getTime())) return null
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}
/** Whole days from today (local) to a YYYY-MM-DD date; negative = past. */
function daysUntil(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number)
  const target = new Date(y, (m ?? 1) - 1, d ?? 1)
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.round((target.getTime() - today.getTime()) / 86_400_000)
}

interface EditDraft {
  bio: string
  avatarEmoji: string
  avatarColor: string
  banner: string
  targetCollege: string
  examDate: string
  city: string
  classYear: string
}
const draftOf = (p: UserProfile): EditDraft => ({
  bio: p.bio ?? '',
  avatarEmoji: p.avatarEmoji,
  avatarColor: p.avatarColor,
  banner: p.banner,
  targetCollege: p.targetCollege ?? '',
  examDate: p.examDate ?? '',
  city: p.city ?? '',
  classYear: p.classYear ? String(p.classYear) : '',
})

export function RichProfile({ user }: { user: SessionUser }) {
  const { t, subjectName } = useLanguage()
  const [data, setData] = useState<RichProfileData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<EditDraft | null>(null)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const d = await api<RichProfileData>('/api/profile')
      setData(d)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : t('profile.loadError'))
    } finally {
      setLoading(false)
    }
  }, [t])

  useEffect(() => {
    void load()
  }, [load])

  const save = async () => {
    if (!draft || saving) return
    setSaving(true)
    try {
      const r = await api<{ ok: boolean; profile: UserProfile }>('/api/profile', {
        bio: draft.bio.trim() || null,
        avatarEmoji: draft.avatarEmoji.trim() || '🎯',
        avatarColor: draft.avatarColor,
        banner: draft.banner,
        targetCollege: draft.targetCollege.trim() || null,
        examDate: draft.examDate || null,
        city: draft.city.trim() || null,
        classYear: draft.classYear ? Number(draft.classYear) : null,
      }, 'PATCH')
      setData((prev) => (prev ? { ...prev, profile: r.profile } : prev))
      setEditing(false)
      setDraft(null)
      toast({ title: t('profile.saved') })
    } catch (e) {
      toast({
        title: e instanceof Error ? e.message : t('profile.saveError'),
        variant: 'destructive',
      })
    } finally {
      setSaving(false)
    }
  }

  const graphMax = useMemo(
    () => Math.max(1, ...(data?.graph14 ?? []).map((g) => g.count)),
    [data]
  )

  if (loading && !data) {
    return (
      <div className="space-y-4" aria-label={t('common.loading')}>
        <Skeleton className="h-52 rounded-[1.75rem]" />
        <Skeleton className="h-32 rounded-[1.5rem]" />
        <Skeleton className="h-40 rounded-[1.5rem]" />
      </div>
    )
  }
  if (!data) {
    return (
      <section className={cardCls}>
        <p className="break-words text-sm text-destructive">{error ?? t('profile.loadError')}</p>
        <Button variant="outline" size="sm" className="mt-3 rounded-full" onClick={() => void load()}>
          <RefreshCw className="h-4 w-4" /> {t('common.retry')}
        </Button>
      </section>
    )
  }

  const p = data.profile
  const level = data.level
  const league = data.league
  const s = data.stats
  const examDays = p.examDate ? daysUntil(p.examDate) : null
  const examLabel =
    examDays === null
      ? t('profile.examNoDate')
      : examDays === 0
        ? t('profile.examToday')
        : examDays === 1
          ? t('profile.examTomorrow')
          : examDays > 1
            ? t('profile.examInDays', { n: examDays })
            : t('profile.examPassed')
  const earnedCount = data.achievements.filter((a) => a.earned).length
  const studyTime =
    s.timeMinutes == null
      ? '—'
      : s.timeMinutes >= 60
        ? t('peer.hoursMinutes', { h: Math.floor(s.timeMinutes / 60), m: Math.round(s.timeMinutes % 60) })
        : t('peer.minutes', { n: Math.round(s.timeMinutes) })

  const statCells: { labelKey: I18nKey; value: string }[] = [
    { labelKey: 'profile.statAttempts', value: fmtNum(s.totalAttempts) },
    { labelKey: 'profile.statAccuracy', value: s.accuracy == null ? '—' : `${fmtNum(s.accuracy)}%` },
    { labelKey: 'profile.statPractice', value: fmtNum(s.practiceTotal) },
    { labelKey: 'profile.statCorrect', value: fmtNum(s.correct) },
    { labelKey: 'profile.statToday', value: fmtNum(s.practiceToday) },
    { labelKey: 'profile.statWeek', value: fmtNum(s.practiceWeek) },
    { labelKey: 'profile.statMocks', value: fmtNum(s.mocks) },
    { labelKey: 'profile.statBestMarks', value: fmtNum(s.bestMarks) },
    { labelKey: 'profile.statAverageMarks', value: fmtNum(s.averageMarks) },
    { labelKey: 'profile.statBestPercentile', value: s.bestPercentile == null ? '—' : `${fmtNum(s.bestPercentile)}%` },
    { labelKey: 'profile.statStreak', value: s.streak == null ? '—' : t('peer.daysCount', { n: s.streak }) },
    { labelKey: 'profile.statBestStreak', value: s.bestStreak == null ? '—' : t('peer.daysCount', { n: s.bestStreak }) },
    { labelKey: 'profile.statActiveDays', value: fmtNum(s.activeDays) },
    { labelKey: 'profile.statStudyTime', value: studyTime },
  ]
  const subjects = (['physics', 'chemistry', 'mathematics'] as const).map((key) => ({
    key,
    accuracy: s.subjectAccuracy?.[key] ?? null,
  }))

  return (
    <div className="min-w-0 space-y-4">
      {/* ---------------------------------------------------------- hero */}
      <section className="overflow-hidden rounded-[1.75rem] border border-border/70 bg-card shadow-[var(--shadow-card)]">
        <div className={cn('relative px-5 pb-5 pt-8 text-white sm:px-7', BANNERS[p.banner] ?? BANNERS.midnight)}>
          <div aria-hidden className="pointer-events-none absolute -right-10 -top-16 h-44 w-44 rounded-full bg-white/10 blur-3xl" />
          <div aria-hidden className="pointer-events-none absolute -left-8 bottom-0 h-28 w-28 rounded-full bg-cyan-300/10 blur-2xl" />
          <div className="relative flex min-w-0 flex-wrap items-end gap-4">
            <span
              aria-hidden
              className={cn(
                'flex h-20 w-20 shrink-0 items-center justify-center rounded-[1.6rem] text-4xl shadow-lg ring-4 ring-white/25',
                AVATAR_COLORS[p.avatarColor] ?? AVATAR_COLORS.violet
              )}
            >
              {p.avatarEmoji}
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="break-words font-display text-2xl font-bold tracking-tight sm:text-3xl">
                {data.user.name?.trim() || user.name?.trim() || data.user.username}
              </h2>
              <p className="mt-0.5 truncate text-sm text-white/80">@{data.user.username}</p>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {level && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-xs font-bold">
                    <Zap className="h-3.5 w-3.5 text-amber-300" />
                    {t('profile.level', { n: level.level })} · {level.rankTitle}
                  </span>
                )}
                {s.streak != null && s.streak > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-xs font-bold">
                    <Flame className="h-3.5 w-3.5 text-orange-300" />
                    {t('peer.daysCount', { n: s.streak })}
                  </span>
                )}
                {league && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-xs font-bold">
                    <Trophy className="h-3.5 w-3.5 text-amber-300" />
                    {league.tier}
                  </span>
                )}
              </div>
            </div>
            <Button
              size="sm"
              variant="outline"
              className="shrink-0 rounded-full border-white/35 bg-white/10 text-white hover:bg-white/20 hover:text-white"
              aria-expanded={editing}
              onClick={() => {
                if (editing) {
                  setEditing(false)
                  setDraft(null)
                } else {
                  setDraft(draftOf(p))
                  setEditing(true)
                }
              }}
            >
              {editing ? <X className="h-4 w-4" /> : <Pencil className="h-4 w-4" />}
              {editing ? t('profile.cancel') : t('profile.edit')}
            </Button>
          </div>
        </div>

        <div className="px-5 py-5 sm:px-7">
          <p className={cn('break-words text-sm leading-relaxed', p.bio ? '' : 'italic text-muted-foreground')}>
            {p.bio ?? t('profile.bioEmpty')}
          </p>
          <dl className="mt-4 grid gap-2.5 text-sm min-[420px]:grid-cols-2">
            <div className="flex min-w-0 items-center gap-2.5 rounded-2xl border border-border/70 bg-background px-3.5 py-2.5">
              <Target className="h-4 w-4 shrink-0 text-primary" />
              <span className="min-w-0">
                <span className="block text-[11px] font-medium text-muted-foreground">{t('profile.targetCollege')}</span>
                <span className="block truncate font-semibold">{p.targetCollege ?? '—'}</span>
              </span>
            </div>
            <div className="flex min-w-0 items-center gap-2.5 rounded-2xl border border-border/70 bg-background px-3.5 py-2.5">
              <CalendarDays className="h-4 w-4 shrink-0 text-primary" />
              <span className="min-w-0">
                <span className="block text-[11px] font-medium text-muted-foreground">
                  {t('profile.examDate')}{p.examDate ? ` · ${fmtDate(p.examDate) ?? p.examDate}` : ''}
                </span>
                <span className="block truncate font-semibold">{examLabel}</span>
              </span>
            </div>
            <div className="flex min-w-0 items-center gap-2.5 rounded-2xl border border-border/70 bg-background px-3.5 py-2.5">
              <MapPin className="h-4 w-4 shrink-0 text-primary" />
              <span className="min-w-0">
                <span className="block text-[11px] font-medium text-muted-foreground">{t('profile.city')}</span>
                <span className="block truncate font-semibold">{p.city ?? '—'}</span>
              </span>
            </div>
            <div className="flex min-w-0 items-center gap-2.5 rounded-2xl border border-border/70 bg-background px-3.5 py-2.5">
              <GraduationCap className="h-4 w-4 shrink-0 text-primary" />
              <span className="min-w-0">
                <span className="block text-[11px] font-medium text-muted-foreground">{t('profile.classYear')}</span>
                <span className="block truncate font-semibold">
                  {p.classYear ? t('profile.classOf', { year: p.classYear }) : '—'}
                </span>
              </span>
            </div>
          </dl>
          {fmtDate(data.user.createdAt) && (
            <p className="mt-3 text-xs text-muted-foreground">
              {t('profile.memberSince', { date: fmtDate(data.user.createdAt) as string })}
            </p>
          )}

          {/* ------------------------------------------------------ edit form */}
          {editing && draft && (
            <form
              className="mt-5 space-y-4 border-t border-border/70 pt-5"
              onSubmit={(e) => {
                e.preventDefault()
                void save()
              }}
            >
              <h3 className="font-display text-base font-bold">{t('profile.editTitle')}</h3>
              <div className="space-y-1.5">
                <Label htmlFor="rp-bio" className="text-[13px] font-medium">
                  {t('profile.bio')} <span className="font-normal text-muted-foreground">({draft.bio.length}/160)</span>
                </Label>
                <textarea
                  id="rp-bio"
                  value={draft.bio}
                  maxLength={160}
                  rows={2}
                  onChange={(e) => setDraft({ ...draft, bio: e.target.value })}
                  placeholder={t('profile.bioPlaceholder')}
                  className="w-full min-w-0 resize-none rounded-xl border border-border bg-background px-3.5 py-2.5 text-base outline-none sm:text-sm focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>

              <div className="space-y-1.5">
                <span className="block text-[13px] font-medium">{t('profile.avatarEmoji')}</span>
                <div className="flex flex-wrap gap-1.5">
                  {EMOJI_CHOICES.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      aria-label={emoji}
                      aria-pressed={draft.avatarEmoji === emoji}
                      onClick={() => setDraft({ ...draft, avatarEmoji: emoji })}
                      className={cn(
                        'flex h-10 w-10 items-center justify-center rounded-xl border text-lg transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        draft.avatarEmoji === emoji
                          ? 'border-primary bg-primary/10 ring-2 ring-primary/40'
                          : 'border-border bg-background hover:border-primary/40'
                      )}
                    >
                      {emoji}
                    </button>
                  ))}
                  <Input
                    value={EMOJI_CHOICES.includes(draft.avatarEmoji) ? '' : draft.avatarEmoji}
                    maxLength={8}
                    onChange={(e) => setDraft({ ...draft, avatarEmoji: e.target.value })}
                    placeholder={t('profile.emojiCustomPlaceholder')}
                    aria-label={t('profile.emojiCustom')}
                    className={cn(inputCls, 'w-36')}
                  />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <span className="block text-[13px] font-medium">{t('profile.avatarColor')}</span>
                  <div className="flex flex-wrap gap-1.5">
                    {COLOR_NAMES.map((color) => (
                      <button
                        key={color}
                        type="button"
                        aria-label={color}
                        aria-pressed={draft.avatarColor === color}
                        onClick={() => setDraft({ ...draft, avatarColor: color })}
                        className={cn(
                          'h-9 w-9 rounded-full transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          AVATAR_COLORS[color],
                          draft.avatarColor === color
                            ? 'ring-2 ring-primary ring-offset-2 ring-offset-card'
                            : 'opacity-80 hover:opacity-100'
                        )}
                      />
                    ))}
                  </div>
                </div>
                <div className="space-y-1.5">
                  <span className="block text-[13px] font-medium">{t('profile.banner')}</span>
                  <div className="flex flex-wrap gap-1.5">
                    {BANNER_NAMES.map((banner) => (
                      <button
                        key={banner}
                        type="button"
                        aria-label={banner}
                        aria-pressed={draft.banner === banner}
                        onClick={() => setDraft({ ...draft, banner })}
                        className={cn(
                          'h-9 w-12 rounded-lg transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          BANNERS[banner],
                          draft.banner === banner
                            ? 'ring-2 ring-primary ring-offset-2 ring-offset-card'
                            : 'opacity-80 hover:opacity-100'
                        )}
                      />
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="min-w-0 space-y-1.5">
                  <Label htmlFor="rp-target" className="text-[13px] font-medium">{t('profile.targetCollege')}</Label>
                  <Input
                    id="rp-target"
                    value={draft.targetCollege}
                    maxLength={80}
                    onChange={(e) => setDraft({ ...draft, targetCollege: e.target.value })}
                    placeholder={t('profile.targetCollegePlaceholder')}
                    className={inputCls}
                  />
                </div>
                <div className="min-w-0 space-y-1.5">
                  <Label htmlFor="rp-exam" className="text-[13px] font-medium">{t('profile.examDate')}</Label>
                  <Input
                    id="rp-exam"
                    type="date" lang="en-IN"
                    min="2025-01-01"
                    max="2035-12-31"
                    value={draft.examDate}
                    onChange={(e) => setDraft({ ...draft, examDate: e.target.value })}
                    className={inputCls}
                  />
                </div>
                <div className="min-w-0 space-y-1.5">
                  <Label htmlFor="rp-city" className="text-[13px] font-medium">{t('profile.city')}</Label>
                  <Input
                    id="rp-city"
                    value={draft.city}
                    maxLength={40}
                    onChange={(e) => setDraft({ ...draft, city: e.target.value })}
                    placeholder={t('profile.cityPlaceholder')}
                    className={inputCls}
                  />
                </div>
                <div className="min-w-0 space-y-1.5">
                  <Label htmlFor="rp-class" className="text-[13px] font-medium">{t('profile.classYear')}</Label>
                  <select
                    id="rp-class"
                    value={draft.classYear}
                    onChange={(e) => setDraft({ ...draft, classYear: e.target.value })}
                    className="h-11 w-full min-w-0 rounded-xl border border-border bg-background px-3.5 text-base outline-none sm:text-sm focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <option value="">{t('profile.classYearNone')}</option>
                    {[2026, 2027, 2028, 2029, 2030].map((y) => (
                      <option key={y} value={y}>{t('profile.classOf', { year: y })}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap gap-2.5">
                <Button
                  type="submit"
                  disabled={saving}
                  className="h-11 rounded-full bg-gradient-to-r from-indigo-700 to-cyan-700 px-6 font-semibold text-white shadow-lg shadow-indigo-500/25 hover:brightness-110"
                >
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                  {saving ? t('profile.saving') : t('profile.save')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 rounded-full px-5"
                  disabled={saving}
                  onClick={() => {
                    setEditing(false)
                    setDraft(null)
                  }}
                >
                  {t('profile.cancel')}
                </Button>
              </div>
            </form>
          )}
        </div>
      </section>

      {/* ------------------------------------------- level + league */}
      <div className="grid gap-4 md:grid-cols-2">
        {level && (
          <section className={cardCls}>
            <div className="flex min-w-0 items-baseline justify-between gap-2">
              <h3 className="flex items-center gap-2 font-display text-base font-bold">
                <Zap className="h-4 w-4 text-amber-500" />
                {t('profile.level', { n: level.level })} · {level.rankTitle}
              </h3>
              <span className="shrink-0 text-sm font-semibold tabular-nums text-muted-foreground">
                {t('profile.xpTotal', { n: fmtNum(level.xp) })}
              </span>
            </div>
            <div
              className="mt-3 h-3 w-full overflow-hidden rounded-full bg-foreground/10"
              role="progressbar"
              aria-valuenow={Math.round(level.progressPct)}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className="h-full rounded-full bg-gradient-to-r from-indigo-600 via-violet-500 to-cyan-500 transition-all duration-500"
                style={{ width: `${Math.min(100, Math.max(0, level.progressPct))}%` }}
              />
            </div>
            <p className="mt-2 text-xs tabular-nums text-muted-foreground">
              {fmtNum(level.xpIntoLevel)} / {fmtNum(level.xpForNext)} XP ·{' '}
              {t('profile.xpToNext', { n: fmtNum(level.xpRemaining), level: level.level + 1 })}
            </p>
          </section>
        )}

        {league && (
          <section className={cardCls}>
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 font-display text-base font-bold">
                <Trophy className="h-4 w-4 text-amber-500" /> {t('profile.league')}
              </h3>
              <span
                className={cn(
                  'rounded-full border px-2.5 py-1 text-xs font-bold',
                  TIER_STYLES[league.tier] ?? TIER_STYLES.Bronze
                )}
              >
                {league.tier}
              </span>
            </div>
            <p className="mt-2.5 font-display text-xl font-bold tabular-nums">
              {t('profile.weeklyXp', { n: fmtNum(league.weeklyXp) })}
            </p>
            <p className="mt-1 text-xs leading-relaxed tabular-nums text-muted-foreground">
              {t('profile.leagueSeason', { season: league.season })} ·{' '}
              {t('profile.leagueRank', { rank: league.rank, total: fmtNum(league.totalPlayers) })}
              {' · '}
              {league.nextTier && league.xpToNextTier != null
                ? t('profile.leagueNext', { n: fmtNum(league.xpToNextTier), tier: league.nextTier })
                : t('profile.leagueTop')}
              {fmtDate(league.weekEndsAt)
                ? ` · ${t('profile.leagueEnds', { date: fmtDate(league.weekEndsAt) as string })}`
                : ''}
            </p>
          </section>
        )}
      </div>

      {/* ------------------------------------------------ 14-day graph */}
      {data.graph14.length > 0 && (
        <section className={cardCls}>
          <h3 className="font-display text-base font-bold">{t('profile.activity14')}</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">{t('profile.activity14Sub')}</p>
          <div className="mt-4 flex h-32 items-end gap-1 sm:gap-1.5" role="img" aria-label={t('profile.activity14')}>
            {data.graph14.map((g) => {
              const totalPct = Math.max(g.count > 0 ? 6 : 2, (g.count / graphMax) * 100)
              const correctPct = g.count > 0 ? (g.correct / g.count) * 100 : 0
              return (
                <div key={g.date} className="flex h-full min-w-0 flex-1 flex-col items-center gap-1.5">
                  <span className="h-3.5 text-[10px] font-semibold leading-none tabular-nums text-muted-foreground">
                    {g.count > 0 ? g.count : ''}
                  </span>
                  <div className="flex w-full flex-1 items-end justify-center">
                    <div
                      className="relative w-full max-w-8 overflow-hidden rounded-t-lg bg-indigo-500/25"
                      style={{ height: `${totalPct}%`, minHeight: 4 }}
                      title={t('profile.questionsOn', {
                        date: fmtDate(g.date) ?? g.date,
                        n: g.count,
                        correct: g.correct,
                      })}
                    >
                      <div
                        className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-cyan-600 to-cyan-400"
                        style={{ height: `${correctPct}%` }}
                      />
                    </div>
                  </div>
                  <span className="text-[10px] tabular-nums text-muted-foreground">
                    {Number(g.date.slice(8, 10))}
                  </span>
                </div>
              )
            })}
          </div>
        </section>
      )}

      {/* ------------------------------------------------------ stats */}
      <section className={cardCls}>
        <h3 className="font-display text-base font-bold">{t('profile.stats')}</h3>
        <dl className="mt-3 grid grid-cols-2 gap-2.5 min-[420px]:grid-cols-3 lg:grid-cols-4">
          {statCells.map((c) => (
            <div key={c.labelKey} className="min-w-0 rounded-2xl border border-border/70 bg-background px-3 py-2.5">
              <dt className="truncate text-[11px] font-medium text-muted-foreground">{t(c.labelKey)}</dt>
              <dd className="mt-0.5 truncate font-display text-base font-bold tabular-nums">{c.value}</dd>
            </div>
          ))}
        </dl>
        <h4 className="mt-5 text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">
          {t('peer.subjectAccuracy')}
        </h4>
        <ul className="mt-2.5 space-y-2.5">
          {subjects.map(({ key, accuracy }) => (
            <li key={key} className="min-w-0">
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className="min-w-0 truncate font-medium">{subjectName(key)}</span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  {accuracy == null ? '—' : `${fmtNum(accuracy)}%`}
                </span>
              </div>
              <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-foreground/10">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-indigo-600 to-cyan-600 transition-all duration-500"
                  style={{ width: `${accuracy == null ? 0 : Math.min(100, Math.max(0, accuracy))}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      </section>

      {/* ----------------------------------------------- achievements */}
      {data.achievements.length > 0 && (
        <section className={cardCls}>
          <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
            <h3 className="flex items-center gap-2 font-display text-base font-bold">
              <Award className="h-4 w-4 text-violet-500" /> {t('profile.achievements')}
            </h3>
            <span className="text-sm font-semibold tabular-nums text-muted-foreground">
              {t('profile.achievementsCount', { earned: earnedCount, total: data.achievements.length })}
            </span>
          </div>
          <ul className="mt-3 grid grid-cols-2 gap-2.5 min-[520px]:grid-cols-3">
            {[...data.achievements]
              .sort((a, b) => Number(b.earned) - Number(a.earned))
              .map((a) => (
                <li
                  key={a.id}
                  title={`${a.desc} — ${a.earned ? t('profile.earned') : t('profile.locked')}`}
                  className={cn(
                    'min-w-0 rounded-2xl border px-3 py-3',
                    a.earned
                      ? 'border-violet-500/40 bg-violet-500/10'
                      : 'border-border/70 bg-background opacity-55 grayscale'
                  )}
                >
                  <span aria-hidden className="text-xl">{a.icon}</span>
                  <span className="mt-1 flex items-center gap-1 text-sm font-semibold">
                    <span className="min-w-0 truncate">{a.label}</span>
                    {!a.earned && <Lock className="h-3 w-3 shrink-0 text-muted-foreground" />}
                  </span>
                  <span className="mt-0.5 block text-[11px] leading-snug text-muted-foreground">{a.desc}</span>
                </li>
              ))}
          </ul>
        </section>
      )}

      {/* ----------------------------------------------- recent mocks */}
      <section className={cardCls}>
        <h3 className="font-display text-base font-bold">{t('peer.recentMocks')}</h3>
        {data.recentMocks.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">{t('peer.noMocks')}</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {data.recentMocks.map((m) => (
              <li
                key={m.id}
                className="flex min-w-0 items-center justify-between gap-3 rounded-2xl border border-border/70 bg-background px-3.5 py-2.5"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{m.title}</span>
                  {fmtDate(m.submittedAt) && (
                    <span className="block text-xs text-muted-foreground">{fmtDate(m.submittedAt)}</span>
                  )}
                </span>
                <span className="shrink-0 text-right text-sm tabular-nums">
                  <span className="block font-display font-bold">
                    <span className="mr-1 text-xs font-normal text-muted-foreground">{t('peer.marks')}</span>
                    {fmtNum(m.marks)}
                    {m.maxMarks != null && (
                      <span className="font-normal text-muted-foreground">/{fmtNum(m.maxMarks)}</span>
                    )}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {t('peer.percentile')} {m.percentile == null ? '—' : `${fmtNum(m.percentile)}%`}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <AppDownload />
    </div>
  )
}
