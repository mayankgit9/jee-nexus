'use client'

// JEE NEXUS — per-question personal notes + bookmark organisation metadata.
//
// One localStorage map, keyed by question id, shared by QuestionCard (note
// editor on every question, guest included), BookmarksView (folders / tags /
// notes + the Notes smart notebook) so a note written anywhere shows up
// everywhere on this device. No account and no server schema involved —
// notes are device-local by design, exactly like bookmark folders/tags.
export interface QuestionMeta {
  folder?: string
  tags?: string[]
  note?: string
  /** ISO time the note was last saved (absent on pre-2027 entries). */
  noteUpdatedAt?: string
}
export type QuestionMetaMap = Record<string, QuestionMeta>

export const BOOKMARK_META_KEY = 'jee-nexus:bookmark-meta:v1'
export const MAX_QUESTION_NOTE = 2000
/** Fired on window after a note save so other mounted views can resync. */
export const QUESTION_NOTE_EVENT = 'jee-nexus:question-note'

export function loadQuestionMeta(): QuestionMetaMap {
  try {
    const raw = window.localStorage.getItem(BOOKMARK_META_KEY)
    const parsed = raw ? (JSON.parse(raw) as unknown) : null
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as QuestionMetaMap)
      : {}
  } catch {
    return {}
  }
}

export function loadQuestionNote(questionId: string): string {
  return loadQuestionMeta()[questionId]?.note ?? ''
}

/**
 * Save (or clear, when blank) the note for one question, preserving any
 * folder/tags stored for it. Returns false when storage is unavailable
 * (private mode / full) so the caller can say so instead of faking a save.
 */
export function saveQuestionNote(questionId: string, note: string): boolean {
  const trimmed = note.trim().slice(0, MAX_QUESTION_NOTE)
  try {
    const meta = loadQuestionMeta()
    const next: QuestionMeta = { ...meta[questionId] }
    if (trimmed) {
      next.note = trimmed
      next.noteUpdatedAt = new Date().toISOString()
    } else {
      delete next.note
      delete next.noteUpdatedAt
    }
    if (Object.keys(next).length === 0) delete meta[questionId]
    else meta[questionId] = next
    window.localStorage.setItem(BOOKMARK_META_KEY, JSON.stringify(meta))
  } catch {
    return false
  }
  try {
    window.dispatchEvent(
      new CustomEvent(QUESTION_NOTE_EVENT, { detail: { questionId, note: trimmed } })
    )
  } catch {
    /* event is a resync nicety, never block the save */
  }
  return true
}

/** Ids of every question with a non-empty note, most recently noted first. */
export function notedQuestionIds(meta: QuestionMetaMap): string[] {
  return Object.entries(meta)
    .filter(([, v]) => v?.note?.trim())
    .sort((a, b) => (b[1].noteUpdatedAt ?? '').localeCompare(a[1].noteUpdatedAt ?? ''))
    .map(([id]) => id)
}
