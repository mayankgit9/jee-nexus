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

/** Read a brace-matched {...} group starting at s[i] === '{'. */
function readGroup(s: string, i: number): { body: string; end: number } | null {
  if (s[i] !== '{') return null
  let depth = 0
  for (let j = i; j < s.length; j++) {
    if (s[j] === '\\') { j++; continue }
    if (s[j] === '{') depth++
    else if (s[j] === '}') {
      depth--
      if (depth === 0) return { body: s.slice(i + 1, j), end: j + 1 }
    }
  }
  return null
}

/** Corpus fractions encode the numerator raised and the denominator lowered:
 *  \frac{{}^{A}}{{}_{B}} is A/B, \sqrt{{}^{A}} is \sqrt{A}, and a leading
 *  {} is a baseline artifact (\frac{{}-11}{{}2} is -11/2). Strip that
 *  wrapper when it spans the whole argument. */
function stripScriptWrapper(arg: string): string {
  const m = arg.match(/^\{\}\\?,?[_^]/)
  if (m) {
    const g = readGroup(arg, m[0].length)
    if (g && g.end === arg.length) return g.body
  }
  if (arg.startsWith('{}')) return arg.slice(2).replace(/^\\,/, '')
  return arg
}

/** Rewrite \frac / \sqrt arguments (recursively): unwrap script-wrapped
 *  arguments above, and turn operator-numerator fractions back into the
 *  operator they encode: \frac{+}{y} is +y (e.g. \sqrt{\,}x\frac{+}{y} is
 *  sqrt(x+y)), \frac{-}{1} is -1, \frac{=}{X} is =X. Empty numerators are
 *  left alone: the missing value cannot be recovered in the renderer. */
function rewriteFracSqrt(s: string): string {
  let out = ''
  let i = 0
  while (i < s.length) {
    const isFrac = s.startsWith('\\frac', i)
    const isSqrt = s.startsWith('\\sqrt', i)
    if (isFrac || isSqrt) {
      let j = i + 5
      while (s[j] === ' ') j++
      const a = readGroup(s, j)
      if (a) {
        if (isSqrt) {
          out += `\\sqrt{${rewriteFracSqrt(stripScriptWrapper(a.body))}}`
          i = a.end
          continue
        }
        let k = a.end
        while (s[k] === ' ') k++
        const b = readGroup(s, k)
        if (b) {
          const num = rewriteFracSqrt(stripScriptWrapper(a.body))
          const den = rewriteFracSqrt(stripScriptWrapper(b.body))
          out += /^[+\-=]$/.test(num.trim()) ? `${num.trim()} ${den}` : `\\frac{${num}}{${den}}`
          i = b.end
          continue
        }
      }
    }
    out += s[i]
    i++
  }
  return out
}

/** Integral/sum limits are encoded inside a single script:
 *  ∫{}_{p/6^{p/3}} is ∫_{p/6}^{p/3} and ∫{}^{b_{a}} is ∫_{a}^{b}.
 *  Split at the top-level opposite script. Digit-collapsed limits
 *  (∑{}_{n=119}, ∫{}^{100}) are ambiguous and left for a data fix. */
function rewriteLimits(s: string): string {
  let out = ''
  let i = 0
  while (i < s.length) {
    if ('∫∑∏⋂'.includes(s[i])) {
      let j = i + 1
      if (s.startsWith('{}', j)) j += 2
      if (s.startsWith('\\,', j)) j += 2
      while (s[j] === ' ') j++
      if ((s[j] === '_' || s[j] === '^') && s[j + 1] === '{') {
        const g = readGroup(s, j + 1)
        // already carrying both scripts (∫{}^{log_e 4}_{0}) is proper
        // form, and a subscript after \log is its base, not a limit
        const hasOpposite = g !== null && s[g.end] === (s[j] === '_' ? '^' : '_')
        if (g && !hasOpposite && !/^\\(log|ln)\b/.test(g.body.trim())) {
          const other = s[j] === '_' ? '^' : '_'
          let depth = 0
          let split = -1
          for (let t = 0; t < g.body.length; t++) {
            const c = g.body[t]
            if (c === '\\') { t++; continue }
            if (c === '{') depth++
            else if (c === '}') depth--
            else if (c === other && depth === 0) { split = t; break }
          }
          if (split > 0) {
            const first = g.body.slice(0, split)
            const rest = g.body.slice(split + 1)
            const restGroup = rest.startsWith('{') ? readGroup(rest, 0) : null
            const inner = restGroup && restGroup.end === rest.length ? restGroup.body : rest
            const lower = s[j] === '_' ? first : inner
            const upper = s[j] === '_' ? inner : first
            out += `${s[i]}_{${lower}}^{${upper}}`
            i = g.end
            continue
          }
        }
      }
    }
    out += s[i]
    i++
  }
  return out
}

