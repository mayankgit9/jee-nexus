'use client'

// JEE NEXUS 2.0 — application shell (hash-routed SPA)
// Design: labeled grouped sidebar on desktop, bottom tab bar on mobile.
// The old icon-only header strip was unreadable for 12 destinations.
import { useEffect, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import { useReducedMotion } from 'framer-motion'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Home, Dice5, Library, BarChart3, BookMarked, User, LogIn, LogOut, Moon, Sun, Menu, X,
  ClipboardList, ShieldCheck, Network, MessageSquare, MoreHorizontal, Search, Trophy, ChevronDown,
  RefreshCw, NotebookPen, Sigma, CalendarCheck, Compass, Users, UsersRound, Camera, ChevronsLeft, ChevronsRight, MonitorPlay, Settings, Info,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { HomeView } from '@/components/views/HomeView'
// 2026-12-27 perf audit: every non-home view (plus the command palette and
// the AI assistant) is code-split. Previously all 20 views were static
// imports of this shell, so first load shipped ~2.7MB raw JS (Community,
// Mock/Exam, Admin, recharts, KaTeX…) even for a guest who only saw Home.
// Home stays eager (landing view); the rest load on first navigation.
function ViewLoading() {
  const { t } = useLanguage()
  return (
    <div role="status" aria-live="polite" className="mx-auto max-w-3xl space-y-3 py-10">
      <p className="text-sm font-medium text-muted-foreground">{t('common.loading')}</p>
      <div aria-hidden="true" className="nexus-shimmer h-9 w-56 max-w-full rounded-xl bg-muted/50" />
      <div aria-hidden="true" className="nexus-shimmer h-44 rounded-[1.5rem] bg-muted/40" />
      <div aria-hidden="true" className="nexus-shimmer h-44 rounded-[1.5rem] bg-muted/30" />
    </div>
  )
}
const PracticeView = dynamic(() => import('@/components/views/PracticeView').then((m) => m.PracticeView), { loading: ViewLoading })
const PyqView = dynamic(() => import('@/components/views/PyqView').then((m) => m.PyqView), { loading: ViewLoading })
const PyqPracticeView = dynamic(() => import('@/components/views/PyqPracticeView').then((m) => m.PyqPracticeView), { loading: ViewLoading })
const PerformanceView = dynamic(() => import('@/components/views/PerformanceView').then((m) => m.PerformanceView), { loading: ViewLoading })
const BookmarksView = dynamic(() => import('@/components/views/BookmarksView').then((m) => m.BookmarksView), { loading: ViewLoading })
const ProfileView = dynamic(() => import('@/components/views/ProfileView').then((m) => m.ProfileView), { loading: ViewLoading })
const MockView = dynamic(() => import('@/components/views/MockView').then((m) => m.MockView), { loading: ViewLoading })
const AdminView = dynamic(() => import('@/components/views/AdminView').then((m) => m.AdminView), { loading: ViewLoading })
const CommunityView = dynamic(() => import('@/components/views/CommunityView').then((m) => m.CommunityView), { loading: ViewLoading })
const LeaderboardView = dynamic(() => import('@/components/views/LeaderboardView').then((m) => m.LeaderboardView), { loading: ViewLoading })
const NotebookView = dynamic(() => import('@/components/views/NotebookView').then((m) => m.NotebookView), { loading: ViewLoading })
const RevisionView = dynamic(() => import('@/components/views/RevisionView').then((m) => m.RevisionView), { loading: ViewLoading })
const MindMapsView = dynamic(() => import('@/components/views/MindMapsView').then((m) => m.MindMapsView), { loading: ViewLoading })
const FormulasView = dynamic(() => import('@/components/views/FormulasView').then((m) => m.FormulasView), { loading: ViewLoading })
const StudyView = dynamic(() => import('@/components/views/StudyView').then((m) => m.StudyView), { loading: ViewLoading })
const PlannerView = dynamic(() => import('@/components/views/PlannerView').then((m) => m.PlannerView), { loading: ViewLoading })
const AboutView = dynamic(() => import('@/components/views/AboutView').then((m) => m.AboutView), { loading: ViewLoading })
const PeerRoomsView = dynamic(() => import('@/components/views/PeerRoomsView').then((m) => m.PeerRoomsView), { loading: ViewLoading })
const PeerGroupView = dynamic(() => import('@/components/views/PeerGroupView').then((m) => m.PeerGroupView), { loading: ViewLoading })
const DoubtSolverView = dynamic(() => import('@/components/views/DoubtSolverView').then((m) => m.DoubtSolverView), { loading: ViewLoading })
const CommandPalette = dynamic(() => import('@/components/CommandPalette').then((m) => m.CommandPalette))
const GeminiAssistant = dynamic(() => import('@/components/ai/GeminiAssistant').then((m) => m.GeminiAssistant))
import { setAiPage } from '@/lib/aiContext'
import { LevelUpCeremony, useLevelWatch, XPMeter } from '@/components/nexus/Progress'
import type { SessionUser, SubjectKey } from '@/lib/types'
import { useHashRoute, useApi, navigate, api } from '@/lib/client'
import { installOfflineSync } from '@/lib/offline'
import { toast } from '@/hooks/use-toast'
import { ToastAction } from '@/components/ui/toast'
import { cn } from '@/lib/utils'
import { isAdminUser } from '@/lib/adminAccess'
import { LanguageProvider, LanguageToggle, useLanguage, type I18nKey } from '@/lib/i18n'

interface TaxonomySubject {
  key: SubjectKey
  name: string
  icon: string
  questionCount: number
  chapters: { key: string; name: string; unit: string | null; questionCount: number }[]
}

// Grouped navigation — sidebar sections (desktop) and the "More" sheet (mobile)
// Labels are i18n keys (src/lib/i18n.tsx) — rendered via t() so the whole
// shell follows the EN/Hinglish toggle.
const NAV_GROUPS: { labelKey: I18nKey; items: { view: string; labelKey: I18nKey; icon: typeof Home }[] }[] = [
  {
    labelKey: 'nav.study',
    items: [
      { view: 'home', labelKey: 'nav.home', icon: Home },
      { view: 'practice', labelKey: 'nav.practice', icon: Dice5 },
      { view: 'pyq', labelKey: 'nav.pyqLibrary', icon: Library },
      { view: 'pyq-practice', labelKey: 'nav.pyqPractice', icon: MonitorPlay },
      { view: 'mock', labelKey: 'nav.mockTests', icon: ClipboardList },
      { view: 'doubt-solver', labelKey: 'nav.doubtSolver', icon: Camera },
    ],
  },
  {
    labelKey: 'nav.prepare',
    items: [
      { view: 'revision', labelKey: 'nav.revision', icon: RefreshCw },
      { view: 'notebook', labelKey: 'nav.notebook', icon: NotebookPen },
      { view: 'formulas', labelKey: 'nav.formulas', icon: Sigma },
      { view: 'mindmaps', labelKey: 'nav.mindmaps', icon: Network },
      { view: 'study', labelKey: 'nav.studyPlanner', icon: CalendarCheck },
      { view: 'planner', labelKey: 'nav.planner', icon: Compass },
    ],
  },
  {
    labelKey: 'nav.communityGroup',
    items: [
      { view: 'community', labelKey: 'nav.chatRooms', icon: MessageSquare },
      { view: 'leaderboard', labelKey: 'nav.leaderboard', icon: Trophy },
      { view: 'peer-rooms', labelKey: 'nav.peerRooms', icon: Users },
      { view: 'peer-group', labelKey: 'nav.peerGroup', icon: UsersRound },
    ],
  },
  {
    labelKey: 'nav.insights',
    items: [
      { view: 'performance', labelKey: 'nav.performance', icon: BarChart3 },
      { view: 'bookmarks', labelKey: 'nav.bookmarks', icon: BookMarked },
      { view: 'about', labelKey: 'nav.about', icon: Info },
    ],
  },
]

const ALL_NAV = NAV_GROUPS.flatMap((g) => g.items)

const ADMIN_NAV = { view: 'admin', labelKey: 'nav.admin' as I18nKey, icon: ShieldCheck }

// Mobile bottom tab bar: 4 primary destinations + "More" sheet.
const TAB_NAV = [
  { view: 'home', labelKey: 'nav.home', icon: Home },
  { view: 'practice', labelKey: 'nav.practice', icon: Dice5 },
  { view: 'pyq', labelKey: 'nav.pyq', icon: Library },
  { view: 'community', labelKey: 'nav.chats', icon: MessageSquare },
] as const

const FOOTER_NAV_GROUPS = NAV_GROUPS

export default function App() {
  return (
    <LanguageProvider>
      <AppShell />
    </LanguageProvider>
  )
}

function AppShell() {
  const { t } = useLanguage()
  const reduceMotion = useReducedMotion()
  const tRef = useRef(t)
  tRef.current = t
  const route = useHashRoute()
  const [user, setUser] = useState<SessionUser | null>(null)
  const [authChecked, setAuthChecked] = useState(false)
  // 8.0: dark-first — the Neo-Akatsuki design system is the primary identity
  const [theme, setTheme] = useState<'dark' | 'light'>('dark')
  const [mobileNav, setMobileNav] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [chatUnread, setChatUnread] = useState(0)
  const taxonomyApi = useApi<{ subjects: TaxonomySubject[] }>('/api/taxonomy')
  // Sign-in detour must not lose context: remember the exact hash (incl.
  // ?qid= question state) and return there after login/signup.
  const requireAuth = () => {
    try {
      const h = window.location.hash
      if (h && !h.startsWith('#/login') && !h.startsWith('#/profile')) {
        sessionStorage.setItem('nx.returnTo', h)
      }
    } catch { /* private mode */ }
    navigate('/login')
  }

  // Poll personal stats (XP source of truth) and watch level transitions.
  const statsApi = useApi<{ stats: { totalAttempts: number; correct: number } | null }>(
    user ? '/api/stats' : null
  )
  const { info, ceremony, dismiss } = useLevelWatch(
    statsApi.data?.stats ? { totalAttempts: statsApi.data.stats.totalAttempts, correct: statsApi.data.stats.correct } : null
  )

  // persist sidebar collapse across reloads (best-effort, no layout flash)
  useEffect(() => {
    try {
      const v = window.localStorage.getItem('nx.sidebar')
      if (v === '1') setSidebarCollapsed(true)
    } catch { /* private mode */ }
  }, [])

  // Reload stats whenever a graded answer or mock result is reported
  // (debounced), so XP/level stay current in-session.
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined
    const onEv = (e: Event) => {
      const ev = (e as CustomEvent<{ kind: string }>).detail
      if (ev.kind !== 'answer' && ev.kind !== 'result') return
      if (t) clearTimeout(t)
      t = setTimeout(() => void statsApi.reload(), 1500)
    }
    window.addEventListener('stats-event', onEv)
    return () => {
      window.removeEventListener('stats-event', onEv)
      if (t) clearTimeout(t)
    }
  }, [])

  useEffect(() => {
    try { window.localStorage.setItem('nx.sidebar', sidebarCollapsed ? '1' : '0') } catch { /* noop */ }
  }, [sidebarCollapsed])

  useEffect(() => {
    api_me()
    async function api_me() {
      // 2026-12-14 bug hunt: /api/auth/me can hit transient 503/500 when the
      // worker flaps; without retries the app booted signed-out (ASPIRANT)
      // for an authenticated user. Retry transient failures up to 3 times.
      async function attempt(n: number): Promise<{ user: SessionUser | null } | null> {
        try {
          const res = await fetch('/api/auth/me')
          if (res.ok) return (await res.json()) as { user: SessionUser | null }
          if (res.status >= 500 && n < 3) {
            await new Promise((r) => setTimeout(r, 600 * (n + 1)))
            return attempt(n + 1)
          }
          return null
        } catch {
          if (n < 3) {
            await new Promise((r) => setTimeout(r, 600 * (n + 1)))
            return attempt(n + 1)
          }
          return null
        }
      }
      try {
        const r = await attempt(0)
        setUser(r?.user ?? null)
      } catch {
        setUser(null)
      } finally {
        setAuthChecked(true)
      }
    }
  }, [])

  useEffect(() => { const s=localStorage.getItem('nx.theme'); if(s==='light'||s==='dark') setTheme(s) },[])
  useEffect(() => {
    document.documentElement.className = theme; localStorage.setItem('nx.theme',theme)
  }, [theme])

  // PWA (Part H): service worker + offline attempt sync (idempotent)
  useEffect(() => {
    if ('serviceWorker' in navigator) {
      // updateViaCache:'none' + explicit update(): a cached sw.js must never
      // delay a cache-busting worker (v3 SWR served stale taxonomy counts)
      navigator.serviceWorker
        .register('/sw.js', { updateViaCache: 'none' })
        .then((reg) => reg.update())
        .catch(() => {})
    }
    installOfflineSync((n) => {
      // tRef: this effect mounts once, but the toast must use the language
      // selected when the sync actually happens, not the mount-time one.
      toast({ title: tRef.current('nav.offlineSynced'), description: tRef.current('nav.offlineSyncedDesc', { n }) })
    })
  }, [])

  useEffect(() => {
    setMobileNav(false)
  }, [route.view])

  // Gemini assistant: publish the current page as context (question
  // surfaces publish the question itself; a page change clears it).
  useEffect(() => {
    const label =
      route.view === 'practice' && route.params.daily
        ? '10 Questions of the Day'
        : route.view === 'settings' || route.view === 'profile'
          ? 'Settings'
          : route.view === 'login'
            ? 'Sign in'
            : ALL_NAV.find((n) => n.view === route.view)?.labelKey.replace('nav.', '') ??
              (route.view === 'admin' ? 'Admin' : 'JEE NEXUS')
    setAiPage(route.view, label)
  }, [route.view, route.params.daily])

  // Global chat-unread badge + notification toasts: poll /api/chat/unread
  // every 15s while signed in (skips hidden tabs; resets on logout). The
  // badge surfaces pending DMs/group messages from ANY view; when the count
  // GROWS between polls we also raise a toast with the newest message so
  // users notice conversations without watching the badge. First fetch is a
  // baseline (no toast on load); while on the community view the in-app
  // sidebar already shows unread state, so toasts stay suppressed there.
  const lastUnreadRef = useRef<number | null>(null)
  useEffect(() => {
    if (!user) {
      setChatUnread(0)
      lastUnreadRef.current = null
      return
    }
    let alive = true
    const tick = async () => {
      if (document.hidden || !alive) return
      try {
        const r = await fetch('/api/chat/unread')
        if (!r.ok) return
        const d = (await r.json()) as {
          total?: number
          latest?: {
            body?: string
            type?: string
            name?: string | null
            senderName?: string
            conversationId?: string
            mentioned?: boolean
          } | null
        }
        if (!alive || typeof d.total !== 'number') return
        const prev = lastUnreadRef.current
        lastUnreadRef.current = d.total
        const onCommunity = window.location.hash.startsWith('#/community')
        if (prev !== null && d.total > prev && !onCommunity && d.latest) {
          const fresh = d.total - prev
          const l = d.latest
          const sender = l.senderName || 'Student'
          // a mention always leads the toast title — being @named outranks
          // generic new-message noise; Open deep-links straight to the convo
          const title = l.mentioned
            ? l.type === 'group'
              ? `${sender} mentioned you in ${l.name || 'a group'}`
              : `${sender} mentioned you`
            : fresh > 1
              ? `${fresh} new messages · ${l.type === 'group' ? l.name || sender : sender} +${fresh - 1} more`
              : `New message from ${l.type === 'group' ? l.name || sender : sender}`
          const target = l.conversationId
            ? `/community?c=${encodeURIComponent(l.conversationId)}`
            : '/community'
          toast({
            title,
            description: l.body || 'Message',
            action: (
              <ToastAction altText="Open chat" onClick={() => navigate(target)}>
                Open
              </ToastAction>
            ),
          })
        }
        setChatUnread(d.total)
      } catch {
        // transient network errors are fine — next tick retries
      }
    }
    void tick()
    const t = setInterval(() => void tick(), 15_000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [user])

  const unreadBadge = (extra: string) =>
    chatUnread > 0 ? (
      <span
        className={cn(
          'flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-bold tabular-nums leading-none text-white shadow-[0_4px_14px_-4px] shadow-rose-500/70 ring-2 ring-background',
          extra
        )}
        title={t('nav.unreadMessages', { n: chatUnread })}
      >
        {chatUnread > 99 ? '99+' : chatUnread}
      </span>
    ) : null

  // Ctrl/Cmd+K toggles the command palette
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((v) => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const handleSignOut = async () => {
    await api('/api/auth/logout').catch(() => {})
    setUser(null)
    setMobileNav(false)
    toast({ title: t('nav.signedOut') })
    navigate('/home')
  }

  const taxonomy = taxonomyApi.data?.subjects ?? null

  const view = route.view === 'login' ? 'login' : route.view
  // param changes must still remount views that initialize state from params
  // (PracticeView daily/subject/chapters, PyqView year/subject/chapter) even
  // though the animated page wrapper is keyed on route.view only
  const paramsKey = JSON.stringify(route.params)

  const tabActive = (v: string) =>
    v === 'community' ? view === 'community' : view === v

  const sidebar = (
    <aside
      className={cn(
        'sticky top-3 z-30 m-3 mr-0 hidden h-[calc(100dvh-1.5rem)] shrink-0 flex-col overflow-hidden rounded-[1.4rem] border border-sidebar-border bg-sidebar/95 shadow-[0_24px_70px_-28px_rgb(0_0_0/0.55)] ring-1 ring-inset ring-foreground/[0.04] backdrop-blur-2xl transition-[width] duration-300 ease-[cubic-bezier(0.2,0.8,0.2,1)] motion-reduce:transition-none lg:flex',
        sidebarCollapsed ? 'w-[76px]' : 'w-[16.5rem]'
      )}
      aria-label={t('nav.sidebar')}
    >
      {/* brand */}
      <div className={cn('relative flex h-[4.5rem] shrink-0 items-center gap-3 px-4 after:absolute after:inset-x-4 after:bottom-0 after:h-px after:bg-gradient-to-r after:from-transparent after:via-primary/35 after:to-transparent', sidebarCollapsed && 'justify-center px-0 after:inset-x-3')}>
        <button
          type="button"
          onClick={() => navigate('/home')}
          className="group flex items-center gap-3 rounded-2xl outline-none transition-transform duration-300 motion-safe:hover:-translate-y-px focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none"
          aria-label="JEE NEXUS home"
        >
          <span className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-[0.95rem] bg-gradient-to-br from-primary/20 via-primary/[0.07] to-chart-2/15 shadow-[inset_0_1px_0_rgb(255_255_255/0.14),0_10px_28px_-14px_var(--primary)] ring-1 ring-inset ring-primary/25 transition-all duration-300 group-hover:ring-primary/45">
            <svg width="30" height="30" viewBox="0 0 32 32" fill="none" aria-hidden="true" className="transition-transform duration-300 motion-safe:group-hover:scale-110 motion-safe:group-hover:-rotate-3 motion-reduce:transition-none">
              <rect x="1.5" y="1.5" width="29" height="29" rx="8" stroke="var(--primary)" strokeWidth="2" />
              <path d="M10 21V11h5.2a3.4 3.4 0 0 1 0 6.8H13" stroke="var(--primary)" strokeWidth="2.4" strokeLinecap="round" />
              <circle cx="22.5" cy="11" r="1.6" fill="var(--subj-mathematics)" />
              <circle cx="22.5" cy="16" r="1.6" fill="var(--subj-chemistry)" />
              <circle cx="22.5" cy="21" r="1.6" fill="var(--subj-physics)" />
            </svg>
            <span
              className="nexus-pulse absolute -right-1 -top-1 h-2 w-2 rounded-full bg-primary shadow-[0_0_10px_2px_var(--primary)]"
              aria-hidden="true"
            />
          </span>
          {!sidebarCollapsed && (
            <span className="flex flex-col items-start leading-none">
              <span className="whitespace-nowrap font-display text-base font-bold tracking-[0.16em]">JEE <span className="bg-gradient-to-r from-primary to-chart-2 bg-clip-text text-transparent">NEXUS</span></span>
              <span className="mt-1 whitespace-nowrap text-[9px] font-semibold uppercase tracking-[0.26em] text-muted-foreground">practice · pyq · cbt</span>
            </span>
          )}
        </button>
      </div>

      {/* grouped nav */}
      <nav className={cn('min-h-0 flex-1 space-y-0.5 overflow-y-auto overscroll-contain px-3 pb-4 [scrollbar-width:thin]', sidebarCollapsed && 'px-2.5')} aria-label={t('nav.mainNav')}>
        {NAV_GROUPS.map((group) => (
          <div key={group.labelKey}>
            {!sidebarCollapsed && <div className="nx-sidebar-label flex items-center gap-2 px-2.5 pb-1 pt-3 text-[10px] tracking-[0.2em] after:h-px after:flex-1 after:bg-gradient-to-r after:from-border after:to-transparent">{t(group.labelKey)}</div>}
            {sidebarCollapsed && <div className="mx-auto my-2.5 h-px w-7 bg-gradient-to-r from-transparent via-sidebar-border to-transparent" aria-hidden="true" />}
            {group.items.map((n) => (
              <button
                key={n.view}
                type="button"
                onClick={() => navigate(`/${n.view}`)}
                data-active={view === n.view}
                className={cn(
                  'nx-sidebar-item group w-full gap-3 rounded-[0.95rem] px-2 py-[0.3rem] text-[13.5px] outline-none transition-all duration-200 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
                  view === n.view
                    ? 'bg-gradient-to-r from-primary/[0.16] via-primary/[0.09] to-chart-2/[0.07] font-semibold text-foreground shadow-[inset_0_1px_0_rgb(255_255_255/0.08),0_10px_30px_-18px_var(--primary)] ring-1 ring-inset ring-primary/25'
                    : 'motion-safe:hover:translate-x-0.5 hover:bg-foreground/[0.045] hover:text-foreground',
                  sidebarCollapsed && 'justify-center px-0 motion-safe:hover:translate-x-0'
                )}
                title={sidebarCollapsed ? t(n.labelKey) : undefined}
                aria-label={t(n.labelKey)}
                aria-current={view === n.view ? 'page' : undefined}
              >
                <span
                  className={cn(
                    'flex h-7 w-7 shrink-0 items-center justify-center rounded-[0.65rem] ring-1 ring-inset transition-all duration-200 motion-reduce:transition-none',
                    view === n.view
                      ? 'bg-gradient-to-br from-indigo-700 via-indigo-600 to-cyan-700 text-white shadow-[0_8px_20px_-8px_var(--primary)] ring-white/25'
                      : 'bg-foreground/[0.04] text-muted-foreground ring-foreground/[0.06] group-hover:bg-primary/10 group-hover:text-primary group-hover:ring-primary/25'
                  )}
                >
                  <n.icon className="h-4 w-4 shrink-0" />
                </span>
                {!sidebarCollapsed && <span className="flex-1 truncate text-left">{t(n.labelKey)}</span>}
                {n.view === 'community' && !sidebarCollapsed && unreadBadge('ml-auto')}
                {n.view === 'community' && sidebarCollapsed && unreadBadge('absolute right-1 top-1')}
              </button>
            ))}
          </div>
        ))}
        {isAdminUser(user) && (
          <div>
            {sidebarCollapsed && <div className="mx-auto my-2.5 h-px w-7 bg-gradient-to-r from-transparent via-sidebar-border to-transparent" aria-hidden="true" />}
            <button
              type="button"
              onClick={() => navigate('/admin')}
              data-active={view === 'admin'}
              className={cn(
                'nx-sidebar-item group mt-1 w-full gap-3 rounded-[0.95rem] px-2 py-[0.3rem] text-[13.5px] outline-none transition-all duration-200 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
                view === 'admin'
                  ? 'bg-gradient-to-r from-primary/[0.16] via-primary/[0.09] to-chart-2/[0.07] font-semibold text-foreground shadow-[inset_0_1px_0_rgb(255_255_255/0.08),0_10px_30px_-18px_var(--primary)] ring-1 ring-inset ring-primary/25'
                  : 'motion-safe:hover:translate-x-0.5 hover:bg-foreground/[0.045] hover:text-foreground',
                sidebarCollapsed && 'justify-center px-0 motion-safe:hover:translate-x-0'
              )}
              title={sidebarCollapsed ? t(ADMIN_NAV.labelKey) : undefined}
              aria-label={t(ADMIN_NAV.labelKey)}
              aria-current={view === 'admin' ? 'page' : undefined}
            >
              <span
                className={cn(
                  'flex h-7 w-7 shrink-0 items-center justify-center rounded-[0.65rem] ring-1 ring-inset transition-all duration-200 motion-reduce:transition-none',
                  view === 'admin'
                    ? 'bg-gradient-to-br from-indigo-700 via-indigo-600 to-cyan-700 text-white shadow-[0_8px_20px_-8px_var(--primary)] ring-white/25'
                    : 'bg-foreground/[0.04] text-muted-foreground ring-foreground/[0.06] group-hover:bg-primary/10 group-hover:text-primary group-hover:ring-primary/25'
                )}
              >
                <ShieldCheck className="h-4 w-4 shrink-0" />
              </span>
              {!sidebarCollapsed && <span className="flex-1 truncate text-left">{t(ADMIN_NAV.labelKey)}</span>}
            </button>
          </div>
        )}
      </nav>

      {/* footer: collapse toggle */}
      <div className="shrink-0 border-t border-sidebar-border/80 bg-foreground/[0.02] p-2.5">
        <button
          type="button"
          onClick={() => setSidebarCollapsed((v) => !v)}
          className="nx-sidebar-item group w-full justify-center gap-2 rounded-[0.95rem] py-2 text-xs outline-none transition-all duration-200 hover:bg-foreground/[0.045] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
          aria-label={sidebarCollapsed ? t('nav.expand') : t('nav.collapse')}
          title={sidebarCollapsed ? t('nav.expand') : t('nav.collapse')}
        >
          {sidebarCollapsed ? <ChevronsRight className="h-4 w-4" /> : <><ChevronsLeft className="h-4 w-4" /><span className="text-xs">{t('nav.collapse')}</span></>}
        </button>
      </div>
    </aside>
  )

  return (
    <div className="relative isolate flex min-h-dvh">
      {/* Button, not <a href="#main-content">: this is a hash-routed SPA,
          so the anchor would replace #/<route> and destroy the route. */}
      <button
        type="button"
        onClick={() => document.getElementById('main-content')?.focus()}
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-[90] focus:rounded-full focus:bg-card focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:ring-2 focus:ring-ring"
      >
        {t('nav.skipToContent')}
      </button>
      {sidebar}

      <div className="flex min-h-screen min-w-0 flex-1 flex-col">
        {/* top header */}
        <header className="sticky top-3 z-40 mx-3 mt-3 overflow-hidden rounded-[1.25rem] border border-border/70 bg-background shadow-[0_18px_50px_-24px_rgb(0_0_0/0.5)] ring-1 ring-inset ring-foreground/[0.04] sm:mx-4 lg:mx-6">
          <div className="mx-auto flex min-h-14 max-w-6xl flex-wrap items-center justify-between gap-x-1 gap-y-1 px-2 py-2 min-[420px]:gap-x-2 sm:px-4 lg:px-5">
            {/* mobile brand + hamburger */}
            <div className="flex shrink-0 items-center gap-1 min-[420px]:gap-2 lg:hidden">
              <button
                type="button"
                onClick={() => setMobileNav(!mobileNav)}
                className="flex h-10 w-9 shrink-0 items-center justify-center rounded-xl text-muted-foreground min-[420px]:w-10 ring-1 ring-inset ring-transparent transition-all duration-200 hover:bg-foreground/[0.05] hover:text-foreground hover:ring-border/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-95 motion-reduce:transition-none"
                aria-label={t('nav.toggleMenu')}
                aria-expanded={mobileNav}
                aria-controls="mobile-nav-sheet"
              >
                {mobileNav ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
              </button>
              <button type="button" onClick={() => navigate('/home')} className="group flex items-center gap-2.5 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="JEE NEXUS home">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[0.8rem] min-[420px]:h-9 min-[420px]:w-9 bg-gradient-to-br from-primary/20 via-primary/[0.07] to-chart-2/15 ring-1 ring-inset ring-primary/25 transition-all duration-300 group-hover:ring-primary/45">
                <svg width="24" height="24" viewBox="0 0 32 32" fill="none" aria-hidden="true">
                  <rect x="1.5" y="1.5" width="29" height="29" rx="8" stroke="var(--primary)" strokeWidth="2" />
                  <path d="M10 21V11h5.2a3.4 3.4 0 0 1 0 6.8H13" stroke="var(--primary)" strokeWidth="2.4" strokeLinecap="round" />
                  <circle cx="22.5" cy="11" r="1.6" fill="var(--subj-mathematics)" />
                  <circle cx="22.5" cy="16" r="1.6" fill="var(--subj-chemistry)" />
                  <circle cx="22.5" cy="21" r="1.6" fill="var(--subj-physics)" />
                </svg>
                </span>
                <span className="hidden font-display text-sm font-bold tracking-[0.16em] min-[520px]:inline">JEE <span className="bg-gradient-to-r from-primary to-chart-2 bg-clip-text text-transparent">NEXUS</span></span>
              </button>
            </div>

            {/* desktop: breadcrumb-lite page label (view name) */}
            <div className="hidden min-w-0 items-center gap-2.5 lg:flex">
              <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-gradient-to-br from-indigo-700 to-cyan-700 shadow-[0_0_10px_1px_var(--primary)]" />
              <span className="truncate font-display text-[15px] font-semibold tracking-tight text-foreground/90">
                {(() => { const navItem = ALL_NAV.find((n) => n.view === view); return navItem ? t(navItem.labelKey) : view === 'admin' ? t('nav.admin') : view === 'settings' ? t('nav.settings') : view === 'login' || view === 'profile' ? t('nav.account') : 'JEE NEXUS' })()}
              </span>
            </div>

            <div className="flex min-w-0 shrink items-center gap-1 min-[420px]:gap-1.5">
              {/* 8.0: XP meter — the level grind is always visible */}
              {user && <XPMeter info={info} className="mr-1 hidden sm:block" />}
              {/* command-palette chip — doubles as the Ctrl-K hint */}
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                className="group flex h-10 w-9 shrink-0 items-center justify-center gap-2.5 rounded-full border border-border/70 bg-card/60 py-0 px-0 min-[420px]:w-auto min-[420px]:pl-3.5 min-[420px]:pr-2 text-[13px] text-muted-foreground shadow-[inset_0_1px_0_rgb(255_255_255/0.06)] backdrop-blur transition-all duration-200 hover:-translate-y-px hover:border-primary/40 hover:bg-card hover:text-foreground hover:shadow-[0_12px_32px_-16px_var(--primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:translate-y-0 motion-reduce:transition-none motion-reduce:hover:translate-y-0"
                aria-label={t('nav.openSearch')}
              >
                <Search className="h-4 w-4 shrink-0 text-primary/80 transition-transform duration-200 motion-safe:group-hover:scale-110" />
                <span className="hidden min-[420px]:inline">{t('nav.search')}</span>
                <kbd className="ml-1 hidden items-center gap-0.5 rounded-full border border-border/70 bg-background/70 px-2 py-0.5 font-mono text-[10px] font-medium tracking-wide text-muted-foreground shadow-[inset_0_-1px_0_var(--border)] xl:inline-flex">Ctrl K</kbd>
              </button>
              <LanguageToggle />
              <Button variant="ghost" size="icon" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
                aria-label={t('nav.toggleTheme')} className="hidden h-10 w-9 shrink-0 rounded-full min-[420px]:flex min-[420px]:w-10 text-muted-foreground ring-1 ring-inset ring-transparent transition-all duration-200 hover:bg-foreground/[0.05] hover:text-foreground hover:ring-border/70 active:scale-95 motion-reduce:transition-none">
                <motion.span
                  key={theme}
                  initial={{ rotate: -60, opacity: 0, scale: 0.7 }}
                  animate={{ rotate: 0, opacity: 1, scale: 1 }}
                  transition={{ duration: 0.25, ease: 'easeOut' }}
                  className="flex"
                >
                  {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
                </motion.span>
              </Button>
              {authChecked && (
                user ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="sm" className="h-10 gap-2 rounded-full border border-border/60 bg-card/50 py-0 pl-1.5 pr-2.5 backdrop-blur transition-all duration-200 hover:border-primary/35 hover:bg-card active:scale-[0.98] motion-reduce:transition-none" aria-label={t('nav.accountMenu')}>
                        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-br from-indigo-700 to-cyan-700 text-xs font-bold text-white shadow-[0_6px_18px_-6px_var(--primary)] ring-1 ring-white/25">
                          {(user.name ?? user.username)[0].toUpperCase()}
                        </span>
                        <span className="hidden max-w-[110px] truncate sm:inline">{(user.name ?? 'You').split(' ')[0]}</span>
                        <ChevronDown className="hidden h-3.5 w-3.5 text-muted-foreground sm:inline" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-60 rounded-2xl border-border/70 bg-popover/90 p-1.5 shadow-[0_24px_60px_-20px_rgb(0_0_0/0.55)] backdrop-blur-2xl">
                      <DropdownMenuLabel>
                        <div className="truncate text-sm font-semibold">{user.name || user.username}</div>
                        <div className="truncate text-xs font-normal text-muted-foreground">@{user.username}</div>
                      </DropdownMenuLabel>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onClick={() => navigate('/profile')}>
                        <User className="h-4 w-4" /> {t('nav.profileStats')}
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => navigate('/settings')}>
                        <Settings className="h-4 w-4" /> {t('nav.settings')}
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => navigate('/bookmarks')}>
                        <BookMarked className="h-4 w-4" /> {t('nav.bookmarks')}
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => navigate('/leaderboard')}>
                        <Trophy className="h-4 w-4" /> {t('nav.leaderboard')}
                      </DropdownMenuItem>
                      {isAdminUser(user) && (
                        <DropdownMenuItem onClick={() => navigate('/admin')}>
                          <ShieldCheck className="h-4 w-4" /> {t('nav.adminConsole')}
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onClick={handleSignOut} className="text-destructive focus:text-destructive">
                        <LogOut className="h-4 w-4" /> {t('nav.signOut')}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : (
                  <Button size="sm" onClick={requireAuth} className="h-10 shrink-0 gap-1.5 whitespace-nowrap rounded-full bg-gradient-to-r from-indigo-700 to-cyan-700 px-3 text-[13px] font-semibold min-[420px]:px-4 min-[420px]:text-sm text-white shadow-[0_12px_32px_-12px_var(--primary)] transition-all duration-200 hover:-translate-y-px hover:shadow-[0_16px_38px_-12px_var(--primary)] active:translate-y-0 active:scale-[0.98] motion-reduce:transition-none motion-reduce:hover:translate-y-0">
                    <LogIn className="hidden h-4 w-4 min-[420px]:block" /> {t('nav.signIn')}
                  </Button>
                )
              )}
            </div>
          </div>

          {/* mobile sheet nav (grouped secondary destinations) */}
          {mobileNav && (
            <motion.nav
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              id="mobile-nav-sheet"
              className="max-h-[70dvh] overflow-y-auto overscroll-contain border-t border-border/60 bg-background/40 lg:hidden"
              aria-label={t('nav.mobileNav')}
            >
              <div className="space-y-0.5 px-3 py-3">
                {NAV_GROUPS.map((group) => (
                  <div key={group.labelKey}>
                    <div className="nx-sidebar-label flex items-center gap-2 px-2.5 pb-1.5 pt-4 text-[10px] tracking-[0.2em] after:h-px after:flex-1 after:bg-gradient-to-r after:from-border after:to-transparent">{t(group.labelKey)}</div>
                    {group.items.map((n) => (
                      <button
                        key={n.view}
                        type="button"
                        onClick={() => navigate(`/${n.view}`)}
                        aria-current={view === n.view ? 'page' : undefined}
                        className={cn(
                          'group flex min-h-12 w-full items-center gap-3 rounded-2xl border px-2.5 py-1.5 text-sm outline-none transition-all duration-200 focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.99] motion-reduce:transition-none',
                          view === n.view
                            ? 'border-primary/25 bg-gradient-to-r from-primary/[0.16] to-chart-2/[0.07] font-semibold text-foreground shadow-[0_10px_30px_-18px_var(--primary)]'
                            : 'border-transparent text-muted-foreground hover:bg-foreground/[0.045] hover:text-foreground'
                        )}
                      >
                        <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-[0.7rem] ring-1 ring-inset transition-all duration-200', view === n.view ? 'bg-gradient-to-br from-indigo-700 via-indigo-600 to-cyan-700 text-white shadow-[0_8px_20px_-8px_var(--primary)] ring-white/25' : 'bg-foreground/[0.04] ring-foreground/[0.06] group-hover:bg-primary/10 group-hover:text-primary group-hover:ring-primary/25')}>
                          <n.icon className="h-4 w-4" />
                        </span>
                        {t(n.labelKey)}
                        {n.view === 'community' && unreadBadge('ml-auto')}
                      </button>
                    ))}
                  </div>
                ))}
                {isAdminUser(user) && (
                  <button
                    type="button"
                    onClick={() => navigate('/admin')}
                    className={cn(
                      'group mt-1 flex min-h-12 w-full items-center gap-3 rounded-2xl border px-2.5 py-1.5 text-sm outline-none transition-all duration-200 focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.99] motion-reduce:transition-none',
                      view === 'admin'
                        ? 'border-primary/25 bg-gradient-to-r from-primary/[0.16] to-chart-2/[0.07] font-semibold text-foreground shadow-[0_10px_30px_-18px_var(--primary)]'
                        : 'border-transparent text-muted-foreground hover:bg-foreground/[0.045] hover:text-foreground'
                    )}
                  >
                    <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-[0.7rem] ring-1 ring-inset transition-all duration-200', view === 'admin' ? 'bg-gradient-to-br from-indigo-700 via-indigo-600 to-cyan-700 text-white shadow-[0_8px_20px_-8px_var(--primary)] ring-white/25' : 'bg-foreground/[0.04] ring-foreground/[0.06] group-hover:bg-primary/10 group-hover:text-primary group-hover:ring-primary/25')}>
                      <ShieldCheck className="h-4 w-4" />
                    </span>
                    {t(ADMIN_NAV.labelKey)}
                  </button>
                )}
                {user && (
                  <button
                    type="button"
                    onClick={handleSignOut}
                    className="mt-2 flex min-h-12 w-full items-center gap-3 rounded-2xl border border-transparent px-3 py-2 text-sm font-medium text-destructive outline-none transition-all duration-200 hover:bg-destructive/10 focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.99] motion-reduce:transition-none"
                  >
                    <LogOut className="h-4 w-4" /> {t('nav.signOut')}
                  </button>
                )}
              </div>
            </motion.nav>
          )}
        </header>

        {/* main */}
        <main id="main-content" tabIndex={-1} className="relative w-full min-w-0 flex-1 overflow-x-clip outline-none px-3 pb-48 pt-5 sm:px-4 sm:pt-7 md:px-6 lg:px-6 lg:pb-10">
          <div className="mx-auto max-w-6xl">
            <AnimatePresence mode="wait">
              <motion.div
                key={view}
                initial={reduceMotion ? false : { opacity: 1, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
                transition={{ duration: reduceMotion ? 0 : 0.28, ease: [0.2, 0.8, 0.2, 1] }}
              >
                {/* inner keys: param-only changes remount param-driven views
                    instantly (no exit dance) while view switches animate */}
                {view === 'home' && <HomeView key={`home-${paramsKey}`} user={user} taxonomy={taxonomy} />}
                {view === 'practice' && (
                  <PracticeView
                    key={`practice-${paramsKey}`}
                    taxonomy={taxonomy}
                    loggedIn={!!user}
                    onRequireAuth={requireAuth}
                    initialSubject={route.params.subject}
                    initialChapters={
                      route.params.chapters ? route.params.chapters.split(',').filter(Boolean) : undefined
                    }
                    dailyParam={route.params.daily}
                    retryParam={route.params.retry}
                  />
                )}
                {view === 'pyq' && (
                  <PyqView
                    key={`pyq-${paramsKey}`}
                    yearParam={route.params.year}
                    subjectParam={route.params.subject}
                    chapterParam={route.params.chapter}
                    qidParam={route.params.qid}
                    searchParam={route.params.search}
                    loggedIn={!!user}
                    onRequireAuth={requireAuth}
                  />
                )}
                {view === 'pyq-practice' && (
                  <PyqPracticeView
                    key={`pyq-practice-${paramsKey}`}
                    yearParam={route.params.year}
                    subjectParam={route.params.subject}
                    chapterParam={route.params.chapter}
                    loggedIn={!!user}
                    onRequireAuth={requireAuth}
                  />
                )}
                {view === 'performance' && <PerformanceView onRequireAuth={requireAuth} />}
                {view === 'bookmarks' && <BookmarksView loggedIn={!!user} onRequireAuth={requireAuth} />}
                {view === 'notebook' && <NotebookView />}
                {view === 'revision' && <RevisionView />}
                {view === 'formulas' && <FormulasView taxonomy={taxonomy} />}
                {view === 'mindmaps' && <MindMapsView key={`mindmaps-${paramsKey}`} chapterParam={route.params.chapter} topicParam={route.params.topic} />}
                {view === 'study' && <StudyView />}
                {view === 'planner' && (
                  <PlannerView
                    key={`planner-${paramsKey}`}
                    taxonomy={taxonomy}
                    loggedIn={!!user}
                    initialTab={route.params.tab}
                    onRequireAuth={requireAuth}
                  />
                )}
                {(view === 'login' || view === 'profile' || view === 'settings') && <ProfileView user={user} onUserChange={setUser} />}
                {view === 'mock' && <MockView loggedIn={!!user} authChecked={authChecked} onRequireAuth={requireAuth} />}
                {view === 'peer-rooms' && <PeerRoomsView key={`peer-rooms-${paramsKey}`} user={user} initialCode={route.params.code} />}
                {view === 'peer-group' && <PeerGroupView user={user} onRequireAuth={requireAuth} />}
                {view === 'doubt-solver' && <DoubtSolverView />}
                {view === 'community' && <CommunityView key={`community-${route.params.c ?? 'lobby'}`} user={user} loggedIn={!!user} initialConversationId={route.params.c} onRequireAuth={requireAuth} />}
                {view === 'leaderboard' && <LeaderboardView user={user} onRequireAuth={requireAuth} />}
                {view === 'admin' && <AdminView isAdmin={isAdminUser(user)} />}
                {view === 'about' && <AboutView />}
                {view !== 'home' && view !== 'practice' && view !== 'pyq' && view !== 'pyq-practice' && view !== 'mock' && view !== 'performance' && view !== 'bookmarks' && view !== 'login' && view !== 'profile' && view !== 'settings' && view !== 'admin' && view !== 'community' && view !== 'leaderboard' && view !== 'notebook' && view !== 'revision' && view !== 'formulas' && view !== 'mindmaps' && view !== 'study' && view !== 'planner' && view !== 'peer-rooms' && view !== 'peer-group' && view !== 'doubt-solver' && view !== 'about' && (
                  <div className="surface relative mx-auto max-w-lg overflow-hidden rounded-[1.6rem] border-dashed p-10 text-center sm:p-14">
                    <div aria-hidden="true" className="pointer-events-none absolute -top-20 left-1/2 h-44 w-72 -translate-x-1/2 rounded-full bg-primary/15 blur-3xl" />
                    <h2 className="relative font-display text-2xl font-bold tracking-tight">{t('nav.pageNotFound')}</h2>
                    <Button variant="outline" className="relative mt-6 h-11 rounded-full px-6 transition-all duration-200 hover:-translate-y-px hover:border-primary/40 active:translate-y-0 motion-reduce:transition-none" onClick={() => navigate('/home')}>{t('nav.goHome')}</Button>
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
          </div>
        </main>

        {/* footer (sticky via mt-auto inside the min-h-screen flex column) */}
        <footer className="relative mx-4 mb-5 mt-auto hidden overflow-hidden rounded-[1.4rem] border border-border/70 bg-card/45 py-7 shadow-[0_18px_50px_-28px_rgb(0_0_0/0.5)] ring-1 ring-inset ring-foreground/[0.04] backdrop-blur-xl md:block lg:mx-6">
          <div className="mx-auto flex max-w-6xl flex-wrap items-start justify-between gap-x-10 gap-y-6 px-5 text-xs leading-relaxed text-muted-foreground lg:px-6">
            <div className="max-w-xs space-y-1.5">
              <div className="font-display text-base font-bold tracking-[0.16em] text-foreground">JEE <span className="bg-gradient-to-r from-primary to-chart-2 bg-clip-text text-transparent">NEXUS</span></div>
              <p>{t('nav.footerTagline', { count: taxonomy ? `${taxonomy.reduce((a, s) => a + s.questionCount, 0).toLocaleString('en-IN')} ` : '' })}</p>
              <a href="https://github.com/mayankgit9/jee-nexus" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-primary underline-offset-4 transition-colors hover:text-chart-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                GitHub
              </a>
            </div>
            <div className="grid grid-cols-2 gap-x-10 gap-y-1.5 sm:grid-cols-4">
              {FOOTER_NAV_GROUPS.map((g) => (
                <div key={g.labelKey} className="min-w-[128px]">
                  <div className="mb-2.5 text-[10px] font-bold uppercase tracking-[0.2em] text-foreground/60">{t(g.labelKey)}</div>
                  {g.items.map((n) => (
                    <button key={n.view} type="button" onClick={() => navigate(`/${n.view}`)} className="block rounded-md py-1 text-left outline-none transition-all duration-200 motion-safe:hover:translate-x-0.5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none">
                      {t(n.labelKey)}
                    </button>
                  ))}
                </div>
              ))}
            </div>
            <div className="w-full border-t border-border/50 pt-4 text-[11px] text-muted-foreground/80">
              {t('nav.footerNote')}
            </div>
          </div>
        </footer>
      </div>

      {/* Gemini AI assistant — floating, context-aware, off during tests */}
      <GeminiAssistant />

      {/* command palette (Ctrl/Cmd+K) */}
      {paletteOpen && (
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        user={user}
        taxonomy={taxonomy?.map((s) => ({ key: s.key, name: s.name, questionCount: s.questionCount })) ?? null}
        theme={theme}
        onToggleTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
      />
      )}

      {/* level-up ceremony */}
      <AnimatePresence>
        {ceremony && (
          <LevelUpCeremony level={ceremony.level} onClose={dismiss} />
        )}
      </AnimatePresence>

      {/* mobile bottom tab bar */}
      <nav
        className="fixed inset-x-3 bottom-3 z-40 rounded-[1.6rem] border border-border bg-card shadow-[0_24px_60px_-20px_rgb(0_0_0/0.6)] ring-1 ring-inset ring-foreground/[0.05] sm:inset-x-4 lg:hidden"
        aria-label={t('nav.bottomNav')}
        style={{ marginBottom: 'env(safe-area-inset-bottom)', backgroundColor: 'var(--card)', backdropFilter: 'none', WebkitBackdropFilter: 'none', opacity: 1 }}
      >
        <div className="grid h-[4.25rem] grid-cols-5 gap-1 p-1.5">
          {TAB_NAV.map((tab) => (
            <motion.button
              key={tab.view}
              type="button"
              onClick={() => navigate(`/${tab.view}`)}
              whileTap={{ scale: 0.92 }}
              aria-current={tabActive(tab.view) ? 'page' : undefined}
              className={cn(
                'relative flex min-h-11 flex-col items-center justify-center gap-1 rounded-[1.15rem] text-[10px] font-medium outline-none transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-ring',
                tabActive(tab.view) ? 'font-semibold text-foreground' : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {tabActive(tab.view) && (
                <motion.span
                  layoutId="tab-active-indicator"
                  aria-hidden="true"
                  className="absolute inset-0 rounded-[1.15rem] bg-gradient-to-b from-primary/[0.18] to-chart-2/[0.08] shadow-[inset_0_1px_0_rgb(255_255_255/0.1),0_10px_28px_-16px_var(--primary)] ring-1 ring-inset ring-primary/30"
                  transition={{ type: 'spring', stiffness: 500, damping: 40 }}
                />
              )}
              <span className="relative">
                <tab.icon className={cn('h-5 w-5 transition-all duration-200', tabActive(tab.view) ? 'scale-110 text-primary' : 'motion-safe:group-hover:scale-105')} />
                {tab.view === 'community' && unreadBadge('absolute -right-2.5 -top-1.5')}
              </span>
              <span className="relative max-w-full truncate px-0.5">{t(tab.labelKey)}</span>
            </motion.button>
          ))}
          <motion.button
            type="button"
            onClick={() => setMobileNav((v) => !v)}
            aria-expanded={mobileNav}
            whileTap={{ scale: 0.92 }}
            className="flex min-h-11 flex-col items-center justify-center gap-1 rounded-[1.15rem] text-[10px] font-medium text-muted-foreground outline-none transition-colors duration-200 hover:bg-foreground/[0.04] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <MoreHorizontal className="h-5 w-5" />
            {t('nav.more')}
          </motion.button>
        </div>
      </nav>
    </div>
  )
}
