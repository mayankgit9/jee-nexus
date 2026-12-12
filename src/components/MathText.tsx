'use client'

// JEE NEXUS — LaTeX + mhchem text renderer
// Parses $...$ (inline), $$...$$ (display) and \ce{...} chemistry inside math.
//
// Overflow hardening (fixes the "text overlapping / overridden" artifacts):
// - text segments render inside a whitespace-pre-line wrapper so corpus
//   newlines (\n\n between steps, table-ish blocks) survive rendering
// - the root span carries .math-text which gets overflow-wrap rules in
//   globals.css (break long tokens / formulas instead of overflowing)
// - block math stays horizontally scrollable (never pushes layout wider)
import { InlineMath, BlockMath } from 'react-katex'
// mhchem must register \ce{...} into the SAME katex instance react-katex
// renders with. react-katex is CJS, so Turbopack resolves its `katex` to the
// CJS build (dist/katex.js). Importing the ESM contrib (mhchem.mjs) instead
// registered into dist/katex.mjs — a SECOND instance — and \ce stayed
// undefined. The UMD contrib (mhchem.js) requires 'katex' through the same
// CJS condition, landing on exactly the instance react-katex uses.
import 'katex/dist/contrib/mhchem.js'
import 'katex/dist/katex.min.css'
import { useMemo } from 'react'
import { cn } from '@/lib/utils'

type Segment =
  | { kind: 'text'; value: string }
  | { kind: 'inline'; value: string }
  | { kind: 'block'; value: string }

/** Normalize Unicode characters that PDF imports leave inside math segments —
 *  KaTeX rejects them (en-dash superscripts, ×, −) and the whole formula then
 *  falls back to raw text. Mapping to LaTeX equivalents keeps the source
 *  data untouched while making rendering robust. */
function normalizeMath(input: string): string {
  return input
    // ---- upstream dataset artifacts (SVG→text restoration leftovers) ----
    // Vector notation: "\mathit{A}\mathit{B}\to ←" / "b\to ←" is
    // \overrightarrow{AB} / \vec{b} mangled by the corpus's MathJax-SVG
    // restoration. Same for subscripted arrows ("A\,_{2\to}" = A₂⃗) and
    // "a\to =" (a vector being defined; limit arrows like "x\to 0" are
    // untouched because they are followed by a value, not an operator).
    .replace(/\\mathit\{([a-zA-Z])\}\\mathit\{([a-zA-Z])\}\\to\s*←/g, '\\overrightarrow{$1$2}')
    .replace(/\\mathit\{([a-zA-Z])\}\\to\s*←/g, '\\vec{$1}')
    .replace(/([a-zA-Z])\\to\s*←/g, '\\vec{$1}')
    .replace(/\\mathit\{([a-zA-Z])\}\\,?\_\{([a-zA-Z0-9]+)\\to\}/g, '\\vec{$1_{$2}}')
    .replace(/([a-zA-Z])\\to(?=\s*(?:=|\\times|\\pm|,))/g, '\\vec{$1}')
    // unit-vector hat: "\mathit{i}ˆ" / "iˆ" means î — U+02C6 is not a KaTeX
    // glyph, restructure into \hat{...} (proper typesetting + kills the
    // per-formula console warning)
    .replace(/\\mathit\{([a-zA-Z])\}ˆ/g, '\\hat{\\mathit{$1}}')
    .replace(/([a-zA-Z])ˆ/g, '\\hat{$1}')
    // Mathematical Alphanumeric Symbols block (𝐀–𝐳, 𝛼–𝜔): the corpus kept
    // MathJax's italic code points; KaTeX has no metrics for most of them
    .replace(/[\u{1D434}-\u{1D44D}]/gu, (c) => String.fromCharCode(c.codePointAt(0)! - 0x1d434 + 65))
    .replace(/[\u{1D44E}-\u{1D467}]/gu, (c) => String.fromCharCode(c.codePointAt(0)! - 0x1d44e + 97))
    .replace(/[\u{1D6E2}-\u{1D6FB}\u{1D706}-\u{1D71F}]/gu, (c) => String.fromCharCode(c.codePointAt(0)! - (c.codePointAt(0)! < 0x1d700 ? 0x1d6e2 : 0x1d706) + 0x391))
    .replace(/[\u{1D6FC}-\u{1D715}\u{1D736}-\u{1D74F}]/gu, (c) => String.fromCharCode(c.codePointAt(0)! - (c.codePointAt(0)! < 0x1d700 ? 0x1d6fc : 0x1d736) + 0x3b1))
    // "divides" bar kept as U+2223 by the corpus → plain | (magnitudes)
    .replace(/∣/g, '|')
    // ---- generic PDF-scrape normalizations (pre-existing) ----
    .replace(/[–—]/g, '-')
    .replace(/[−]/g, '-')
    .replace(/×/g, ' \\times ')
    .replace(/÷/g, ' \\div ')
    .replace(/≥/g, ' \\geq ')
    .replace(/≤/g, ' \\leq ')
    .replace(/≠/g, ' \\neq ')
    .replace(/≈/g, ' \\approx ')
    .replace(/±/g, ' \\pm ')
    .replace(/°/g, '^\\circ ')
    // PDF-scrape artifact: "°C" became an orphaned superscript `^{o}C` —
    // a double-superscript parse error in KaTeX. Give it an empty base and
    // turn the o into a proper degree circle: `10^{-6} ^{o}C^{-1}` renders
    // as 10⁻⁶ °C⁻¹.
    .replace(/\^\{?o\}?(?=\s*[CK][^a-zA-Z]|$)/g, '{}^{\\circ}')
    .replace(/∞/g, ' \\infty ')
    .replace(/α/g, '\\alpha ')
    .replace(/β/g, '\\beta ')
    .replace(/γ/g, '\\gamma ')
    .replace(/δ/g, '\\delta ')
    .replace(/Δ/g, '\\Delta ')
    .replace(/θ/g, '\\theta ')
    .replace(/λ/g, '\\lambda ')
    .replace(/μ/g, '\\mu ')
    .replace(/π/g, '\\pi ')
    .replace(/ρ/g, '\\rho ')
    .replace(/σ/g, '\\sigma ')
    .replace(/φ/g, '\\varphi ')
    .replace(/ω/g, '\\omega ')
    .replace(/Ω/g, '\\Omega ')
    .replace(/ε/g, '\\varepsilon ')
}