const GREEK_CAP = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta', 'Eta', 'Theta', 'Iota', 'Kappa', 'Lambda', 'Mu', 'Nu', 'Xi', 'Omicron', 'Pi', 'Rho', 'varTheta', 'Sigma', 'Tau', 'Upsilon', 'Phi', 'Chi', 'Psi', 'Omega']
const GREEK_SMALL = ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta', 'eta', 'theta', 'iota', 'kappa', 'lambda', 'mu', 'nu', 'xi', 'omicron', 'pi', 'rho', 'varsigma', 'sigma', 'tau', 'upsilon', 'phi', 'chi', 'psi', 'omega']
const GREEK_VAR = ['partial', 'varepsilon', 'vartheta', 'varkappa', 'varphi', 'varrho', 'varpi']

/** Mathematical Alphanumeric Symbols (𝐀–𝐳, 𝛢–𝜛 and the bold / bold-italic
 *  Greek blocks): KaTeX has no metrics for most of them. Each Greek block
 *  is 58 code points: 25 capitals (incl. Theta symbol), nabla, 25 small
 *  (incl. final sigma), 7 variants (∂ 𝜖 ϑ ϰ 𝜙 ϱ ϖ). The previous ranges
 *  mapped 𝜖→Ρ, 𝜙→Τ and 𝜕→Π. */
function mathAlphanumeric(c: string): string {
  const cp = c.codePointAt(0)!
  if (cp <= 0x1d44d) return String.fromCharCode(cp - 0x1d434 + 65)
  if (cp <= 0x1d467) return String.fromCharCode(cp - 0x1d44e + 97)
  const off = (cp - 0x1d6a8) % 58
  if (off < 25) return `\\${GREEK_CAP[off]} `
  if (off === 25) return '\\nabla '
  if (off < 51) return `\\${GREEK_SMALL[off - 26]} `
  return `\\${GREEK_VAR[off - 51]} `
}

/** True when offset sits inside a \lim_{...} subscript, where \to is a
 *  limit arrow ("\lim_{\mathit{x}\to -\mathit{a}}") not a vector mark. */
function inLimitSubscript(s: string, offset: number): boolean {
  const lim = s.lastIndexOf('\\lim', offset)
  if (lim < 0) return false
  const sub = s.indexOf('_{', lim)
  if (sub < 0 || sub > offset) return false
  const g = readGroup(s, sub + 1)
  return g !== null && offset < g.end
}

/** Normalize Unicode characters that PDF imports leave inside math segments —
 *  KaTeX rejects them (en-dash superscripts, ×, −) and the whole formula then
 *  falls back to raw text. Mapping to LaTeX equivalents keeps the source
 *  data untouched while making rendering robust. */
