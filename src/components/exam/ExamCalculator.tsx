'use client'

// JEE NEXUS — on-screen scientific calculator for the CBT runner.
// Expression evaluation uses a small recursive-descent parser (no eval),
// supporting + − × ÷, powers, roots, trig (DEG/RAD), logs, factorial,
// percent, constants π/e and ANS, with implicit multiplication (2π, 3(1+2)).
import { useState } from 'react'
import { Calculator, X } from 'lucide-react'
import { cn } from '@/lib/utils'

type AngleMode = 'deg' | 'rad'

const FUNCTIONS = ['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'ln', 'log', 'sqrt', 'abs'] as const

/** Evaluate a calculator expression. Throws on malformed input. Exported for tests. */
export function evaluateExpression(raw: string, angleMode: AngleMode = 'deg', ans = 0): number {
  const src = raw
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/π/g, 'pi')
    .replace(/√/g, 'sqrt')
    .replace(/\s+/g, '')
    .toLowerCase()
  if (!src) throw new Error('empty')

  let pos = 0
  const peek = () => src[pos]
  const toRad = (x: number) => (angleMode === 'deg' ? (x * Math.PI) / 180 : x)
  const fromRad = (x: number) => (angleMode === 'deg' ? (x * 180) / Math.PI : x)

  function parseExpr(): number {
    let v = parseTerm()
    while (peek() === '+' || peek() === '-') {
      const op = src[pos++]
      const rhs = parseTerm()
      v = op === '+' ? v + rhs : v - rhs
    }
    return v
  }
  function parseTerm(): number {
    let v = parseFactor()
    for (;;) {
      const c = peek()
      if (c === '*' || c === '/') {
        pos++
        const rhs = parseFactor()
        v = c === '*' ? v * rhs : v / rhs
      } else if (c === '(' || (c !== undefined && /[a-z]/.test(c))) {
        // implicit multiplication: 2(3+1), 2pi, 3sin(30)
        v = v * parseFactor()
      } else break
    }
    return v
  }
  function parseFactor(): number {
    // power binds tighter than unary minus: -3^2 = -(3^2) = -9
    if (peek() === '-') { pos++; return -parseFactor() }
    if (peek() === '+') { pos++; return parseFactor() }
    const base = parsePostfix()
    if (peek() === '^') {
      pos++
      return Math.pow(base, parseFactor()) // right-associative, allows 2^-1
    }
    return base
  }
  function parsePostfix(): number {
    let v = parsePrimary()
    for (;;) {
      if (peek() === '!') { pos++; v = factorial(v) }
      else if (peek() === '%') { pos++; v = v / 100 }
      else break
    }
    return v
  }
  function parsePrimary(): number {
    const c = peek()
    if (c === undefined) throw new Error('unexpected end')
    if (c === '(') {
      pos++
      const v = parseExpr()
      if (peek() !== ')') throw new Error('missing )')
      pos++
      return v
    }
    if (/[0-9.]/.test(c)) {
      const m = /^[0-9]*\.?[0-9]+/.exec(src.slice(pos))
      if (!m) throw new Error('bad number')
      pos += m[0].length
      return parseFloat(m[0])
    }
    if (/[a-z]/.test(c)) {
      const name = FUNCTIONS.find((f) => src.startsWith(f, pos))
      if (name) {
        pos += name.length
        if (peek() !== '(') throw new Error(`${name} needs (`)
        pos++
        const arg = parseExpr()
        if (peek() !== ')') throw new Error('missing )')
        pos++
        switch (name) {
          case 'sin': return Math.sin(toRad(arg))
          case 'cos': return Math.cos(toRad(arg))
          case 'tan': return Math.tan(toRad(arg))
          case 'asin': return fromRad(Math.asin(arg))
          case 'acos': return fromRad(Math.acos(arg))
          case 'atan': return fromRad(Math.atan(arg))
          case 'ln': return Math.log(arg)
          case 'log': return Math.log10(arg)
          case 'sqrt': return Math.sqrt(arg)
          case 'abs': return Math.abs(arg)
        }
      }
      if (src.startsWith('pi', pos)) { pos += 2; return Math.PI }
      if (src.startsWith('ans', pos)) { pos += 3; return ans }
      if (c === 'e') { pos++; return Math.E }
      throw new Error(`unknown name at ${pos}`)
    }
    throw new Error(`unexpected ${c}`)
  }

  const value = parseExpr()
  if (pos !== src.length) throw new Error('trailing input')
  return value
}

