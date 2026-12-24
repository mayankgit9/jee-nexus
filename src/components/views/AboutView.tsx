'use client'

// JEE NEXUS — About: owner / made by Mayank, Telegram @Mayankaneki.
import { motion, useReducedMotion } from 'framer-motion'
import {
  Send, Library, ClipboardList, Sparkles, BarChart3, NotebookPen,
  Sigma, Trophy, ShieldCheck, ArrowRight, Heart,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { navigate } from '@/lib/client'
import { HyperGeometry } from '@/components/nexus/HyperGeometry'
import { AppDownload } from '@/components/nexus/AppDownload'

const FEATURES = [
  { icon: Library, title: '13,950 PYQs', detail: 'Every JEE Main paper 2019–2026, all 164 shifts complete — 4,650 questions per subject with detailed solutions.' },
  { icon: ClipboardList, title: 'Real mock tests', detail: 'PYQ papers as full NTA-style CBT mocks, plus Create Your Own Test by subject, chapter, difficulty and years.' },
  { icon: Sparkles, title: 'Gemini AI assistant', detail: 'Context-aware help that sees your current question — available everywhere except during a test. Bring your own key in Settings.' },
  { icon: BarChart3, title: 'Honest analysis', detail: 'Per-mock percentile for that exact paper, chapter/topic breakdowns, time analysis and mistake tagging.' },
  { icon: NotebookPen, title: 'Mistake notebook', detail: 'Wrong answers flow into revision queues and reattempt sets automatically.' },
  { icon: Sigma, title: 'Formula cards', detail: 'Chapter-wise formula revision, bookmarks, daily goals, streaks and a leaderboard.' },
]

export function AboutView() {
  const reduceMotion = useReducedMotion()
  return (
    <div className="mx-auto w-full max-w-4xl">
      <motion.section
        initial={reduceMotion ? false : { opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={reduceMotion ? { duration: 0 } : { duration: 0.45, ease: [0.22, 0.9, 0.24, 1] }}
        className="relative overflow-hidden rounded-[2rem] border border-border/70 bg-card/70 bg-gradient-to-br from-indigo-500/[0.10] via-card/60 to-cyan-500/[0.07] p-6 shadow-[0_24px_60px_-32px_rgba(15,23,42,0.6)] backdrop-blur-xl sm:p-10"
      >
        <div className="nexus-orb nexus-orb-1" aria-hidden />
        <div className="nexus-orb nexus-orb-2" aria-hidden />
        <HyperGeometry intensity={0.6} className="absolute left-1/2 top-0 h-[24rem] w-[24rem] -translate-x-1/2 -translate-y-1/3 opacity-60 [mask-image:radial-gradient(closest-side,black_50%,transparent_98%)]" />
        <div className="relative z-10 text-center">
          <span className="inline-flex items-center gap-2 rounded-full border border-indigo-400/30 bg-indigo-500/10 px-3.5 py-1.5 text-xs font-bold uppercase tracking-[0.14em] text-indigo-600 backdrop-blur dark:text-cyan-300">
            About JEE Nexus
          </span>
          <h1 className="mx-auto mt-5 max-w-2xl font-display text-4xl font-bold leading-[1.05] tracking-[-0.03em] text-balance sm:text-5xl">
            Practice JEE Main the way you&apos;ll{' '}
            <span className="bg-gradient-to-r from-indigo-700 via-indigo-600 to-cyan-700 bg-clip-text text-transparent dark:from-indigo-300 dark:via-indigo-300 dark:to-cyan-300">
              actually write it
            </span>
          </h1>
          <p className="mx-auto mt-4 max-w-xl text-[15px] leading-relaxed text-muted-foreground">
            A free JEE Main practice and CBT platform — every previous-year paper,
            custom tests, deep analysis and an AI doubt assistant. No premium locks.
          </p>

          {/* Owner card */}
          <div className="mx-auto mt-8 flex max-w-md flex-col items-center gap-4 rounded-[1.5rem] border border-border/70 bg-background/40 p-6 backdrop-blur sm:flex-row sm:text-left">
            <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-[1.25rem] bg-gradient-to-br from-indigo-700 via-indigo-600 to-cyan-700 font-display text-2xl font-bold text-white shadow-lg shadow-indigo-500/30">
              M
            </span>
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-muted-foreground">Owner · Made by</p>
              <p className="mt-0.5 font-display text-2xl font-bold tracking-tight">Mayank</p>
              <a
                href="https://t.me/Mayankaneki"
                target="_blank"
                rel="noopener noreferrer"
                className="mt-1 inline-flex min-h-10 items-center gap-1.5 rounded-full text-sm font-semibold text-indigo-600 transition-colors hover:text-cyan-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 dark:text-cyan-300"
              >
                <Send className="h-4 w-4" /> Telegram · @Mayankaneki
              </a>
            </div>
          </div>

          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Button
              size="lg"
              className="h-auto min-h-12 whitespace-normal rounded-full border-0 bg-gradient-to-r from-indigo-700 via-indigo-600 to-cyan-700 px-7 font-semibold text-white shadow-lg shadow-indigo-500/25 hover:from-indigo-600 hover:to-cyan-700"
              onClick={() => navigate('/mock')}
            >
              Start a mock test <ArrowRight className="ml-2 h-4 w-4" />
            </Button>
            <Button
              size="lg"
              variant="outline"
              className="h-auto min-h-12 whitespace-normal rounded-full border-border/80 bg-background/40 px-7 font-semibold backdrop-blur hover:border-indigo-400/50"
              onClick={() => navigate('/pyq')}
            >
              Browse PYQ library
            </Button>
          </div>
        </div>
      </motion.section>

      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        {FEATURES.map((f, i) => (
          <motion.article
            key={f.title}
            initial={reduceMotion ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={reduceMotion ? { duration: 0 } : { delay: 0.06 * i, duration: 0.35, ease: [0.22, 0.9, 0.24, 1] }}
            className="group rounded-[1.5rem] border border-border/70 bg-card/60 bg-gradient-to-br from-indigo-500/[0.05] via-transparent to-cyan-500/[0.04] p-5 shadow-[0_14px_40px_-24px_rgba(15,23,42,0.5)] backdrop-blur-xl transition-[border-color,transform,box-shadow] duration-200 motion-reduce:transition-none hover:-translate-y-0.5 hover:border-indigo-400/45 motion-reduce:hover:translate-y-0 sm:p-6"
          >
            <f.icon className="h-11 w-11 rounded-2xl bg-gradient-to-br from-indigo-500/20 to-cyan-500/15 p-2.5 text-indigo-600 ring-1 ring-indigo-400/25 transition-transform duration-200 group-hover:scale-105 dark:text-cyan-300" />
            <h2 className="mt-3.5 font-display text-lg font-bold tracking-tight">{f.title}</h2>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{f.detail}</p>
          </motion.article>
        ))}
      </div>

      <AppDownload className="mt-6" />

      <section className="mt-6 rounded-[1.5rem] border border-border/70 bg-card/60 p-5 text-center backdrop-blur-xl sm:p-7">
        <p className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-sm text-muted-foreground">
          <span className="inline-flex items-center gap-1.5"><ShieldCheck className="h-4 w-4 text-emerald-500" /> Free forever, no premium locks</span>
          <span className="inline-flex items-center gap-1.5"><Trophy className="h-4 w-4 text-amber-500" /> JEE Main only, done properly</span>
          <span className="inline-flex items-center gap-1.5"><Heart className="h-4 w-4 text-rose-500" /> Built by a JEE aspirant, for JEE aspirants</span>
        </p>
        <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
          JEE Nexus is not affiliated with NTA. Questions are previous-year JEE Main papers;
          solutions are original and marked AI-generated until expert-verified.
          Feedback or bugs? Message{' '}
          <a href="https://t.me/Mayankaneki" target="_blank" rel="noopener noreferrer" className="font-semibold text-indigo-600 hover:underline dark:text-cyan-300">
            @Mayankaneki on Telegram
          </a>.
        </p>
      </section>
    </div>
  )
}