function normalizeMath(input: string): string {
  const s = input
    // ---- upstream dataset artifacts (SVG→text restoration leftovers) ----
    // Vector notation: "\mathit{A}\mathit{B}\to ←" / "b\to ←" is
    // \overrightarrow{AB} / \vec{b} mangled by the corpus's MathJax-SVG
    // restoration. Same for subscripted arrows ("A\,_{2\to}" = A₂⃗) and
    // "a\to =" (a vector being defined; limit arrows like "x\to 0" are
    // untouched because they are followed by a value, not an operator).
    // A doubled backslash ("\\to ←", 146 occurrences) is the same artifact.
    .replace(/\\mathit\{([a-zA-Z])\}\\mathit\{([a-zA-Z])\}\\{1,2}to\s*←/g, '\\overrightarrow{$1$2}')
    .replace(/\\mathit\{([a-zA-Z])\}_\{((?:[^{}]|\{[^{}]*\})+)\}\\{1,2}to\s*←/g, '\\vec{\\mathit{$1}_{$2}}')
    .replace(/\\mathrm\{([A-Z])([A-Z])\}\\{1,2}to\s*←/g, '\\overrightarrow{$1$2}')
    .replace(/\\mathit\{([a-zA-Z])\}\\{1,2}to\s*←/g, '\\vec{$1}')
    .replace(/([a-zA-Z])\\{1,2}to\s*←/g, '\\vec{$1}')
    // any remaining "\\to ←" is a reaction arrow at the end of a chemistry
    // segment (the product is in a diagram), not a vector mark
    .replace(/\\\\to\s*←/g, '\\longrightarrow ')
    .replace(/\\mathit\{([a-zA-Z])\}\\,?\_\{([a-zA-Z0-9]+)\\to\}/g, '\\vec{$1_{$2}}')
    // superscript arrow / wedge are the vector / unit-vector marks
    // ("\mathit{a}^{\to}", "\mathit{i}\,^{\wedge}")
    .replace(/\\mathit\{([a-zA-Z])\}\^\{\\to\}/g, '\\vec{\\mathit{$1}}')
    .replace(/\\mathit\{([a-zA-Z])\}\\?,?\^\{\\wedge\}/g, '\\hat{\\mathit{$1}}')
    .replace(/([a-zA-Z])\\?,?\^\{\\wedge\}/g, '\\hat{$1}')
    // combining arrow above (b⃗, F₁⃗) is a vector mark KaTeX cannot render
    .replace(/\\mathit\{([a-zA-Z])\}_\{((?:[^{}]|\{[^{}]*\})+)\}⃗/g, '\\vec{\\mathit{$1}_{$2}}')
    .replace(/\\mathit\{([a-zA-Z])\}⃗/g, '\\vec{\\mathit{$1}}')
    .replace(/([a-zA-Z])⃗/g, '\\vec{$1}')
    // "\mathit{a}\to" followed by an operator or the end of the segment is
    // \vec{a} (300 segment-final occurrences alone); a limit/reaction arrow
    // is followed by its target instead. For + - . require a vector term
    // after the operator so limits like "x\to -a" stay arrows.
    .replace(/\\mathit\{([a-zA-Z])\}_\{((?:[^{}]|\{[^{}]*\})+)\}\\to(?=\s*(?:=|\\times|\\cdot|,|\)|\]|$))/g, '\\vec{\\mathit{$1}_{$2}}')
    .replace(/\\mathit\{([a-zA-Z])\}\\to(?=\s*(?:=|\\times|\\cdot|\\pm|,|\)|\]|$))/g, '\\vec{\\mathit{$1}}')
    .replace(/\\mathit\{([a-zA-Z])\}\\to(?=\s*[-+.])/g, (m, letter: string, offset: number, str: string) =>
      inLimitSubscript(str, offset) ? m : `\\vec{\\mathit{${letter}}}`)
    .replace(/([a-z])\\to(?=\s*(?:=|\\times|\\cdot|\\pm|,|\)|\]|$))/g, '\\vec{$1}')
    .replace(/([a-z])\\to(?=\s*[-+.](?!\s*(?:\d|\\infty)))/g, '\\vec{$1}')
    .replace(/([A-Z])\\to(?=\s*(?:=|\\times|\\cdot|\\pm|,|\)))/g, '\\vec{$1}')
    .replace(/=0\\to(?=\s*(?:$|[.,;)]|\\Rightarrow))/g, '=\\vec{0}')
    // unit-vector hat: "\mathit{i}ˆ" / "iˆ" means î — U+02C6 is not a KaTeX
    // glyph, restructure into \hat{...} (proper typesetting + kills the
    // per-formula console warning). Dotless ı/ȷ need \imath/\jmath.
    .replace(/\\mathit\{ı\}ˆ/g, '\\hat{\\imath}')
    .replace(/\\mathit\{ȷ\}ˆ/g, '\\hat{\\jmath}')
    .replace(/ıˆ/g, '\\hat{\\imath}')
    .replace(/ȷˆ/g, '\\hat{\\jmath}')
    .replace(/\\mathit\{([a-zA-Z])\}ˆ/g, '\\hat{\\mathit{$1}}')
    .replace(/\\(mathrm|mathbf)\{([a-zA-Z]*)([a-zA-Z])\}ˆ/g,
      (_, cmd: string, head: string, last: string) =>
        head ? `\\${cmd}{${head}}\\hat{${last}}` : `\\hat{\\${cmd}{${last}}}`)
    .replace(/([a-zA-Z])ˆ/g, '\\hat{$1}')
    // Mathematical Alphanumeric Symbols block (see mathAlphanumeric) and
    // the Planck-constant symbol ℎ, which is just an italic h here
    .replace(/[\u{1D434}-\u{1D467}\u{1D6A8}-\u{1D755}]/gu, mathAlphanumeric)
    .replace(/ℎ/g, 'h')
    // "divides" bar kept as U+2223 by the corpus → plain | (magnitudes)
    .replace(/∣/g, '|')
    // Unicode symbols KaTeX has no metrics for (strict-mode warnings,
    // missing/placeholder glyphs): prime, triangle, perpendicular, top,
    // bullet, double vertical bar, ring, superscript minus/one
    .replace(/′/g, "'")
    .replace(/△/g, '\\triangle ')
    .replace(/⊥/g, '\\perp ')
    .replace(/⊤/g, '\\top ')
    .replace(/•/g, '\\bullet ')
    .replace(/‖/g, '\\|')
    .replace(/˚/g, '^\\circ ')
    .replace(/⁻/g, '-')
    .replace(/¹/g, '1')
    // standard-state / charge marks: E^{\Theta} and E^{\Theta_{cell}} are
    // E^{\ominus...} (every \Theta in the corpus is chemistry, never the
    // angle), a baseline \Theta/\oplus is a charge, and \wedge before a
    // degree mark or digit is molar conductivity Λ, not logical and
    .replace(/\^\{\\Theta([A-Z][^{}]*)\}/g, '^{\\ominus}_{$1}')
    .replace(/\^\{o([A-Z][^{}]*)\}/g, '^{\\circ}_{$1}')
    .replace(/\^\{\\Theta/g, '^{\\ominus')
    .replace(/\\Theta/g, '^{\\ominus}')
    .replace(/\\oplus/g, (m, offset: number, str: string) =>
      str.slice(Math.max(0, offset - 2), offset) === '^{' ? m : '^{\\oplus}')
    .replace(/\\wedge(?=\s*(?:\^\{∘|\d))/g, '\\Lambda')
    // degree / standard-state circle: ^{\mathit{o}}, 10^{-2∘}C, tan75∘, ΔH∘
    // (f∘g function composition keeps the binary operator)
    .replace(/\^\{\\mathit\{o\}\}/g, '^{\\circ}')
    .replace(/\^\{-\s*(\d)∘\}C/g, '^{-$1}{}^{\\circ}C')
    .replace(/(\d)∘/g, '$1^\\circ ')
    .replace(/([A-Z])∘/g, '$1^{\\circ}')
    // function names that lost their backslash (sin2x, cosec, log_e) or
    // had their first letter put under a radical (\sqrt{s}in, \sqrt{l}og)
    .replace(/\\sqrt\{s\}in/g, '\\sin')
    .replace(/\\sqrt\{c\}os/g, '\\cos')
    .replace(/\\sqrt\{t\}an/g, '\\tan')
    .replace(/\\sqrt\{l\}og/g, '\\log')
    .replace(/\\mathrm\{(Sin|Cos|Tan)\}/g, (_, f: string) => `\\${f.toLowerCase()}`)
    .replace(/(^|[^\\a-zA-Z])(cosec|sin|cos|tan|cot|sec|log|ln)(?![a-zA-Z])/g, '$1\\$2')
    // ...but not inside a text group: "\text{sec}" is the unit second, and
    // KaTeX cannot render \sec in text mode (solutions hit this 7 times)
    .replace(/\\(text|mathrm|textbf|textit)\{([^{}]*)\}/g, (_, cmd: string, body: string) =>
      `\\${cmd}{${body.replace(/\\(cosec|sin|cos|tan|cot|sec|log|ln)(?![a-zA-Z])/g, '$1')}}`)
    // word subscripts are labels, not products of variables; math mode
    // also swallows their spaces (_{radio waves} → "radiowaves")
    .replace(/([_^])\{([a-z]{3,}(?: [a-z]+)+|[a-z]{4,})\}/g, (m, script: string, word: string) =>
      ['secx', 'sinx', 'cosx', 'tanr'].includes(word) ? m : `${script}{\\text{${word}}}`)
    // a bare % comments out the rest of the formula in KaTeX (_{100%});
    // a Greek command glued to the next word is undefined (\ThetaZn)
    .replace(/(?<!\\)%/g, '\\%')
    .replace(/\\(alpha|beta|gamma|delta|epsilon|zeta|eta|theta|iota|kappa|lambda|mu|nu|xi|pi|rho|sigma|tau|upsilon|phi|chi|psi|omega|Gamma|Delta|Theta|Lambda|Xi|Pi|Sigma|Upsilon|Phi|Psi|Omega)(?=[A-Za-z])/g, '\\$1{}')
    // same gluing for arrow/relation commands, e.g. the data-fix $$ join
    // turned "$\Rightarrow$$f_{2}=...$" into "\Rightarrowf_{2}" (undefined).
    // Only commands that are not a prefix of a longer KaTeX command
    // (\to/\in/\le excluded: \top, \int, \left...), longest first.
    .replace(/\\(Leftrightarrow|Longrightarrow|Longleftarrow|Rightleftharpoons|rightleftharpoons|Rightarrow|Leftarrow|longrightarrow|longleftarrow|rightarrow|leftarrow|implies|infty|subseteq|supseteq|propto|equiv|cdots|cdot|times)(?=[A-Za-z])/g, '\\$1{}')
    // empty script after a base is a $$-join artifact ("f$_{1}$$_{}$" ->
    // "_{1}_{}", a double-subscript error); it carries no meaning, drop it.
    // A segment-initial "_{}" is left alone (orphan-subscript corpus style).
    .replace(/(?<=[\w}])[_^]\{\s*\}/g, '')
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
  // structural rewrites, then π: a p over a plain number is π in every
  // corpus occurrence (\frac{{}^{3\mathit{p}}}{{}_{4}} is 3π/4, \mathit{p}/6
  // in integral limits is π/6); a bare \mathit{p} is left alone because it
  // is also momentum / pressure / the p orbital
  return rewriteLimits(rewriteFracSqrt(s))
    .replace(/\\frac\{(-?\s*(?:\d+|[a-z])?)\\mathit\{p\}(\d?)\}\{(\d+)\}/g,
      (_, coef: string, exp: string, den: string) =>
        `\\frac{${coef}\\pi${exp ? `^{${exp}}` : ''}}{${den}}`)
    .replace(/\\mathit\{p\}\s*\/\s*(\d+)(?!\d)/g, '\\pi/$1')
}

