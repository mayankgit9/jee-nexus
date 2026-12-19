'use client'

// JEE NEXUS 2.0 — application shell (hash-routed SPA)
// Design: labeled grouped sidebar on desktop, bottom tab bar on mobile.
// The old icon-only header strip was unreadable for 12 destinations.
import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Home, Dice5, Library, BarChart3, BookMarked, User, LogIn, LogOut, Moon, Sun, Menu, X,
  ClipboardList, ShieldCheck, MessageSquare, MoreHorizontal, Search, Trophy, ChevronDown,
  RefreshCw, NotebookPen, Sigma, CalendarCheck, ChevronsLeft, ChevronsRight, MonitorPlay, Settings,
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
import { PracticeView } from '@/components/views/PracticeView'
import { PyqView } from '@/components/views/PyqView'
import { PyqPracticeView } from '@/components/views/PyqPracticeView'
import { PerformanceView } from '@/components/views/PerformanceView'
import { BookmarksView } from '@/components/views/BookmarksView'
import { ProfileView } from '@/components/views/ProfileView'
import { MockView } from '@/components/views/MockView'
import { AdminView } from '@/components/views/AdminView'
import { CommunityView } from '@/components/views/CommunityView'
import { LeaderboardView } from '@/components/views/LeaderboardView'
import { NotebookView } from '@/components/views/NotebookView'
import { RevisionView } from '@/components/views/RevisionView'
import { FormulasView } from '@/components/views/FormulasView'
import { StudyView } from '@/components/views/StudyView'
import { CommandPalette } from '@/components/CommandPalette'
import { GeminiAssistant } from '@/components/ai/GeminiAssistant'
import { setAiPage } from '@/lib/aiContext'
import { LevelUpCeremony, useLevelWatch, XPMeter } from '@/components/nexus/Progress'
import type { SessionUser, SubjectKey } from '@/lib/types'
import { useHashRoute, useApi, navigate, api } from '@/lib/client'
import { installOfflineSync } from '@/lib/offline'
import { toast } from '@/hooks/use-toast'
import { ToastAction } from '@/components/ui/toast'
import { cn } from '@/lib/utils'

interface TaxonomySubject {
  key: SubjectKey
  name: string
  icon: string
  questionCount: number
  chapters: { key: string; name: string; unit: string | null; questionCount: number }[]
}

// Grouped navigation — sidebar sections (desktop) and the "More" sheet (mobile)
const NAV_GROUPS: { label: string; items: { view: string; label: string; icon: typeof Home }[] }[] = [
  {
    label: 'Study',
    items: [
      { view: 'home', label: 'Home', icon: Home },
      { view: 'practice', label: 'Practice', icon: Dice5 },
      { view: 'pyq', label: 'PYQ Library', icon: Library },
      { view: 'pyq-practice', label: 'PYQ Practice (CBT)', icon: MonitorPlay },
      { view: 'mock', label: 'Mock Tests', icon: ClipboardList },
    ],
  },
  {
    label: 'Prepare',
    items: [
      { view: 'revision', label: "Today's Revision", icon: RefreshCw },
      { view: 'notebook', label: 'Mistake Notebook', icon: NotebookPen },
      { view: 'formulas', label: 'Formula Cards', icon: Sigma },
      { view: 'study', label: 'Study Planner', icon: CalendarCheck },
    ],
  },
  {
    label: 'Community',
    items: [
      { view: 'community', label: 'Chat Rooms', icon: MessageSquare },
      { view: 'leaderboard', label: 'Leaderboard', icon: Trophy },
    ],
  },
  {
    label: 'Insights',
    items: [
      { view: 'performance', label: 'Performance', icon: BarChart3 },
      { view: 'bookmarks', label: 'Bookmarks', icon: BookMarked },
    ],
  },
]

const ALL_NAV = NAV_GROUPS.flatMap((g) => g.items)

const ADMIN_NAV = { view: 'admin', label: 'Admin', icon: ShieldCheck }

// Mobile bottom tab bar: 4 primary destinations + "More" sheet.
const TAB_NAV = [
  { view: 'home', label: 'Home', icon: Home },
  { view: 'practice', label: 'Practice', icon: Dice5 },
  { view: 'pyq', label: 'PYQ', icon: Library },
  { view: 'community', label: 'Chats', icon: MessageSquare },
] as const

const FOOTER_NAV_GROUPS = NAV_GROUPS

