'use client'

// JEE NEXUS — profile + auth view (username + password auth, optional recovery email)
// Auth rework 2026-11-28: sign-in identity is a USERNAME (3-20 chars, [a-z0-9_.-],
// case-insensitive at the backend). Email is OPTIONAL and exists purely for
// self-recovery ("forgot username" / "forgot password") — no SMTP on this
// deployment, so tokens are verified by username+email match and shown inline.
import { useEffect, useState } from 'react'
import { AnimatePresence, motion, useAnimationControls, useReducedMotion } from 'framer-motion'
import {
  AtSign,
  Check,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  Eye,
  EyeOff,
  Flag,
  Info,
  KeyRound,
  LifeBuoy,
  Lock,
  LogOut,
  Mail,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { SessionUser } from '@/lib/types'
import { api } from '@/lib/client'
import { GeminiSettings } from '@/components/ai/GeminiSettings'
import { RichProfile } from '@/components/views/RichProfile'
import { toast } from '@/hooks/use-toast'
import { useLanguage } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { isAdminUser } from '@/lib/adminAccess'

type AuthMode = 'login' | 'signup' | 'recover' | 'reset'

// Elevation: theme-aware card surface — in light mode this is warm paper,
// in dark mode the same tokens resolve to the elevated blue-slate card.
// (globals.css owns the token values; the Card component supplies bg-card.)
const SURFACE =
  "relative overflow-hidden rounded-[2rem] border-border/70 bg-card text-card-foreground shadow-[var(--shadow-pop)] before:absolute before:inset-x-10 before:top-0 before:z-10 before:h-px before:bg-gradient-to-r before:from-transparent before:via-subj-physics/70 before:to-transparent before:content-['']"
const CTA_GLOW = 'bg-[image:var(--nx-grad)] text-white shadow-[0_14px_34px_-14px] shadow-primary/70 hover:brightness-110'

// Mirrors the backend's signup rules so the live hint fires before submit.
const USERNAME_RE = /^[a-z0-9_.-]{3,20}$/
const RESERVED = new Set([
  'admin', 'administrator', 'lobby', 'general', 'support', 'root', 'system',
  'mod', 'moderator', 'official', 'jeenexus', 'jee-nexus',
])

const EASE: [number, number, number, number] = [0.2, 0.8, 0.2, 1]

interface MyReport {
  id: string
  reason: string
  status: string
  createdAt: string
  question: { publicId: string; year: number | null; snippet: string }
}

type UsernameState = 'empty' | 'invalid' | 'reserved' | 'ok'

function usernameState(raw: string): UsernameState {
  const v = raw.trim()
  if (!v) return 'empty'
  const lower = v.toLowerCase()
  if (!USERNAME_RE.test(lower)) return 'invalid'
  if (RESERVED.has(lower)) return 'reserved'
  return 'ok'
}

const USERNAME_HINTS: Record<UsernameState, { text: string; className: string; icon: boolean }> = {
  empty: { text: '3-20 characters · lowercase a-z, 0-9, dot, dash, underscore', className: 'text-muted-foreground', icon: false },
  invalid: { text: 'Use 3-20 lowercase characters: a-z, 0-9, dot, dash or underscore', className: 'text-destructive', icon: false },
  reserved: { text: 'That username is reserved — pick another', className: 'text-amber-700 dark:text-amber-400', icon: false },
  ok: { text: 'Valid format — checked against existing accounts on submit', className: 'text-primary', icon: true },
}

function pwStrength(pw: string): { score: 0 | 1 | 2 | 3; label: string; bar: string } {
  if (!pw) return { score: 0, label: 'At least 8 characters', bar: 'bg-border' }
  if (pw.length < 8) return { score: 1, label: 'Too short — use at least 8 characters', bar: 'bg-rose-500' }
  const varied = /[a-zA-Z]/.test(pw) && (/\d/.test(pw) || /[^a-zA-Z0-9]/.test(pw))
  if (pw.length >= 10 && varied) return { score: 3, label: 'Strong password', bar: 'bg-primary' }
  return { score: 2, label: 'Okay — add numbers or symbols to strengthen it', bar: 'bg-amber-500' }
}

/** Masks a recovery email for display: ab••••@domain.tld */
function maskEmail(email: string): string {
  const at = email.indexOf('@')
  if (at <= 0) return email
  const local = email.slice(0, at)
  const head = local.slice(0, 2)
  const dots = Math.max(2, Math.min(5, local.length - head.length))
  return `${head}${'•'.repeat(dots)}${email.slice(at)}`
}

// 44px-tall password show/hide toggle (brief: min touch target).
function PwToggle({ show, onToggle }: { show: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={show ? 'Hide password' : 'Show password'}
      title={show ? 'Hide password' : 'Show password'}
      className="absolute right-1 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
    >
      {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
    </button>
  )
}

// Official multicolour "G" mark (inline SVG, no external asset).
function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" aria-hidden="true">
      <path fill="#4285F4" d="M23.5 12.3c0-.9-.1-1.5-.3-2.2H12v4.3h6.5c-.1 1.1-.8 2.7-2.4 3.8l3.7 2.9c2.3-2.1 3.7-5.1 3.7-8.8z" />
      <path fill="#34A853" d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.7-2.9c-1 .7-2.4 1.2-4.2 1.2-3.2 0-5.9-2.1-6.8-5L1.3 17.3C3.3 21.3 7.3 24 12 24z" />
      <path fill="#FBBC05" d="M5.2 14.4c-.2-.7-.4-1.5-.4-2.4s.1-1.7.4-2.4L1.3 6.7C.5 8.3 0 10.1 0 12s.5 3.7 1.3 5.3l3.9-2.9z" />
      <path fill="#EA4335" d="M12 4.7c1.8 0 3 .8 3.7 1.4l3.3-3.2C17.9 1.1 15.2 0 12 0 7.3 0 3.3 2.7 1.3 6.7l3.9 2.9c.9-2.8 3.6-4.9 6.8-4.9z" />
    </svg>
  )
}

