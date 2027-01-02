'use client'

// JEE NEXUS — Community view: the public lobby + DMs + study group chats.
//
// LOBBY-FIRST (2026-11-28): opening Community always lands in the permanent
// public lobby (id 'lobby', type 'lobby'). Guests — signed-out visitors — can
// read it and post under an editable ephemeral name (localStorage
// jee_lobby_guest_name); DMs, groups, mentions, reactions and typing stay
// account-only.
//
// Polling architecture (no websockets on Workers/OpenNext):
//   sidebar      GET /api/chat/conversations   every 10s
//   active chat  GET /api/chat/messages?after= every 3s (dedup by id)
// Both pause when the tab is hidden. All sends/reads are explicit REST calls.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { motion } from 'framer-motion'
import {
  Archive, ArchiveRestore, ArrowDown, ArrowDownToLine, ArrowLeft, ArrowUpRight, Atom, Ban, Bell, BellOff, Bot, Check, CheckCheck, Copy,
  CornerUpLeft, Crown, FileText, Flag, FlaskConical, Globe2, Hash, ImagePlus, Info, ListChecks, Loader2, LogIn, MessageSquare,
  MessageSquarePlus, MessagesSquare, Pencil, Pin, PinOff, Plus, RefreshCw, Search, Send, Share2, Sigma, Smile, Swords, Target,
  Trash2, Trophy, UserMinus, UserPlus, Users, X, type LucideIcon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useToast } from '@/hooks/use-toast'
import type { SessionUser } from '@/lib/types'
import { api, navigate, SUBJECT_COLORS } from '@/lib/client'
import { cn } from '@/lib/utils'
import { AiTutorChat } from '@/components/chat/AiTutorChat'
import { useLanguage, type TFunction } from '@/lib/i18n'

// ---------------------------------------------------------------- types

interface ChatUser {
  id: string
  name: string
  email: string
  role?: string
  lastSeenAt?: string | null
  lastReadAt?: string | null
}

interface Conversation {
  id: string
  type: 'dm' | 'group' | 'lobby'
  name: string | null
  /** group extras — optional so the UI works before the backend ships them */
  description?: string | null
  emoji?: string | null
  muted?: boolean
  archived?: boolean
  updatedAt: string
  myRole: string
  members: ChatUser[]
  /** exact roster size; members may be capped (public lobby) */
  memberCount?: number
  lastMessage: { body: string; createdAt: string; senderId: string | null; senderName: string } | null
  unread: number
}

interface PollVotes {
  counts: number[]
  total: number
  myVote: number | null
}

interface ChatMessage {
  id: string
  body: string
  deleted?: boolean
  createdAt: string
  senderId: string | null // guest posts have no account behind them
  senderName: string
  isGuest?: boolean
  replyToId?: string | null
  replyTo?: { id: string; senderName: string; body: string; deleted: boolean } | null
  /** structured share (question / result / revision / poll / image /
   *  mock_invite / challenge) — null when absent */
  attachment?: Record<string, unknown> | null
  editedAt?: string | null
  pinnedAt?: string | null
  pollVotes?: PollVotes | null
}

interface ConvMeta {
  id: string
  type: 'dm' | 'group' | 'lobby'
  name: string | null
  description?: string | null
  emoji?: string | null
  muted?: boolean
  archived?: boolean
  /** DM only, when the backend reports it */
  blocked?: boolean
  pinned?: ChatMessage[]
  myRole: string
  members: ChatUser[]
  /** exact roster size; members may be capped/omitted on lobby polls */
  memberCount?: number
}

interface SearchResult {
  id: string
  body: string
  createdAt: string
  senderId: string
  senderName: string
  conversation: { id: string; type: 'dm' | 'group' | 'lobby'; name: string | null; otherName: string | null }
}

interface TypingUser {
  userId: string
  name: string
}

interface ReactionChip {
  emoji: string
  count: number
  mine: boolean
}

/** compact picker set — covers the common study-group responses */
const REACTION_EMOJIS = ['👍', '🔥', '❤️', '😂', '🎉', '🤔', '😮', '👏', '🙏', '💪']

/** composer quick-insert set — study-chat staples */
const COMPOSER_EMOJIS = [
  '😀', '😂', '🙂', '😅', '😍', '🤔', '😎', '😴',
  '👍', '👎', '👏', '🙏', '💪', '🤝', '✌️', '🫡',
  '🔥', '✨', '🎉', '🎯', '📚', '✏️', '🧠', '☕',
  '❤️', '💯', '⚡', '🚀', '😢', '😮', '🤯', '😱',
]

/** group avatar picker set — study-group staples */
const GROUP_EMOJIS = ['📚', '🧠', '🔥', '🎯', '⚡', '🚀', '🏆', '✏️', '🧪', '📐', '💪', '☕', '🌙', '⭐', '🤝', '🎓']

type Filter = 'all' | 'dm' | 'group'

/**
 * Compress a picked photo client-side before it rides the chat POST as a
 * data URL: longest side capped at 1280px, JPEG quality stepped down (and
 * the canvas shrunk further if needed) until it lands near ~300KB.
 */
async function compressImageToDataUrl(file: File): Promise<string> {
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('image load failed'))
      el.src = url
    })
    let scale = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight))
    for (let attempt = 0; attempt < 4; attempt++) {
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('canvas unavailable')
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      for (const q of [0.85, 0.75, 0.65, 0.55, 0.45]) {
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', q))
        if (!blob) continue
        if (blob.size <= 300 * 1024 || (attempt === 3 && q === 0.45)) {
          return await new Promise<string>((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve(String(reader.result))
            reader.onerror = () => reject(new Error('image read failed'))
            reader.readAsDataURL(blob)
          })
        }
      }
      scale *= 0.7
    }
    throw new Error('image compress failed')
  } finally {
    URL.revokeObjectURL(url)
  }
}

// ---------------------------------------------------------------- lobby

/** the permanent public lobby — readable and postable by EVERYONE */
const LOBBY_ID = 'lobby'
/** identity line shown in the lobby header + pinned sidebar card */
/** Pinned pseudo-conversation id for the AI Doubt Solver. */
const AI_TUTOR_ID = 'ai-tutor'
/** localStorage key for the guest display name in the lobby */
const GUEST_NAME_KEY = 'jee_lobby_guest_name'

/** random fun default guest name, e.g. "Guest-4213" */
function randomGuestName(): string {
  return `Guest-${Math.floor(1000 + Math.random() * 9000)}`
}

// ---------------------------------------------------------------- helpers

const AVATAR_GRADIENTS = [
  'from-emerald-400/80 to-teal-500/80 dark:from-emerald-600/90 dark:to-teal-700/90',
  'from-amber-300/80 to-orange-400/80 dark:from-amber-600/90 dark:to-orange-700/90',
  'from-violet-400/80 to-purple-500/80 dark:from-violet-600/90 dark:to-purple-700/90',
  'from-sky-400/80 to-blue-500/80 dark:from-sky-600/90 dark:to-blue-700/90',
  'from-rose-400/80 to-pink-500/80 dark:from-rose-600/90 dark:to-pink-700/90',
  'from-lime-400/80 to-green-500/80 dark:from-lime-600/90 dark:to-green-700/90',
  'from-cyan-400/80 to-sky-500/80 dark:from-cyan-600/90 dark:to-sky-700/90',
  'from-fuchsia-400/80 to-violet-500/80 dark:from-fuchsia-600/90 dark:to-violet-700/90',
]

function gradientFor(seed: string): string {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0
  return AVATAR_GRADIENTS[h % AVATAR_GRADIENTS.length]
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/)
  return ((parts[0]?.[0] ?? '?') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase()
}

function conversationTitle(c: Conversation, meId: string, t: TFunction): string {
  if (c.type === 'lobby') return t('comm.lobby')
  if (c.type === 'group') return c.name ?? t('comm.studyGroup')
  const other = c.members.find((m) => m.id !== meId)
  return other?.name ?? t('comm.directMessage')
}

function timeLabel(iso: string, t: TFunction): string {
  const d = new Date(iso)
  const now = new Date()
  const sameDay = d.toDateString() === now.toDateString()
  if (sameDay) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  }
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (d.toDateString() === yesterday.toDateString()) return t('comm.yesterday')
  if (now.getTime() - d.getTime() < 6 * 24 * 3600 * 1000) {
    return d.toLocaleDateString('en-IN', { weekday: 'short' })
  }
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
}

function dayLabel(iso: string, t: TFunction): string {
  const d = new Date(iso)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return t('common.today')
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (d.toDateString() === yesterday.toDateString()) return t('comm.yesterday')
  return d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' })
}

function clockLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function previewOf(c: Conversation, meId: string, t: TFunction): string {
  if (!c.lastMessage) return c.type === 'group' ? t('comm.groupCreated') : t('comm.sayHello')
  const prefix = c.lastMessage.senderId === meId ? t('comm.youPrefix') : c.type === 'group' ? `${c.lastMessage.senderName.split(' ')[0]}: ` : ''
  const body = c.lastMessage.body.replace(/\s+/g, ' ')
  return `${prefix}${body.length > 60 ? body.slice(0, 60) + '…' : body}`
}

/** Escape a string for literal use inside a RegExp. */
function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Member-name mention matcher (word-bounded, case-insensitive, longest
 * names first so "@Riya Sen" is consumed before a member named "Riya").
 * Returns true if any matched token names the given user. Mirrors the
 * server-side parseMentions rules in lib/chat.ts without importing it
 * (lib/auth is server-only).
 */
function memberMentionTokens(body: string | undefined, members: ChatUser[]): string[] {
  if (!body) return []
  const names = members
    .filter((m) => m.name && m.name.trim().length >= 2)
    .map((m) => (m.name as string).trim())
  if (!names.length) return []
  const re = new RegExp(
    `@(?:${[...names].sort((a, b) => b.length - a.length).map(escapeRe).join('|')})(?![a-zA-Z0-9_])`,
    'gi'
  )
  const tokens: string[] = []
  let mt: RegExpExecArray | null
  while ((mt = re.exec(body)) !== null) tokens.push(mt[0].slice(1).toLowerCase())
  return tokens
}

function mentionsMe(body: string | undefined, members: ChatUser[], myName: string): boolean {
  const myLower = myName.trim().toLowerCase()
  return Boolean(myLower) && memberMentionTokens(body, members).includes(myLower)
}

/** "online" = seen by the server within the last 5 minutes */
const ONLINE_WINDOW_MS = 5 * 60 * 1000

function isOnline(lastSeenAt?: string | null): boolean {
  if (!lastSeenAt) return false
  return Date.now() - new Date(lastSeenAt).getTime() < ONLINE_WINDOW_MS
}

function lastSeenLabel(lastSeenAt: string | null | undefined, t: TFunction): string {
  if (!lastSeenAt) return t('comm.offline')
  const delta = Date.now() - new Date(lastSeenAt).getTime()
  if (delta < 60_000) return t('comm.lastSeenJustNow')
  if (delta < 3_600_000) return t('comm.lastSeenMinutes', { n: Math.floor(delta / 60_000) })
  if (delta < 24 * 3_600_000) return t('comm.lastSeenHours', { n: Math.floor(delta / 3_600_000) })
  if (delta < 48 * 3_600_000) return t('comm.lastSeenYesterday')
  return t('comm.lastSeenDate', { date: new Date(lastSeenAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) })
}

/** window the body around the first case-insensitive match so the hit is visible */
function snippetOf(body: string, q: string): string {
  const clean = body.replace(/\s+/g, ' ')
  const idx = clean.toLowerCase().indexOf(q.toLowerCase())
  if (idx < 0) return clean.length > 120 ? clean.slice(0, 120) + '…' : clean
  const start = Math.max(0, idx - 40)
  const end = Math.min(clean.length, idx + q.length + 70)
  return (start > 0 ? '…' : '') + clean.slice(start, end) + (end < clean.length ? '…' : '')
}

// ---------------------------------------------------------------- attachments

/** subject icon for question-share cards — mirrors the app-wide palette */
const ATTACHMENT_SUBJECT_ICONS: Record<string, LucideIcon> = {
  physics: Atom,
  chemistry: FlaskConical,
  mathematics: Sigma,
}

/**
 * Rich attachment card rendered UNDER the message body inside the same
 * bubble. Shapes are server-validated on POST (see /api/chat/messages):
 *   question — PYQ share, subject-tinted, opens the PYQ library
 *   result   — finished mock attempt, opens mock analytics
 *   revision — revision collection summary, opens the revision queue
 * own = the containing bubble was sent by me, so the card sits on the mint
 * primary palette and must use ink-on-mint styling instead of the muted
 * bubble's foreground/muted-foreground pair.
 */
function AttachmentCard({
  att,
  own,
  pollVotes,
  onVote,
  voting,
  canVote,
}: {
  att: Record<string, unknown>
  own: boolean
  pollVotes?: PollVotes | null
  onVote?: (optionIndex: number) => void
  voting?: boolean
  canVote?: boolean
}) {
  const { t, subjectName } = useLanguage()
  const type = typeof att.type === 'string' ? att.type : ''

  /** shared card chrome: rounded-xl border + a subtle 10% tint wash */
  const cardClass = cn('mt-2 rounded-[14px] border p-3', own ? 'border-primary-foreground/25 bg-primary-foreground/10' : 'border-border/70 bg-background/60')
  const titleClass = cn('truncate text-[13px] font-semibold leading-snug', own ? 'text-primary-foreground' : 'text-foreground')
  const subClass = cn('mt-0.5 truncate text-xs', own ? 'text-primary-foreground/75' : 'text-muted-foreground')

  // ---------- question share: subject-tinted PYQ card ----------
  if (type === 'question') {
    const subject = typeof att.subject === 'string' ? att.subject : ''
    const chapter = typeof att.chapter === 'string' ? att.chapter : ''
    const year = typeof att.year === 'number' ? att.year : null
    const solutionStatus = typeof att.solutionStatus === 'string' ? att.solutionStatus : ''
    const Icon = ATTACHMENT_SUBJECT_ICONS[subject] ?? FileText
    const tint = SUBJECT_COLORS[subject] ?? 'var(--primary)'
    const statusChip =
      solutionStatus === 'ai_generated'
        ? t('comm.aiSolution')
        : solutionStatus === 'expert_verified'
          ? t('comm.verifiedSolution')
          : ''
    return (
      <div className={cardClass} style={{ background: `color-mix(in oklab, ${tint} 10%, transparent)` }}>
        <div className="flex items-start gap-2.5">
          <span
            className={cn(
              'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl',
              own && 'bg-primary-foreground/15 text-primary-foreground'
            )}
            style={own ? undefined : { color: tint, background: `color-mix(in oklab, ${tint} 15%, transparent)` }}
          >
            <Icon className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className={titleClass}>{year ? t('comm.jeeQuestionYear', { year }) : t('comm.jeeQuestion')}</p>
            {chapter && <p className={subClass}>{chapter}</p>}
            <div className="mt-1 flex flex-wrap items-center gap-1">
              <span
                className={cn(
                  'rounded-md px-1.5 py-px text-[10px] font-medium capitalize',
                  own && 'bg-primary-foreground/20 text-primary-foreground'
                )}
                style={own ? undefined : { color: tint, background: `color-mix(in oklab, ${tint} 12%, transparent)` }}
              >
                {subject ? subjectName(subject) : t('comm.questionWord')}
              </span>
              {statusChip && (
                <span
                  className={cn(
                    'rounded-md px-1.5 py-px text-[10px] font-medium',
                    solutionStatus === 'expert_verified'
                      ? own
                        ? 'bg-emerald-950/50 text-emerald-200'
                        : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : own
                        ? 'bg-amber-950/50 text-amber-200'
                        : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
                  )}
                >
                  {statusChip}
                </span>
              )}
            </div>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => navigate('/practice')}
          className="mt-2.5 h-8 gap-1 rounded-full px-3 text-xs"
        >
          {t('comm.openQuestion')}
          <ArrowUpRight className="size-3" />
        </Button>
      </div>
    )
  }

  // ---------- result share: finished mock attempt card ----------
  if (type === 'result') {
    const examTitle = typeof att.examTitle === 'string' ? att.examTitle : t('comm.mockTestFallback')
    const score = typeof att.score === 'number' ? att.score : null
    const maxMarks = typeof att.maxMarks === 'number' ? att.maxMarks : null
    const percentage = typeof att.percentage === 'number' ? att.percentage : null
    const scoreLine = [
      maxMarks !== null ? t('comm.scoreOf', { score: score ?? 0, max: maxMarks }) : score !== null ? t('comm.scoreOnly', { score }) : t('comm.scorePending'),
      percentage !== null ? `${percentage}%` : null,
    ]
      .filter(Boolean)
      .join(' · ')
    return (
      <div
        className={cn('mt-2 rounded-[14px] border p-3', own ? 'border-primary-foreground/25' : 'border-amber-500/25')}
        style={{ background: 'color-mix(in oklab, var(--chart-2) 10%, transparent)' }}
      >
        <div className="flex items-start gap-2.5">
          <span
            className={cn(
              'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl',
              own ? 'bg-amber-950/45 text-amber-200' : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
            )}
          >
            <Trophy className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className={titleClass}>{examTitle}</p>
            <p className={subClass}>{scoreLine}</p>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => navigate('/mock')}
          className="mt-2.5 h-8 gap-1 rounded-full px-3 text-xs"
        >
          {t('comm.viewAnalytics')}
          <ArrowUpRight className="size-3" />
        </Button>
      </div>
    )
  }

  // ---------- revision share: revision collection card ----------
  if (type === 'revision') {
    const count = typeof att.count === 'number' ? att.count : 0
    const due = typeof att.due === 'number' ? att.due : 0
    return (
      <div
        className={cn('mt-2 rounded-[14px] border p-3', own ? 'border-primary-foreground/25' : 'border-primary/25')}
        style={
          own
            ? { background: 'color-mix(in oklab, var(--primary-foreground) 12%, transparent)' }
            : { background: 'color-mix(in oklab, var(--primary) 10%, transparent)' }
        }
      >
        <div className="flex items-start gap-2.5">
          <span
            className={cn(
              'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl',
              own ? 'bg-primary-foreground/15 text-primary-foreground' : 'bg-primary/15 text-primary'
            )}
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className={titleClass}>{t('comm.revisionCollection')}</p>
            <p className={subClass}>
              {count === 1 ? t('comm.revisionCountOne', { count, due }) : t('comm.revisionCount', { count, due })}
            </p>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => navigate('/revision')}
          className="mt-2.5 h-8 gap-1 rounded-full px-3 text-xs"
        >
          {t('comm.openRevision')}
          <ArrowUpRight className="size-3" />
        </Button>
      </div>
    )
  }

  // ---------- poll: question + tappable options with live counts ----------
  if (type === 'poll') {
    const question = typeof att.question === 'string' ? att.question : ''
    const options = Array.isArray(att.options)
      ? att.options.filter((o): o is string => typeof o === 'string')
      : []
    const counts = pollVotes?.counts ?? []
    const total = pollVotes?.total ?? counts.reduce((n, c) => n + c, 0)
    const myVote = pollVotes?.myVote ?? null
    if (!question || options.length < 2) return null
    return (
      <div className={cardClass} style={{ background: 'color-mix(in oklab, var(--primary) 8%, transparent)' }}>
        <p className={cn('flex items-start gap-1.5 text-xs font-semibold', own ? 'text-primary-foreground' : 'text-foreground')}>
          <ListChecks className="mt-px h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 break-words">{question}</span>
        </p>
        <div className="mt-2 space-y-1.5">
          {options.map((opt, i) => {
            const count = counts[i] ?? 0
            const pct = total > 0 ? Math.round((count / total) * 100) : 0
            const mine = myVote === i
            return (
              <button
                key={i}
                type="button"
                disabled={!canVote || voting}
                onClick={() => onVote?.(i)}
                aria-pressed={mine}
                className={cn(
                  'relative block w-full overflow-hidden rounded-xl border px-3 py-2 text-left text-[13px] transition-all active:scale-[0.99]',
                  own ? 'border-primary-foreground/30 text-primary-foreground' : 'border-border text-foreground',
                  mine && (own ? 'border-primary-foreground/70' : 'border-primary/60'),
                  canVote && !voting ? 'hover:border-primary/60' : 'cursor-default'
                )}
              >
                <span
                  aria-hidden
                  className={cn('absolute inset-y-0 left-0', own ? 'bg-primary-foreground/20' : 'bg-primary/15')}
                  style={{ width: `${pct}%` }}
                />
                <span className="relative flex items-center gap-1.5">
                  {mine && <Check className="h-3.5 w-3.5 shrink-0" />}
                  <span className="min-w-0 flex-1 break-words font-medium">{opt}</span>
                  <span className={cn('shrink-0 text-[11px]', own ? 'text-primary-foreground/80' : 'text-muted-foreground')}>
                    {pct}% · {count}
                  </span>
                </span>
              </button>
            )
          })}
        </div>
        <p className={subClass}>{t('comm.votes', { n: total })}</p>
      </div>
    )
  }

  // ---------- image share: compressed data-URL photo ----------
  if (type === 'image') {
    const dataUrl = typeof att.dataUrl === 'string' ? att.dataUrl : ''
    if (!dataUrl.startsWith('data:image/')) return null
    return (
      <a href={dataUrl} target="_blank" rel="noreferrer" className="mt-2 block overflow-hidden rounded-[14px] ring-1 ring-foreground/10">
        <img src={dataUrl} alt={t('comm.sharedImage')} className="max-h-72 w-full max-w-full object-cover" loading="lazy" />
      </a>
    )
  }

  // ---------- mock room invite: join the peer room by code ----------
  if (type === 'mock_invite') {
    const roomCode = typeof att.roomCode === 'string' ? att.roomCode : ''
    const title = typeof att.title === 'string' && att.title ? att.title : t('comm.mockInvite')
    if (!roomCode) return null
    return (
      <div className={cardClass} style={{ background: 'color-mix(in oklab, var(--chart-4) 10%, transparent)' }}>
        <div className="flex items-start gap-2.5">
          <span
            className={cn(
              'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl',
              own ? 'bg-primary-foreground/15 text-primary-foreground' : 'bg-primary/15 text-primary'
            )}
          >
            <Swords className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className={titleClass}>{title}</p>
            <p className={subClass}>
              {t('comm.roomCode')}: <span className="font-mono font-semibold tracking-wider">{roomCode}</span>
            </p>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => navigate(`/peer-rooms?code=${encodeURIComponent(roomCode)}`)}
          className="mt-2.5 h-8 gap-1 rounded-full px-3 text-xs"
        >
          {t('comm.joinMock')}
          <ArrowUpRight className="size-3" />
        </Button>
      </div>
    )
  }

  // ---------- challenge share: title + metric target ----------
  if (type === 'challenge') {
    const title = typeof att.title === 'string' && att.title ? att.title : t('comm.challenge')
    const metric = typeof att.metric === 'string' ? att.metric : ''
    const target = typeof att.target === 'number' ? att.target : null
    const metricLabel =
      metric === 'questions'
        ? t('comm.metricQuestions')
        : metric === 'marks'
          ? t('comm.metricMarks')
          : metric === 'minutes'
            ? t('comm.metricMinutes')
            : metric === 'streak'
              ? t('comm.metricStreak')
              : metric
    return (
      <div className={cardClass} style={{ background: 'color-mix(in oklab, var(--chart-3) 10%, transparent)' }}>
        <div className="flex items-start gap-2.5">
          <span
            className={cn(
              'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl',
              own ? 'bg-primary-foreground/15 text-primary-foreground' : 'bg-primary/15 text-primary'
            )}
          >
            <Target className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className={titleClass}>{title}</p>
            {target !== null && (
              <p className={subClass}>
                {t('comm.target')}: {target} {metricLabel}
              </p>
            )}
          </div>
        </div>
      </div>
    )
  }

  return null
}