/** Split raw text into text / inline math / display math segments */
export function parseSegments(input: string): Segment[] {
  const segments: Segment[] = []
  // $$...$$ first (display), then $...$ (inline); \$ escapes a literal dollar
  const re = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$|\\\$/g
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(input))) {
    if (m.index > last) segments.push({ kind: 'text', value: input.slice(last, m.index) })
    if (m[0] === '\\$') {
      segments.push({ kind: 'text', value: '$' })
    } else if (typeof m[1] === 'string') {
      segments.push({ kind: 'block', value: normalizeMath(m[1]) })
    } else if (typeof m[2] === 'string') {
      const inner = normalizeMath(m[2])
      // NTA blank placeholders ("$________ m$") are not math — typesetting
      // them yields subscript garbage. Render as plain text instead.
      if (/_{3,}/.test(inner)) {
        segments.push({ kind: 'text', value: inner })
      } else if (inner.trim() === '') {
        // corpus artifact: "${}$" (empty math) marks a lost inline value —
        // NTA prints these as blanks, so render a blank instead of nothing
        segments.push({ kind: 'text', value: '____' })
      } else {
        segments.push({ kind: 'inline', value: inner })
      }
    }
    last = re.lastIndex
  }
  if (last < input.length) segments.push({ kind: 'text', value: input.slice(last) })
  return segments
}

/** Split a text segment on newlines so each line renders in its own block
 *  row — whitespace-pre-line alone collapses inside flex parents oddly.
 *  SINGLE-LINE segments must stay INLINE: multi-line blocks around inline
 *  math ($...$ between two text segments) would push the formula onto its
 *  own line and visually "break" the sentence (prod bug 2026-11-28). */
/** Minimal inline markdown for corpus solution bodies: **bold** and *italic*
 *  (the corpus importers emit them; they used to render as literal
 *  asterisks — prod bug 2026-12-02). */
function renderLine(line: string): React.ReactNode {
  if (line === '') return '\u00A0'
  const parts = line.split(/(\*\*[^*]+\*\*|\*[^*\n]+\*)/g)
  if (parts.length === 1) return line
  return parts.map((p, i) => {
    if (p.length > 4 && p.startsWith('**') && p.endsWith('**')) {
      return <strong key={i}>{p.slice(2, -2)}</strong>
    }
    if (p.length > 2 && p.startsWith('*') && p.endsWith('*')) {
      return <em key={i}>{p.slice(1, -1)}</em>
    }
    return p
  })
}

function TextChunk({ value }: { value: string }) {
  const lines = value.split('\n')
  if (lines.length === 1) {
    return <span className="inline whitespace-pre-wrap break-words">{renderLine(value)}</span>
  }
  return (
    <>
      {lines.map((line, li) => (
        <span
          key={li}
          className={cn('block whitespace-pre-wrap break-words', li !== lines.length - 1 && 'min-h-[0.9em]')}
        >
          {renderLine(line)}
        </span>
      ))}
    </>
  )
}

export function MathText({
  text,
  className,
}: {
  text: string
  className?: string
}) {
  const segments = useMemo(() => parseSegments(text), [text])
  return (
    <span className={cn('math-text block', className)}>
      {segments.map((s, i) => {
        if (s.kind === 'text') return <TextChunk key={i} value={s.value} />
        if (s.kind === 'inline')
          return (
            <span key={i} className="inline-block max-w-full align-middle overflow-x-auto overflow-y-hidden katex-inline-scroll">
              <InlineMath
                math={s.value}
                renderError={(err) => <code title={err?.message ?? 'math error'}>${s.value}$</code>}
              />
            </span>
          )
        return (
          <span key={i} className="block max-w-full">
            <BlockMath
              math={s.value}
              renderError={(err) => <code title={err?.message ?? 'math error'}>$${s.value}$$</code>}
            />
          </span>
        )
      })}
    </span>
  )
}