export default function App() {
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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- statsApi.reload is stable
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

  useEffect(() => {
    document.documentElement.className = theme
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
      toast({ title: 'Offline answers synced', description: `${n} attempt${n === 1 ? '' : 's'} saved to your account.` })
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
        ? 'Daily challenge'
        : route.view === 'settings' || route.view === 'profile'
          ? 'Settings'
          : route.view === 'login'
            ? 'Sign in'
            : ALL_NAV.find((n) => n.view === route.view)?.label ??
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
          'flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-bold leading-none text-white shadow-sm',
          extra
        )}
        title={`${chatUnread} unread message${chatUnread === 1 ? '' : 's'}`}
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
    toast({ title: 'Signed out' })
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
        'sticky top-0 hidden h-screen shrink-0 flex-col border-r border-sidebar-border bg-sidebar/80 backdrop-blur-xl transition-[width] duration-200 lg:flex',
        sidebarCollapsed ? 'w-[72px]' : 'w-60'
      )}
      aria-label="Sidebar navigation"
    >
      {/* brand */}
      <div className={cn('flex h-16 items-center gap-2.5 px-4', sidebarCollapsed && 'justify-center px-0')}>
        <button
          type="button"
          onClick={() => navigate('/home')}
          className="group flex items-center gap-2.5"
          aria-label="JEE NEXUS home"
        >
          <span className="relative shrink-0">
            <svg width="30" height="30" viewBox="0 0 32 32" fill="none" aria-hidden="true" className="transition-transform duration-300 group-hover:scale-105">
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
              <span className="whitespace-nowrap font-display text-[15px] font-bold tracking-[0.14em]">JEE NEXUS</span>
              <span className="whitespace-nowrap text-[9px] font-semibold uppercase tracking-[0.22em] text-primary">practice · pyq · cbt</span>
            </span>
          )}
        </button>
      </div>

      {/* grouped nav */}
      <nav className={cn('flex-1 space-y-1 overflow-y-auto px-2.5 pb-4', sidebarCollapsed && 'px-2')} aria-label="Main navigation">
        {NAV_GROUPS.map((group) => (
          <div key={group.label}>
            {!sidebarCollapsed && <div className="nx-sidebar-label">{group.label}</div>}
            {sidebarCollapsed && <div className="mx-auto my-2 h-px w-6 bg-sidebar-border" aria-hidden="true" />}
            {group.items.map((n) => (
              <button
                key={n.view}
                type="button"
                onClick={() => navigate(`/${n.view}`)}
                data-active={view === n.view}
                className={cn('nx-sidebar-item w-full', sidebarCollapsed && 'justify-center px-0')}
                title={sidebarCollapsed ? n.label : undefined}
                aria-current={view === n.view ? 'page' : undefined}
              >
                <n.icon className="h-4 w-4 shrink-0" />
                {!sidebarCollapsed && <span className="flex-1 truncate text-left">{n.label}</span>}
                {n.view === 'community' && !sidebarCollapsed && unreadBadge('ml-auto')}
                {n.view === 'community' && sidebarCollapsed && unreadBadge('absolute right-1 top-1')}
              </button>
            ))}
          </div>
        ))}
        {user?.role === 'admin' && (
          <div>
            {sidebarCollapsed && <div className="mx-auto my-2 h-px w-6 bg-sidebar-border" aria-hidden="true" />}
            <button
              type="button"
              onClick={() => navigate('/admin')}
              data-active={view === 'admin'}
              className={cn('nx-sidebar-item w-full', sidebarCollapsed && 'justify-center px-0')}
              title={sidebarCollapsed ? ADMIN_NAV.label : undefined}
              aria-current={view === 'admin' ? 'page' : undefined}
            >
              <ShieldCheck className="h-4 w-4 shrink-0" />
              {!sidebarCollapsed && <span className="flex-1 truncate text-left">{ADMIN_NAV.label}</span>}
            </button>
          </div>
        )}
      </nav>

      {/* footer: collapse toggle */}
      <div className="border-t border-sidebar-border p-2">
        <button
          type="button"
          onClick={() => setSidebarCollapsed((v) => !v)}
          className="nx-sidebar-item w-full justify-center"
          aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={sidebarCollapsed ? 'Expand' : 'Collapse'}
        >
          {sidebarCollapsed ? <ChevronsRight className="h-4 w-4" /> : <><ChevronsLeft className="h-4 w-4" /><span className="text-xs">Collapse</span></>}
        </button>
      </div>
    </aside>
  )

  return (
    <div className="flex min-h-screen">
      {sidebar}

      <div className="flex min-h-screen min-w-0 flex-1 flex-col">
        {/* top header */}
        <header className="sticky top-0 z-40 border-b border-border/70 bg-background/75 backdrop-blur-xl">
          <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-4 lg:px-6">
            {/* mobile brand + hamburger */}
            <div className="flex items-center gap-2 lg:hidden">
              <button
                type="button"
                onClick={() => setMobileNav(!mobileNav)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
                aria-label="Toggle menu"
              >
                {mobileNav ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
              </button>
              <button type="button" onClick={() => navigate('/home')} className="flex items-center gap-2" aria-label="JEE NEXUS home">
                <svg width="26" height="26" viewBox="0 0 32 32" fill="none" aria-hidden="true">
                  <rect x="1.5" y="1.5" width="29" height="29" rx="8" stroke="var(--primary)" strokeWidth="2" />
                  <path d="M10 21V11h5.2a3.4 3.4 0 0 1 0 6.8H13" stroke="var(--primary)" strokeWidth="2.4" strokeLinecap="round" />
                  <circle cx="22.5" cy="11" r="1.6" fill="var(--subj-mathematics)" />
                  <circle cx="22.5" cy="16" r="1.6" fill="var(--subj-chemistry)" />
                  <circle cx="22.5" cy="21" r="1.6" fill="var(--subj-physics)" />
                </svg>
                <span className="font-display text-sm font-bold tracking-[0.14em]">JEE NEXUS</span>
              </button>
            </div>

            {/* desktop: breadcrumb-lite page label (view name) */}
            <div className="hidden min-w-0 items-center gap-2 lg:flex">
              <span className="truncate text-sm font-medium text-muted-foreground">
                {ALL_NAV.find((n) => n.view === view)?.label ?? (view === 'admin' ? 'Admin' : view === 'settings' ? 'Settings' : view === 'login' || view === 'profile' ? 'Account' : 'JEE NEXUS')}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              {/* 8.0: XP meter — the level grind is always visible */}
              {user && <XPMeter info={info} className="mr-1 hidden sm:block" />}
              {/* command-palette chip — doubles as the Ctrl-K hint */}
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                className="flex h-9 items-center gap-2 rounded-lg border border-border/80 bg-card px-3 text-xs text-muted-foreground shadow-sm transition-colors hover:border-primary/40 hover:text-foreground"
                aria-label="Open command palette (Ctrl+K)"
              >
                <Search className="h-3.5 w-3.5" />
                <span>Search</span>
                <kbd className="ml-1 hidden items-center gap-0.5 rounded border border-border/80 bg-muted/60 px-1.5 py-0.5 font-mono text-[10px] font-medium xl:inline-flex">Ctrl K</kbd>
              </button>
              <Button variant="ghost" size="icon" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
                aria-label="Toggle theme" className="h-9 w-9">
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
                      <Button variant="ghost" size="sm" className="gap-2 pl-1.5 pr-2" aria-label="Account menu">
                        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-br from-primary/35 to-primary/10 text-xs font-bold text-primary ring-1 ring-primary/40">
                          {(user.name ?? user.username)[0].toUpperCase()}
                        </span>
                        <span className="hidden max-w-[110px] truncate sm:inline">{(user.name ?? 'You').split(' ')[0]}</span>
                        <ChevronDown className="hidden h-3.5 w-3.5 text-muted-foreground sm:inline" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-56">
                      <DropdownMenuLabel>
                        <div className="truncate text-sm font-semibold">{user.name || user.username}</div>
                        <div className="truncate text-xs font-normal text-muted-foreground">@{user.username}</div>
                      </DropdownMenuLabel>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onClick={() => navigate('/profile')}>
                        <User className="h-4 w-4" /> Profile &amp; stats
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => navigate('/settings')}>
                        <Settings className="h-4 w-4" /> Settings
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => navigate('/bookmarks')}>
                        <BookMarked className="h-4 w-4" /> Bookmarks
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => navigate('/leaderboard')}>
                        <Trophy className="h-4 w-4" /> Leaderboard
                      </DropdownMenuItem>
                      {user.role === 'admin' && (
                        <DropdownMenuItem onClick={() => navigate('/admin')}>
                          <ShieldCheck className="h-4 w-4" /> Admin console
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onClick={handleSignOut} className="text-destructive focus:text-destructive">
                        <LogOut className="h-4 w-4" /> Sign out
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : (
                  <Button size="sm" onClick={() => navigate('/login')} className="gap-1.5 transition-shadow hover:shadow-[0_0_24px_-6px_var(--primary)]">
                    <LogIn className="h-4 w-4" /> Sign in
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
              className="max-h-[70vh] overflow-y-auto border-t border-border/70 lg:hidden"
              aria-label="Mobile navigation"
            >
              <div className="space-y-1 px-4 py-3">
                {NAV_GROUPS.map((group) => (
                  <div key={group.label}>
                    <div className="nx-sidebar-label">{group.label}</div>
                    {group.items.map((n) => (
                      <button
                        key={n.view}
                        type="button"
                        onClick={() => navigate(`/${n.view}`)}
                        className={cn(
                          'flex min-h-11 w-full items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors',
                          view === n.view
                            ? 'border-primary/25 bg-primary/10 font-semibold text-primary'
                            : 'border-transparent text-muted-foreground hover:bg-muted/60'
                        )}
                      >
                        <n.icon className="h-4 w-4" /> {n.label}
                        {n.view === 'community' && unreadBadge('ml-auto')}
                      </button>
                    ))}
                  </div>
                ))}
                {user?.role === 'admin' && (
                  <button
                    type="button"
                    onClick={() => navigate('/admin')}
                    className={cn(
                      'flex min-h-11 w-full items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors',
                      view === 'admin'
                        ? 'border-primary/25 bg-primary/10 font-semibold text-primary'
                        : 'border-transparent text-muted-foreground hover:bg-muted/60'
                    )}
                  >
                    <ShieldCheck className="h-4 w-4" /> {ADMIN_NAV.label}
                  </button>
                )}
                {user && (
                  <button
                    type="button"
                    onClick={handleSignOut}
                    className="flex min-h-11 w-full items-center gap-2 rounded-lg border border-transparent px-3 py-2 text-sm text-destructive transition-colors hover:bg-destructive/10"
                  >
                    <LogOut className="h-4 w-4" /> Sign out
                  </button>
                )}
              </div>
            </motion.nav>
          )}
        </header>

        {/* main */}
        <main className="relative flex-1 px-4 py-7 pb-28 md:px-6 md:pb-8">
          <div className="mx-auto max-w-6xl">
            <AnimatePresence mode="wait">
              <motion.div
                key={view}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
              >
                {/* inner keys: param-only changes remount param-driven views
                    instantly (no exit dance) while view switches animate */}
                {view === 'home' && <HomeView key={`home-${paramsKey}`} user={user} taxonomy={taxonomy} />}
                {view === 'practice' && (
                  <PracticeView
                    key={`practice-${paramsKey}`}
                    taxonomy={taxonomy}
                    loggedIn={!!user}
                    onRequireAuth={() => navigate('/login')}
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
                    loggedIn={!!user}
                    onRequireAuth={() => navigate('/login')}
                  />
                )}
                {view === 'pyq-practice' && (
                  <PyqPracticeView
                    key={`pyq-practice-${paramsKey}`}
                    yearParam={route.params.year}
                    subjectParam={route.params.subject}
                    chapterParam={route.params.chapter}
                    loggedIn={!!user}
                    onRequireAuth={() => navigate('/login')}
                  />
                )}
                {view === 'performance' && <PerformanceView onRequireAuth={() => navigate('/login')} />}
                {view === 'bookmarks' && <BookmarksView loggedIn={!!user} onRequireAuth={() => navigate('/login')} />}
                {view === 'notebook' && <NotebookView />}
                {view === 'revision' && <RevisionView />}
                {view === 'formulas' && <FormulasView taxonomy={taxonomy} />}
                {view === 'study' && <StudyView />}
                {(view === 'login' || view === 'profile' || view === 'settings') && <ProfileView user={user} onUserChange={setUser} />}
                {view === 'mock' && <MockView loggedIn={!!user} onRequireAuth={() => navigate('/login')} />}
                {view === 'community' && <CommunityView user={user} loggedIn={!!user} onRequireAuth={() => navigate('/login')} />}
                {view === 'leaderboard' && <LeaderboardView user={user} onRequireAuth={() => navigate('/login')} />}
                {view === 'admin' && <AdminView isAdmin={user?.role === 'admin'} />}
                {view !== 'home' && view !== 'practice' && view !== 'pyq' && view !== 'pyq-practice' && view !== 'mock' && view !== 'performance' && view !== 'bookmarks' && view !== 'login' && view !== 'profile' && view !== 'settings' && view !== 'admin' && view !== 'community' && view !== 'leaderboard' && view !== 'notebook' && view !== 'revision' && view !== 'formulas' && view !== 'study' && (
                  <div className="mx-auto max-w-lg rounded-2xl border border-dashed border-border bg-card p-10 text-center shadow-sm">
                    <h2 className="text-lg font-semibold">Page not found</h2>
                    <Button variant="outline" className="mt-4" onClick={() => navigate('/home')}>Go home</Button>
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
          </div>
        </main>

        {/* footer (sticky via mt-auto inside the min-h-screen flex column) */}
        <footer className="relative mt-auto hidden border-t border-border/70 bg-card/50 py-5 md:block">
          <div className="mx-auto flex max-w-6xl flex-wrap items-start justify-between gap-x-8 gap-y-4 px-4 md:px-6 text-xs text-muted-foreground">
            <div className="max-w-xs space-y-1.5">
              <div className="font-display text-sm font-bold tracking-[0.14em] text-foreground">JEE NEXUS</div>
              <p>Free JEE Main practice · {taxonomy ? `${taxonomy.reduce((a, s) => a + s.questionCount, 0).toLocaleString('en-IN')} ` : ''}previous-year questions (2019–2026) with detailed solutions and true NTA-style CBT.</p>
              <a href="https://github.com/mayankgit9/jee-nexus" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                GitHub
              </a>
            </div>
            <div className="grid grid-cols-2 gap-x-10 gap-y-1.5 sm:grid-cols-4">
              {FOOTER_NAV_GROUPS.map((g) => (
                <div key={g.label} className="min-w-[128px]">
                  <div className="mb-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-foreground/70">{g.label}</div>
                  {g.items.map((n) => (
                    <button key={n.view} type="button" onClick={() => navigate(`/${n.view}`)} className="block py-0.5 transition-colors hover:text-foreground">
                      {n.label}
                    </button>
                  ))}
                </div>
              ))}
            </div>
            <div className="w-full border-t border-border/60 pt-3 text-[11px] sm:w-auto sm:border-none sm:pt-0">
              Not affiliated with NTA · solutions are original and marked AI-generated until expert-verified
            </div>
          </div>
        </footer>
      </div>

      {/* Gemini AI assistant — floating, context-aware, off during tests */}
      <GeminiAssistant />

      {/* command palette (Ctrl/Cmd+K) */}
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        user={user}
        taxonomy={taxonomy?.map((s) => ({ key: s.key, name: s.name, questionCount: s.questionCount })) ?? null}
        theme={theme}
        onToggleTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
      />

      {/* level-up ceremony */}
      <AnimatePresence>
        {ceremony && (
          <LevelUpCeremony level={ceremony.level} onClose={dismiss} />
        )}
      </AnimatePresence>

      {/* mobile bottom tab bar */}
      <nav
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border/70 bg-background/85 backdrop-blur-xl lg:hidden"
        aria-label="Bottom navigation"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <div className="grid h-16 grid-cols-5">
          {TAB_NAV.map((t) => (
            <motion.button
              key={t.view}
              type="button"
              onClick={() => navigate(`/${t.view}`)}
              whileTap={{ scale: 0.92 }}
              className={cn(
                'relative flex flex-col items-center justify-center gap-1 text-[10px] font-medium transition-colors',
                tabActive(t.view) ? 'text-primary' : 'text-muted-foreground'
              )}
            >
              {tabActive(t.view) && (
                <motion.span
                  layoutId="tab-active-indicator"
                  className="absolute inset-x-0 top-0 flex justify-center"
                  transition={{ type: 'spring', stiffness: 500, damping: 40 }}
                >
                  <span className="h-0.5 w-10 rounded-full bg-primary" />
                </motion.span>
              )}
              <span className="relative">
                <t.icon className={cn('h-5 w-5 transition-transform', tabActive(t.view) && 'scale-110')} />
                {t.view === 'community' && unreadBadge('absolute -right-2.5 -top-1.5')}
              </span>
              {t.label}
            </motion.button>
          ))}
          <motion.button
            type="button"
            onClick={() => setMobileNav(true)}
            whileTap={{ scale: 0.92 }}
            className="flex flex-col items-center justify-center gap-1 text-[10px] font-medium text-muted-foreground"
          >
            <MoreHorizontal className="h-5 w-5" />
            More
          </motion.button>
        </div>
      </nav>
    </div>
  )
}