// ---------------------------------------------------------------- main view

export function CommunityView({
  user,
  loggedIn,
  initialConversationId,
}: {
  user: SessionUser | null
  loggedIn: boolean
  /** deep-link target (#/community?c=<id>); shell remounts on change */
  initialConversationId?: string
  /** kept for API compatibility — guests are prompted to sign in via /profile */
  onRequireAuth?: () => void
}) {
  const { toast } = useToast()
  const { t } = useLanguage()
  const meId = user?.id ?? ''

  // sidebar state
  const [conversations, setConversations] = useState<Conversation[] | null>(null)
  const [convError, setConvError] = useState<string | null>(null)
  const [convLoading, setConvLoading] = useState(true)
  const [filter, setFilter] = useState<Filter>('all')
  const [newChatOpen, setNewChatOpen] = useState(false)

  // message search (sidebar)
  const [searchQ, setSearchQ] = useState('')
  const [searchResults, setSearchResults] = useState<SearchResult[] | null>(null)
  const [searching, setSearching] = useState(false)
  const searchSeq = useRef(0)

  // active conversation state
  const [activeId, setActiveId] = useState<string | null>(null)
  const [meta, setMeta] = useState<ConvMeta | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [messagesLoading, setMessagesLoading] = useState(false)
  const [messagesError, setMessagesError] = useState<string | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const [addMembersOpen, setAddMembersOpen] = useState(false)
  const [confirmLeave, setConfirmLeave] = useState(false)
  const [leaving, setLeaving] = useState(false)
  // typing + presence + scroll UX
  const [typing, setTyping] = useState<TypingUser[]>([])
  const [showJump, setShowJump] = useState(false)
  const [reactions, setReactions] = useState<Record<string, ReactionChip[]>>({})
  const [pickerFor, setPickerFor] = useState<string | null>(null)
  const [reacting, setReacting] = useState(false)
  const lastTypingPing = useRef(0)

  // replies + deletes + emoji + rename
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [highlightId, setHighlightId] = useState<string | null>(null)
  // group info / pinned list / message edit / moderation
  const [infoOpen, setInfoOpen] = useState(false)
  const [pinnedListOpen, setPinnedListOpen] = useState(false)
  const [editTarget, setEditTarget] = useState<ChatMessage | null>(null)
  const [editValue, setEditValue] = useState('')
  const [editSaving, setEditSaving] = useState(false)
  const [reportTarget, setReportTarget] = useState<ChatMessage | null>(null)
  const [reportReason, setReportReason] = useState('')
  const [blockTarget, setBlockTarget] = useState<{ id: string; name: string } | null>(null)
  const [blockedIds, setBlockedIds] = useState<Set<string>>(new Set())
  const [actionBusy, setActionBusy] = useState<string | null>(null)
  const [votingId, setVotingId] = useState<string | null>(null)
  // composer attach menu + creation dialogs + pending photo
  const [attachOpen, setAttachOpen] = useState(false)
  const [pollOpen, setPollOpen] = useState(false)
  const [inviteOpen, setInviteOpen] = useState(false)
  const [challengeOpen, setChallengeOpen] = useState(false)
  const [pendingImage, setPendingImage] = useState<string | null>(null)
  const [imageBusy, setImageBusy] = useState(false)
  const imageInputRef = useRef<HTMLInputElement | null>(null)

  // composer
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  // structured share menu (mock results / revision queue)
  const [shareOpen, setShareOpen] = useState(false)
  // @mention autocomplete: { start, token } = location of the trailing
  // "@<token>" in the draft (null = popup closed); mentionIdx = highlighted row
  const [mention, setMention] = useState<{ start: number; token: string } | null>(null)
  const [mentionIdx, setMentionIdx] = useState(0)
  const composerRef = useRef<HTMLTextAreaElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const stickToBottom = useRef(true)
  const initialLoadDone = useRef(false)

  // guest lobby state (signed-out visitors): display name + inline editor
  const [guestName, setGuestName] = useState('')
  const [guestEditing, setGuestEditing] = useState(false)
  const [guestDraft, setGuestDraft] = useState('')

  // ---------- lobby / mode derived ----------
  const guestView = !loggedIn
  const lobbyConv = useMemo(() => (conversations ?? []).find((c) => c.id === LOBBY_ID) ?? null, [conversations])
  const isLobbyChat = meta?.type === 'lobby'
  /** the lobby shares the group message layout (sender names, mention highlights) */
  const groupLike = meta?.type === 'group' || isLobbyChat
  /** mention autocomplete: groups for everyone, lobby for signed-in members only */
  const canMention = meta?.type === 'group' || (isLobbyChat && loggedIn)
  /** structured shares (mock result / revision queue) — DMs and groups only */
  const canShare = meta?.type === 'dm' || meta?.type === 'group'

  const refreshConversations = useCallback(async () => {
    try {
      const r = await api<{ conversations: Conversation[] }>('/api/chat/conversations')
      setConversations(r.conversations)
      setConvError(null)
    } catch (e) {
      setConvError((e as Error).message)
    } finally {
      setConvLoading(false)
    }
  }, [])

  // debounced message search — fires when the sidebar query reaches 2 chars
  useEffect(() => {
    const q = searchQ.trim()
    if (q.length < 2) {
      setSearchResults(null)
      setSearching(false)
      return
    }
    const seq = ++searchSeq.current
    setSearching(true)
    const t = setTimeout(async () => {
      try {
        const r = await api<{ results: SearchResult[] }>(
          `/api/chat/search?q=${encodeURIComponent(q)}`
        )
        if (seq === searchSeq.current) setSearchResults(r.results)
      } catch {
        if (seq === searchSeq.current) setSearchResults([])
      } finally {
        if (seq === searchSeq.current) setSearching(false)
      }
    }, 350)
    return () => clearTimeout(t)
  }, [searchQ])

  const markRead = useCallback(
    async (conversationId: string) => {
      if (!loggedIn) return // guests have no read receipts
      await api('/api/chat/read', { conversationId }).catch(() => {})
      setConversations((prev) =>
        prev ? prev.map((c) => (c.id === conversationId ? { ...c, unread: 0 } : c)) : prev
      )
    },
    [loggedIn]
  )

  /** open the AI tutor — clears conversation state so no chat polling runs */
  const openAiTutor = useCallback(() => {
    setActiveId(AI_TUTOR_ID)
    setMessages([])
    setMeta(null)
    setTyping([])
    setMessagesError(null)
    setMessagesLoading(false)
    setReplyTo(null)
    setConfirmDelete(null)
    setMention(null)
    initialLoadDone.current = true
  }, [])

  /** open a conversation: load latest page + mark read */
  const openConversation = useCallback(
    async (id: string) => {
      setActiveId(id)
      setMessagesLoading(true)
      setMessagesError(null)
      setMessages([])
      setMeta(null)
      setTyping([])
      setReplyTo(null)
      setConfirmDelete(null)
      setEmojiOpen(false)
      setAttachOpen(false)
      setPendingImage(null)
      setInfoOpen(false)
      setPinnedListOpen(false)
      setEditTarget(null)
      setReportTarget(null)
      setMention(null)
      initialLoadDone.current = false
      try {
        const r = await api<{ conversation: ConvMeta; messages: ChatMessage[]; hasMore: boolean; typing?: TypingUser[]; reactions?: Record<string, ReactionChip[]> }>(
          `/api/chat/messages?conversationId=${encodeURIComponent(id)}`
        )
        setMeta(r.conversation)
        setMessages(r.messages)
        setHasMore(r.hasMore)
        setTyping(r.typing ?? [])
        setReactions(r.reactions ?? {})
        setPickerFor(null)
        stickToBottom.current = true
        setShowJump(false)
        void markRead(id)
      } catch (e) {
        setMessagesError((e as Error).message)
      } finally {
        setMessagesLoading(false)
      }
    },
    [markRead]
  )

  // deep link: #/community?c=<id> (notification toast "Open" navigates here)
  // — consumed ONCE per mount, after the sidebar list has loaded, so the
  // target conversation exists and in-view navigation isn't hijacked later
  const deepLinkDone = useRef(false)
  useEffect(() => {
    if (deepLinkDone.current || convLoading || !conversations) return
    deepLinkDone.current = true
    const c =
      initialConversationId ??
      new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('c')
    if (c && conversations.some((x) => x.id === c)) {
      void openConversation(c)
      return
    }
    // lobby-first: with no ?c= target, the public lobby opens by default
    void openConversation(LOBBY_ID)
  }, [conversations, convLoading, openConversation, initialConversationId])

  // guests can only see the lobby — open it immediately on mount
  const guestOpenDone = useRef(false)
  useEffect(() => {
    if (guestOpenDone.current || loggedIn) return
    guestOpenDone.current = true
    void openConversation(LOBBY_ID)
  }, [loggedIn, openConversation])

  // guest display name: persisted in localStorage, prefilled with a random
  // fun name ("Guest-1234") the first time so the composer is never unnamed
  useEffect(() => {
    let name = ''
    try {
      const saved = window.localStorage.getItem(GUEST_NAME_KEY)
      name = saved ? saved.trim().slice(0, 24) : ''
    } catch {
      name = ''
    }
    if (name.length < 2) {
      name = randomGuestName()
      try {
        window.localStorage.setItem(GUEST_NAME_KEY, name)
      } catch {
        /* private mode — the name just won't persist */
      }
    }
    setGuestName(name)
  }, [])

  const loadEarlier = useCallback(async () => {
    if (!activeId || !messages.length || loadingEarlier) return
    setLoadingEarlier(true)
    const list = listRef.current
    const prevHeight = list?.scrollHeight ?? 0
    try {
      const oldest = messages[0]
      const r = await api<{ messages: ChatMessage[]; hasMore: boolean }>(
        `/api/chat/messages?conversationId=${encodeURIComponent(activeId)}&before=${encodeURIComponent(oldest.createdAt)}`
      )
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id))
        return [...r.messages.filter((m) => !seen.has(m.id)), ...prev]
      })
      setHasMore(r.hasMore)
      // keep the viewport anchored where it was
      requestAnimationFrame(() => {
        const el = listRef.current
        if (el) el.scrollTop = el.scrollHeight - prevHeight + el.scrollTop
      })
    } catch (e) {
      toast({ title: t('comm.couldNotLoadEarlier'), description: (e as Error).message })
    } finally {
      setLoadingEarlier(false)
    }
  }, [activeId, messages, loadingEarlier, toast])

  /** incremental poll for the open conversation — messages + typing + presence + tombstones */
  const pollNew = useCallback(async () => {
    if (!activeId || activeId === AI_TUTOR_ID || !messages.length) return
    const last = messages[messages.length - 1]
    try {
      const r = await api<{
        messages: ChatMessage[]
        conversation: ConvMeta
        typing?: TypingUser[]
        reactions?: Record<string, ReactionChip[]>
        deletedIds?: string[]
      }>(
        `/api/chat/messages?conversationId=${encodeURIComponent(activeId)}&after=${encodeURIComponent(last.createdAt)}`
      )
      setTyping(r.typing ?? [])
      setMeta((prev) =>
        prev
          ? {
              ...prev,
              // Lobby cursor polls omit the roster — keep the initial one.
              members: r.conversation.members.length
                ? r.conversation.members
                : prev.members,
              memberCount: r.conversation.memberCount ?? prev.memberCount,
              name: r.conversation.name ?? prev.name,
              description: r.conversation.description ?? prev.description,
              emoji: r.conversation.emoji ?? prev.emoji,
              muted: r.conversation.muted ?? prev.muted,
              archived: r.conversation.archived ?? prev.archived,
              blocked: r.conversation.blocked ?? prev.blocked,
              pinned: r.conversation.pinned ?? prev.pinned,
              myRole: r.conversation.myRole ?? prev.myRole,
            }
          : prev
      )
      if (r.reactions && Object.keys(r.reactions).length > 0) {
        setReactions((prev) => ({ ...prev, ...r.reactions }))
      }
      // live tombstones: mark any loaded message the sender has deleted,
      // and blank the quoted context of loaded replies to it
      if (r.deletedIds && r.deletedIds.length > 0) {
        const gone = new Set(r.deletedIds)
        setMessages((prev) =>
          prev.some((m) => (gone.has(m.id) && !m.deleted) || (m.replyToId && gone.has(m.replyToId) && m.replyTo && !m.replyTo.deleted))
            ? prev.map((m) => {
                if (gone.has(m.id)) return { ...m, deleted: true, body: '' }
                if (m.replyToId && gone.has(m.replyToId)) {
                  return { ...m, replyTo: m.replyTo ? { ...m.replyTo, deleted: true, body: '' } : m.replyTo }
                }
                return m
              })
            : prev
        )
        setReactions((prev) => {
          const next = { ...prev }
          let touched = false
          for (const id of gone) {
            if (next[id]) {
              delete next[id]
              touched = true
            }
          }
          return touched ? next : prev
        })
      }
      if (r.messages.length === 0) return
      setMessages((prev) => {
        const byId = new Map(r.messages.map((m) => [m.id, m]))
        // edits / pins / poll tallies can arrive for already-loaded rows
        let changed = false
        const merged = prev.map((m) => {
          const upd = byId.get(m.id)
          if (!upd) return m
          changed = true
          return { ...m, ...upd }
        })
        const seen = new Set(prev.map((m) => m.id))
        const fresh = r.messages.filter((m) => !seen.has(m.id))
        if (!fresh.length) return changed ? merged : prev
        const fromOthers = fresh.some((m) => m.senderId !== meId)
        if (fromOthers) void markRead(activeId)
        return [...merged, ...fresh]
      })
    } catch {
      /* transient — next tick retries */
    }
  }, [activeId, messages, meId, markRead])

  const onDraftChange = useCallback(
    (value: string) => {
      setDraft(value)
      // typing heartbeat: only while there is text, at most every 2.5s
      // (guests have no typing state — the endpoint is account-only)
      const now = Date.now()
      if (value.trim() && activeId && loggedIn && now - lastTypingPing.current > 2_500) {
        lastTypingPing.current = now
        void api('/api/chat/typing', { conversationId: activeId }).catch(() => {})
      }
      // mention popup: a trailing "@token" (start-of-text or after whitespace,
      // no spaces inside) opens the member picker while ANY member name
      // contains the token; anything else closes it. Groups — and the lobby
      // for signed-in members. DMs already surface the sender's name in the
      // notification toast.
      const m = /(^|\s)@([^\s@]{0,30})$/.exec(value)
      const token = m?.[2]
      if (m && token !== undefined && canMention) {
        const lower = token.toLowerCase()
        const hit = meta!.members.some((x) => x.id !== meId && x.name.toLowerCase().includes(lower))
        if (hit) {
          setMention({ start: m.index + m[1].length, token })
          setMentionIdx(0)
          return
        }
      }
      setMention(null)
    },
    [activeId, meta, meId, loggedIn, canMention]
  )

  // candidates for the mention popup (max 6, sender excluded)
  const mentionCandidates = useMemo(
    () =>
      mention && canMention
        ? meta!.members
            .filter((m) => m.id !== meId && m.name.toLowerCase().includes(mention.token.toLowerCase()))
            .slice(0, 6)
        : [],
    [mention, canMention, meta, meId]
  )

  /** complete the highlighted @mention: swap the token for "@<name> " */
  const acceptMention = useCallback(
    (name: string) => {
      if (!mention) return
      setDraft((prev) => {
        const before = prev.slice(0, mention.start)
        const after = prev.slice(mention.start + 1 + mention.token.length)
        return `${before}@${name} ${after}`
      })
      setMention(null)
      composerRef.current?.focus()
    },
    [mention]
  )

  // conversations whose latest unread message mentions me (sidebar markers)
  const mentionedConvIds = useMemo(
    () =>
      new Set(
        (conversations ?? [])
          .filter(
            (c) =>
              c.unread > 0 && c.lastMessage && mentionsMe(c.lastMessage.body, c.members, user?.name ?? '')
          )
          .map((c) => c.id)
      ),
    [conversations, user]
  )

  /**
   * Highlight "@<member name>" tokens inside message bodies and quoted
   * snippets. Longest names consume first (matching the server parser);
   * mentions of ME get the accent treatment, mentions of others stay quiet.
   * own = the containing bubble was sent by me (styles must survive the
   * mint/white bubble palette); snippet = quoted-reply context (no chips).
   */
  const renderMentionText = useCallback(
    (body: string, own: boolean, snippet: boolean): ReactNode[] => {
      if (!body) return [body]
      const tokens = groupLike && meta ? memberMentionTokens(body, meta.members) : []
      if (!tokens.length) return [body]
      const myLower = (user?.name ?? '').trim().toLowerCase()
      const re = new RegExp(
        `@(?:${meta!.members
          .filter((m) => m.name && m.name.trim().length >= 2)
          .map((m) => escapeRe((m.name as string).trim()))
          .sort((a, b) => b.length - a.length)
          .join('|')})(?![a-zA-Z0-9_])`,
        'gi'
      )
      const nodes: ReactNode[] = []
      let last = 0
      let k = 0
      let mt: RegExpExecArray | null
      while ((mt = re.exec(body)) !== null) {
        if (mt.index > last) nodes.push(body.slice(last, mt.index))
        const token = mt[0]
        const isMe = myLower !== '' && token.slice(1).toLowerCase() === myLower
        let cls: string
        if (snippet) {
          cls = isMe && !own ? 'font-semibold text-primary' : 'font-semibold'
        } else if (own) {
          cls = 'rounded bg-primary-foreground/20 px-0.5 font-semibold'
        } else {
          cls = isMe ? 'rounded bg-primary/15 px-1 font-semibold text-primary' : 'font-semibold text-foreground'
        }
        nodes.push(
          <span key={k++} className={cls}>
            {token}
          </span>
        )
        last = mt.index + token.length
      }
      if (last < body.length) nodes.push(body.slice(last))
      return nodes
    },
    [meta, user, groupLike]
  )

  /** toggle a reaction; the API returns the fresh aggregate for that message */
  const toggleReaction = useCallback(
    async (messageId: string, emoji: string) => {
      if (reacting) return
      setReacting(true)
      setPickerFor(null)
      try {
        const r = await api<{ reacted: boolean; reactions: ReactionChip[] }>('/api/chat/reactions', {
          messageId,
          emoji,
        })
        setReactions((prev) => {
          const next = { ...prev }
          if (r.reactions.length > 0) next[messageId] = r.reactions
          else delete next[messageId]
          return next
        })
      } catch (e) {
        toast({ title: t('comm.couldNotReact'), description: (e as Error).message })
      } finally {
        setReacting(false)
      }
    },
    [reacting, toast]
  )

  /**
   * Member-path POST shared by the composer's regular send flow and the
   * structured share actions: POSTs /api/chat/messages and folds the echo
   * into local state (message list, stick-to-bottom, sidebar preview).
   * The attachment (when sharing) just rides along on the POST body.
   * Returns false + toasts on failure so callers can keep their state.
   */
  const postChatMessage = useCallback(
    async (body: string, opts?: { replyToId?: string; attachment?: Record<string, unknown> }): Promise<boolean> => {
      if (!activeId) return false
      try {
        const r = await api<{ message: ChatMessage }>('/api/chat/messages', {
          conversationId: activeId,
          body,
          ...(opts?.replyToId ? { replyToId: opts.replyToId } : {}),
          ...(opts?.attachment ? { attachment: opts.attachment } : {}),
        })
        setMessages((prev) => (prev.some((m) => m.id === r.message.id) ? prev : [...prev, r.message]))
        stickToBottom.current = true
        setConversations((prev) =>
          prev
            ? prev.map((c) =>
                c.id === activeId
                  ? { ...c, updatedAt: new Date().toISOString(), lastMessage: { body, createdAt: r.message.createdAt, senderId: meId, senderName: 'You' } }
                  : c
              )
            : prev
        )
        return true
      } catch (e) {
        toast({ title: t('comm.messageNotSent'), description: (e as Error).message })
        return false
      }
    },
    [activeId, meId, toast]
  )

  /** structured share action (mock result / revision queue): attachment rides along on the POST */
  const shareMessage = useCallback(
    async (body: string, attachment: Record<string, unknown>): Promise<boolean> => {
      if (!activeId || sending) return false
      setSending(true)
      try {
        return await postChatMessage(body, { attachment })
      } finally {
        setSending(false)
      }
    },
    [activeId, sending, postChatMessage]
  )

  /** share-menu submit: POST the structured message, close the menu on success */
  const shareToChat = useCallback(
    async (body: string, attachment: Record<string, unknown>): Promise<boolean> => {
      const ok = await shareMessage(body, attachment)
      if (ok) setShareOpen(false)
      return ok
    },
    [shareMessage]
  )

  const sendMessage = useCallback(async () => {
    const body = draft.trim()
    if ((!body && !pendingImage) || !activeId || sending) return

    // ---------- guest path: lobby only, ephemeral display name ----------
    if (!loggedIn) {
      if (!body) return
      const name = guestName.trim()
      if (name.length < 2 || name.length > 24) {
        setGuestDraft(guestName)
        setGuestEditing(true)
        toast({ title: t('comm.addDisplayName'), description: t('comm.guestNameLength') })
        return
      }
      setSending(true)
      try {
        const r = await api<{ message: ChatMessage }>('/api/chat/messages', {
          conversationId: activeId,
          body,
          guestName: name,
        })
        setDraft('')
        if (composerRef.current) composerRef.current.style.height = 'auto'
        setMessages((prev) => (prev.some((m) => m.id === r.message.id) ? prev : [...prev, r.message]))
        stickToBottom.current = true
        setConversations((prev) =>
          prev
            ? prev.map((c) =>
                c.id === activeId
                  ? { ...c, updatedAt: new Date().toISOString(), lastMessage: { body, createdAt: r.message.createdAt, senderId: null, senderName: name } }
                  : c
              )
            : prev
        )
      } catch (e) {
        toast({ title: t('comm.messageNotSent'), description: (e as Error).message })
      } finally {
        setSending(false)
      }
      return
    }

    // ---------- member path (signed in) ----------
    setSending(true)
    try {
      const ok = await postChatMessage(body || t('comm.sharedImage'), {
        replyToId: replyTo?.id,
        ...(pendingImage ? { attachment: { type: 'image', dataUrl: pendingImage } } : {}),
      })
      if (ok) {
        setDraft('')
        setMention(null)
        setReplyTo(null)
        setPendingImage(null)
        if (composerRef.current) composerRef.current.style.height = 'auto'
      }
    } finally {
      setSending(false)
    }
  }, [draft, activeId, sending, meId, replyTo, toast, loggedIn, guestName, postChatMessage, pendingImage, t])

  /** save the edited guest name (2-24 chars) to state + localStorage */
  const saveGuestName = useCallback(() => {
    const name = guestDraft.replace(/\s+/g, ' ').trim().slice(0, 24)
    if (name.length < 2) {
      toast({ title: t('comm.nameTooShort'), description: t('comm.guestNameLength2') })
      return
    }
    setGuestName(name)
    try {
      window.localStorage.setItem(GUEST_NAME_KEY, name)
    } catch {
      /* private mode — the name just won't persist */
    }
    setGuestEditing(false)
    composerRef.current?.focus()
  }, [guestDraft, toast])

  /** soft-delete the caller's own message and swap the bubble for a tombstone */
  const deleteMessage = useCallback(async () => {
    if (!confirmDelete || deleting) return
    setDeleting(true)
    const target = confirmDelete
    try {
      await api('/api/chat/messages', { messageId: target }, 'DELETE')
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id === target) return { ...m, deleted: true, body: '' }
          // replies quoting the deleted message lose their snippet too
          if (m.replyToId === target && m.replyTo) {
            return { ...m, replyTo: { ...m.replyTo, deleted: true, body: '' } }
          }
          return m
        })
      )
      setReactions((prev) => {
        const next = { ...prev }
        delete next[target]
        return next
      })
      setMeta((prev) =>
        prev?.pinned ? { ...prev, pinned: prev.pinned.filter((m) => m.id !== target) } : prev
      )
      setConversations((prev) =>
        prev
          ? prev.map((c) =>
              c.id === activeId && c.lastMessage
                ? { ...c, lastMessage: { ...c.lastMessage, body: t('comm.messageDeletedPreview') } }
                : c
            )
          : prev
      )
    } catch (e) {
      toast({ title: t('comm.couldNotDelete'), description: (e as Error).message })
    } finally {
      setDeleting(false)
      setConfirmDelete(null)
    }
  }, [confirmDelete, deleting, activeId, toast])

  /** pinned messages: server list when present, else derived from loaded rows */
  const pinnedMessages = useMemo(() => {
    if (meta?.pinned && meta.pinned.length > 0) return meta.pinned.filter((m) => !m.deleted)
    return messages.filter((m) => m.pinnedAt && !m.deleted)
  }, [meta, messages])

  const isBlocked = useCallback(
    (userId: string) => blockedIds.has(userId) || Boolean(meta?.type === 'dm' && meta.blocked && meta.members.some((m) => m.id === userId && m.id !== meId)),
    [blockedIds, meta, meId]
  )

  /** edit own message (PATCH); local row updates immediately on success */
  const saveEdit = useCallback(async () => {
    const body = editValue.trim()
    if (!editTarget || !body || editSaving) return
    setEditSaving(true)
    try {
      const r = await api<{ message?: ChatMessage }>('/api/chat/messages', { messageId: editTarget.id, body }, 'PATCH')
      setMessages((prev) =>
        prev.map((m) =>
          m.id === editTarget.id
            ? { ...m, body: r.message?.body ?? body, editedAt: r.message?.editedAt ?? new Date().toISOString() }
            : m
        )
      )
      setMeta((prev) =>
        prev?.pinned
          ? { ...prev, pinned: prev.pinned.map((m) => (m.id === editTarget.id ? { ...m, body } : m)) }
          : prev
      )
      toast({ title: t('comm.messageEdited') })
      setEditTarget(null)
    } catch (e) {
      toast({ title: t('comm.actionFailed'), description: (e as Error).message })
    } finally {
      setEditSaving(false)
    }
  }, [editTarget, editValue, editSaving, toast, t])

  /** pin / unpin (PATCH, optimistic with revert) */
  const togglePin = useCallback(
    async (m: ChatMessage) => {
      const pinned = !m.pinnedAt
      const apply = (value: string | null) => {
        setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, pinnedAt: value } : x)))
        setMeta((prev) => {
          if (!prev) return prev
          const list = prev.pinned ?? []
          return {
            ...prev,
            pinned: value
              ? list.some((x) => x.id === m.id)
                ? list
                : [...list, { ...m, pinnedAt: value }]
              : list.filter((x) => x.id !== m.id),
          }
        })
      }
      apply(pinned ? new Date().toISOString() : null)
      try {
        await api('/api/chat/messages', { messageId: m.id, pinned }, 'PATCH')
        toast({ title: pinned ? t('comm.messagePinned') : t('comm.messageUnpinned') })
      } catch (e) {
        apply(m.pinnedAt ?? null)
        toast({ title: t('comm.actionFailed'), description: (e as Error).message })
      }
    },
    [toast, t]
  )

  /** cast / change a poll vote (optimistic counts, server tally wins) */
  const votePoll = useCallback(
    async (m: ChatMessage, optionIndex: number) => {
      if (votingId || !loggedIn) return
      const prevVotes = m.pollVotes ?? null
      const options = Array.isArray(m.attachment?.options) ? (m.attachment.options as unknown[]).length : 0
      const counts = Array.from({ length: options }, (_, i) => prevVotes?.counts[i] ?? 0)
      if (prevVotes?.myVote !== null && prevVotes?.myVote !== undefined && counts[prevVotes.myVote] > 0) {
        counts[prevVotes.myVote] -= 1
      }
      counts[optionIndex] = (counts[optionIndex] ?? 0) + 1
      const optimistic: PollVotes = {
        counts,
        total: counts.reduce((n, c) => n + c, 0),
        myVote: optionIndex,
      }
      const apply = (votes: PollVotes | null) =>
        setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, pollVotes: votes } : x)))
      apply(optimistic)
      setVotingId(m.id)
      try {
        const r = await api<{ pollVotes?: PollVotes; message?: ChatMessage }>('/api/chat/poll-vote', {
          messageId: m.id,
          optionIndex,
        })
        const serverVotes = r.pollVotes ?? r.message?.pollVotes
        if (serverVotes) apply(serverVotes)
      } catch (e) {
        apply(prevVotes)
        toast({ title: t('comm.actionFailed'), description: (e as Error).message })
      } finally {
        setVotingId(null)
      }
    },
    [votingId, loggedIn, toast, t]
  )

  /** block / unblock a user; local set tracks state when meta has none */
  const setBlocked = useCallback(
    async (target: { id: string; name: string }, block: boolean) => {
      setActionBusy(block ? 'block' : 'unblock')
      try {
        await api('/api/chat/moderation', { action: block ? 'block' : 'unblock', userId: target.id })
        setBlockedIds((prev) => {
          const next = new Set(prev)
          if (block) next.add(target.id)
          else next.delete(target.id)
          return next
        })
        setMeta((prev) => (prev?.type === 'dm' ? { ...prev, blocked: block } : prev))
        toast({ title: block ? t('comm.userBlocked', { name: target.name }) : t('comm.userUnblocked', { name: target.name }) })
        setBlockTarget(null)
      } catch (e) {
        toast({ title: t('comm.actionFailed'), description: (e as Error).message })
      } finally {
        setActionBusy(null)
      }
    },
    [toast, t]
  )

  const sendReport = useCallback(async () => {
    if (!reportTarget || actionBusy) return
    setActionBusy('report')
    try {
      await api('/api/chat/moderation', {
        action: 'report',
        messageId: reportTarget.id,
        conversationId: activeId ?? undefined,
        userId: reportTarget.senderId ?? undefined,
        reason: reportReason.trim() || undefined,
      })
      toast({ title: t('comm.reportSent') })
      setReportTarget(null)
      setReportReason('')
    } catch (e) {
      toast({ title: t('comm.actionFailed'), description: (e as Error).message })
    } finally {
      setActionBusy(null)
    }
  }, [reportTarget, reportReason, actionBusy, activeId, toast, t])

  /**
   * Member actions: promote/demote/remove (admin, group info) and
   * mute/unmute/archive/unarchive (self). Local state mirrors on success.
   */
  const memberAction = useCallback(
    async (
      action: 'promote' | 'demote' | 'remove' | 'mute' | 'unmute' | 'archive' | 'unarchive',
      target?: ChatUser
    ) => {
      if (!meta || actionBusy) return
      setActionBusy(action + (target?.id ?? ''))
      try {
        await api('/api/chat/member-action', {
          action,
          conversationId: meta.id,
          ...(target ? { userId: target.id } : {}),
        })
        if (action === 'promote' || action === 'demote') {
          const role = action === 'promote' ? 'admin' : 'member'
          setMeta((prev) =>
            prev ? { ...prev, members: prev.members.map((m) => (m.id === target?.id ? { ...m, role } : m)) } : prev
          )
          if (target) toast({ title: action === 'promote' ? t('comm.promoted', { name: target.name }) : t('comm.demoted', { name: target.name }) })
        } else if (action === 'remove') {
          setMeta((prev) => (prev ? { ...prev, members: prev.members.filter((m) => m.id !== target?.id) } : prev))
          if (target) toast({ title: t('comm.memberRemoved', { name: target.name }) })
        } else if (action === 'mute' || action === 'unmute') {
          const muted = action === 'mute'
          setMeta((prev) => (prev ? { ...prev, muted } : prev))
          setConversations((prev) => (prev ? prev.map((c) => (c.id === meta.id ? { ...c, muted } : c)) : prev))
          toast({ title: muted ? t('comm.chatMuted') : t('comm.chatUnmuted') })
        } else {
          const archived = action === 'archive'
          setMeta((prev) => (prev ? { ...prev, archived } : prev))
          setConversations((prev) => (prev ? prev.map((c) => (c.id === meta.id ? { ...c, archived } : c)) : prev))
          toast({ title: archived ? t('comm.chatArchived') : t('comm.chatUnarchived') })
        }
      } catch (e) {
        toast({ title: t('comm.actionFailed'), description: (e as Error).message })
      } finally {
        setActionBusy(null)
      }
    },
    [meta, actionBusy, toast, t]
  )

  /** admin group settings: name + description + emoji in one PATCH */
  const saveGroupSettings = useCallback(
    async (values: { name: string; description: string; emoji: string }): Promise<boolean> => {
      if (!meta) return false
      setActionBusy('group-settings')
      try {
        await api(
          '/api/chat/group-settings',
          { conversationId: meta.id, name: values.name, description: values.description, emoji: values.emoji },
          'PATCH'
        )
        setMeta((prev) => (prev ? { ...prev, ...values } : prev))
        setConversations((prev) => (prev ? prev.map((c) => (c.id === meta.id ? { ...c, ...values } : c)) : prev))
        toast({ title: t('comm.groupSaved') })
        return true
      } catch (e) {
        toast({ title: t('comm.actionFailed'), description: (e as Error).message })
        return false
      } finally {
        setActionBusy(null)
      }
    },
    [meta, toast, t]
  )

  /** photo picked in the composer: compress, then preview above the input */
  const onPickImage = useCallback(
    async (file: File | undefined) => {
      if (!file) return
      if (!file.type.startsWith('image/') || file.size > 15 * 1024 * 1024) {
        toast({ title: t('comm.imageFailed') })
        return
      }
      setImageBusy(true)
      try {
        setPendingImage(await compressImageToDataUrl(file))
      } catch {
        toast({ title: t('comm.imageFailed') })
      } finally {
        setImageBusy(false)
      }
    },
    [toast, t]
  )

  /** jump to a quoted/replied message and flash it */
  const scrollToMessage = useCallback((id: string) => {
    const el = listRef.current?.querySelector(`[data-mid="${id}"]`) as HTMLElement | null
    if (!el) {
      toast({ title: t('comm.originalNotLoaded'), description: t('comm.originalNotLoadedSub') })
      return
    }
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    setHighlightId(id)
    window.setTimeout(() => setHighlightId((cur) => (cur === id ? null : cur)), 1600)
  }, [toast])

  const leaveConversation = useCallback(async () => {
    if (!activeId) return
    setLeaving(true)
    try {
      await api('/api/chat/leave', { conversationId: activeId })
      toast({
        title: meta?.type === 'dm' ? t('comm.chatDeleted') : t('comm.leftGroup'),
        description: meta?.type === 'dm' ? t('comm.chatDeletedSub') : undefined,
      })
      setActiveId(null)
      setMeta(null)
      setMessages([])
      await refreshConversations()
    } catch (e) {
      toast({ title: t('comm.couldNotLeave'), description: (e as Error).message })
    } finally {
      setLeaving(false)
      setConfirmLeave(false)
    }
  }, [activeId, meta, refreshConversations, toast])

  // ---------- effects: data loading + polling ----------

  useEffect(() => {
    if (!loggedIn) return
    void refreshConversations()
  }, [loggedIn, refreshConversations])

  useEffect(() => {
    if (!loggedIn) return
    const t = setInterval(() => {
      if (!document.hidden) void refreshConversations()
    }, 10_000)
    return () => clearInterval(t)
  }, [loggedIn, refreshConversations])

  useEffect(() => {
    if (!activeId) return
    const t = setInterval(() => {
      if (!document.hidden) void pollNew()
    }, 3_000)
    return () => clearInterval(t)
  }, [activeId, pollNew])

  // auto-scroll on new messages (only if pinned to bottom)
  useEffect(() => {
    const el = listRef.current
    if (!el) return
    if (stickToBottom.current) {
      el.scrollTop = el.scrollHeight
    }
    initialLoadDone.current = true
  }, [messages])

  const onScroll = useCallback(() => {
    const el = listRef.current
    if (!el) return
    const pinned = el.scrollHeight - el.scrollTop - el.clientHeight < 140
    stickToBottom.current = pinned
    setShowJump((prev) => (prev === !pinned ? prev : !pinned))
  }, [])

  // ---------- derived ----------

  const filtered = useMemo(() => {
    if (!conversations) return null
    const list = conversations
      .filter((c) => c.id !== LOBBY_ID) // lobby lives in its pinned slot
      .sort((a, b) => Number(Boolean(a.archived)) - Number(Boolean(b.archived)))
    if (filter === 'all') return list
    return list.filter((c) => c.type === filter)
  }, [conversations, filter])

  const totalUnread = useMemo(
    () => (conversations ?? []).reduce((n, c) => n + c.unread, 0),
    [conversations]
  )

  // unread count in the browser tab while the user is elsewhere
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\)\s+/, '')
    document.title = totalUnread > 0 ? `(${totalUnread}) ${base}` : base
    return () => {
      document.title = document.title.replace(/^\(\d+\)\s+/, '')
    }
  }, [totalUnread])

  const activeTitle = meta
    ? meta.type === 'lobby'
      ? t('comm.lobby')
      : meta.type === 'group'
        ? meta.name ?? t('comm.studyGroup')
        : meta.members.find((m) => m.id !== meId)?.name ?? t('comm.directMessage')
    : ''
  const rollingOut = (convError ?? messagesError ?? '').includes('not active on the live database')

  // ---------------------------------------------------------------- render

  return (
    <div className="mx-auto max-w-6xl">
      {/* page heading */}
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3 sm:mb-4">
        <div>
          <h1 className="text-[22px] font-bold leading-tight tracking-tight sm:text-2xl">{t('comm.title')}</h1>
          <p className="mt-0.5 text-[13px] text-muted-foreground sm:text-sm">
            {t('comm.subtitle')}{' '}
            {totalUnread > 0 && <span className="ml-1 inline-flex translate-y-[-1px] items-center rounded-full bg-primary px-2 py-px align-middle text-[11px] font-bold text-primary-foreground">{t('comm.unreadCount', { n: totalUnread })}</span>}
          </p>
        </div>
        {loggedIn && (
          <Button onClick={() => setNewChatOpen(true)} className="glow-primary h-10 gap-1.5 rounded-full px-4 active:scale-95">
            <MessageSquarePlus className="h-4 w-4" /> {t('comm.newChat')}
          </Button>
        )}
      </div>

      {rollingOut && (
        <div className="mb-4 rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-300">
          {t('comm.rollingOut')}
        </div>
      )}

      {/* extra mobile headroom (19rem) keeps the composer clear of the fixed bottom tab bar */}
      <div className="grid h-[calc(100dvh-19rem)] overflow-hidden rounded-[1.35rem] border border-border/70 bg-card shadow-[0_18px_50px_-20px_rgb(0_0_0/0.35)] ring-1 ring-inset ring-foreground/[0.03] sm:rounded-[1.6rem] md:h-[calc(100dvh-12.5rem)] md:grid-cols-[340px_1fr] lg:grid-cols-[360px_1fr]">
        {/* ------------------------------------------------ sidebar */}
        <aside className={cn('min-h-0 flex-col bg-card md:flex md:border-r md:border-border/60', activeId ? 'hidden' : 'flex')}>
          {loggedIn ? (
          <div className="space-y-2.5 px-3 pb-2 pt-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder={t('comm.searchMessagesPh')}
                className="h-10 w-full rounded-full border border-transparent bg-muted/70 pl-10 pr-9 text-sm outline-none transition-all placeholder:text-muted-foreground/80 focus:border-primary/40 focus:bg-background focus:ring-4 focus:ring-primary/10"
              />
              {searchQ && (
                <button
                  type="button"
                  onClick={() => setSearchQ('')}
                  className="absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full bg-muted-foreground/15 text-muted-foreground transition-colors hover:text-foreground"
                  aria-label={t('comm.clearSearch')}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <div className={cn('flex gap-1.5 px-0.5', searchQ.trim().length >= 2 && 'hidden')}>
              {(['all', 'dm', 'group'] as Filter[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFilter(f)}
                  className={cn(
                    'flex-1 rounded-full px-3 py-[7px] text-[13px] font-semibold transition-all active:scale-95',
                    filter === f ? 'bg-primary text-primary-foreground shadow-md shadow-primary/25' : 'bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground'
                  )}
                >
                  {f === 'all' ? t('comm.filterAll') : f === 'dm' ? t('comm.filterDirect') : t('comm.filterGroups')}
                </button>
              ))}
            </div>
          </div>
          ) : (
            <div className="px-4 pb-1 pt-3.5">
              <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <MessagesSquare className="h-3.5 w-3.5" /> {t('comm.communityChat')}
              </p>
            </div>
          )}

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-3 pt-1 [scrollbar-width:thin]">
            {/* ------------- pinned public lobby (always on top) ------------- */}
            <motion.button
              type="button"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => void openConversation(LOBBY_ID)}
              className={cn(
                'mb-1 flex w-full items-center gap-3 rounded-2xl border px-3 py-[11px] text-left transition-all active:scale-[0.99]',
                activeId === LOBBY_ID
                  ? 'border-primary/50 bg-primary/10 shadow-[0_0_20px_-8px_var(--primary)]'
                  : 'border-emerald-400/25 bg-emerald-400/[0.06] hover:border-emerald-400/50'
              )}
              aria-label={t('comm.openLobby')}
            >
              <span className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-emerald-400/90 to-teal-500/90 text-white shadow-md shadow-emerald-500/25 ring-1 ring-inset ring-white/25 dark:from-emerald-600/90 dark:to-teal-700/90">
                <Globe2 className="h-5 w-5" />
                {lobbyConv && lobbyConv.unread > 0 && (
                  <span
                    className={cn(
                      'absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold text-primary-foreground ring-2 ring-card',
                      mentionedConvIds.has(LOBBY_ID) ? 'bg-rose-500' : 'bg-primary'
                    )}
                  >
                    {lobbyConv.unread > 9 ? '9+' : lobbyConv.unread}
                  </span>
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5 text-[15px] font-semibold leading-tight">
                    <span className="truncate">{t('comm.lobby')}</span>
                    <span
                      className="h-2 w-2 shrink-0 rounded-full bg-emerald-500 shadow-[0_0_0_2px_var(--card)] dark:bg-emerald-400"
                      title={t('comm.liveOpen')}
                      aria-label={t('comm.live')}
                    />
                  </span>
                  <span className={cn('flex shrink-0 items-center gap-1 text-[11px]', lobbyConv && lobbyConv.unread > 0 ? 'font-bold text-primary' : 'text-muted-foreground')}>
                    <Pin className="h-3 w-3 rotate-45 opacity-70" aria-label={t('comm.pinned')} />
                    {lobbyConv?.lastMessage ? timeLabel(lobbyConv.lastMessage.createdAt, t) : t('comm.alwaysOn')}
                  </span>
                </span>
                <span className="mt-[3px] flex min-w-0 items-center gap-1.5 text-[13px] leading-snug">
                  {mentionedConvIds.has(LOBBY_ID) && (
                    <span
                      className="shrink-0 rounded bg-rose-500/15 px-1 py-px text-[10px] font-bold text-rose-600 dark:text-rose-400"
                      title={t('comm.mentionedLobby')}
                    >
                      {t('comm.youMention')}
                    </span>
                  )}
                  <span className="min-w-0 truncate text-emerald-700 dark:text-emerald-400">{t('comm.lobbyTagline')}</span>
                </span>
              </span>
            </motion.button>

            {/* ------------- pinned AI Doubt Solver (always second) ------------- */}
            <motion.button
              type="button"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, delay: 0.05 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => openAiTutor()}
              className={cn(
                'mb-1 flex w-full items-center gap-3 rounded-2xl border px-3 py-[11px] text-left transition-all active:scale-[0.99]',
                activeId === AI_TUTOR_ID
                  ? 'border-violet-400/60 bg-violet-500/10'
                  : 'border-violet-400/25 bg-violet-500/[0.06] hover:border-violet-400/50'
              )}
              aria-label={t('comm.openAiSolver')}
            >
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-violet-400/90 to-fuchsia-500/90 text-white shadow-md shadow-violet-500/25 ring-1 ring-inset ring-white/25 dark:from-violet-600/90 dark:to-fuchsia-700/90">
                <Bot className="h-5 w-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-center gap-1.5 text-[15px] font-semibold leading-tight">
                  <span className="truncate">{t('comm.aiDoubtSolver')}</span>
                  <Pin className="ml-auto h-3 w-3 shrink-0 rotate-45 text-muted-foreground opacity-70" aria-label={t('comm.pinned')} />
                  <span className="h-2 w-2 shrink-0 rounded-full bg-violet-500 shadow-[0_0_0_2px_var(--card)] dark:bg-violet-400" title={t('comm.aiTutor')} aria-label={t('comm.aiTutor')} />
                </span>
                <span className="mt-[3px] block truncate text-[13px] leading-snug text-violet-700 dark:text-violet-400">{t('comm.aiTutorSub')}</span>
              </span>
            </motion.button>

            {loggedIn ? (
              searchQ.trim().length >= 2 ? (
              /* ------------------------- message search results */
              searching ? (
                <div className="space-y-2 p-1">
                  {[0, 1, 2].map((i) => (
                    <Skeleton key={i} className="h-14 w-full rounded-xl" />
                  ))}
                </div>
              ) : !searchResults || searchResults.length === 0 ? (
                <div className="p-6 text-center text-xs text-muted-foreground">
                  {t('comm.noMessagesMatching', { q: searchQ.trim() })}
                </div>
              ) : (
                <ul className="space-y-0.5">
                  {searchResults.map((r) => {
                    const label = r.conversation.type === 'lobby'
                      ? t('comm.lobby')
                      : r.conversation.type === 'group'
                        ? r.conversation.name ?? t('comm.studyGroup')
                        : r.conversation.otherName ?? t('comm.directMessage')
                    return (
                      <li key={r.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setSearchQ('')
                            void openConversation(r.conversation.id)
                          }}
                          className="w-full rounded-2xl px-3 py-2.5 text-left transition-colors hover:bg-muted/70 active:bg-muted"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-foreground">
                              {r.conversation.type === 'group' && <Hash className="mr-0.5 inline h-3 w-3 text-muted-foreground" />}
                              {label}
                            </span>
                            <span className="shrink-0 text-[10px] text-muted-foreground">{timeLabel(r.createdAt, t)}</span>
                          </div>
                          <p className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-muted-foreground">
                            <span className="font-medium text-foreground/80">{r.senderName}: </span>
                            {snippetOf(r.body, searchQ.trim())}
                          </p>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )
            ) : convLoading && !conversations ? (
              <div className="space-y-2 p-1">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="flex items-center gap-3">
                    <Skeleton className="h-12 w-12 shrink-0 rounded-full" />
                    <div className="flex-1 space-y-1.5">
                      <Skeleton className="h-3.5 w-2/3" />
                      <Skeleton className="h-3 w-full" />
                    </div>
                  </div>
                ))}
              </div>
            ) : convError && !conversations ? (
              <div className="p-4 text-center text-sm text-muted-foreground">{convError}</div>
            ) : !filtered || filtered.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 px-6 py-10 text-center">
                <div className="flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br from-primary/20 to-primary/5 ring-1 ring-inset ring-primary/15">
                  <MessageSquare className="h-7 w-7 text-primary" />
                </div>
                <div>
                  <p className="text-[15px] font-semibold">{filter === 'all' ? t('comm.noChatsYet') : filter === 'dm' ? t('comm.noDirectYet') : t('comm.noGroupsYet')}</p>
                  <p className="mx-auto mt-1 max-w-[240px] text-[13px] leading-relaxed text-muted-foreground">{t('comm.noChatsSub')}</p>
                </div>
                <Button size="sm" onClick={() => setNewChatOpen(true)} className="glow-primary h-10 gap-1.5 rounded-full px-4 active:scale-95">
                  <MessageSquarePlus className="h-3.5 w-3.5" /> {t('comm.newChat')}
                </Button>
              </div>
            ) : (
              <ul className="space-y-0.5">
                {filtered.map((c) => {
                  const title = conversationTitle(c, meId, t)
                  const isActive = c.id === activeId
                  const dmOther = c.type === 'dm' ? c.members.find((m) => m.id !== meId) : null
                  const dmOnline = dmOther ? isOnline(dmOther.lastSeenAt) : false
                  return (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => void openConversation(c.id)}
                        className={cn(
                          'flex w-full items-center gap-3 rounded-2xl px-2.5 py-[11px] text-left transition-colors active:bg-muted',
                          isActive ? 'bg-primary/10' : 'hover:bg-muted/60',
                          c.archived && 'opacity-55'
                        )}
                      >
                        <span
                          className={cn(
                            'relative flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-sm font-bold text-white shadow-sm ring-1 ring-inset ring-white/20',
                            gradientFor(c.id)
                          )}
                        >
                          {c.type === 'group' ? (
                            c.emoji ? <span className="text-xl leading-none">{c.emoji}</span> : <Hash className="h-5 w-5" />
                          ) : (
                            initialsOf(title)
                          )}
                          {dmOnline && (
                            <span
                              className="absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full bg-emerald-500 ring-[2.5px] ring-card dark:bg-emerald-400"
                              title={t('comm.onlineTitle')}
                              aria-label={t('comm.onlineTitle')}
                            />
                          )}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className={cn('flex min-w-0 items-center gap-1.5 text-[15px] leading-tight', c.unread > 0 ? 'font-bold' : 'font-semibold')}>
                            <span className="min-w-0 truncate">{title}</span>
                            {c.archived && (
                              <span className="shrink-0 rounded-full bg-muted px-1.5 py-px text-[9px] font-bold uppercase tracking-wider text-muted-foreground">
                                {t('comm.archived')}
                              </span>
                            )}
                          </span>
                          <span className={cn('mt-[3px] flex min-w-0 items-center gap-1 text-[13px] leading-snug', c.unread > 0 ? 'font-medium text-foreground/85' : 'text-muted-foreground')}>
                            {c.lastMessage?.senderId === meId && (
                              <CheckCheck className="h-4 w-4 shrink-0 text-sky-500 dark:text-sky-400" aria-hidden />
                            )}
                            {mentionedConvIds.has(c.id) && (
                              <span
                                className="shrink-0 rounded-md bg-rose-500/15 px-1 py-px text-[10px] font-bold text-rose-600 dark:text-rose-400"
                                title={t('comm.mentionedLatest')}
                              >
                                {t('comm.youMention')}
                              </span>
                            )}
                            <span className="min-w-0 truncate">{c.lastMessage ? previewOf(c, meId, t) : c.description || previewOf(c, meId, t)}</span>
                          </span>
                        </span>
                        <span className="flex shrink-0 flex-col items-end gap-1 self-start pt-0.5">
                          <span className={cn('text-[11px] leading-none', c.unread > 0 ? 'font-bold text-primary' : 'text-muted-foreground')}>
                            {c.lastMessage ? timeLabel(c.lastMessage.createdAt, t) : ''}
                          </span>
                          <span className="flex items-center gap-1">
                            {c.muted && <BellOff className="h-3.5 w-3.5 text-muted-foreground/80" aria-label={t('comm.muted')} />}
                            {c.unread > 0 && (
                              <span
                                className={cn(
                                  'flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-bold leading-none text-primary-foreground',
                                  mentionedConvIds.has(c.id) ? 'bg-rose-500' : 'bg-primary'
                                )}
                              >
                                {c.unread > 99 ? '99+' : c.unread}
                              </span>
                            )}
                          </span>
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )
            ) : (
              <div className="px-1">
                <motion.div
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.25 }}
                  className="rounded-2xl border border-primary/25 bg-primary/[0.06] p-4"
                >
                  <p className="text-sm font-semibold text-foreground">{t('comm.guestGateTitle')}</p>
                  <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
                    {t('comm.guestGateSub')}
                  </p>
                  <Button size="sm" className="glow-primary mt-3 h-10 w-full gap-1.5 rounded-full active:scale-[0.98]" onClick={() => navigate('/profile')}>
                    <LogIn className="h-3.5 w-3.5" /> {t('common.signInCreate')}
                  </Button>
                </motion.div>
                <p className="mt-3 px-1 text-[11px] leading-relaxed text-muted-foreground">
                  {t('comm.guestRateLimit')}
                </p>
              </div>
            )}
          </div>
        </aside>

        {/* ------------------------------------------------ chat pane */}
        <section className={cn('relative min-h-0 min-w-0 flex-col bg-[color-mix(in_oklab,var(--muted)_55%,var(--background))] [background-image:radial-gradient(color-mix(in_oklab,var(--foreground)_6%,transparent)_1px,transparent_1.2px)] [background-size:18px_18px] md:flex', activeId ? 'flex' : 'hidden')}>
          {activeId === AI_TUTOR_ID ? (
            <AiTutorChat onBack={() => setActiveId(null)} />
          ) : !activeId ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
              <div className="flex h-20 w-20 items-center justify-center rounded-full bg-gradient-to-br from-primary/20 to-primary/5 ring-1 ring-inset ring-primary/15">
                <MessageSquare className="h-9 w-9 text-primary" />
              </div>
              <div>
                <p className="text-lg font-semibold">{t('comm.yourConversations')}</p>
                <p className="mx-auto mt-1 max-w-xs text-sm text-muted-foreground">
                  {t('comm.pickChatSub')}
                </p>
              </div>
            </div>
          ) : (
            <>
              {/* chat header */}
              <header className="z-10 flex shrink-0 items-center gap-2 border-b border-border/60 bg-card/90 px-2 py-2 shadow-[0_1px_8px_rgb(0_0_0/0.04)] backdrop-blur-xl sm:gap-3 sm:px-4">
                <button
                  type="button"
                  onClick={() => setActiveId(null)}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-foreground transition-colors hover:bg-muted active:bg-muted md:hidden"
                  aria-label={t('comm.backToConversations')}
                >
                  <ArrowLeft className="h-5 w-5" />
                </button>
                <span
                  className={cn(
                    'relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[13px] font-bold text-white shadow-sm ring-1 ring-inset ring-white/20',
                    isLobbyChat ? 'from-emerald-400/90 to-teal-500/90 dark:from-emerald-600/90 dark:to-teal-700/90' : gradientFor(activeId)
                  )}
                >
                  {isLobbyChat ? (
                    <Globe2 className="h-4 w-4" />
                  ) : meta?.type === 'group' ? (
                    meta.emoji ? <span className="text-base leading-none">{meta.emoji}</span> : <Hash className="h-4 w-4" />
                  ) : meta ? (
                    initialsOf(activeTitle)
                  ) : (
                    '…'
                  )}
                  {isLobbyChat ? (
                    <span
                      className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full bg-emerald-500 ring-2 ring-card dark:bg-emerald-400"
                      title={t('comm.liveOpen')}
                    />
                  ) : (
                    meta?.type === 'dm' &&
                    (() => {
                      const other = meta.members.find((m) => m.id !== meId)
                      return isOnline(other?.lastSeenAt) ? (
                        <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full bg-emerald-500 ring-2 ring-card dark:bg-emerald-400" />
                      ) : null
                    })()
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  {meta?.type === 'group' ? (
                    <button type="button" onClick={() => setInfoOpen(true)} className="block max-w-full truncate text-left text-[15px] font-semibold leading-tight hover:text-primary" aria-label={t('comm.groupInfo')}>
                      {activeTitle}
                    </button>
                  ) : (
                    <p className="truncate text-[15px] font-semibold leading-tight">{messagesLoading && !meta ? t('common.loading') : activeTitle}</p>
                  )}
                  {typing.length > 0 ? (
                    <p className="mt-px flex items-center gap-1 truncate text-xs font-medium leading-tight text-primary">
                      {meta?.type === 'group'
                        ? t('comm.typingNames', { names: `${typing.map((u) => u.name.split(' ')[0]).slice(0, 2).join(', ')}${typing.length > 2 ? ` +${typing.length - 2}` : ''}` })
                        : t('comm.typing')}
                      <span className="inline-flex items-end gap-[2px] pb-[3px]" aria-hidden>
                        {[0, 1, 2].map((i) => (
                          <span
                            key={i}
                            className="h-1 w-1 animate-bounce rounded-full bg-primary"
                            style={{ animationDelay: `${i * 150}ms`, animationDuration: '900ms' }}
                          />
                        ))}
                      </span>
                    </p>
                  ) : (
                    <p className="mt-px truncate text-xs leading-tight text-muted-foreground">
                      {isLobbyChat
                        ? `${t('comm.lobbyTagline')}${loggedIn && meta ? ` · ${(meta.memberCount ?? meta.members.length) === 1 ? t('comm.memberCountOne', { n: meta.memberCount ?? meta.members.length }) : t('comm.memberCount', { n: meta.memberCount ?? meta.members.length })}` : ''}`
                        : meta?.type === 'group'
                          ? meta.description ||
                            `${(meta.memberCount ?? meta.members.length) === 1 ? t('comm.memberCountOne', { n: meta.memberCount ?? meta.members.length }) : t('comm.memberCount', { n: meta.memberCount ?? meta.members.length })} · ${meta.members.slice(0, 3).map((m) => m.name.split(' ')[0]).join(', ')}${(meta.memberCount ?? meta.members.length) > 3 ? ` +${(meta.memberCount ?? meta.members.length) - 3}` : ''}`
                          : meta
                            ? (() => {
                                const other = meta.members.find((m) => m.id !== meId)
                                return isOnline(other?.lastSeenAt) ? t('comm.online') : lastSeenLabel(other?.lastSeenAt, t)
                              })()
                            : ''}
                    </p>
                  )}
                </div>
                {meta?.type === 'group' && (
                  <Button variant="ghost" size="sm" onClick={() => setAddMembersOpen(true)} className="h-10 gap-1.5 rounded-full px-2.5 text-muted-foreground hover:text-foreground sm:px-3">
                    <UserPlus className="h-4 w-4" /> <span className="hidden sm:inline">{t('comm.add')}</span>
                  </Button>
                )}
                {meta?.type === 'group' && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setInfoOpen(true)}
                    aria-label={t('comm.groupInfo')}
                    title={t('comm.groupInfo')}
                    className="h-10 w-10 rounded-full text-muted-foreground hover:text-foreground sm:w-auto sm:px-3"
                  >
                    <Info className="h-4 w-4" />
                  </Button>
                )}
                {meta?.type === 'dm' && (
                  <>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={Boolean(actionBusy)}
                      onClick={() => void memberAction(meta.muted ? 'unmute' : 'mute')}
                      aria-label={meta.muted ? t('comm.unmute') : t('comm.mute')}
                      title={meta.muted ? t('comm.unmute') : t('comm.mute')}
                      className="h-10 w-10 rounded-full text-muted-foreground hover:text-foreground sm:w-auto sm:px-3"
                    >
                      {meta.muted ? <BellOff className="h-4 w-4" /> : <Bell className="h-4 w-4" />}
                    </Button>
                    {(() => {
                      const other = meta.members.find((m) => m.id !== meId)
                      if (!other) return null
                      const blocked = isBlocked(other.id)
                      return (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={Boolean(actionBusy)}
                          onClick={() =>
                            blocked ? void setBlocked(other, false) : setBlockTarget({ id: other.id, name: other.name })
                          }
                          aria-label={blocked ? t('comm.unblock') : t('comm.block')}
                          title={blocked ? t('comm.unblock') : t('comm.block')}
                          className={cn('h-10 rounded-full px-2.5 sm:px-3', blocked ? 'text-destructive hover:text-destructive' : 'text-muted-foreground hover:text-destructive')}
                        >
                          <Ban className="h-4 w-4" />
                          <span className="hidden sm:inline">{blocked ? t('comm.unblock') : t('comm.block')}</span>
                        </Button>
                      )
                    })()}
                  </>
                )}
                {meta && meta.type !== 'lobby' && (
                  <Button variant="ghost" size="sm" onClick={() => setConfirmLeave(true)} className="h-10 rounded-full px-2.5 text-muted-foreground hover:text-destructive sm:px-3">
                    {meta?.type === 'dm' ? <X className="h-4 w-4" /> : <ArrowLeft className="h-4 w-4" />}
                    <span className="hidden sm:inline">{meta?.type === 'dm' ? t('comm.delete') : t('comm.leave')}</span>
                  </Button>
                )}
              </header>

              {/* pinned banner: latest pin, tap for the full list */}
              {pinnedMessages.length > 0 && (
                <button
                  type="button"
                  onClick={() => setPinnedListOpen(true)}
                  className="flex w-full min-w-0 shrink-0 items-center gap-2.5 border-b border-border/60 bg-card/85 px-3 py-2 text-left backdrop-blur-xl transition-colors hover:bg-card sm:px-4"
                  aria-label={t('comm.pinnedMessages')}
                >
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/12"><Pin className="h-3.5 w-3.5 rotate-45 text-primary" /></span>
                  <span className="min-w-0 flex-1 truncate text-[13px]">
                    <span className="font-semibold text-primary">{t('comm.pinned')}</span>
                    <span className="text-muted-foreground">
                      {' · '}
                      {pinnedMessages[pinnedMessages.length - 1].senderName}:{' '}
                      {pinnedMessages[pinnedMessages.length - 1].body.replace(/\s+/g, ' ')}
                    </span>
                  </span>
                  {pinnedMessages.length > 1 && (
                    <span className="shrink-0 rounded-full bg-primary/15 px-1.5 py-px text-[10px] font-bold text-primary">
                      {pinnedMessages.length}
                    </span>
                  )}
                </button>
              )}

              {/* messages */}
              <div ref={listRef} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3 [scrollbar-width:thin] sm:px-6 sm:py-4">
                {messagesError ? (
                  <div className="flex h-full items-center justify-center text-sm text-muted-foreground">{messagesError}</div>
                ) : messagesLoading ? (
                  <div className="space-y-3">
                    {[0, 1, 2].map((i) => (
                      <div key={i} className={cn('flex', i % 2 === 0 ? 'justify-start' : 'justify-end')}>
                        <Skeleton className={cn('h-11 rounded-[18px]', i % 2 === 0 ? 'w-2/5 rounded-bl-md' : 'w-1/3 rounded-br-md')} />
                      </div>
                    ))}
                  </div>
                ) : (
                  <>
                    {hasMore && (
                      <div className="mb-3 flex justify-center">
                        <Button variant="outline" size="sm" onClick={() => void loadEarlier()} disabled={loadingEarlier} className="h-9 gap-1.5 rounded-full bg-card px-4 text-xs shadow-sm">
                          {loadingEarlier ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowDownToLine className="h-3.5 w-3.5 rotate-180" />}
                          {t('comm.loadEarlier')}
                        </Button>
                      </div>
                    )}
                    {messages.length === 0 && (
                      <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
                        <div className="flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br from-primary/20 to-primary/5 ring-1 ring-inset ring-primary/15">
                          <MessageSquare className="h-7 w-7 text-primary" />
                        </div>
                        <p className="text-[15px] font-semibold">{t('comm.noMessagesYet')}</p>
                        <p className="text-[13px] text-muted-foreground">{t('comm.beFirstHello')}</p>
                      </div>
                    )}
                    {messages.map((m, i) => {
                      const prev = messages[i - 1]
                      // guests "own" messages matching their ephemeral name;
                      // signed-in users own by account id
                      const own = loggedIn ? m.senderId === meId : Boolean(m.isGuest && m.senderName === guestName)
                      const deleted = Boolean(m.deleted)
                      const newDay = !prev || new Date(prev.createdAt).toDateString() !== new Date(m.createdAt).toDateString()
                      const senderChanged = !prev || prev.senderId !== m.senderId || prev.senderName !== m.senderName || newDay
                      const showName = !own && groupLike && senderChanged
                      const senderSeed = m.senderId ?? m.senderName // guests have no id
                      // "Seen" receipt: my last message in a DM, once the other
                      // member's lastReadAt reaches its createdAt
                      const dmOther = meta?.type === 'dm' ? meta.members.find((mem) => mem.id !== meId) : null
                      const isMyLast = own && i === messages.length - 1
                      const seen = Boolean(
                        isMyLast &&
                          !deleted &&
                          dmOther?.lastReadAt &&
                          new Date(dmOther.lastReadAt).getTime() >= new Date(m.createdAt).getTime()
                      )
                      // bubble grouping: tail + avatar only on the last
                      // message of a same-sender run (WhatsApp/Telegram style)
                      const next = messages[i + 1]
                      const groupEnd =
                        !next ||
                        next.senderId !== m.senderId ||
                        next.senderName !== m.senderName ||
                        new Date(next.createdAt).toDateString() !== new Date(m.createdAt).toDateString()
                      return (
                        <div key={m.id} data-mid={m.id} className={cn('rounded-xl transition-colors', highlightId === m.id && 'bg-primary/10 ring-1 ring-primary/40')}>
                          {newDay && (
                            <div className="mb-3 mt-4 flex justify-center first:mt-1">
                              <span className="rounded-full border border-border/60 bg-card px-3 py-1 text-[11px] font-semibold text-muted-foreground shadow-sm">
                                {dayLabel(m.createdAt, t)}
                              </span>
                            </div>
                          )}
                          <motion.div
                            initial={initialLoadDone.current ? { opacity: 0, y: 6 } : false}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: 0.15 }}
                            className={cn('group/msg flex items-end gap-1.5 sm:gap-2', own ? 'justify-end' : 'justify-start', newDay ? 'mt-0' : senderChanged ? 'mt-3' : 'mt-[3px]')}
                          >
                            {!own && (
                              <span
                                className={cn(
                                  'hidden h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[11px] font-bold text-white shadow-sm ring-1 ring-inset ring-white/20 sm:flex',
                                  gradientFor(senderSeed),
                                  groupEnd ? 'opacity-100' : 'opacity-0'
                                )}
                                aria-hidden={!groupEnd}
                              >
                                {initialsOf(m.senderName)}
                              </span>
                            )}
                            <div className={cn('relative max-w-[82%] sm:max-w-[68%]', own ? 'items-end' : 'items-start')}>
                              {deleted ? (
                                /* ---------- tombstone ---------- */
                                <div
                                  className={cn(
                                    'whitespace-pre-wrap break-words rounded-[18px] border border-dashed border-border bg-card/60 px-3 py-[7px] text-sm italic leading-relaxed text-muted-foreground',
                                    own ? (groupEnd ? 'rounded-br-[6px]' : 'rounded-br-[18px]') : groupEnd ? 'rounded-bl-[6px]' : 'rounded-bl-[18px]'
                                  )}
                                  title={new Date(m.createdAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })}
                                >
                                  {showName && (
                                    <span className="mb-0.5 block truncate text-xs font-bold not-italic" style={{ color: `var(--chart-${(senderSeed.charCodeAt(0) % 5) + 1})` }}>
                                      {m.senderName}
                                    </span>
                                  )}
                                  <span className="flex items-center gap-1.5">
                                    <Ban className="h-3.5 w-3.5 shrink-0" />
                                    {t('comm.messageDeletedThis')}
                                  </span>
                                </div>
                              ) : (
                                <div
                                  className={cn(
                                    'whitespace-pre-wrap break-words rounded-[18px] px-3 py-[7px] text-[14.5px] leading-[1.45] shadow-[0_1px_2px_rgb(0_0_0/0.10)] after:block after:clear-both after:content-[""]',
                                    own
                                      ? cn('bg-gradient-to-br from-primary to-primary/85 text-primary-foreground', groupEnd ? 'rounded-br-[6px]' : 'rounded-br-[18px]')
                                      : cn('border border-border/50 bg-card text-foreground', groupEnd ? 'rounded-bl-[6px]' : 'rounded-bl-[18px]')
                                  )}
                                  title={new Date(m.createdAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })}
                                >
                                  {showName && (
                                    <p className="mb-0.5 flex items-center gap-1.5">
                                      <span className="truncate text-xs font-bold" style={{ color: `var(--chart-${(senderSeed.charCodeAt(0) % 5) + 1})` }}>
                                        {m.senderName}
                                      </span>
                                      {m.isGuest && (
                                        <span
                                          className="shrink-0 rounded-full bg-muted-foreground/15 px-1.5 py-px text-[9px] font-bold uppercase tracking-wider text-muted-foreground"
                                          title={t('comm.guestBadgeTitle')}
                                        >
                                          {t('comm.guestBadge')}
                                        </span>
                                      )}
                                    </p>
                                  )}
                                  {m.replyTo && (
                                    <button
                                      type="button"
                                      onClick={() => scrollToMessage(m.replyTo!.id)}
                                      className={cn(
                                        'mb-1.5 flex w-full items-stretch gap-2 overflow-hidden rounded-[10px] text-left transition-opacity hover:opacity-90',
                                        own ? 'bg-primary-foreground/15' : 'bg-background/70'
                                      )}
                                      aria-label={t('comm.jumpToMessageFrom', { name: m.replyTo.senderName })}
                                    >
                                      <span className={cn('w-[3px] shrink-0 rounded-full', own ? 'bg-primary-foreground/70' : 'bg-primary')} />
                                      <span className="min-w-0 py-1.5 pr-2.5">
                                        <span className={cn('block truncate text-[11px] font-semibold', own ? 'text-primary-foreground/90' : 'text-primary')}>
                                          {m.replyTo.senderName}
                                        </span>
                                        <span className={cn('block truncate text-xs', own ? 'text-primary-foreground/70' : 'text-muted-foreground')}>
                                          {m.replyTo.deleted ? (
                                            t('comm.messageDeletedPreview')
                                          ) : (
                                            renderMentionText(m.replyTo.body || t('comm.noText'), own, true)
                                          )}
                                        </span>
                                      </span>
                                    </button>
                                  )}
                                  {renderMentionText(m.body, own, false)}
                                  {m.attachment && (
                                    <AttachmentCard
                                      att={m.attachment}
                                      own={own}
                                      pollVotes={m.pollVotes}
                                      canVote={loggedIn}
                                      voting={votingId === m.id}
                                      onVote={(i) => void votePoll(m, i)}
                                    />
                                  )}
                                  <span
                                    className={cn(
                                      'relative top-[5px] float-right ml-2.5 flex items-center gap-1 text-[10.5px] leading-none',
                                      own ? 'text-primary-foreground/75' : 'text-muted-foreground'
                                    )}
                                  >
                                    {m.pinnedAt && <Pin className="h-3 w-3 rotate-45" aria-label={t('comm.pinned')} />}
                                    {m.editedAt && <span>{t('comm.edited')}</span>}
                                    <span>{clockLabel(m.createdAt)}</span>
                                    {own &&
                                      (seen ? (
                                        <>
                                          <CheckCheck className="h-4 w-4 text-sky-300" aria-hidden />
                                          <span className="sr-only">{t('comm.seen')}</span>
                                        </>
                                      ) : meta?.type === 'dm' ? (
                                        <CheckCheck className="h-4 w-4 opacity-70" aria-hidden />
                                      ) : (
                                        <Check className="h-4 w-4 opacity-70" aria-hidden />
                                      ))}
                                  </span>
                                </div>
                              )}
                              {pickerFor === m.id && (
                                <div
                                  className={cn(
                                    'absolute z-20 flex max-w-[calc(100vw-2rem)] -translate-y-full items-center gap-0.5 overflow-x-auto rounded-full border border-border/60 bg-popover px-1.5 py-1 shadow-xl [scrollbar-width:none]',
                                    own ? 'right-0' : 'left-0 sm:left-8'
                                  )}
                                  style={{ top: '-0.4rem' }}
                                  role="menu"
                                  aria-label={t('comm.pickReaction')}
                                >
                                  {REACTION_EMOJIS.map((e) => (
                                    <button
                                      key={e}
                                      type="button"
                                      onClick={() => void toggleReaction(m.id, e)}
                                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xl leading-none transition-transform hover:scale-125 hover:bg-muted active:scale-110"
                                      aria-label={t('comm.reactEmoji', { emoji: e })}
                                    >
                                      {e}
                                    </button>
                                  ))}
                                </div>
                              )}
                              {!deleted && reactions[m.id]?.length > 0 && (
                                <div className={cn('relative z-10 -mt-2 flex flex-wrap gap-1 px-1.5', own ? 'justify-end' : 'justify-start')}>
                                  {reactions[m.id].map((chip) =>
                                    guestView ? (
                                      /* guests see reactions read-only — reacting needs an account */
                                      <span
                                        key={chip.emoji}
                                        className="flex items-center gap-1 rounded-full border border-border/70 bg-card px-2 py-[3px] text-[11px] leading-none text-muted-foreground shadow-sm"
                                        aria-label={t('comm.reactionsCount', { emoji: chip.emoji, count: chip.count })}
                                        title={t('comm.signInToReact')}
                                      >
                                        <span className="text-xs leading-none">{chip.emoji}</span>
                                        <span className="font-medium">{chip.count}</span>
                                      </span>
                                    ) : (
                                      <button
                                        key={chip.emoji}
                                        type="button"
                                        onClick={() => void toggleReaction(m.id, chip.emoji)}
                                        className={cn(
                                          'flex items-center gap-1 rounded-full border px-2 py-[3px] text-[11px] leading-none shadow-sm transition-all active:scale-95',
                                          chip.mine
                                            ? 'border-primary/60 bg-primary/10 text-foreground'
                                            : 'border-border/70 bg-card text-muted-foreground hover:border-primary/40'
                                        )}
                                        aria-label={chip.mine ? t('comm.removeReactionAria', { emoji: chip.emoji, count: chip.count }) : t('comm.reactTooAria', { emoji: chip.emoji, count: chip.count })}
                                      >
                                        <span className="text-xs leading-none">{chip.emoji}</span>
                                        <span className={cn('font-medium', chip.mine && 'text-primary')}>{chip.count}</span>
                                      </button>
                                    )
                                  )}
                                </div>
                              )}
                              {!deleted && (
                                <div className={cn('mt-px flex h-5 items-center gap-0.5 px-1', own ? 'justify-end' : 'justify-start')}>
                                  {!guestView && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setReplyTo(m)
                                        setEmojiOpen(false)
                                        composerRef.current?.focus()
                                      }}
                                      className="rounded-full p-[3px] text-muted-foreground opacity-60 transition hover:bg-card hover:text-foreground focus-visible:opacity-100 md:opacity-0 md:group-hover/msg:opacity-100"
                                      aria-label={t('comm.replyTo', { name: m.senderName })}
                                    >
                                      <CornerUpLeft className="h-3 w-3" />
                                    </button>
                                  )}
                                  {!guestView && (
                                    <button
                                      type="button"
                                      onClick={() => setPickerFor((p) => (p === m.id ? null : m.id))}
                                      className="rounded-full p-[3px] text-muted-foreground opacity-60 transition hover:bg-card hover:text-foreground focus-visible:opacity-100 md:opacity-0 md:group-hover/msg:opacity-100"
                                      aria-label={t('comm.addReaction')}
                                    >
                                      <Smile className="h-3 w-3" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      void navigator.clipboard.writeText(m.body)
                                      toast({ title: t('comm.messageCopied') })
                                    }}
                                    className="rounded-full p-[3px] text-muted-foreground opacity-60 transition hover:bg-card hover:text-foreground focus-visible:opacity-100 md:opacity-0 md:group-hover/msg:opacity-100"
                                    aria-label={t('comm.copyMessage')}
                                  >
                                    <Copy className="h-3 w-3" />
                                  </button>
                                  {own && loggedIn && m.body && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditTarget(m)
                                        setEditValue(m.body)
                                      }}
                                      className="rounded-full p-[3px] text-muted-foreground opacity-60 transition hover:bg-card hover:text-foreground focus-visible:opacity-100 md:opacity-0 md:group-hover/msg:opacity-100"
                                      aria-label={t('comm.edit')}
                                      title={t('comm.edit')}
                                    >
                                      <Pencil className="h-3 w-3" />
                                    </button>
                                  )}
                                  {!guestView && (
                                    <button
                                      type="button"
                                      onClick={() => void togglePin(m)}
                                      className={cn(
                                        'rounded-full p-[3px] transition hover:bg-card focus-visible:opacity-100 md:opacity-0 md:group-hover/msg:opacity-100',
                                        m.pinnedAt ? 'text-primary opacity-100 md:opacity-100' : 'text-muted-foreground opacity-50 hover:text-foreground'
                                      )}
                                      aria-label={m.pinnedAt ? t('comm.unpin') : t('comm.pin')}
                                      title={m.pinnedAt ? t('comm.unpin') : t('comm.pin')}
                                    >
                                      {m.pinnedAt ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
                                    </button>
                                  )}
                                  {!guestView && !own && m.senderId && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setReportTarget(m)
                                          setReportReason('')
                                        }}
                                        className="rounded-full p-[3px] text-muted-foreground opacity-60 transition hover:bg-card hover:text-destructive focus-visible:opacity-100 md:opacity-0 md:group-hover/msg:opacity-100"
                                        aria-label={t('comm.reportMessage')}
                                        title={t('comm.report')}
                                      >
                                        <Flag className="h-3 w-3" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          isBlocked(m.senderId!)
                                            ? void setBlocked({ id: m.senderId!, name: m.senderName }, false)
                                            : setBlockTarget({ id: m.senderId!, name: m.senderName })
                                        }
                                        className="rounded-full p-[3px] text-muted-foreground opacity-60 transition hover:bg-card hover:text-destructive focus-visible:opacity-100 md:opacity-0 md:group-hover/msg:opacity-100"
                                        aria-label={isBlocked(m.senderId) ? t('comm.unblock') : t('comm.block')}
                                        title={isBlocked(m.senderId) ? t('comm.unblock') : t('comm.block')}
                                      >
                                        <Ban className="h-3 w-3" />
                                      </button>
                                    </>
                                  )}
                                  {/* guest messages cannot be deleted after send
                                      (DELETE requires an account) — hide the affordance */}
                                  {own && loggedIn && (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDelete(m.id)}
                                      className="rounded-full p-[3px] text-muted-foreground opacity-60 transition hover:bg-card hover:text-destructive focus-visible:opacity-100 md:opacity-0 md:group-hover/msg:opacity-100"
                                      aria-label={t('comm.deleteMessage')}
                                    >
                                      <Trash2 className="h-3 w-3" />
                                    </button>
                                  )}
                                </div>
                              )}
                              {deleted && (
                                <p className={cn('mt-0.5 px-1.5 text-[10.5px] text-muted-foreground/70', own ? 'text-right' : 'text-left')}>
                                  {clockLabel(m.createdAt)}
                                </p>
                              )}
                            </div>
                          </motion.div>
                        </div>
                      )
                    })}
                    {typing.length > 0 && (
                      <motion.div
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="mt-3 flex items-end gap-1.5 sm:gap-2"
                      >
                        <span
                          className={cn(
                            'hidden h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[11px] font-bold text-white shadow-sm ring-1 ring-inset ring-white/20 sm:flex',
                            gradientFor(typing[0].userId)
                          )}
                        >
                          {initialsOf(typing[0].name)}
                        </span>
                        <div className="flex items-center gap-1 rounded-[18px] rounded-bl-[6px] border border-border/50 bg-card px-4 py-3.5 shadow-[0_1px_2px_rgb(0_0_0/0.10)]" aria-label={t('comm.isTyping', { name: typing[0].name })}>
                          {[0, 1, 2].map((i) => (
                            <span
                              key={i}
                              className="h-[7px] w-[7px] animate-bounce rounded-full bg-primary/60"
                              style={{ animationDelay: `${i * 150}ms`, animationDuration: '900ms' }}
                            />
                          ))}
                        </div>
                      </motion.div>
                    )}
                  </>
                )}
              </div>

              {/* jump to latest */}
              {showJump && (
                <button
                  type="button"
                  onClick={() => {
                    stickToBottom.current = true
                    setShowJump(false)
                    const el = listRef.current
                    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
                  }}
                  className="absolute bottom-28 right-4 z-10 flex h-10 w-10 items-center justify-center rounded-full border border-border/60 bg-card text-foreground shadow-xl transition-transform hover:scale-105 active:scale-95 sm:right-6"
                  aria-label={t('comm.jumpLatest')}
                >
                  <ArrowDown className="h-4 w-4" />
                </button>
              )}

              {/* composer */}
              <div className="shrink-0 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1.5 sm:px-3 sm:pb-3">
                {guestView && guestEditing && (
                  /* ---------------- guest name editor ---------------- */
                  <div className="mb-2 flex items-center gap-2">
                    <Input
                      value={guestDraft}
                      onChange={(e) => setGuestDraft(e.target.value)}
                      maxLength={24}
                      placeholder={t('comm.guestNamePh')}
                      aria-label={t('comm.guestNameAria')}
                      autoFocus
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          saveGuestName()
                        }
                        if (e.key === 'Escape') setGuestEditing(false)
                      }}
                      className="h-11 min-h-[44px] flex-1 rounded-full bg-card px-4 shadow-sm"
                    />
                    <span className="shrink-0 text-[10px] text-muted-foreground">{guestDraft.trim().length}/24</span>
                    <Button type="button" variant="outline" size="icon" onClick={() => setGuestEditing(false)} aria-label={t('comm.cancelNameEdit')} className="h-11 w-11 shrink-0 rounded-full shadow-sm">
                      <X className="h-4 w-4" />
                    </Button>
                    <Button
                      type="button"
                      size="icon"
                      onClick={saveGuestName}
                      disabled={guestDraft.trim().length < 2}
                      aria-label={t('comm.saveGuestName')}
                      className="h-11 w-11 shrink-0 rounded-full shadow-sm"
                    >
                      <Check className="h-4 w-4" />
                    </Button>
                  </div>
                )}
                {replyTo && (
                  <div className="mb-2 flex items-stretch gap-2 overflow-hidden rounded-2xl border border-border/60 bg-card py-2 pl-0 pr-2 shadow-sm">
                    <span className="w-1 shrink-0 rounded-r-full bg-primary" aria-hidden />
                    <CornerUpLeft className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                    <button
                      type="button"
                      onClick={() => scrollToMessage(replyTo.id)}
                      className="min-w-0 flex-1 text-left"
                      aria-label={t('comm.jumpReplying')}
                    >
                      <span className="block text-[11px] font-semibold text-primary">
                        {t('comm.replyingTo', { name: replyTo.senderId === meId ? t('comm.yourself') : replyTo.senderName })}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {replyTo.deleted ? t('comm.messageDeletedPreview') : replyTo.body}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setReplyTo(null)}
                      className="flex h-7 w-7 shrink-0 items-center justify-center self-center rounded-full bg-muted text-muted-foreground transition-colors hover:text-foreground"
                      aria-label={t('comm.cancelReply')}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
                {guestView ? (
                  /* --------- guest composer: name chip + textarea + send --------- */
                  <form
                    onSubmit={(e) => {
                      e.preventDefault()
                      void sendMessage()
                    }}
                    className="flex items-end gap-2"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setGuestDraft(guestName)
                        setGuestEditing(true)
                      }}
                      className="flex min-h-[48px] shrink-0 items-center gap-1.5 rounded-full border border-border/70 bg-card px-2.5 text-xs font-medium text-foreground shadow-sm transition-colors hover:border-primary/50"
                      title={t('comm.editGuestName')}
                      aria-label={t('comm.editGuestName')}
                    >
                      <span
                        className={cn(
                          'flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[9px] font-bold text-foreground',
                          gradientFor(guestName || t('comm.guestFallback'))
                        )}
                      >
                        {initialsOf(guestName || t('comm.guestFallback'))}
                      </span>
                      <span className="max-w-[88px] truncate sm:max-w-[140px]">{guestName || 'Guest'}</span>
                      <Pencil className="h-3 w-3 shrink-0 text-muted-foreground" />
                    </button>
                    <textarea
                      ref={composerRef}
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      onInput={(e) => {
                        const el = e.target as HTMLTextAreaElement
                        el.style.height = 'auto'
                        el.style.height = `${Math.min(el.scrollHeight, 132)}px`
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault()
                          void sendMessage()
                        }
                      }}
                      rows={1}
                      maxLength={2000}
                      placeholder={t('comm.sayHiAs', { name: guestName || t('comm.guestFallback') })}
                      aria-label={t('comm.messageLobbyGuest')}
                      className="max-h-[132px] min-h-[48px] w-full resize-none rounded-[26px] border border-border/70 bg-card px-4 py-[13px] text-[15px] leading-snug shadow-[0_2px_10px_rgb(0_0_0/0.06)] outline-none transition-colors placeholder:text-muted-foreground/80 focus:border-primary/40 disabled:opacity-50"
                    />
                    <Button
                      type="submit"
                      disabled={!draft.trim() || sending}
                      className={cn(
                        'h-12 min-h-[48px] w-12 shrink-0 rounded-full transition-all',
                        !draft.trim() || sending ? 'scale-95 bg-muted text-muted-foreground shadow-none' : 'glow-primary hover:scale-105 active:scale-95'
                      )}
                      aria-label={t('comm.sendMessage')}
                    >
                      {sending ? <Loader2 className="h-5 w-5 animate-spin" /> : <Send className="h-5 w-5 translate-x-px" />}
                    </Button>
                  </form>
                ) : (
                <>
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  aria-hidden
                  tabIndex={-1}
                  onChange={(e) => {
                    void onPickImage(e.target.files?.[0])
                    e.target.value = ''
                  }}
                />
                {pendingImage && (
                  <div className="mb-2 flex items-center gap-2.5 rounded-2xl border border-border/60 bg-card px-2.5 py-2 shadow-sm">
                    <img src={pendingImage} alt={t('comm.sharedImage')} className="h-12 w-12 shrink-0 rounded-xl object-cover ring-1 ring-foreground/10" />
                    <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{t('comm.attachImage')}</span>
                    <button
                      type="button"
                      onClick={() => setPendingImage(null)}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground transition-colors hover:text-foreground"
                      aria-label={t('comm.removeImage')}
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                )}
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    void sendMessage()
                  }}
                  className="flex items-end gap-2"
                >
                  <div className="flex min-w-0 flex-1 items-end rounded-[26px] border border-border/70 bg-card px-1 shadow-[0_2px_10px_rgb(0_0_0/0.06)] transition-colors focus-within:border-primary/40">
                  <div className="relative flex items-end">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => {
                        setEmojiOpen((v) => !v)
                        setAttachOpen(false)
                      }}
                      aria-label={t('comm.insertEmoji')}
                      aria-expanded={emojiOpen}
                      className="h-11 w-10 shrink-0 rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <Smile className="h-6 w-6" />
                    </Button>
                    {emojiOpen && (
                      <div
                        className="absolute bottom-14 left-0 z-30 w-[19rem] max-w-[calc(100vw-2rem)] rounded-3xl border border-border/60 bg-popover p-2.5 shadow-xl"
                        role="menu"
                        aria-label={t('comm.pickEmoji')}
                      >
                        <div className="grid grid-cols-8 gap-0.5">
                          {COMPOSER_EMOJIS.map((e) => (
                            <button
                              key={e}
                              type="button"
                              onClick={() => {
                                setDraft((d) => (d.length + e.length > 2000 ? d : d + e))
                                composerRef.current?.focus()
                              }}
                              className="flex h-9 items-center justify-center rounded-full text-xl leading-none transition-transform hover:scale-125 hover:bg-muted active:scale-110"
                              aria-label={t('comm.insertEmojiAria', { emoji: e })}
                            >
                              {e}
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => setEmojiOpen(false)}
                          className="mt-1.5 w-full rounded-full py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                        >
                          {t('comm.close')}
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="relative flex items-end">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => {
                        setAttachOpen((v) => !v)
                        setEmojiOpen(false)
                      }}
                      aria-label={t('comm.attach')}
                      aria-expanded={attachOpen}
                      title={t('comm.attach')}
                      className="h-11 w-10 shrink-0 rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      {imageBusy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Plus className={cn('h-6 w-6 transition-transform duration-200', attachOpen && 'rotate-45')} />}
                    </Button>
                    {attachOpen && (
                      <div
                        className="absolute bottom-14 left-0 z-30 w-60 max-w-[calc(100vw-2rem)] rounded-3xl border border-border/60 bg-popover p-1.5 shadow-xl"
                        role="menu"
                        aria-label={t('comm.attach')}
                      >
                        {(
                          [
                            { icon: ImagePlus, label: t('comm.attachImage'), run: () => imageInputRef.current?.click() },
                            { icon: ListChecks, label: t('comm.poll'), run: () => setPollOpen(true) },
                            { icon: Swords, label: t('comm.mockInvite'), run: () => setInviteOpen(true) },
                            { icon: Target, label: t('comm.challenge'), run: () => setChallengeOpen(true) },
                            ...(canShare
                              ? [{ icon: Share2, label: t('comm.shareResult'), run: () => setShareOpen(true) }]
                              : []),
                          ] as { icon: LucideIcon; label: string; run: () => void }[]
                        ).map((item) => (
                          <button
                            key={item.label}
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setAttachOpen(false)
                              item.run()
                            }}
                            className="flex w-full items-center gap-3 rounded-2xl px-2.5 py-2 text-left text-sm font-medium transition-colors hover:bg-muted active:bg-muted"
                          >
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/12"><item.icon className="h-[18px] w-[18px] text-primary" /></span>
                            <span className="min-w-0 truncate">{item.label}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="relative min-w-0 flex-1">
                    {mention && mentionCandidates.length > 0 && (
                      <div
                        className="absolute bottom-full left-0 z-30 mb-2 w-64 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-border/60 bg-popover p-1 shadow-xl"
                        role="listbox"
                        aria-label={t('comm.mentionMember')}
                      >
                        {mentionCandidates.map((m, i) => (
                          <button
                            key={m.id}
                            type="button"
                            role="option"
                            aria-selected={i === mentionIdx}
                            onMouseDown={(e) => {
                              e.preventDefault() // keep textarea focus
                              acceptMention(m.name)
                            }}
                            onMouseEnter={() => setMentionIdx(i)}
                            className={cn(
                              'flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm transition-colors',
                              i === mentionIdx ? 'bg-primary/10 text-primary' : 'hover:bg-muted'
                            )}
                          >
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-bold uppercase text-primary">
                              {m.name.slice(0, 1)}
                            </span>
                            <span className="truncate">{m.name}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    <textarea
                      ref={composerRef}
                      value={draft}
                      onChange={(e) => onDraftChange(e.target.value)}
                      onInput={(e) => {
                        const el = e.target as HTMLTextAreaElement
                        el.style.height = 'auto'
                        el.style.height = `${Math.min(el.scrollHeight, 132)}px`
                      }}
                      onKeyDown={(e) => {
                        if (mention && mentionCandidates.length > 0) {
                          if (e.key === 'ArrowDown') {
                            e.preventDefault()
                            setMentionIdx((i) => (i + 1) % mentionCandidates.length)
                            return
                          }
                          if (e.key === 'ArrowUp') {
                            e.preventDefault()
                            setMentionIdx((i) => (i - 1 + mentionCandidates.length) % mentionCandidates.length)
                            return
                          }
                          if (e.key === 'Escape') {
                            e.preventDefault()
                            setMention(null)
                            return
                          }
                          if (e.key === 'Enter' || e.key === 'Tab') {
                            e.preventDefault()
                            acceptMention(mentionCandidates[Math.min(mentionIdx, mentionCandidates.length - 1)].name)
                            return
                          }
                        }
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault()
                          void sendMessage()
                        }
                      }}
                      rows={1}
                      maxLength={2000}
                      placeholder={canMention ? t('comm.messageTitlePh', { title: activeTitle }) : t('comm.typeMessagePh')}
                      className="max-h-[132px] min-h-[44px] w-full resize-none bg-transparent px-1.5 py-[11px] text-[15px] leading-snug outline-none placeholder:text-muted-foreground/80 disabled:opacity-50"
                    />
                  </div>
                  </div>
                  <Button
                    type="submit"
                    size="icon"
                    disabled={(!draft.trim() && !pendingImage) || sending}
                    className={cn(
                      'h-12 w-12 shrink-0 rounded-full transition-all',
                      (!draft.trim() && !pendingImage) || sending
                        ? 'scale-95 bg-muted text-muted-foreground shadow-none'
                        : 'glow-primary hover:scale-105 active:scale-95'
                    )}
                    aria-label={t('comm.sendMessage')}
                  >
                    {sending ? <Loader2 className="h-5 w-5 animate-spin" /> : <Send className="h-5 w-5 translate-x-px" />}
                  </Button>
                </form>
                </>
                )}
                {draft.length > 1800 && (
                  <p className="mt-1 pr-16 text-right text-[10px] text-muted-foreground">{draft.length}/2000</p>
                )}
              </div>
            </>
          )}
        </section>
      </div>

      {/* ------------------------------------------------ modals */}
      <NewChatDialog
        open={newChatOpen}
        onOpenChange={setNewChatOpen}
        onOpened={(id) => {
          setNewChatOpen(false)
          void refreshConversations()
          void openConversation(id)
        }}
      />

      {meta && meta.type === 'group' && (
        <AddMembersDialog
          open={addMembersOpen}
          onOpenChange={setAddMembersOpen}
          conversation={meta}
          onAdded={(n) => {
            setAddMembersOpen(false)
            toast({ title: n === 1 ? t('comm.membersAddedOne', { n }) : t('comm.membersAdded', { n }) })
            void refreshConversations()
            void openConversation(meta.id)
          }}
        />
      )}

      <Dialog open={confirmLeave} onOpenChange={setConfirmLeave}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{meta?.type === 'dm' ? t('comm.deleteChatQ') : t('comm.leaveGroupQ')}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {meta?.type === 'dm' ? t('comm.deleteChatSub') : t('comm.leaveGroupSub')}
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setConfirmLeave(false)}>{t('comm.cancel')}</Button>
            <Button variant="destructive" size="sm" onClick={() => void leaveConversation()} disabled={leaving}>
              {leaving && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
              {meta?.type === 'dm' ? t('comm.deleteChat') : t('comm.leaveGroup')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmDelete !== null} onOpenChange={(v) => !v && setConfirmDelete(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('comm.deleteMessageQ')}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {t('comm.deleteMessageSub')}
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setConfirmDelete(null)}>{t('comm.cancel')}</Button>
            <Button variant="destructive" size="sm" onClick={() => void deleteMessage()} disabled={deleting}>
              {deleting && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
              {t('comm.deleteForEveryone')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* edit own message */}
      <Dialog open={editTarget !== null} onOpenChange={(v) => !v && setEditTarget(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('comm.edit')}</DialogTitle>
          </DialogHeader>
          <textarea
            value={editValue}
            onChange={(e) => setEditValue(e.target.value)}
            maxLength={2000}
            rows={4}
            autoFocus
            aria-label={t('comm.edit')}
            className="w-full resize-none rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm outline-none ring-ring placeholder:text-muted-foreground focus-visible:ring-2"
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setEditTarget(null)}>{t('comm.cancel')}</Button>
            <Button size="sm" onClick={() => void saveEdit()} disabled={editSaving || !editValue.trim() || editValue.trim() === editTarget?.body}>
              {editSaving && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
              {t('comm.save')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* report a message */}
      <Dialog open={reportTarget !== null} onOpenChange={(v) => !v && setReportTarget(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('comm.reportMessage')}</DialogTitle>
          </DialogHeader>
          {reportTarget && (
            <p className="line-clamp-3 rounded-2xl bg-muted px-3.5 py-2.5 text-[13px] leading-relaxed text-muted-foreground">
              <span className="font-semibold text-foreground">{reportTarget.senderName}: </span>
              {reportTarget.body}
            </p>
          )}
          <Input
            value={reportReason}
            onChange={(e) => setReportReason(e.target.value)}
            maxLength={280}
            placeholder={t('comm.reportReasonPh')}
            aria-label={t('comm.reportMessage')}
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setReportTarget(null)}>{t('comm.cancel')}</Button>
            <Button variant="destructive" size="sm" onClick={() => void sendReport()} disabled={actionBusy === 'report'}>
              {actionBusy === 'report' && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
              {t('comm.sendReport')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* block a user */}
      <Dialog open={blockTarget !== null} onOpenChange={(v) => !v && setBlockTarget(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{blockTarget ? t('comm.blockUser', { name: blockTarget.name }) : ''}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">{t('comm.blockHint')}</p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setBlockTarget(null)}>{t('comm.cancel')}</Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={actionBusy === 'block'}
              onClick={() => blockTarget && void setBlocked(blockTarget, true)}
            >
              {actionBusy === 'block' && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
              {t('comm.block')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* pinned messages list */}
      <Dialog open={pinnedListOpen} onOpenChange={setPinnedListOpen}>
        <DialogContent className="max-h-[85dvh] max-w-md overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Pin className="h-4 w-4 text-primary" /> {t('comm.pinnedMessages')}
            </DialogTitle>
          </DialogHeader>
          {pinnedMessages.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('comm.noPinned')}</p>
          ) : (
            <ul className="space-y-1">
              {pinnedMessages.map((m) => (
                <li key={m.id} className="flex items-start gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setPinnedListOpen(false)
                      scrollToMessage(m.id)
                    }}
                    className="min-w-0 flex-1 rounded-2xl px-3 py-2.5 text-left transition-colors hover:bg-muted"
                  >
                    <span className="block truncate text-xs font-semibold">{m.senderName}</span>
                    <span className="mt-0.5 line-clamp-2 block break-words text-xs text-muted-foreground">{m.body}</span>
                  </button>
                  {loggedIn && (
                    <button
                      type="button"
                      onClick={() => void togglePin(m)}
                      className="mt-1.5 shrink-0 rounded p-1 text-muted-foreground hover:text-destructive"
                      aria-label={t('comm.unpin')}
                      title={t('comm.unpin')}
                    >
                      <PinOff className="h-3.5 w-3.5" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>

      {/* group info panel */}
      {meta?.type === 'group' && (
        <GroupInfoDialog
          key={infoOpen ? `open-${meta.id}` : 'closed'}
          open={infoOpen}
          onOpenChange={setInfoOpen}
          meta={meta}
          meId={meId}
          pinned={pinnedMessages}
          busy={actionBusy}
          onSaveSettings={saveGroupSettings}
          onMemberAction={memberAction}
          onAddMembers={() => {
            setInfoOpen(false)
            setAddMembersOpen(true)
          }}
          onLeave={() => {
            setInfoOpen(false)
            setConfirmLeave(true)
          }}
          onJumpTo={(id) => {
            setInfoOpen(false)
            scrollToMessage(id)
          }}
          onUnpin={(m) => void togglePin(m)}
        />
      )}

      {/* composer creation shortcuts */}
      <PollDialog
        open={pollOpen}
        onOpenChange={setPollOpen}
        busy={sending}
        onCreate={async (question, options) => {
          const ok = await shareMessage(`📊 ${question}`, { type: 'poll', question, options })
          if (ok) setPollOpen(false)
          return ok
        }}
      />
      <MockInviteDialog
        open={inviteOpen}
        onOpenChange={setInviteOpen}
        busy={sending}
        onCreate={async (title, roomCode) => {
          const ok = await shareMessage(t('comm.shareInviteBody', { title, code: roomCode }), {
            type: 'mock_invite',
            roomCode,
            title,
          })
          if (ok) setInviteOpen(false)
          return ok
        }}
      />
      <ChallengeDialog
        open={challengeOpen}
        onOpenChange={setChallengeOpen}
        busy={sending}
        onCreate={async (title, metric, target) => {
          const ok = await shareMessage(`🎯 ${title}`, { type: 'challenge', title, metric, target })
          if (ok) setChallengeOpen(false)
          return ok
        }}
      />

      {/* share menu: mock results + revision queue (DMs and groups only) */}
      {canShare && <ShareToChatDialog open={shareOpen} onOpenChange={setShareOpen} busy={sending} onShare={shareToChat} />}
    </div>
  )
}

// ---------------------------------------------------------------- new chat dialog

function UserResultRow({
  user,
  selected,
  onClick,
  right,
}: {
  user: { id: string; name: string; email: string }
  selected?: boolean
  onClick: () => void
  right?: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors',
        selected ? 'bg-primary/12' : 'hover:bg-muted'
      )}
    >
      <span className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[13px] font-bold text-white shadow-sm ring-1 ring-inset ring-white/20', gradientFor(user.id))}>
        {initialsOf(user.name)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{user.name}</span>
        <span className="block truncate text-xs text-muted-foreground">{user.email}</span>
      </span>
      {right ?? (selected ? <Check className="h-4 w-4 text-primary" /> : null)}
    </button>
  )
}

function useUserSearch(query: string) {
  const [results, setResults] = useState<{ id: string; name: string; email: string }[]>([])
  const [searching, setSearching] = useState(false)
  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) {
      setResults([])
      setSearching(false)
      return
    }
    setSearching(true)
    const t = setTimeout(async () => {
      try {
        const r = await api<{ users: { id: string; name: string; email: string }[] }>(
          `/api/chat/users?q=${encodeURIComponent(q)}`
        )
        setResults(r.users)
      } catch {
        setResults([])
      } finally {
        setSearching(false)
      }
    }, 300)
    return () => clearTimeout(t)
  }, [query])
  return { results, searching }
}

function NewChatDialog({
  open,
  onOpenChange,
  onOpened,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  onOpened: (conversationId: string) => void
}) {
  const { toast } = useToast()
  const { t } = useLanguage()
  const [mode, setMode] = useState<'dm' | 'group'>('dm')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<{ id: string; name: string; email: string }[]>([])
  const [groupName, setGroupName] = useState('')
  const [groupDesc, setGroupDesc] = useState('')
  const [groupEmoji, setGroupEmoji] = useState(GROUP_EMOJIS[0])
  const [busy, setBusy] = useState(false)
  const { results, searching } = useUserSearch(query)

  useEffect(() => {
    if (!open) {
      setQuery('')
      setSelected([])
      setGroupName('')
      setGroupDesc('')
      setGroupEmoji(GROUP_EMOJIS[0])
      setMode('dm')
    }
  }, [open])

  const startDm = async (userId: string) => {
    setBusy(true)
    try {
      const r = await api<{ conversationId: string }>('/api/chat/conversations', { type: 'dm', userId })
      onOpened(r.conversationId)
    } catch (e) {
      toast({ title: t('comm.couldNotStartChat'), description: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }

  const createGroup = async () => {
    setBusy(true)
    try {
      const r = await api<{ conversationId: string }>('/api/chat/conversations', {
        type: 'group',
        name: groupName.trim(),
        description: groupDesc.trim() || undefined,
        emoji: groupEmoji || undefined,
        memberIds: selected.map((u) => u.id),
      })
      onOpened(r.conversationId)
    } catch (e) {
      toast({ title: t('comm.couldNotCreateGroup'), description: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t('comm.newChat')}</DialogTitle>
        </DialogHeader>

        <div className="flex gap-1 rounded-full bg-muted p-1">
          {(['dm', 'group'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={cn(
                'flex-1 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors',
                mode === m ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {m === 'dm' ? t('comm.directMessage') : t('comm.studyGroup')}
            </button>
          ))}
        </div>

        {mode === 'group' && (
          <div className="space-y-2.5">
            <Input
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              maxLength={60}
              placeholder={t('comm.groupNamePh')}
            />
            <Input
              value={groupDesc}
              onChange={(e) => setGroupDesc(e.target.value)}
              maxLength={200}
              placeholder={t('comm.groupDescPh')}
              aria-label={t('comm.description')}
            />
            <div>
              <p className="mb-1.5 text-xs font-medium text-muted-foreground">{t('comm.groupEmoji')}</p>
              <div className="flex flex-wrap gap-1" role="radiogroup" aria-label={t('comm.groupEmoji')}>
                {GROUP_EMOJIS.map((e) => (
                  <button
                    key={e}
                    type="button"
                    role="radio"
                    aria-checked={groupEmoji === e}
                    onClick={() => setGroupEmoji(e)}
                    className={cn(
                      'flex h-9 w-9 items-center justify-center rounded-lg border text-lg leading-none transition-colors',
                      groupEmoji === e ? 'border-primary/60 bg-primary/10' : 'border-border hover:bg-muted'
                    )}
                  >
                    {e}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('comm.searchStudentsEmailPh')}
            className="pl-9"
            autoFocus
          />
        </div>

        {mode === 'group' && selected.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {selected.map((u) => (
              <span key={u.id} className="flex items-center gap-1.5 rounded-full bg-primary/12 py-1 pl-1.5 pr-2.5 text-xs font-medium text-primary">
                <span className={cn('flex h-5 w-5 items-center justify-center rounded-full bg-gradient-to-br text-[9px] font-bold text-foreground', gradientFor(u.id))}>
                  {initialsOf(u.name)}
                </span>
                {u.name.split(' ')[0]}
                <button type="button" onClick={() => setSelected((s) => s.filter((x) => x.id !== u.id))} aria-label={t('comm.removeUser', { name: u.name })}>
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="max-h-64 space-y-0.5 overflow-y-auto">
          {query.trim().length < 2 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t('comm.type2Chars')}</p>
          ) : searching ? (
            <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
          ) : results.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t('comm.noStudentsFound')}</p>
          ) : (
            results.map((u) => (
              <UserResultRow
                key={u.id}
                user={u}
                selected={mode === 'group' ? selected.some((s) => s.id === u.id) : undefined}
                onClick={() => {
                  if (mode === 'dm') {
                    void startDm(u.id)
                  } else {
                    setSelected((s) => (s.some((x) => x.id === u.id) ? s : [...s, u]))
                  }
                }}
              />
            ))
          )}
        </div>

        {mode === 'group' && (
          <Button onClick={() => void createGroup()} disabled={busy || !groupName.trim() || selected.length === 0} className="gap-1.5">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Users className="h-4 w-4" />}
            {selected.length > 0 ? t('comm.createGroupCount', { n: selected.length + 1 }) : t('comm.createGroup')}
          </Button>
        )}
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------- add members dialog

function AddMembersDialog({
  open,
  onOpenChange,
  conversation,
  onAdded,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  conversation: ConvMeta
  onAdded: (count: number) => void
}) {
  const { toast } = useToast()
  const { t } = useLanguage()
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<{ id: string; name: string; email: string }[]>([])
  const [busy, setBusy] = useState(false)
  const { results, searching } = useUserSearch(query)

  useEffect(() => {
    if (!open) {
      setQuery('')
      setSelected([])
    }
  }, [open])

  const memberIds = new Set(conversation.members.map((m) => m.id))
  const candidates = results.filter((u) => !memberIds.has(u.id))

  const add = async () => {
    setBusy(true)
    try {
      const r = await api<{ added: number }>('/api/chat/members', {
        conversationId: conversation.id,
        userIds: selected.map((u) => u.id),
      })
      onAdded(r.added)
    } catch (e) {
      toast({ title: t('comm.couldNotAddMembers'), description: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t('comm.addMembers')}</DialogTitle>
        </DialogHeader>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('comm.searchStudentsPh')} className="pl-9" autoFocus />
        </div>
        {selected.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {selected.map((u) => (
              <span key={u.id} className="flex items-center gap-1.5 rounded-full bg-primary/12 py-1 pl-1.5 pr-2.5 text-xs font-medium text-primary">
                {u.name.split(' ')[0]}
                <button type="button" onClick={() => setSelected((s) => s.filter((x) => x.id !== u.id))} aria-label={t('comm.removeUser', { name: u.name })}>
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="max-h-64 space-y-0.5 overflow-y-auto">
          {query.trim().length < 2 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t('comm.type2Chars')}</p>
          ) : searching ? (
            <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
          ) : candidates.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {results.length === 0 ? t('comm.noStudentsFound') : t('comm.everyoneInGroup')}
            </p>
          ) : (
            candidates.map((u) => (
              <UserResultRow
                key={u.id}
                user={u}
                selected={selected.some((s) => s.id === u.id)}
                onClick={() => setSelected((s) => (s.some((x) => x.id === u.id) ? s : [...s, u]))}
              />
            ))
          )}
        </div>
        <Button onClick={() => void add()} disabled={busy || selected.length === 0} className="gap-1.5">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
          {selected.length === 1 ? t('comm.addMemberBtn') : selected.length > 1 ? t('comm.addMembersBtn', { n: selected.length }) : t('comm.addMembersBtnEmpty')}
        </Button>
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------- share to chat dialog

/** finished mock attempt as listed by GET /api/exam/result */
interface FinishedAttempt {
  id: string
  examTitle: string
  kind: string
  status: string
  totalMarks: number | null
  maxMarks: number | null
  timeSpentSeconds: number | null
  startedAt: string
  submittedAt: string | null
}

/**
 * Share menu for DMs and groups: pick one of the newest finished mock
 * attempts, or share a revision-queue summary. Both send through the normal
 * chat POST — the chosen attachment just rides along on the message body.
 */
function ShareToChatDialog({
  open,
  onOpenChange,
  onShare,
  busy,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  onShare: (body: string, attachment: Record<string, unknown>) => Promise<boolean>
  busy: boolean
}) {
  const { t } = useLanguage()
  const [attempts, setAttempts] = useState<FinishedAttempt[] | null>(null)
  const [attemptsFailed, setAttemptsFailed] = useState(false)
  const [revision, setRevision] = useState<{ scheduled: number; due: number } | null>(null)
  const [revisionFailed, setRevisionFailed] = useState(false)

  // fetch both sources each time the menu opens (the newest attempts and
  // current revision counts can change between opens). The previous open's
  // data stays visible while a fresh fetch is in flight.
  useEffect(() => {
    if (!open) return
    let alive = true
    void api<{ attempts: FinishedAttempt[] }>('/api/exam/result')
      .then((r) => {
        if (alive) setAttempts(r.attempts.filter((a) => a.status !== 'in_progress').slice(0, 8))
      })
      .catch(() => {
        if (alive) {
          setAttempts([])
          setAttemptsFailed(true)
        }
      })
    void api<{ dueToday: number; overdue: number; scheduled: number }>('/api/revision')
      .then((r) => {
        if (alive) setRevision({ scheduled: r.scheduled ?? 0, due: (r.dueToday ?? 0) + (r.overdue ?? 0) })
      })
      .catch(() => {
        if (alive) setRevisionFailed(true)
      })
    return () => {
      alive = false
    }
  }, [open])

  const revisionDisabled = busy || revisionFailed || !revision || revision.scheduled === 0
  const revisionHint = revisionFailed
    ? t('comm.revisionLoadFailed')
    : revision
      ? revision.scheduled > 0
        ? revision.scheduled === 1
          ? t('comm.revisionScheduledOne', { n: revision.scheduled, due: revision.due })
          : t('comm.revisionScheduled', { n: revision.scheduled, due: revision.due })
        : t('comm.revisionNothing')
      : t('revision.loading')

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{t('comm.shareToChat')}</DialogTitle>
        </DialogHeader>

        {/* quick action: revision queue summary */}
        <button
          type="button"
          disabled={revisionDisabled}
          onClick={() => {
            if (!revision) return
            void onShare(
              t('comm.shareRevisionBody', { n: revision.scheduled, due: revision.due }),
              { type: 'revision', count: revision.scheduled, due: revision.due }
            )
          }}
          className={cn(
            'flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors',
            revisionDisabled
              ? 'cursor-not-allowed border-border opacity-60'
              : 'border-primary/25 bg-primary/[0.06] hover:border-primary/50'
          )}
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
            <RefreshCw className="h-4 w-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">{t('comm.shareRevisionQueue')}</span>
            <span className="block text-xs text-muted-foreground">{revisionHint}</span>
          </span>
        </button>

        <div className="flex items-center gap-2.5" aria-hidden>
          <span className="h-px flex-1 bg-border" />
          <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">{t('comm.mockResults')}</span>
          <span className="h-px flex-1 bg-border" />
        </div>

        <div className="max-h-64 space-y-0.5 overflow-y-auto">
          {attempts === null && !attemptsFailed ? (
            <div className="space-y-2 p-1">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-12 w-full rounded-xl" />
              ))}
            </div>
          ) : attemptsFailed ? (
            <p className="py-5 text-center text-xs text-muted-foreground">{t('comm.couldNotLoadMocks')}</p>
          ) : (attempts?.length ?? 0) === 0 ? (
            <div className="flex flex-col items-center gap-1.5 py-5 text-center">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-muted">
                <Trophy className="h-4 w-4 text-muted-foreground" />
              </span>
              <p className="text-sm font-medium">{t('comm.noFinishedAttempts')}</p>
              <p className="text-xs text-muted-foreground">{t('comm.finishMockShare')}</p>
            </div>
          ) : (
            (attempts ?? []).map((a) => (
              <button
                key={a.id}
                type="button"
                disabled={busy}
                onClick={() => {
                  void onShare(
                    t('comm.shareMockBody', { title: a.examTitle, score: a.totalMarks ?? 0, max: a.maxMarks ?? 0 }),
                    { type: 'result', attemptId: a.id }
                  )
                }}
                className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300">
                  <Trophy className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{a.examTitle}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {t('comm.marksLine', { score: a.totalMarks ?? 0, max: a.maxMarks ?? 0 })}{a.submittedAt ? ` · ${timeLabel(a.submittedAt, t)}` : ''}
                  </span>
                </span>
                <Send className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              </button>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------- group info

type MemberActionKind = 'promote' | 'demote' | 'remove' | 'mute' | 'unmute' | 'archive' | 'unarchive'

/**
 * Group info panel: identity (emoji/name/description — editable by admins),
 * member list with roles + promote/demote/remove, pinned messages, and
 * self actions (mute/archive/add/leave).
 */
function GroupInfoDialog({
  open,
  onOpenChange,
  meta,
  meId,
  pinned,
  busy,
  onSaveSettings,
  onMemberAction,
  onAddMembers,
  onLeave,
  onJumpTo,
  onUnpin,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  meta: ConvMeta
  meId: string
  pinned: ChatMessage[]
  busy: string | null
  onSaveSettings: (values: { name: string; description: string; emoji: string }) => Promise<boolean>
  onMemberAction: (action: MemberActionKind, target?: ChatUser) => Promise<void>
  onAddMembers: () => void
  onLeave: () => void
  onJumpTo: (messageId: string) => void
  onUnpin: (m: ChatMessage) => void
}) {
  const { t } = useLanguage()
  const isAdmin = meta.myRole === 'admin'
  // seeded from meta on mount; the parent remounts (key) on each open
  const [name, setName] = useState(meta.name ?? '')
  const [description, setDescription] = useState(meta.description ?? '')
  const [emoji, setEmoji] = useState(meta.emoji ?? '')
  const [removeTarget, setRemoveTarget] = useState<ChatUser | null>(null)

  const dirty =
    name.trim() !== (meta.name ?? '') ||
    description.trim() !== (meta.description ?? '') ||
    emoji !== (meta.emoji ?? '')

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88dvh] w-[calc(100vw-2rem)] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/12 text-lg leading-none">
              {meta.emoji || <Users className="h-4 w-4 text-primary" />}
            </span>
            <span className="min-w-0 truncate">{meta.name ?? t('comm.studyGroup')}</span>
          </DialogTitle>
        </DialogHeader>

        {isAdmin ? (
          <div className="space-y-2.5">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground" htmlFor="group-info-name">
                {t('comm.groupName')}
              </label>
              <Input id="group-info-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground" htmlFor="group-info-desc">
                {t('comm.description')}
              </label>
              <textarea
                id="group-info-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={200}
                rows={2}
                placeholder={t('comm.groupDescPh')}
                className="w-full resize-none rounded-xl border border-input bg-background px-3 py-2 text-sm outline-none ring-ring placeholder:text-muted-foreground focus-visible:ring-2"
              />
            </div>
            <div>
              <p className="mb-1.5 text-xs font-medium text-muted-foreground">{t('comm.groupEmoji')}</p>
              <div className="flex flex-wrap gap-1" role="radiogroup" aria-label={t('comm.groupEmoji')}>
                {GROUP_EMOJIS.map((e) => (
                  <button
                    key={e}
                    type="button"
                    role="radio"
                    aria-checked={emoji === e}
                    onClick={() => setEmoji(e)}
                    className={cn(
                      'flex h-9 w-9 items-center justify-center rounded-lg border text-lg leading-none transition-colors',
                      emoji === e ? 'border-primary/60 bg-primary/10' : 'border-border hover:bg-muted'
                    )}
                  >
                    {e}
                  </button>
                ))}
              </div>
            </div>
            <Button
              size="sm"
              className="w-full"
              disabled={!dirty || !name.trim() || busy === 'group-settings'}
              onClick={() =>
                void onSaveSettings({ name: name.trim(), description: description.trim(), emoji })
              }
            >
              {busy === 'group-settings' && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
              {t('comm.saveGroup')}
            </Button>
          </div>
        ) : (
          meta.description && <p className="break-words text-sm text-muted-foreground">{meta.description}</p>
        )}

        {/* members + roles */}
        <div>
          <p className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {t('comm.members')} · {meta.memberCount ?? meta.members.length}
          </p>
          <ul className="max-h-56 space-y-0.5 overflow-y-auto">
            {meta.members.map((m) => {
              const memberIsAdmin = m.role === 'admin'
              const isMe = m.id === meId
              return (
                <li key={m.id} className="flex min-w-0 items-center gap-3 rounded-2xl px-2.5 py-2 hover:bg-muted/60">
                  <span
                    className={cn(
                      'relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-xs font-bold text-white shadow-sm ring-1 ring-inset ring-white/20',
                      gradientFor(m.id)
                    )}
                  >
                    {initialsOf(m.name)}
                    {isOnline(m.lastSeenAt) && (
                      <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-card" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {m.name}
                      {isMe && <span className="text-muted-foreground"> ({t('comm.you')})</span>}
                    </span>
                    <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                      {memberIsAdmin && <Crown className="h-3 w-3 text-amber-500" />}
                      {memberIsAdmin ? t('comm.admin') : t('comm.member')}
                    </span>
                  </span>
                  {isAdmin && !isMe && (
                    <span className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        disabled={Boolean(busy)}
                        onClick={() => void onMemberAction(memberIsAdmin ? 'demote' : 'promote', m)}
                        className="rounded-lg px-2 py-1 text-[11px] font-medium text-primary transition-colors hover:bg-primary/10 disabled:opacity-50"
                      >
                        {memberIsAdmin ? t('comm.demote') : t('comm.promote')}
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(busy)}
                        onClick={() => setRemoveTarget(m)}
                        className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
                        aria-label={`${t('comm.removeMember')}: ${m.name}`}
                        title={t('comm.removeMember')}
                      >
                        <UserMinus className="h-3.5 w-3.5" />
                      </button>
                    </span>
                  )}
                </li>
              )
            })}
          </ul>
          {removeTarget && (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/[0.06] px-3 py-2">
              <p className="min-w-0 flex-1 text-xs">{t('comm.confirmRemove', { name: removeTarget.name })}</p>
              <Button variant="outline" size="sm" onClick={() => setRemoveTarget(null)}>
                {t('comm.cancel')}
              </Button>
              <Button
                variant="destructive"
                size="sm"
                disabled={Boolean(busy)}
                onClick={() => {
                  const target = removeTarget
                  setRemoveTarget(null)
                  void onMemberAction('remove', target)
                }}
              >
                {t('comm.removeMember')}
              </Button>
            </div>
          )}
        </div>

        {/* pinned messages */}
        <div>
          <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <Pin className="h-3 w-3" /> {t('comm.pinnedMessages')}
          </p>
          {pinned.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t('comm.noPinned')}</p>
          ) : (
            <ul className="space-y-0.5">
              {pinned.map((m) => (
                <li key={m.id} className="flex items-start gap-1">
                  <button
                    type="button"
                    onClick={() => onJumpTo(m.id)}
                    className="min-w-0 flex-1 rounded-2xl px-3 py-2 text-left transition-colors hover:bg-muted"
                  >
                    <span className="block truncate text-xs font-semibold">{m.senderName}</span>
                    <span className="line-clamp-2 block break-words text-xs text-muted-foreground">{m.body}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onUnpin(m)}
                    className="mt-1 shrink-0 rounded p-1 text-muted-foreground hover:text-destructive"
                    aria-label={t('comm.unpin')}
                    title={t('comm.unpin')}
                  >
                    <PinOff className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* self actions */}
        <div className="grid grid-cols-2 gap-2 border-t pt-3">
          <Button variant="outline" size="sm" disabled={Boolean(busy)} onClick={() => void onMemberAction(meta.muted ? 'unmute' : 'mute')} className="gap-1.5">
            {meta.muted ? <Bell className="h-3.5 w-3.5" /> : <BellOff className="h-3.5 w-3.5" />}
            <span className="truncate">{meta.muted ? t('comm.unmute') : t('comm.mute')}</span>
          </Button>
          <Button variant="outline" size="sm" disabled={Boolean(busy)} onClick={() => void onMemberAction(meta.archived ? 'unarchive' : 'archive')} className="gap-1.5">
            {meta.archived ? <ArchiveRestore className="h-3.5 w-3.5" /> : <Archive className="h-3.5 w-3.5" />}
            <span className="truncate">{meta.archived ? t('comm.unarchive') : t('comm.archive')}</span>
          </Button>
          <Button variant="outline" size="sm" onClick={onAddMembers} className="gap-1.5">
            <UserPlus className="h-3.5 w-3.5" /> {t('comm.add')}
          </Button>
          <Button variant="outline" size="sm" onClick={onLeave} className="gap-1.5 text-destructive hover:text-destructive">
            <ArrowLeft className="h-3.5 w-3.5" /> {t('comm.leaveGroup')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------- composer shortcuts

function PollDialog({
  open,
  onOpenChange,
  onCreate,
  busy,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  onCreate: (question: string, options: string[]) => Promise<boolean>
  busy: boolean
}) {
  const { t } = useLanguage()
  const [question, setQuestion] = useState('')
  const [options, setOptions] = useState<string[]>(['', ''])

  const handleOpenChange = (v: boolean) => {
    if (!v) {
      setQuestion('')
      setOptions(['', ''])
    }
    onOpenChange(v)
  }

  const filled = options.map((o) => o.trim()).filter(Boolean)
  const valid = question.trim().length > 0 && filled.length >= 2

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="w-[calc(100vw-2rem)] max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ListChecks className="h-4 w-4 text-primary" /> {t('comm.createPoll')}
          </DialogTitle>
        </DialogHeader>
        <Input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          maxLength={200}
          placeholder={t('comm.pollQuestionPh')}
          aria-label={t('comm.poll')}
          autoFocus
        />
        <div className="space-y-2">
          {options.map((opt, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input
                value={opt}
                onChange={(e) => setOptions((prev) => prev.map((o, j) => (j === i ? e.target.value : o)))}
                maxLength={80}
                placeholder={t('comm.pollOptionPh', { n: i + 1 })}
                aria-label={t('comm.pollOptionPh', { n: i + 1 })}
                className="min-w-0 flex-1"
              />
              {options.length > 2 && (
                <button
                  type="button"
                  onClick={() => setOptions((prev) => prev.filter((_, j) => j !== i))}
                  className="shrink-0 rounded p-1.5 text-muted-foreground hover:text-destructive"
                  aria-label={`${t('comm.cancel')} ${i + 1}`}
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          ))}
          {options.length < 6 && (
            <button
              type="button"
              onClick={() => setOptions((prev) => [...prev, ''])}
              className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-primary transition-colors hover:bg-primary/10"
            >
              <Plus className="h-3.5 w-3.5" /> {t('comm.addOption')}
            </button>
          )}
        </div>
        <Button disabled={!valid || busy} onClick={() => void onCreate(question.trim(), filled)} className="gap-1.5">
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {t('comm.postPoll')}
        </Button>
      </DialogContent>
    </Dialog>
  )
}

function MockInviteDialog({
  open,
  onOpenChange,
  onCreate,
  busy,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  onCreate: (title: string, roomCode: string) => Promise<boolean>
  busy: boolean
}) {
  const { t } = useLanguage()
  const [title, setTitle] = useState('')
  const [roomCode, setRoomCode] = useState('')

  const handleOpenChange = (v: boolean) => {
    if (!v) {
      setTitle('')
      setRoomCode('')
    }
    onOpenChange(v)
  }

  const valid = roomCode.trim().length >= 3

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="w-[calc(100vw-2rem)] max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Swords className="h-4 w-4 text-primary" /> {t('comm.mockInvite')}
          </DialogTitle>
        </DialogHeader>
        <Input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={80}
          placeholder={t('comm.mockTitlePh')}
          aria-label={t('comm.mockInvite')}
          autoFocus
        />
        <Input
          value={roomCode}
          onChange={(e) => setRoomCode(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''))}
          maxLength={16}
          placeholder={t('comm.roomCodePh')}
          aria-label={t('comm.roomCode')}
          className="font-mono tracking-wider"
        />
        <Button
          disabled={!valid || busy}
          onClick={() => void onCreate(title.trim() || t('comm.mockInvite'), roomCode.trim())}
          className="gap-1.5"
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {t('comm.sendInvite')}
        </Button>
      </DialogContent>
    </Dialog>
  )
}

function ChallengeDialog({
  open,
  onOpenChange,
  onCreate,
  busy,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  onCreate: (title: string, metric: string, target: number) => Promise<boolean>
  busy: boolean
}) {
  const { t } = useLanguage()
  const [title, setTitle] = useState('')
  const [metric, setMetric] = useState('questions')
  const [target, setTarget] = useState('')

  const handleOpenChange = (v: boolean) => {
    if (!v) {
      setTitle('')
      setMetric('questions')
      setTarget('')
    }
    onOpenChange(v)
  }

  const targetNum = Number.parseInt(target, 10)
  const valid = title.trim().length > 0 && Number.isFinite(targetNum) && targetNum > 0

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="w-[calc(100vw-2rem)] max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Target className="h-4 w-4 text-primary" /> {t('comm.shareChallenge')}
          </DialogTitle>
        </DialogHeader>
        <Input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={100}
          placeholder={t('comm.challengeTitlePh')}
          aria-label={t('comm.challenge')}
          autoFocus
        />
        <div className="flex gap-2">
          <label className="min-w-0 flex-1">
            <span className="mb-1 block text-xs font-medium text-muted-foreground">{t('comm.metric')}</span>
            <select
              value={metric}
              onChange={(e) => setMetric(e.target.value)}
              className="h-10 w-full rounded-xl border border-input bg-background px-2.5 text-sm outline-none ring-ring focus-visible:ring-2"
            >
              <option value="questions">{t('comm.metricQuestions')}</option>
              <option value="marks">{t('comm.metricMarks')}</option>
              <option value="minutes">{t('comm.metricMinutes')}</option>
              <option value="streak">{t('comm.metricStreak')}</option>
            </select>
          </label>
          <label className="w-28 shrink-0">
            <span className="mb-1 block text-xs font-medium text-muted-foreground">{t('comm.target')}</span>
            <Input
              value={target}
              onChange={(e) => setTarget(e.target.value.replace(/[^0-9]/g, ''))}
              inputMode="numeric"
              maxLength={6}
              placeholder="100"
              aria-label={t('comm.target')}
            />
          </label>
        </div>
        <Button disabled={!valid || busy} onClick={() => void onCreate(title.trim(), metric, targetNum)} className="gap-1.5">
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {t('comm.sendChallenge')}
        </Button>
      </DialogContent>
    </Dialog>
  )
}
