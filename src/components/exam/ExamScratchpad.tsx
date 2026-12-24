'use client'

// JEE NEXUS — rough-work scratchpad for the CBT runner.
// One pad per attempt, kept only in this browser (localStorage): a drawing
// canvas (pen / eraser / undo) plus a plain-text tab. Nothing is uploaded
// and it never affects grading.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Eraser, NotebookPen, PenLine, Trash2, Type, Undo2, X } from 'lucide-react'
import { cn } from '@/lib/utils'

const CANVAS_W = 960
const CANVAS_H = 640
const PEN_COLORS = ['#2563eb', '#dc2626', '#059669', '#64748b']

interface ScratchData { text: string; image: string | null }

function storageKey(attemptId: string) {
  return `jee-nexus:scratch:${attemptId}`
}
function loadScratch(attemptId: string): ScratchData {
  try {
    const raw = localStorage.getItem(storageKey(attemptId))
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ScratchData>
      return { text: parsed.text ?? '', image: parsed.image ?? null }
    }
  } catch { /* corrupted / unavailable storage — start blank */ }
  return { text: '', image: null }
}

export function ExamScratchpad({ attemptId, onClose }: { attemptId: string; onClose: () => void }) {
  const [mode, setMode] = useState<'draw' | 'text'>('draw')
  const [tool, setTool] = useState<'pen' | 'eraser'>('pen')
  const [color, setColor] = useState(PEN_COLORS[0])
  const [text, setText] = useState(() => loadScratch(attemptId).text)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const drawingRef = useRef(false)
  const lastPointRef = useRef<{ x: number; y: number } | null>(null)
  const undoStackRef = useRef<string[]>([])
  const textSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const persist = useCallback((patch: Partial<ScratchData>) => {
    try {
      const current = loadScratch(attemptId)
      localStorage.setItem(storageKey(attemptId), JSON.stringify({ ...current, ...patch }))
    } catch { /* quota exceeded — rough work is best-effort only */ }
  }, [attemptId])

  // restore saved drawing once the canvas mounts
  useEffect(() => {
    const canvas = canvasRef.current
    const saved = loadScratch(attemptId).image
    if (!canvas || !saved) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const img = new Image()
    img.onload = () => ctx.drawImage(img, 0, 0, CANVAS_W, CANVAS_H)
    img.src = saved
  }, [attemptId])

  const snapshotForUndo = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    undoStackRef.current = [...undoStackRef.current.slice(-14), canvas.toDataURL('image/png')]
  }
  const saveCanvas = () => {
    const canvas = canvasRef.current
    if (canvas) persist({ image: canvas.toDataURL('image/png') })
  }

  const pointFromEvent = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    return {
      x: ((e.clientX - rect.left) / rect.width) * CANVAS_W,
      y: ((e.clientY - rect.top) / rect.height) * CANVAS_H,
    }
  }
  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    snapshotForUndo()
    drawingRef.current = true
    lastPointRef.current = pointFromEvent(e)
  }
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    const last = lastPointRef.current
    if (!ctx || !last) return
    const p = pointFromEvent(e)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    if (tool === 'eraser') {
      ctx.globalCompositeOperation = 'destination-out'
      ctx.lineWidth = 28
    } else {
      ctx.globalCompositeOperation = 'source-over'
      ctx.strokeStyle = color
      ctx.lineWidth = 3
    }
    ctx.beginPath()
    ctx.moveTo(last.x, last.y)
    ctx.lineTo(p.x, p.y)
    ctx.stroke()
    lastPointRef.current = p
  }
  const endStroke = () => {
    if (!drawingRef.current) return
    drawingRef.current = false
    lastPointRef.current = null
    saveCanvas()
  }
  const undo = () => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    const prev = undoStackRef.current.pop()
    if (!canvas || !ctx || prev === undefined) return
    const img = new Image()
    img.onload = () => {
      ctx.globalCompositeOperation = 'source-over'
      ctx.clearRect(0, 0, CANVAS_W, CANVAS_H)
      ctx.drawImage(img, 0, 0, CANVAS_W, CANVAS_H)
      saveCanvas()
    }
    img.src = prev
  }
  const clearCanvas = () => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    snapshotForUndo()
    ctx.clearRect(0, 0, CANVAS_W, CANVAS_H)
    persist({ image: null })
  }
  const onTextChange = (value: string) => {
    setText(value)
    if (textSaveTimerRef.current) clearTimeout(textSaveTimerRef.current)
    textSaveTimerRef.current = setTimeout(() => persist({ text: value }), 500)
  }

  const toolBtn = (active: boolean) =>
    cn('flex min-h-10 items-center gap-1.5 whitespace-normal rounded-full border px-3.5 py-1.5 text-xs font-bold transition-[color,background-color,border-color,box-shadow,transform] duration-200 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background',
      active ? 'border-transparent bg-gradient-to-r from-indigo-700 to-cyan-700 text-white shadow-md shadow-indigo-500/25' : 'border-border/80 bg-background/40 backdrop-blur hover:border-indigo-400/50')

  return (
    <div className="fixed bottom-3 right-3 z-[80] flex max-h-[calc(100dvh-1.5rem)] w-[560px] max-w-[calc(100vw-1.5rem)] flex-col overflow-y-auto rounded-[1.75rem] border border-border/70 bg-card/70 bg-gradient-to-br from-indigo-500/[0.07] via-transparent to-cyan-500/[0.05] shadow-[0_20px_55px_-28px_rgba(15,23,42,0.55)] backdrop-blur-xl bg-card/90 p-4" role="dialog" aria-label="Rough work scratchpad">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          <NotebookPen className="h-7 w-7 rounded-xl bg-gradient-to-br from-amber-700 to-orange-700 p-1.5 text-white shadow-md shadow-amber-500/25" /> Rough work
        </span>
        <div className="flex gap-1.5">
          <button type="button" className={toolBtn(mode === 'draw')} onClick={() => setMode('draw')}>
            <PenLine className="h-3.5 w-3.5" /> Draw
          </button>
          <button type="button" className={toolBtn(mode === 'text')} onClick={() => setMode('text')}>
            <Type className="h-3.5 w-3.5" /> Text
          </button>
        </div>
        <div className="flex-1" />
        <button type="button" onClick={onClose} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full hover:bg-rose-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background" aria-label="Close scratchpad">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className={mode === 'draw' ? undefined : 'hidden'}>
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            <button type="button" className={toolBtn(tool === 'pen')} onClick={() => setTool('pen')}>
              <PenLine className="h-3.5 w-3.5" /> Pen
            </button>
            <button type="button" className={toolBtn(tool === 'eraser')} onClick={() => setTool('eraser')}>
              <Eraser className="h-3.5 w-3.5" /> Eraser
            </button>
            {PEN_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Pen colour ${c}`}
                onClick={() => { setColor(c); setTool('pen') }}
                className={cn('h-9 w-9 shrink-0 rounded-full border-2 shadow-sm transition-transform duration-200 motion-reduce:transition-none motion-safe:hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                  tool === 'pen' && color === c ? 'border-white ring-2 ring-indigo-400 ring-offset-2 ring-offset-card' : 'border-border/80')}
                style={{ backgroundColor: c }}
              />
            ))}
            <div className="flex-1" />
            <button type="button" className={toolBtn(false)} onClick={undo}>
              <Undo2 className="h-3.5 w-3.5" /> Undo
            </button>
            <button type="button" className={toolBtn(false)} onClick={clearCanvas}>
              <Trash2 className="h-3.5 w-3.5" /> Clear
            </button>
          </div>
          <canvas
            ref={canvasRef}
            width={CANVAS_W}
            height={CANVAS_H}
            className="w-full touch-none rounded-[1.25rem] border border-dashed border-indigo-400/35 bg-background/70 shadow-inner"
            style={{ aspectRatio: `${CANVAS_W} / ${CANVAS_H}` }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endStroke}
            onPointerCancel={endStroke}
            aria-label="Rough work drawing canvas"
          />
        </div>
        <textarea
          value={text}
          onChange={(e) => onTextChange(e.target.value)}
          placeholder="Rough calculations, values to remember, questions to revisit…"
          className="min-h-[280px] w-full flex-1 resize-y rounded-[1.25rem] border border-dashed border-indigo-400/35 bg-background/70 p-4 font-mono text-sm leading-relaxed shadow-inner outline-none focus:border-indigo-400/60 focus:ring-2 focus:ring-cyan-400/60"
          aria-label="Rough work notes"
          style={mode === 'text' ? undefined : { display: 'none' }}
        />
      <p className="mt-2 text-[11px] text-muted-foreground">
        Saved on this device for this attempt only — never uploaded, never graded.
      </p>
    </div>
  )
}