export function ProfileView({ user, onUserChange }: { user: SessionUser | null; onUserChange: (u: SessionUser | null) => void }) {
  const { t } = useLanguage()
  const reduce = useReducedMotion() ?? false
  const shake = useAnimationControls()

  const [mode, setMode] = useState<AuthMode>('login')
  const [authError, setAuthError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [showPw, setShowPw] = useState(false)

  // login
  const [lgUsername, setLgUsername] = useState('')
  const [lgPassword, setLgPassword] = useState('')
  // signup
  const [suUsername, setSuUsername] = useState('')
  const [suPassword, setSuPassword] = useState('')
  const [suEmail, setSuEmail] = useState('')
  const [suName, setSuName] = useState('')
  // recovery — forgot username
  const [fuEmail, setFuEmail] = useState('')
  const [fuResult, setFuResult] = useState<string[] | null>(null)
  // recovery — forgot password
  const [fpUsername, setFpUsername] = useState('')
  const [fpEmail, setFpEmail] = useState('')
  const [fpNote, setFpNote] = useState<string | null>(null)
  // reset (token held in state, never displayed)
  const [resetToken, setResetToken] = useState('')
  const [rsPassword, setRsPassword] = useState('')
  // reports
  const [myReports, setMyReports] = useState<MyReport[] | null>(null)
  const [reportsOpen, setReportsOpen] = useState(false)

  const dur = reduce ? 0 : 0.25
  const stagger = reduce ? 0 : 0.045
  const reveal = (i: number) => ({
    initial: { opacity: 0, y: 8 },
    animate: { opacity: 1, y: 0 },
    transition: { duration: dur, ease: EASE, delay: i * stagger },
  })

  const goTo = (m: AuthMode) => {
    setAuthError(null)
    if (m === 'login' || m === 'signup') {
      setFuResult(null)
      setFpNote(null)
    }
    setMode(m)
  }

  // After a sign-in detour (e.g. "Generate detailed solution" on a PYQ),
  // return to the exact question instead of stranding the user on profile.
  const returnToSaved = () => {
    try {
      const h = sessionStorage.getItem('nx.returnTo')
      sessionStorage.removeItem('nx.returnTo')
      if (h && h.startsWith('#/') && !h.startsWith('#/login') && !h.startsWith('#/profile')) {
        window.location.hash = h
        return true
      }
    } catch { /* private mode */ }
    return false
  }

  const fail = (msg: string, doShake = false) => {
    setAuthError(msg)
    if (doShake && !reduce) {
      void shake.start({ x: [0, -10, 10, -7, 7, -3, 3, 0], transition: { duration: 0.4, ease: EASE } })
    }
  }

  // Google Sign-In return: /#/profile?authError=<code> or ?google=1
  useEffect(() => {
    const hash = window.location.hash
    const q = hash.includes('?') ? new URLSearchParams(hash.slice(hash.indexOf('?') + 1)) : null
    if (!q) return
    const err = q.get('authError')
    if (err) {
      setAuthError(
        err === 'google_not_configured' ? t('auth.googleNotConfigured')
        : err === 'google_cancelled' ? t('auth.googleCancelled')
        : t('auth.googleFailed')
      )
      window.history.replaceState(null, '', '#/profile')
    } else if (q.get('google') === '1') {
      toast({ title: t('auth.googleWelcome') })
      let saved: string | null = null
      try {
        saved = sessionStorage.getItem('nx.returnTo')
        sessionStorage.removeItem('nx.returnTo')
      } catch { /* private mode */ }
      window.history.replaceState(null, '', saved && saved.startsWith('#/') ? saved : '#/profile')
      if (saved) window.dispatchEvent(new HashChangeEvent('hashchange'))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const googleButton = (
    <>
      <div className="flex items-center gap-3" aria-hidden="true">
        <span className="h-px flex-1 bg-border/70" />
        <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t('auth.or')}</span>
        <span className="h-px flex-1 bg-border/70" />
      </div>
      <a
        href="/api/auth/google"
        className="flex h-12 w-full items-center justify-center gap-3 rounded-full border border-border/80 bg-background/70 text-[15px] font-semibold text-foreground backdrop-blur transition hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 active:scale-[0.98]"
      >
        <GoogleMark />
        {t('auth.google')}
      </a>
    </>
  )

  const loadReports = async () => {
    try {
      const r = await api<{ reports: MyReport[] }>('/api/reports')
      setMyReports(r.reports)
    } catch {
      setMyReports([])
    }
  }

  // ---------- signed in: profile ----------
  if (user) {
    const logout = async () => {
      await api('/api/auth/logout').catch(() => {})
      onUserChange(null)
      setReportsOpen(false)
      setMyReports(null)
      toast({ title: 'Signed out' })
    }
    const initial = (user.name || user.username || '?').trim()[0]?.toUpperCase() ?? '?'
    return (
      <div className="mx-auto w-full min-w-0 max-w-3xl space-y-4">
        <RichProfile user={user} />
        <motion.div className="mx-auto w-full min-w-0 max-w-lg" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: dur, ease: EASE }}>
          <Card className={cn('overflow-hidden', SURFACE)}>
            <CardHeader className="relative overflow-hidden bg-gradient-to-br from-primary/[0.13] via-transparent to-subj-physics/[0.09] pb-2 pt-8 text-center">
              <div aria-hidden className="pointer-events-none absolute -top-16 left-1/2 h-36 w-64 -translate-x-1/2 rounded-full bg-primary/15 blur-3xl" />
              <motion.div
                initial={{ scale: 0.92, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ duration: dur, ease: EASE }}
                className="relative mx-auto flex size-20 items-center justify-center rounded-full bg-[image:var(--nx-grad)] shadow-[0_20px_44px_-16px] shadow-primary/80 ring-4 ring-background/60"
              >
                <span className="font-display text-3xl font-bold text-white">{initial}</span>
              </motion.div>
              <CardTitle className="relative mt-3 break-words font-display text-[1.7rem] tracking-tight">{user.name ?? 'Student'}</CardTitle>
              <div className="mt-1.5 flex min-w-0 flex-wrap items-center justify-center gap-2">
                <Badge className="gap-1 rounded-full border-primary/40 bg-primary/15 px-3 py-1 font-mono text-primary backdrop-blur">
                  <AtSign className="h-3 w-3" />
                  {user.username}
                </Badge>
                {isAdminUser(user) && (
                  <Badge className="gap-1 rounded-full border-amber-500/45 bg-amber-500/[0.13] px-3 py-1 text-amber-700 backdrop-blur dark:text-amber-200">
                    <ShieldCheck className="h-3 w-3" /> Administrator
                  </Badge>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-3.5 px-5 pb-6 sm:px-7">
              <motion.div {...reveal(0)} className="space-y-2 rounded-[1.4rem] border border-border/70 bg-background/50 px-5 py-4 text-sm backdrop-blur">
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">Account</span>
                  <span>Username + password</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">Role</span>
                  <span className="capitalize">{user.role}</span>
                </div>
              </motion.div>

              {/* Recovery email — read-only: there is no profile-update endpoint,
                  emails can only be set during signup (honest UX, no fake forms). */}
              <motion.div {...reveal(1)} className="rounded-[1.4rem] border border-border/70 bg-background/50 px-5 py-4 text-sm backdrop-blur">
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <span className="flex shrink-0 items-center gap-2 text-muted-foreground">
                    <Mail className="h-4 w-4 text-primary" /> Recovery email
                  </span>
                  <span className="truncate font-mono text-xs" title={user.email ?? 'No recovery email on file'}>
                    {user.email ? maskEmail(user.email) : 'Not set'}
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                  {user.email
                    ? 'Used only to recover your account — never shown publicly. Read-only: recovery emails are set during signup.'
                    : 'Read-only here — a recovery email can only be set during signup. Without one, username/password self-recovery is unavailable.'}
                </p>
              </motion.div>

              <motion.div {...reveal(2)}>
                <button
                  type="button"
                  className="flex min-h-[52px] w-full items-center justify-between rounded-[1.4rem] border border-border/70 bg-background/50 px-5 py-3 text-sm backdrop-blur transition hover:border-primary/45 hover:bg-primary/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                  onClick={() => {
                    const next = !reportsOpen
                    setReportsOpen(next)
                    if (next && myReports === null) loadReports()
                  }}
                >
                  <span className="flex items-center gap-2">
                    <Flag className="h-4 w-4 text-primary" /> My question reports
                  </span>
                  {reportsOpen ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
                </button>
              </motion.div>
              {reportsOpen && (
                <motion.div {...reveal(3)} className="rounded-[1.4rem] border border-border/70 bg-background/50 px-5 py-4 backdrop-blur">
                  {myReports === null && <p className="text-xs text-muted-foreground" role="status">{t('common.loading')}</p>}
                  {myReports !== null && myReports.length === 0 && (
                    <p className="text-xs text-muted-foreground">
                      No reports yet. Spot a wrong answer or missing diagram? Use “Report an issue” on any question — you can track its status here.
                    </p>
                  )}
                  {myReports !== null && myReports.length > 0 && (
                    <ul className="space-y-2.5">
                      {myReports.map((r) => (
                        <li key={r.id} className="rounded-2xl border border-border/60 bg-card/60 px-3.5 py-3 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium">{r.reason.replace(/_/g, ' ')}</span>
                            <Badge variant={r.status === 'resolved' ? 'secondary' : 'outline'}
                              className={cn('text-[10px]', r.status === 'open' && 'border-amber-500/40 text-amber-700 dark:text-amber-400', r.status === 'resolved' && 'text-emerald-700 dark:text-emerald-400')}>
                              {r.status}
                            </Badge>
                          </div>
                          <p className="mt-1 line-clamp-2 text-muted-foreground">
                            {r.question.year != null && `JEE ${r.question.year} · `}{r.question.snippet}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </motion.div>
              )}
              <motion.div {...reveal(4)}>
                <GeminiSettings />
              </motion.div>
              <motion.div {...reveal(5)} whileTap={{ scale: 0.97 }} whileHover={reduce ? undefined : { y: -1 }}>
                <Button variant="outline" className="h-12 w-full rounded-full border-rose-500/35 bg-rose-500/[0.05] text-rose-700 backdrop-blur hover:bg-rose-500/[0.12] hover:text-rose-800 dark:text-rose-300 dark:hover:text-rose-200" onClick={logout}>
                  <LogOut className="mr-2 h-4 w-4" /> Sign out
                </Button>
              </motion.div>
            </CardContent>
          </Card>
        </motion.div>
      </div>
    )
  }

  // ---------- signed out: auth ----------
  const submitLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!lgUsername.trim() || !lgPassword) return
    setBusy(true)
    setAuthError(null)
    try {
      const r = await api<{ user: SessionUser }>('/api/auth/login', { username: lgUsername.trim(), password: lgPassword })
      onUserChange(r.user)
      const display = r.user.name?.split(' ')[0] || r.user.username
      toast({ title: `Welcome back, ${display}!` })
      returnToSaved()
      setLgPassword('')
      setShowPw(false)
    } catch (err) {
      fail((err as Error).message || 'Invalid username or password', true) // 401 → shake
    } finally {
      setBusy(false)
    }
  }

  const submitSignup = async (e: React.FormEvent) => {
    e.preventDefault()
    const uState = usernameState(suUsername)
    if (uState === 'empty') return fail('Pick a username first')
    if (uState === 'invalid') return fail('Username must be 3-20 characters: a-z, 0-9, dot, dash or underscore')
    if (uState === 'reserved') return fail('That username is reserved — pick another')
    if (suPassword.length < 8) return fail('Password must be at least 8 characters')
    setBusy(true)
    setAuthError(null)
    try {
      const payload: { username: string; password: string; email?: string; name?: string } = {
        username: suUsername.trim(),
        password: suPassword,
      }
      if (suEmail.trim()) payload.email = suEmail.trim()
      if (suName.trim()) payload.name = suName.trim() // backend defaults to the username
      const r = await api<{ user: SessionUser }>('/api/auth/signup', payload)
      onUserChange(r.user)
      toast({ title: 'Account created', description: `Signed in as @${r.user.username} — your attempts and progress are now tracked.` })
      returnToSaved()
      setSuPassword('')
      setShowPw(false)
    } catch (err) {
      fail((err as Error).message || 'Could not create the account')
    } finally {
      setBusy(false)
    }
  }

  const submitForgotUsername = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setAuthError(null)
    setFuResult(null)
    try {
      const r = await api<{ ok: boolean; usernames?: string[] }>('/api/auth/recover', { mode: 'username', email: fuEmail.trim() })
      setFuResult(r.usernames ?? [])
    } catch (err) {
      fail((err as Error).message || 'Could not look up that email')
    } finally {
      setBusy(false)
    }
  }

  const submitForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setAuthError(null)
    setFpNote(null)
    try {
      const r = await api<{ ok: boolean; resetToken?: string; note?: string }>('/api/auth/recover', {
        mode: 'password',
        username: fpUsername.trim(),
        email: fpEmail.trim(),
      })
      if (r.resetToken) {
        setResetToken(r.resetToken) // kept in state, never rendered
        setFpNote(r.note ?? null)
        setMode('reset') // inline transition within AnimatePresence
      } else {
        setFpNote(r.note ?? 'If that username and email match an account, a reset token was generated.')
      }
    } catch (err) {
      fail((err as Error).message || 'Could not verify that username and email')
    } finally {
      setBusy(false)
    }
  }

  const submitReset = async (e: React.FormEvent) => {
    e.preventDefault()
    if (rsPassword.length < 8) return fail('Password must be at least 8 characters')
    setBusy(true)
    setAuthError(null)
    try {
      await api('/api/auth/reset', { token: resetToken, password: rsPassword })
      // Reset signs the user in server-side — refresh session state, then hand it up.
      const me = await api<{ user: SessionUser | null }>('/api/auth/me')
      onUserChange(me.user)
      toast({ title: 'Password updated', description: 'You are signed in.' })
      returnToSaved()
      setRsPassword('')
      setShowPw(false)
    } catch (err) {
      fail((err as Error).message || 'Could not update the password')
    } finally {
      setBusy(false)
    }
  }

  const titles: Record<AuthMode, string> = {
    login: 'Welcome back',
    signup: 'Create your free account',
    recover: 'Account recovery',
    reset: 'Set a new password',
  }
  const subtitles: Record<AuthMode, string> = {
    login: 'Sign in with your username to resume your streak.',
    signup: 'Track attempts, accuracy and bookmarks — free forever.',
    recover: 'Forgot your username or password? Recovery is admin-assisted for security.',
    reset: fpNote ?? 'Choose a new password for your account.',
  }
  const headerIcons: Record<AuthMode, typeof KeyRound> = {
    login: KeyRound,
    signup: Sparkles,
    recover: LifeBuoy,
    reset: KeyRound,
  }
  const HeaderIcon = headerIcons[mode]

  const suState = usernameState(suUsername)
  const suHint = USERNAME_HINTS[suState]
  const strength = pwStrength(mode === 'reset' ? rsPassword : suPassword)

  const submitLabel =
    busy
      ? mode === 'login' ? 'Signing in…' : mode === 'signup' ? 'Creating account…' : 'Please wait…'
      : mode === 'login' ? 'Sign in' : mode === 'signup' ? 'Create account' : 'Update password'

  return (
    <div className="mx-auto grid w-full min-w-0 max-w-lg grid-cols-[minmax(0,1fr)] items-start gap-5 [&>*]:min-w-0 lg:max-w-6xl lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <AnimatePresence mode="wait">
        <motion.div
          key={mode}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: dur, ease: EASE }}
        >
          {/* shake wrapper — 401-style auth failures rattle the card */}
          <motion.div animate={shake}>
            <Card className={cn('overflow-hidden', SURFACE)}>
              <CardHeader className="relative overflow-hidden bg-gradient-to-br from-primary/[0.13] via-transparent to-subj-physics/[0.09] pb-2 pt-8 text-center">
                <div aria-hidden className="pointer-events-none absolute -top-16 left-1/2 h-36 w-64 -translate-x-1/2 rounded-full bg-primary/15 blur-3xl" />
                <div aria-hidden className="pointer-events-none absolute -right-10 top-6 size-24 rounded-full bg-amber-400/10 blur-2xl" />
                <div className="relative mx-auto flex size-[4.25rem] items-center justify-center rounded-[1.5rem] bg-[image:var(--nx-grad)] shadow-[0_20px_44px_-16px] shadow-primary/80 ring-1 ring-inset ring-white/25">
                  <HeaderIcon className="h-8 w-8 text-white" />
                </div>
                <CardTitle className="relative mt-4 font-display text-[1.75rem] tracking-tight">{titles[mode]}</CardTitle>
                <p className="relative mx-auto max-w-sm text-sm leading-relaxed text-muted-foreground">{subtitles[mode]}</p>
              </CardHeader>
              <CardContent className="px-5 pb-6 pt-4 sm:px-7">
                {/* ---------- LOGIN ---------- */}
                {mode === 'login' && (
                  <form onSubmit={submitLogin} className="space-y-4">
                    <motion.div {...reveal(0)} className="space-y-1.5">
                      <Label className="text-[13px] font-medium" htmlFor="auth-username">Username</Label>
                      <div className="relative">
                        <AtSign className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-primary" />
                        <Input
                          id="auth-username"
                          value={lgUsername}
                          onChange={(e) => setLgUsername(e.target.value)}
                          placeholder="your_username"
                          autoComplete="username"
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          required
                          className="h-12 rounded-2xl border-border/80 bg-background/60 backdrop-blur placeholder:text-muted-foreground/70 pl-11"
                        />
                      </div>
                    </motion.div>
                    <motion.div {...reveal(1)} className="space-y-1.5">
                      <Label className="text-[13px] font-medium" htmlFor="auth-password">Password</Label>
                      <div className="relative">
                        <Lock className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-primary" />
                        <Input
                          id="auth-password"
                          type={showPw ? 'text' : 'password'}
                          value={lgPassword}
                          onChange={(e) => setLgPassword(e.target.value)}
                          placeholder="••••••••"
                          autoComplete="current-password"
                          required
                          className="h-12 rounded-2xl border-border/80 bg-background/60 backdrop-blur placeholder:text-muted-foreground/70 pl-11 pr-12"
                        />
                        <PwToggle show={showPw} onToggle={() => setShowPw((v) => !v)} />
                      </div>
                    </motion.div>
                    <AnimatePresence initial={false}>
                      {authError && (
                        <motion.div
                          key="login-error"
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: 'auto' }}
                          exit={{ opacity: 0, height: 0 }}
                          className="overflow-hidden"
                        >
                          <div className="flex items-start gap-2.5 rounded-2xl border border-rose-500/35 bg-rose-500/[0.09] px-4 py-3 text-sm font-medium text-rose-700 dark:text-rose-200">
                            <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                            <span className="min-w-0 break-words">{authError}</span>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                    <motion.div {...reveal(2)} whileTap={{ scale: 0.97 }} whileHover={reduce ? undefined : { y: -1 }}>
                      <Button type="submit" className={cn('h-12 w-full rounded-full text-[15px]', CTA_GLOW)} disabled={busy}>
                        {submitLabel}
                      </Button>
                    </motion.div>
                    <motion.div {...reveal(3)} className="space-y-4">
                      {googleButton}
                    </motion.div>
                    <motion.div {...reveal(4)} className="pt-1 text-center">
                      <button
                        type="button"
                        className="inline-flex min-h-10 items-center rounded-full px-3 text-sm text-muted-foreground transition hover:bg-primary/[0.08] hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                        onClick={() => goTo('recover')}
                      >
                        Forgot username or password?
                      </button>
                    </motion.div>
                  </form>
                )}

                {/* ---------- SIGNUP ---------- */}
                {mode === 'signup' && (
                  <form onSubmit={submitSignup} className="space-y-4">
                    <motion.div {...reveal(0)} className="space-y-1.5">
                      <Label className="text-[13px] font-medium" htmlFor="su-username">Username</Label>
                      <div className="relative">
                        <AtSign className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-primary" />
                        <Input
                          id="su-username"
                          value={suUsername}
                          onChange={(e) => setSuUsername(e.target.value)}
                          placeholder="e.g. physics_wizard"
                          autoComplete="username"
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          required
                          aria-invalid={suState === 'invalid' || suState === 'reserved'}
                          className={cn('h-12 rounded-2xl border-border/80 bg-background/60 backdrop-blur placeholder:text-muted-foreground/70 pl-11', suState === 'ok' && 'border-primary/60 ring-4 ring-primary/12')}
                        />
                      </div>
                      <p className={cn('flex items-center gap-1 text-xs', suHint.className)}>
                        {suHint.icon && <Check className="h-3.5 w-3.5 shrink-0" />}
                        {suHint.text}
                      </p>
                    </motion.div>

                    <motion.div {...reveal(1)} className="space-y-1.5">
                      <div className="relative">
                        <Lock className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-primary" />
                        <Input
                          id="su-password"
                          type={showPw ? 'text' : 'password'}
                          value={suPassword}
                          onChange={(e) => setSuPassword(e.target.value)}
                          placeholder="Password (min 8 characters)"
                          autoComplete="new-password"
                          required
                          className="h-12 rounded-2xl border-border/80 bg-background/60 backdrop-blur placeholder:text-muted-foreground/70 pl-11 pr-12"
                        />
                        <PwToggle show={showPw} onToggle={() => setShowPw((v) => !v)} />
                      </div>
                      {suPassword && (
                        <div className="space-y-1">
                          <div className="flex gap-1">
                            {[1, 2, 3].map((seg) => (
                              <span
                                key={seg}
                                className={cn(
                                  'h-1.5 flex-1 rounded-full transition-colors duration-300',
                                  strength.score >= seg ? strength.bar : 'bg-border'
                                )}
                              />
                            ))}
                          </div>
                          <p className="text-xs text-muted-foreground">{strength.label}</p>
                        </div>
                      )}
                    </motion.div>

                    <motion.div {...reveal(2)} className="space-y-1.5">
                      <Label className="text-[13px] font-medium" htmlFor="su-email">
                        Email <span className="font-normal text-muted-foreground">(optional)</span>
                      </Label>
                      <div className="relative">
                        <Mail className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-primary" />
                        <Input
                          id="su-email"
                          type="email"
                          value={suEmail}
                          onChange={(e) => setSuEmail(e.target.value)}
                          placeholder="Optional — only used to recover your account if you forget your username or password"
                          autoComplete="email"
                          className="h-12 rounded-2xl border-border/80 bg-background/60 backdrop-blur placeholder:text-muted-foreground/70 pl-11"
                        />
                      </div>
                      <p className="flex items-center gap-1 text-xs text-muted-foreground">
                        <Info className="h-3.5 w-3.5 shrink-0 text-primary" />
                        Your account works fully without it — it is never shown publicly.
                      </p>
                    </motion.div>

                    <motion.div {...reveal(3)} className="space-y-1.5">
                      <Label className="text-[13px] font-medium" htmlFor="su-name">Display name <span className="font-normal text-muted-foreground">(optional)</span></Label>
                      <Input
                        id="su-name"
                        value={suName}
                        onChange={(e) => setSuName(e.target.value)}
                        placeholder={suUsername.trim() ? `Defaults to "${suUsername.trim()}"` : 'Defaults to your username'}
                        autoComplete="name"
                        className="h-12 rounded-2xl border-border/80 bg-background/60 backdrop-blur placeholder:text-muted-foreground/70 px-4"
                      />
                    </motion.div>

                    <AnimatePresence initial={false}>
                      {authError && (
                        <motion.div
                          key="signup-error"
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: 'auto' }}
                          exit={{ opacity: 0, height: 0 }}
                          className="overflow-hidden"
                        >
                          <div className="flex items-start gap-2.5 rounded-2xl border border-rose-500/35 bg-rose-500/[0.09] px-4 py-3 text-sm font-medium text-rose-700 dark:text-rose-200">
                            <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                            <span className="min-w-0 break-words">{authError}</span>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                    <motion.div {...reveal(4)} whileTap={{ scale: 0.97 }} whileHover={reduce ? undefined : { y: -1 }}>
                      <Button type="submit" className={cn('h-12 w-full rounded-full text-[15px]', CTA_GLOW)} disabled={busy}>
                        {submitLabel}
                      </Button>
                    </motion.div>
                    <motion.div {...reveal(5)} className="space-y-4">
                      {googleButton}
                    </motion.div>
                  </form>
                )}

                {/* ---------- RECOVER (unified: forgot username | forgot password) ---------- */}
                {mode === 'recover' && (
                  <div className="space-y-4">
                    <motion.div {...reveal(0)}>
                      <Tabs defaultValue="username" className="gap-4">
                        <TabsList className="grid h-12 w-full grid-cols-2 rounded-full border border-border/70 bg-background/55 p-1 backdrop-blur [&>*]:rounded-full">
                          <TabsTrigger value="username" className="gap-1.5">
                            <AtSign className="h-3.5 w-3.5" /> Forgot username
                          </TabsTrigger>
                          <TabsTrigger value="password" className="gap-1.5">
                            <Lock className="h-3.5 w-3.5" /> Forgot password
                          </TabsTrigger>
                        </TabsList>

                        {/* forgot username — identity proof = email match, usernames shown directly */}
                        <TabsContent value="username" className="space-y-4">
                          <form onSubmit={submitForgotUsername} className="space-y-4">
                            <div className="space-y-1.5">
                              <Label className="text-[13px] font-medium" htmlFor="fu-email">Your recovery email</Label>
                              <div className="relative">
                                <Mail className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-primary" />
                                <Input
                                  id="fu-email"
                                  type="email"
                                  value={fuEmail}
                                  onChange={(e) => setFuEmail(e.target.value)}
                                  placeholder="The email you registered with"
                                  autoComplete="email"
                                  required
                                  className="h-12 rounded-2xl border-border/80 bg-background/60 backdrop-blur placeholder:text-muted-foreground/70 pl-11"
                                />
                              </div>
                            </div>
                            <motion.div whileTap={{ scale: 0.97 }} whileHover={reduce ? undefined : { y: -1 }}>
                              <Button type="submit" className={cn('h-12 w-full rounded-full text-[15px]', CTA_GLOW)} disabled={busy}>
                                {busy ? 'Looking…' : 'Find my username'}
                              </Button>
                            </motion.div>
                          </form>
                          <AnimatePresence initial={false}>
                            {fuResult !== null && (
                              <motion.div
                                key="fu-result"
                                initial={{ opacity: 0, height: 0 }}
                                animate={{ opacity: 1, height: 'auto' }}
                                exit={{ opacity: 0, height: 0 }}
                                className="overflow-hidden"
                              >
                                <div className="rounded-[1.4rem] border border-primary/30 bg-gradient-to-br from-primary/[0.11] to-subj-physics/[0.06] px-5 py-4 backdrop-blur">
                                  {fuResult.length > 0 ? (
                                    <>
                                      <p className="text-sm font-medium">
                                        Account{fuResult.length > 1 ? 's' : ''} linked to this email:
                                      </p>
                                      <div className="mt-2 flex flex-wrap gap-2">
                                        {fuResult.map((u) => (
                                          <Badge key={u} className="rounded-full border-primary/40 bg-primary/15 px-3 py-1 font-mono text-primary">
                                            @{u}
                                          </Badge>
                                        ))}
                                      </div>
                                      <p className="mt-2 text-xs text-muted-foreground">Use it to sign in on the previous screen.</p>
                                    </>
                                  ) : (
                                    <p className="text-sm text-muted-foreground">
                                      For security, usernames and reset links are never shown on screen. Self-service recovery is paused — please contact the JEE Nexus admin to recover your account. (Suraksha ke liye recovery band hai, admin se sampark karein.)
                                    </p>
                                  )}
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </TabsContent>

                        {/* forgot password — username+email match returns the token inline */}
                        <TabsContent value="password" className="space-y-4">
                          <form onSubmit={submitForgotPassword} className="space-y-4">
                            <div className="space-y-1.5">
                              <Label className="text-[13px] font-medium" htmlFor="fp-username">Username</Label>
                              <div className="relative">
                                <AtSign className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-primary" />
                                <Input
                                  id="fp-username"
                                  value={fpUsername}
                                  onChange={(e) => setFpUsername(e.target.value)}
                                  placeholder="your_username"
                                  autoComplete="username"
                                  autoCapitalize="none"
                                  autoCorrect="off"
                                  spellCheck={false}
                                  required
                                  className="h-12 rounded-2xl border-border/80 bg-background/60 backdrop-blur placeholder:text-muted-foreground/70 pl-11"
                                />
                              </div>
                            </div>
                            <div className="space-y-1.5">
                              <Label className="text-[13px] font-medium" htmlFor="fp-email">Recovery email</Label>
                              <div className="relative">
                                <Mail className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-primary" />
                                <Input
                                  id="fp-email"
                                  type="email"
                                  value={fpEmail}
                                  onChange={(e) => setFpEmail(e.target.value)}
                                  placeholder="The email you registered with"
                                  autoComplete="email"
                                  required
                                  className="h-12 rounded-2xl border-border/80 bg-background/60 backdrop-blur placeholder:text-muted-foreground/70 pl-11"
                                />
                              </div>
                            </div>
                            <motion.div whileTap={{ scale: 0.97 }} whileHover={reduce ? undefined : { y: -1 }}>
                              <Button type="submit" className={cn('h-12 w-full rounded-full text-[15px]', CTA_GLOW)} disabled={busy}>
                                {busy ? 'Verifying…' : 'Verify and continue'}
                              </Button>
                            </motion.div>
                          </form>
                          <AnimatePresence initial={false}>
                            {fpNote && (
                              <motion.div
                                key="fp-note"
                                initial={{ opacity: 0, height: 0 }}
                                animate={{ opacity: 1, height: 'auto' }}
                                exit={{ opacity: 0, height: 0 }}
                                className="overflow-hidden"
                              >
                                <div className="flex items-start gap-2.5 rounded-2xl border border-border/70 bg-background/50 px-4 py-3 text-xs leading-relaxed text-muted-foreground backdrop-blur">
                                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                                  <span className="min-w-0 break-words">{fpNote}</span>
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </TabsContent>
                      </Tabs>
                    </motion.div>
                    <motion.div {...reveal(1)} className="flex items-start gap-2.5 rounded-2xl border border-border/70 bg-background/50 px-4 py-3 text-xs leading-relaxed text-muted-foreground backdrop-blur">
                      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                      <span className="min-w-0">
                        No email delivery — tokens are verified by username+email match and shown here directly.
                      </span>
                    </motion.div>
                  </div>
                )}

                {/* ---------- RESET (reached inline from "forgot password") ---------- */}
                {mode === 'reset' && (
                  <div className="space-y-4">
                    {resetToken ? (
                      <form onSubmit={submitReset} className="space-y-4">
                        {/* token travels in state only — never rendered */}
                        <input type="hidden" name="token" value={resetToken} />
                        <motion.div {...reveal(0)} className="space-y-1.5">
                          <Label className="text-[13px] font-medium" htmlFor="rs-password">New password</Label>
                          <div className="relative">
                            <Lock className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-primary" />
                            <Input
                              id="rs-password"
                              type={showPw ? 'text' : 'password'}
                              value={rsPassword}
                              onChange={(e) => setRsPassword(e.target.value)}
                              placeholder="••••••••"
                              autoComplete="new-password"
                              required
                              className="h-12 rounded-2xl border-border/80 bg-background/60 backdrop-blur placeholder:text-muted-foreground/70 pl-11 pr-12"
                            />
                            <PwToggle show={showPw} onToggle={() => setShowPw((v) => !v)} />
                          </div>
                          {rsPassword && (
                            <div className="space-y-1">
                              <div className="flex gap-1">
                                {[1, 2, 3].map((seg) => (
                                  <span
                                    key={seg}
                                    className={cn(
                                      'h-1.5 flex-1 rounded-full transition-colors duration-300',
                                      strength.score >= seg ? strength.bar : 'bg-border'
                                    )}
                                  />
                                ))}
                              </div>
                              <p className="text-xs text-muted-foreground">{strength.label}</p>
                            </div>
                          )}
                        </motion.div>
                        <AnimatePresence initial={false}>
                          {authError && (
                            <motion.div
                              key="reset-error"
                              initial={{ opacity: 0, height: 0 }}
                              animate={{ opacity: 1, height: 'auto' }}
                              exit={{ opacity: 0, height: 0 }}
                              className="overflow-hidden"
                            >
                              <div className="flex items-start gap-2.5 rounded-2xl border border-rose-500/35 bg-rose-500/[0.09] px-4 py-3 text-sm font-medium text-rose-700 dark:text-rose-200">
                                <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                                <span className="min-w-0 break-words">{authError}</span>
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                        <motion.div {...reveal(1)} whileTap={{ scale: 0.97 }} whileHover={reduce ? undefined : { y: -1 }}>
                          <Button type="submit" className={cn('h-12 w-full rounded-full text-[15px]', CTA_GLOW)} disabled={busy}>
                            {busy ? 'Updating…' : 'Update password'}
                          </Button>
                        </motion.div>
                        <motion.p {...reveal(2)} className="text-center text-xs text-muted-foreground">
                          After updating you are signed in automatically — your sessions elsewhere are revoked.
                        </motion.p>
                      </form>
                    ) : (
                      <motion.div {...reveal(0)} className="space-y-3 text-center">
                        <p className="text-sm text-muted-foreground">
                          No recovery token yet. Verify your username and email first.
                        </p>
                        <Button variant="outline" className="h-12 w-full rounded-full" onClick={() => goTo('recover')}>
                          Back to recovery
                        </Button>
                      </motion.div>
                    )}
                  </div>
                )}

                <Separator className="my-5 bg-gradient-to-r from-transparent via-border to-transparent" />
                <div className="flex flex-wrap items-center justify-center gap-x-1 gap-y-1 text-sm">
                  {mode === 'login' && (
                    <button
                      type="button"
                      className="flex min-h-[44px] items-center rounded-full px-4 font-semibold text-primary transition hover:bg-primary/[0.09] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                      onClick={() => goTo('signup')}
                    >
                      Create account
                    </button>
                  )}
                  {(mode === 'signup' || mode === 'recover' || mode === 'reset') && (
                    <button
                      type="button"
                      className="flex min-h-[44px] items-center rounded-full px-4 font-semibold text-primary transition hover:bg-primary/[0.09] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                      onClick={() => goTo('login')}
                    >
                      Sign in
                    </button>
                  )}
                  {mode === 'recover' && (
                    <button
                      type="button"
                      className="flex min-h-[44px] items-center rounded-full px-4 text-muted-foreground transition hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                      onClick={() => goTo('signup')}
                    >
                      Create account
                    </button>
                  )}
                  {mode === 'reset' && (
                    <button
                      type="button"
                      className="flex min-h-[44px] items-center rounded-full px-4 text-muted-foreground transition hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                      onClick={() => goTo('recover')}
                    >
                      Back to recovery
                    </button>
                  )}
                </div>
              </CardContent>
            </Card>
          </motion.div>
        </motion.div>
      </AnimatePresence>
      {/* Settings work signed-out too: the Gemini key is per-device. */}
      <div className="w-full min-w-0 max-w-full lg:sticky lg:top-24">
        <GeminiSettings />
      </div>
      <p className="px-6 text-center text-xs leading-relaxed text-muted-foreground/80 lg:col-span-2">
        By continuing you agree to honest practice — this platform never shares or sells your data.
      </p>
    </div>
  )
}