/** Split raw text into text / inline math / display math segments */
export function parseSegments(input: string): Segment[] {
  const segments: Segment[] = []
  // $$...$$ first (display), then $...$ (inline); \$ escapes a literal
  // dollar, including inside math. Inline math may span a single newline
  // (never a blank line, so a stray $ in prose cannot swallow a paragraph).
  const re = /\$\$((?:\\\$|[\s\S])+?)\$\$|\$((?:\\\$|[^$\n]|\n(?!\n))+?)\$|\\\$/g
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(input))) {
    if (m.index > last) segments.push({ kind: 'text', value: input.slice(last, m.index) })
    if (m[0] === '\\$') {
      segments.push({ kind: 'text', value: '$' })
    } else {
      const kind = typeof m[1] === 'string' ? 'block' : 'inline'
      const inner = normalizeMath(kind === 'block' ? m[1] : m[2])
      // NTA blank placeholders ("$________ m$") are not math — typesetting
      // them yields subscript garbage. Render as plain text instead.
      if (/_{3,}/.test(inner)) {
        segments.push({ kind: 'text', value: inner })
      } else if (inner.replace(/[{}\s]/g, '') === '') {
        // corpus artifact: "${}$" (399 occurrences) marks a lost inline
        // value — NTA prints these as blanks, so render a blank instead
        // of the invisible empty group KaTeX would produce
        segments.push({ kind: 'text', value: '____' })
      } else {
        segments.push({ kind, value: inner })
      }
    }
    last = re.lastIndex
  }
  if (last < input.length) segments.push({ kind: 'text', value: input.slice(last) })
  // Adjacent inline segments whose second half is a script belong to one
  // formula: "$\Delta$$_{0}$" is Δ₀, not Δ followed by a floating ₀.
  // Brace the first half so a script-ending formula cannot produce a
  // double-superscript error. Non-script neighbours stay separate
  // (truth-table cells "$1101$$1301$" must not fuse into one number).
  const merged: Segment[] = []
  for (const seg of segments) {
    const prev = merged[merged.length - 1]
    if (prev?.kind === 'inline' && seg.kind === 'inline' && /^\s*[_^]/.test(seg.value)) {
      prev.value = `{${prev.value}}${seg.value}`
    } else {
      merged.push({ ...seg })
    }
  }
  return merged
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
