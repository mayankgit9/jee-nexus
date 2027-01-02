// Short notes — mind-map data. Started with Physical Chemistry (every
// chapter in the taxonomy); Physics / Maths / Inorganic / Organic follow
// the same shape so the view needs no change when they land.
export interface NoteBranch { title: string; points: string[]; keywords?: string[] }
export interface ChapterNotes {
  chapterKey: string
  title: string
  unit: string
  hook: string
  branches: NoteBranch[]
  formulas: string[]
  traps: string[]
}

// Chapter mind-map data lives in src/lib/mindmaps/{physics,chemistry,mathematics}.ts
