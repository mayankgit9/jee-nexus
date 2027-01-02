'use client'

// JEE NEXUS — the one difficulty tag every question carries:
// Easy (emerald) · Medium (amber) · Tough (rose). Stored 'hard'
// displays as Tough; unknown values fall back to Medium.
import { Badge } from '@/components/ui/badge'
import { difficultyTag } from '@/lib/types'
import { cn } from '@/lib/utils'

const TAG_CLASS: Record<string, string> = {
  easy: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  medium: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  tough: 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300',
}

export function DifficultyTag({ difficulty, className }: { difficulty: string | null | undefined; className?: string }) {
  const tag = difficultyTag(difficulty)
  return (
    <Badge variant="outline" className={cn('rounded-full px-2.5 py-0.5 text-[11px] font-bold', TAG_CLASS[tag.key], className)}>
      {tag.label}
    </Badge>
  )
}