function factorial(n: number): number {
  if (!Number.isInteger(n) || n < 0 || n > 170) throw new Error('factorial domain')
  let r = 1
  for (let i = 2; i <= n; i++) r *= i
  return r
}

function formatResult(v: number): string {
  if (!Number.isFinite(v)) return 'Error'
  if (Object.is(v, -0)) v = 0
  // Trim float noise (0.1+0.2) while keeping useful precision.
  const rounded = Math.abs(v) !== 0 && (Math.abs(v) >= 1e12 || Math.abs(v) < 1e-9)
    ? v.toExponential(8).replace(/\.?0+e/, 'e')
    : String(parseFloat(v.toPrecision(12)))
  return rounded
}

export function ExamCalculator({ onClose }: { onClose: () => void }) {
  const [expr, setExpr] = useState('')
  const [result, setResult] = useState<string | null>(null)
  const [angleMode, setAngleMode] = useState<AngleMode>('deg')
  const [ans, setAns] = useState(0)
  const [memory, setMemory] = useState(0)
  const [justEvaluated, setJustEvaluated] = useState(false)

  const append = (token: string) => {
    setResult(null)
    if (justEvaluated) {
      // After "=", a digit/function starts fresh; an operator continues from ANS.
      setExpr(/^[0-9.(πe√]|^(sin|cos|tan|ln|log)/.test(token) ? token : `ANS${token}`)
      setJustEvaluated(false)
    } else {
      setExpr((e) => (e.length < 120 ? e + token : e))
    }
  }
  const evaluate = () => {
    if (!expr.trim()) return
    try {
      const v = evaluateExpression(expr, angleMode, ans)
      const label = formatResult(v)
      setResult(label)
      if (label !== 'Error') setAns(v)
    } catch {
      setResult('Error')
    }
    setJustEvaluated(true)
  }
  const clearAll = () => { setExpr(''); setResult(null); setJustEvaluated(false) }
  const backspace = () => {
    setResult(null)
    setJustEvaluated(false)
    setExpr((e) => {
      const fn = /(sin\(|cos\(|tan\(|ln\(|log\(|√\(|ANS)$/.exec(e)
      return fn ? e.slice(0, -fn[0].length) : e.slice(0, -1)
    })
  }
  const memoryOp = (op: 'mc' | 'mr' | 'm+' | 'm-') => {
    if (op === 'mc') setMemory(0)
    else if (op === 'mr') append(String(memory))
    else {
      try {
        const v = result && result !== 'Error' ? parseFloat(result) : evaluateExpression(expr || '0', angleMode, ans)
        setMemory((m) => (op === 'm+' ? m + v : m - v))
      } catch { /* nothing to store */ }
    }
  }

  const btn = 'flex h-11 min-w-0 items-center justify-center rounded-2xl border border-border/80 bg-background/50 text-sm font-semibold backdrop-blur transition-[color,background-color,border-color,box-shadow,transform] duration-200 motion-reduce:transition-none hover:-translate-y-px hover:border-indigo-400/50 hover:bg-indigo-500/[0.07] motion-safe:active:scale-95 motion-reduce:hover:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background'
  const fnBtn = cn(btn, 'text-xs text-muted-foreground')

  const keys: { label: string; action: () => void; className?: string; aria?: string }[] = [
    { label: angleMode.toUpperCase(), action: () => setAngleMode((m) => (m === 'deg' ? 'rad' : 'deg')), className: fnBtn, aria: 'Toggle degrees/radians' },
    { label: 'sin', action: () => append('sin('), className: fnBtn },
    { label: 'cos', action: () => append('cos('), className: fnBtn },
    { label: 'tan', action: () => append('tan('), className: fnBtn },
    { label: 'C', action: clearAll, className: cn(btn, 'font-bold text-rose-600 dark:text-rose-400'), aria: 'Clear' },
    { label: 'ln', action: () => append('ln('), className: fnBtn },
    { label: 'log', action: () => append('log('), className: fnBtn },
    { label: '√', action: () => append('√('), className: fnBtn, aria: 'Square root' },
    { label: 'x^y', action: () => append('^'), className: fnBtn, aria: 'Power' },
    { label: '⌫', action: backspace, className: btn, aria: 'Backspace' },
    { label: 'π', action: () => append('π'), className: fnBtn },
    { label: 'e', action: () => append('e'), className: fnBtn },
    { label: '(', action: () => append('('), className: fnBtn },
    { label: ')', action: () => append(')'), className: fnBtn },
    { label: '÷', action: () => append('÷'), className: cn(btn, 'font-bold text-indigo-600 dark:text-cyan-300'), aria: 'Divide' },
    { label: 'x²', action: () => append('^2'), className: fnBtn, aria: 'Square' },
    { label: '7', action: () => append('7'), className: btn },
    { label: '8', action: () => append('8'), className: btn },
    { label: '9', action: () => append('9'), className: btn },
    { label: '×', action: () => append('×'), className: cn(btn, 'font-bold text-indigo-600 dark:text-cyan-300'), aria: 'Multiply' },
    { label: '1/x', action: () => append('^-1'), className: fnBtn, aria: 'Reciprocal' },
    { label: '4', action: () => append('4'), className: btn },
    { label: '5', action: () => append('5'), className: btn },
    { label: '6', action: () => append('6'), className: btn },
    { label: '−', action: () => append('−'), className: cn(btn, 'font-bold text-indigo-600 dark:text-cyan-300'), aria: 'Subtract' },
    { label: 'n!', action: () => append('!'), className: fnBtn, aria: 'Factorial' },
    { label: '1', action: () => append('1'), className: btn },
    { label: '2', action: () => append('2'), className: btn },
    { label: '3', action: () => append('3'), className: btn },
    { label: '+', action: () => append('+'), className: cn(btn, 'font-bold text-indigo-600 dark:text-cyan-300'), aria: 'Add' },
    { label: 'ANS', action: () => append('ANS'), className: fnBtn, aria: 'Previous answer' },
    { label: '0', action: () => append('0'), className: btn },
    { label: '.', action: () => append('.'), className: btn },
    { label: '%', action: () => append('%'), className: fnBtn, aria: 'Percent' },
    { label: '=', action: evaluate, className: cn(btn, 'border-transparent bg-gradient-to-r from-indigo-600 to-cyan-500 font-bold text-white shadow-lg shadow-indigo-500/25 hover:from-indigo-500 hover:to-cyan-400'), aria: 'Equals' },
  ]

  return (
    <div className="fixed bottom-3 left-3 z-[80] max-h-[calc(100dvh-1.5rem)] w-[340px] max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-[1.75rem] border border-border/70 bg-card/70 bg-gradient-to-br from-indigo-500/[0.07] via-transparent to-cyan-500/[0.05] shadow-[0_20px_55px_-28px_rgba(15,23,42,0.55)] backdrop-blur-xl bg-card/90 p-4" role="dialog" aria-label="Scientific calculator">
      <div className="mb-2 flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          <Calculator className="h-7 w-7 rounded-xl bg-gradient-to-br from-indigo-600 to-cyan-500 p-1.5 text-white shadow-md shadow-indigo-500/25" /> Calculator
        </span>
        <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
          {(['mc', 'mr', 'm+', 'm-'] as const).map((op) => (
            <button key={op} type="button" onClick={() => memoryOp(op)} className="flex min-h-9 items-center rounded-full px-2 py-1 font-bold uppercase hover:bg-indigo-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background" aria-label={`Memory ${op}`}>
              {op}
            </button>
          ))}
          {memory !== 0 && <span className="font-mono" title="Memory value">M={formatResult(memory)}</span>}
          <button type="button" onClick={onClose} className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-rose-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background" aria-label="Close calculator">
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
      <div className="mb-3 rounded-[1.25rem] border border-border/70 bg-background/60 bg-gradient-to-br from-indigo-500/[0.07] to-cyan-500/[0.04] px-4 py-3 text-right shadow-inner">
        <div className="min-h-5 break-all font-mono text-sm text-muted-foreground">{expr || '0'}</div>
        <div className={cn('min-h-8 break-all font-mono text-2xl font-bold tabular-nums', result === 'Error' && 'text-rose-600 dark:text-rose-400')}>
          {result ?? ''}
        </div>
      </div>
      <div className="grid grid-cols-5 gap-2">
        {keys.map((k) => (
          <button key={k.label} type="button" onClick={k.action} className={k.className} aria-label={k.aria ?? k.label}>
            {k.label}
          </button>
        ))}
      </div>
    </div>
  )
}
