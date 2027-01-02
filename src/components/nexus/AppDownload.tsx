'use client'

// JEE NEXUS — app download card: direct Android APK (/jee-nexus.apk in
// public/) + PWA install via the deferred beforeinstallprompt event.
// The prompt can fire before this card mounts, so the deferred event is
// cached at module level the first time any copy of this module loads.
import { useEffect, useState } from 'react'
import { Check, Download, Smartphone } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useLanguage } from '@/lib/i18n'
import { cn } from '@/lib/utils'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let deferredPrompt: BeforeInstallPromptEvent | null = null
const listeners = new Set<() => void>()
let listening = false

function ensureInstallListener() {
  if (listening || typeof window === 'undefined') return
  listening = true
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault() // keep the mini-infobar away; we show our own button
    deferredPrompt = e as BeforeInstallPromptEvent
    listeners.forEach((fn) => fn())
  })
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null
    listeners.forEach((fn) => fn())
  })
}

// Register at module load (this module ships in the app bundle via the
// profile/about views) so an early beforeinstallprompt is not missed
// before the user ever opens a page containing the download card.
ensureInstallListener()

function isStandalone(): boolean {
  if (typeof window === 'undefined') return false
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

export function AppDownload({ className }: { className?: string }) {
  const { t } = useLanguage()
  const [canInstall, setCanInstall] = useState(false)
  const [installed, setInstalled] = useState(false)

  useEffect(() => {
    ensureInstallListener()
    const sync = () => {
      setCanInstall(deferredPrompt !== null)
      setInstalled(isStandalone())
    }
    sync()
    listeners.add(sync)
    const mq = window.matchMedia('(display-mode: standalone)')
    mq.addEventListener?.('change', sync)
    return () => {
      listeners.delete(sync)
      mq.removeEventListener?.('change', sync)
    }
  }, [])

  const install = async () => {
    if (!deferredPrompt) return
    const prompt = deferredPrompt
    deferredPrompt = null // a deferred prompt can only be used once
    setCanInstall(false)
    await prompt.prompt().catch(() => {})
    const choice = await prompt.userChoice.catch(() => null)
    if (choice?.outcome === 'accepted') setInstalled(true)
  }

  return (
    <section
      className={cn(
        'rounded-[1.5rem] border border-border/70 bg-card p-5 text-card-foreground shadow-[var(--shadow-card)] sm:p-6',
        className
      )}
    >
      <div className="flex min-w-0 items-start gap-3.5">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-700 to-cyan-700 text-white shadow-lg shadow-indigo-500/25">
          <Smartphone className="h-5 w-5" />
        </span>
        <span className="min-w-0">
          <h2 className="font-display text-lg font-bold tracking-tight">{t('profile.downloadTitle')}</h2>
          <p className="mt-0.5 text-sm leading-relaxed text-muted-foreground">{t('profile.downloadSub')}</p>
        </span>
      </div>
      <div className="mt-4 flex flex-wrap gap-2.5">
        <Button
          asChild
          className="h-11 rounded-full bg-gradient-to-r from-indigo-700 to-cyan-700 px-5 font-semibold text-white shadow-lg shadow-indigo-500/25 hover:brightness-110"
        >
          <a href="/jee-nexus.apk?v=1.1" download="jee-nexus.apk">
            <Download className="h-4 w-4" /> {t('profile.downloadApk')}
          </a>
        </Button>
        {installed ? (
          <span className="inline-flex h-11 items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-4 text-sm font-semibold text-emerald-700 dark:text-emerald-300">
            <Check className="h-4 w-4" /> {t('profile.installed')}
          </span>
        ) : canInstall ? (
          <Button variant="outline" className="h-11 rounded-full px-5 font-semibold" onClick={() => void install()}>
            <Smartphone className="h-4 w-4" /> {t('profile.installApp')}
          </Button>
        ) : null}
      </div>
      <p className="mt-3 text-xs leading-relaxed text-muted-foreground">{t('profile.apkNote')}</p>
      {!installed && !canInstall && (
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{t('profile.installHint')}</p>
      )}
    </section>
  )
}
