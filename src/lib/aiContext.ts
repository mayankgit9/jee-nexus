'use client'

// JEE NEXUS — global context for the Gemini AI assistant.
//
// A tiny external store (no provider needed): the app shell publishes the
// current page, question surfaces (QuestionCard, PYQ CBT practice) publish
// the question the student is looking at, and the floating assistant reads
// both so Gemini can answer about *this* question. Correct answers and
// solutions are only included once the student has submitted / revealed
// them — before that the context carries the question, options and the
// student's current selection only. The server proxy re-enforces that rule
// (see src/app/api/ai-assistant/_shared.ts sanitizeContext).
//
// `inTest` is the client-side test-interface flag: the assistant sets it
// when the exam runner overlay / guest mock is on screen, hides itself and
// sends it with every request so the proxy can 403. It is mirrored on
// window.__jeeNexusInTest for any other code that needs the signal.

import { useEffect, useSyncExternalStore } from 'react'
import type { PublicQuestion, SubmittedResult } from '@/lib/types'

export interface AiQuestionContext {
  questionId: string
  subject: string
  chapter: string
  subtopic?: string
  difficulty?: string
  type?: string
  year?: number
  sourceExam?: string
  text: string
  options: { idx: number; text: string }[]
  /** option indices the student currently has selected (pre-submit) */
  selectedOptions: number[]
  /** typed numerical answer, if any */
  numericalAnswer?: string
  /** true only after submit/reveal — gates correct answer + solution */
  submitted: boolean
  isCorrect?: boolean | null
  correctOptions?: number[]
  correctNumerical?: number
  solution?: string
}

export interface AiContextState {
  page: string
  pageLabel: string
  question: AiQuestionContext | null
  inTest: boolean
}

const INITIAL: AiContextState = { page: 'home', pageLabel: 'Home', question: null, inTest: false }

let state: AiContextState = INITIAL
let questionOwner: string | null = null
const listeners = new Set<() => void>()

function emit() {
  for (const l of listeners) l()
}

function setState(patch: Partial<AiContextState>) {
  state = { ...state, ...patch }
  emit()
}

export function getAiContext(): AiContextState {
  return state
}

export function useAiContext(): AiContextState {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => state,
    () => INITIAL
  )
}

/** Called by the app shell on every hash-route change. A page change drops
 *  any stale question context (the new page's question surface republishes). */
export function setAiPage(page: string, pageLabel: string) {
  if (state.page === page && state.pageLabel === pageLabel) return
  const pageChanged = state.page !== page
  if (pageChanged) questionOwner = null
  setState({ page, pageLabel, ...(pageChanged ? { question: null } : {}) })
}

/** Publish (or update) the current question. `owner` identifies the
 *  publishing surface so unmount cleanup doesn't clear a newer question. */
export function setAiQuestion(question: AiQuestionContext | null, owner: string) {
  if (question === null) {
    if (questionOwner !== owner) return
    questionOwner = null
    if (state.question !== null) setState({ question: null })
    return
  }
  questionOwner = owner
  setState({ question })
}

export function setAiInTest(inTest: boolean) {
  if (typeof window !== 'undefined') {
    ;(window as unknown as { __jeeNexusInTest?: boolean }).__jeeNexusInTest = inTest
  }
  if (state.inTest !== inTest) setState({ inTest })
}

/** Build assistant context from a public question + the student's state.
 *  Answer/solution fields are attached ONLY when `result` exists (the
 *  student has submitted or explicitly revealed the solution). */
export function buildQuestionContext(
  q: PublicQuestion,
  s: { selected?: number[]; numerical?: string; result?: SubmittedResult | null }
): AiQuestionContext {
  const result = s.result ?? null
  const solution = result?.solution
    ? [result.solution.keyConcept, result.solution.body].filter(Boolean).join('\n\n').slice(0, 3000)
    : undefined
  return {
    questionId: q.id,
    subject: q.subject.name,
    chapter: q.chapter.name,
    subtopic: q.subtopic,
    difficulty: q.difficulty,
    type: q.type,
    year: q.sourceYear,
    sourceExam: q.sourceExam,
    text: q.text.slice(0, 4000),
    options: q.options.map((o) => ({ idx: o.idx, text: o.text.slice(0, 1000) })),
    selectedOptions: s.selected ?? [],
    numericalAnswer: s.numerical?.trim() ? s.numerical.trim() : undefined,
    submitted: result !== null,
    ...(result
      ? {
          isCorrect: result.isCorrect,
          correctOptions: result.correctOptions,
          correctNumerical: result.numericalAnswer,
          solution,
        }
      : {}),
  }
}

/** React hook for question surfaces: publishes `ctx` while mounted and
 *  keeps it fresh as selection/result changes; clears on unmount.
 *  Pass null to publish nothing (e.g. no question loaded yet). */
export function usePublishAiQuestion(owner: string, ctx: AiQuestionContext | null) {
  const key = ctx ? JSON.stringify(ctx) : ''
  useEffect(() => {
    if (!key) return
    setAiQuestion(JSON.parse(key) as AiQuestionContext, owner)
    return () => setAiQuestion(null, owner)
  }, [key, owner])
}
