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
  | { kind: 'break'; value: 'para' | 'line' }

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

/** True when arg is exactly a script wrapper {}^{A} / {}_{B} (incl.
 *  the {}\,{}^{A} variant); returns the script kind and inner body. */
function scriptWrapper(arg: string): { kind: '^' | '_'; body: string } | null {
  const m = arg.match(/^\{\}\\?,?([_^])/)
  if (!m) return null
  const g = readGroup(arg, m[0].length)
  return g && g.end === arg.length ? { kind: m[1] as '^' | '_', body: g.body } : null
}

const EMPTY_RADICAND = /^(?:\\,)?\s*$/

/** Radicand encoded as a plain fraction token-split: \frac{d}{d} is the
 *  two-digit number dd, \frac{\mathit{a}}{\mathit{b}} is the product ab,
 *  \frac{\mathit{a}}{{}_{n}} is a_n. Returns null when not that shape. */
function fracTokenSplit(num: string, den: string): string | null {
  const n = num.trim(), d = den.trim()
  if (/^\d$/.test(n) && /^\d$/.test(d)) return n + d
  const mn = n.match(/^\\mathit\{([a-zA-Z])\}$/)
  const md = d.match(/^\\mathit\{([a-zA-Z])\}$/)
  if (mn && md) return `\\mathit{${mn[1]}}\\mathit{${md[1]}}`
  if (/^\d$/.test(n) && md) return `${n}\\mathit{${md[1]}}`
  if (mn && /^\d$/.test(d)) return `\\mathit{${mn[1]}}${d}`
  // plain capital + digit is the same flattened subscript (I1, V1):
  // \sqrt{\,}\frac{I}{1} is \sqrt{I1}, not a blank radicand over I/1
  if (/^[A-Z]$/.test(n) && /^\d$/.test(d)) return `${n}${d}`
  const sub = scriptWrapper(d)
  if (mn && sub?.kind === '_') return `\\mathit{${mn[1]}}_{${rewriteFracSqrt(sub.body)}}`
  if (/^[a-zA-Z]$/.test(n) && sub?.kind === '_') return `${n}_{${rewriteFracSqrt(sub.body)}}`
  return null
}

/** Rewrite \frac / \sqrt arguments (recursively). Corpus radical
 *  encodings (bank audit 2026-12-18, 16,628 \sqrt occurrences):
 *  A \frac{\sqrt{\,}}{R} is \sqrt{R} (8,990) — radicand below vinculum
 *  F \frac{R}{\sqrt{\,}} is \sqrt{R} (689) — mirror image
 *  B \frac{\sqrt{{}^{A}}}{{}_{B}} is \sqrt{A/B} (1,384) — script wrappers
 *    are the division signal; plain \frac{\sqrt{A}}{B} is NOT this
 *  D \sqrt{\,}\frac{d}{d} is \sqrt{dd} (1,030) and sibling token splits
 *  Operator-numerator fractions are operators: \frac{+}{y} is +y.
 *  \dfrac is always clean typesetting and is never rewritten. */
function rewriteFracSqrt(s: string): string {
  let out = ''
  let i = 0
  while (i < s.length) {
    const isFrac = s.startsWith('\\frac', i) && !s.startsWith('\\dfrac', i)
    const isSqrt = s.startsWith('\\sqrt', i)
    if (isFrac || isSqrt) {
      let j = i + 5
      while (s[j] === ' ') j++
      const a = readGroup(s, j)
      if (a) {
        if (isSqrt) {
          if (EMPTY_RADICAND.test(a.body)) {
            // D: empty radicand, radicand follows as a fraction token-split
            let k = a.end
            while (s[k] === ' ') k++
            if (s.startsWith('\\frac', k) && !s.startsWith('\\dfrac', k)) {
              let m = k + 5
              while (s[m] === ' ') m++
              const n1 = readGroup(s, m)
              const d1 = n1 ? readGroup(s, n1.end) : null
              if (n1 && d1) {
                const split = fracTokenSplit(n1.body, d1.body)
                if (split !== null) {
                  out += `\\sqrt{${rewriteFracSqrt(split)}}`
                  i = d1.end
                  continue
                }
                // \sqrt{\,}\frac{\frac{d}{d}}{e} is \sqrt{dd}/e
                const inner = n1.body.trim().match(/^\\frac\{(\d)\}\{(\d)\}$/)
                if (inner && /^\d+$/.test(d1.body.trim())) {
                  out += `\\frac{\\sqrt{${inner[1]}${inner[2]}}}{${d1.body.trim()}}`
                  i = d1.end
                  continue
                }
                // \sqrt{\,}\frac{-}{1} is \sqrt{-1}
                if (/^[+\-]$/.test(n1.body.trim())) {
                  out += `\\sqrt{${n1.body.trim()}${rewriteFracSqrt(stripScriptWrapper(d1.body))}}`
                  i = d1.end
                  continue
                }
              }
            }
            // D-linear: \sqrt{\,}1\frac{-}{\mathit{x}} is \sqrt{1-x},
            // \sqrt{\,}\mathit{x}^{2}\frac{+}{1} is \sqrt{x^2+1}. Consume
            // atoms joined by operator-fractions; stop at relations,
            // commas, closing brackets or a second empty sqrt.
            {
              let k = a.end
              let radicand = ''
              let atoms = 0
              while (k < s.length) {
                while (s[k] === ' ') k++
                const rest = s.slice(k)
                const opFrac = rest.match(/^\\frac\{([+\-]|\\times|\\cdot)\}\{/)
                if (opFrac && atoms > 0) {
                  const g = readGroup(s, k + opFrac[0].length - 1)
                  if (!g) break
                  radicand += `${opFrac[1]}${rewriteFracSqrt(stripScriptWrapper(g.body))}`
                  k = g.end
                  atoms++
                  continue
                }
                if (atoms > 0 && !/^(?:\^|_|\d|\\mathit\{|\\frac\{)/.test(rest)) break
                const atom = rest.match(/^(?:\d+(?:\.\d+)?|\\mathit\{[a-zA-Z]\}|[a-zA-Z])(?:\^\{[^{}]*\}|_\{[^{}]*\}|\^\d|_\d)?/)
                if (atom) {
                  radicand += atom[0]
                  k += atom[0].length
                  atoms++
                  continue
                }
                if (rest.startsWith('\\frac') && atoms > 0) {
                  // plain frac after an atom is a token-split continuation
                  let m = k + 5
                  while (s[m] === ' ') m++
                  const n1 = readGroup(s, m)
                  const d1 = n1 ? readGroup(s, n1.end) : null
                  const split = n1 && d1 ? fracTokenSplit(n1.body, d1.body) : null
                  if (split === null || !d1) break
                  radicand += split
                  k = d1.end
                  atoms++
                  continue
                }
                break
              }
              if (atoms > 0 && radicand) {
                out += `\\sqrt{${rewriteFracSqrt(radicand)}}`
                i = k
                continue
              }
            }
            out += '\\sqrt{\\,}'
            i = a.end
            continue
          }
          out += `\\sqrt{${rewriteFracSqrt(stripScriptWrapper(a.body))}}`
          i = a.end
          continue
        }
        let k = a.end
        while (s[k] === ' ') k++
        const b = readGroup(s, k)
        if (b) {
          const numRaw = a.body.trim()
          const denRaw = b.body.trim()
          // Numerator slot holds only a closing bracket or the vector/hat
          // mark of the real numerator, which sits before the fraction:
          // (6,2,3\frac{)}{7} is (6,2,3)/7, qE\frac{⃗}{m} is qE⃗/m,
          // a·b|b\frac{⃗}{|} is a·b/|b| (158 occ). As written they render
          // a blank/bracket numerator over the denominator.
          if (/^(?:⃗|ˆ|\\to|\)|\])$/.test(numRaw) && denRaw) {
            const den = rewriteFracSqrt(stripScriptWrapper(b.body))
            if (denRaw === '|' || denRaw === '∣') {
              const bar = out.lastIndexOf('|')
              if (bar >= 0 && out[bar - 1] !== '/') out = `${out.slice(0, bar)}/${out.slice(bar)}`
              out += '|'
            } else {
              if (numRaw === '⃗' || numRaw === '\\to' || numRaw === 'ˆ') {
                const cmd = numRaw === 'ˆ' ? '\\hat' : '\\vec'
                out = out.replace(/(\\mathit\{[a-zA-Z]\}|[a-zA-Z])$/,
                  base => (out.endsWith('}') && !base.startsWith('\\mathit') ? base : `${cmd}{${base}}`))
              } else {
                out += numRaw
              }
              out += `/${/[+\-]/.test(den) && den.length > 1 ? `(${den})` : den}`
            }
            i = b.end
            continue
          }
          // Baseline artifact: \frac{}{X} is just X (826 occ: options
          // \frac{}{\sqrt{2}/a}, sin\frac{}{\theta}, \frac{}{\text{Option B}},
          // a=\frac{}{6}); \frac{X}{} likewise (3 occ). As written they
          // render a fraction with a blank numerator/denominator.
          if (EMPTY_RADICAND.test(numRaw) && denRaw) {
            out += rewriteFracSqrt(stripScriptWrapper(b.body))
            i = b.end
            continue
          }
          if (numRaw && EMPTY_RADICAND.test(denRaw)) {
            out += rewriteFracSqrt(stripScriptWrapper(a.body))
            i = b.end
            continue
          }
          const numSqrt = numRaw.match(/^\\sqrt\{([\s\S]*)\}$/)
          const denSqrt = denRaw.match(/^\\sqrt\{([\s\S]*)\}$/)
          // A: \frac{\sqrt{\,}}{R} = \sqrt{R}
          if (numSqrt && EMPTY_RADICAND.test(numSqrt[1])) {
            const inner = denRaw.match(/^\\frac\{([\s\S]*)\}\{([\s\S]*)\}$/)
            const split = inner ? fracTokenSplit(inner[1], inner[2]) : null
            out += `\\sqrt{${rewriteFracSqrt(split ?? stripScriptWrapper(b.body))}}`
            i = b.end
            continue
          }
          // F: \frac{R}{\sqrt{\,}} = \sqrt{R}
          if (denSqrt && EMPTY_RADICAND.test(denSqrt[1])) {
            const inner = numRaw.match(/^\\frac\{([\s\S]*)\}\{([\s\S]*)\}$/)
            const split = inner ? fracTokenSplit(inner[1], inner[2]) : null
            out += `\\sqrt{${rewriteFracSqrt(split ?? stripScriptWrapper(a.body))}}`
            i = b.end
            continue
          }
          // B: \frac{\sqrt{{}^{A}}}{{}_{B}} = \sqrt{A/B}; a following
          // operator fraction belongs inside the radicand (18 cases)
          const denScript = scriptWrapper(b.body)
          if (numSqrt && denScript?.kind === '_') {
            const radScript = scriptWrapper(numSqrt[1])
            if (radScript?.kind === '^') {
              let radicand = `\\frac{${rewriteFracSqrt(radScript.body)}}{${rewriteFracSqrt(denScript.body)}}`
              let end = b.end
              const tail = s.slice(end).match(/^\s*\\frac\{([+\-])\}\{/)
              if (tail) {
                const g = readGroup(s, end + tail[0].length - 1)
                if (g) {
                  radicand += `${tail[1]}${rewriteFracSqrt(stripScriptWrapper(g.body))}`
                  end = g.end
                }
              }
              out += `\\sqrt{${radicand}}`
              i = end
              continue
            }
          }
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

/** Field-level prose context for Greek mis-map rules. The corpus extraction
 *  turned λ into \mathit{l}, π into \mathit{p}, μ into \mathit{m} etc., but
 *  those Latin letters are also genuine variables (length l, momentum p),
 *  so conversion needs the surrounding prose, not just the segment. */
type MathContext = {
  /** prose immediately before this segment (same field) */
  before: string
  /** prose immediately after this segment (same field) */
  after: string
  /** whole field, for system/wavelength/etc. detection */
  field: string
  /** rendering an answer option (bare digit-π forms are π there) */
  option?: boolean
}

const UNI_SUB: Record<string, string> = {
  '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6',
  '₇': '7', '₈': '8', '₉': '9', '₊': '+', '₋': '-', '₌': '=', '₍': '(', '₎': ')',
  'ₐ': 'a', 'ₑ': 'e', 'ₕ': 'h', 'ᵢ': 'i', 'ⱼ': 'j', 'ₖ': 'k', 'ₗ': 'l',
  'ₘ': 'm', 'ₙ': 'n', 'ₒ': 'o', 'ₚ': 'p', 'ᵣ': 'r', 'ₛ': 's', 'ₜ': 't',
  'ᵤ': 'u', 'ᵥ': 'v', 'ₓ': 'x',
}
const UNI_SUP: Record<string, string> = {
  '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6',
  '⁷': '7', '⁸': '8', '⁹': '9', '⁺': '+', '⁻': '-', '⁼': '=', '⁽': '(', '⁾': ')',
  'ᵃ': 'a', 'ᵇ': 'b', 'ᶜ': 'c', 'ᵈ': 'd', 'ᵉ': 'e', 'ᶠ': 'f', 'ᵍ': 'g',
  'ʰ': 'h', 'ⁱ': 'i', 'ʲ': 'j', 'ᵏ': 'k', 'ˡ': 'l', 'ᵐ': 'm', 'ⁿ': 'n',
  'ᵒ': 'o', 'ᵖ': 'p', 'ʳ': 'r', 'ˢ': 's', 'ᵗ': 't', 'ᵘ': 'u', 'ᵛ': 'v',
  'ʷ': 'w', 'ˣ': 'x', 'ʸ': 'y', 'ᶻ': 'z',
}
const SUB_CHARS = Object.keys(UNI_SUB).join('')
const SUP_CHARS = Object.keys(UNI_SUP).join('')

/** Unicode sub/superscript runs inside \text{...} ("O₂" in
 *  \text{rms, O₂}): close the text group, emit a real script, reopen.
 *  KaTeX has no metrics for ₂/₀ inside math (tofu + console warnings). */
function textGroupScripts(s: string): string {
  return s.replace(/\\text\{([^{}]*)\}/g, (m, body: string) => {
    if (!new RegExp(`[${SUB_CHARS}${SUP_CHARS}]`).test(body)) return m
    let out = ''
    let rest = body
    const re = new RegExp(`([${SUB_CHARS}]+)|([${SUP_CHARS}]+)`)
    let mm: RegExpExecArray | null
    while ((mm = re.exec(rest))) {
      const pre = rest.slice(0, mm.index)
      if (pre) out += `\\text{${pre}}`
      const map = mm[1] ? UNI_SUB : UNI_SUP
      const inner = [...mm[0]].map(c => map[c]).join('')
      out += `${mm[1] ? '_' : '^'}{${inner}}`
      rest = rest.slice(mm.index + mm[0].length)
    }
    if (rest) out += `\\text{${rest}}`
    return out
  })
}

/** A math command inside \text{...} is an undefined-control-sequence hard
 *  failure ("\text{Force \times distance}", "\text{pE\theta}"). Split the
 *  group around the command: \text{Force }\times\text{ distance}. A body
 *  that is itself math with nested groups ("\text{\mathit{f}\circ\mathit{g}}"
 *  from the letter-by-letter subscript rule, PYQ25-0123-M-M-29) unwraps. */
function splitTextGroups(s: string): string {
  let out = ''
  let i = 0
  while (i < s.length) {
    if (s.startsWith('\\text{', i)) {
      const g = readGroup(s, i + 5)
      if (g && /\\[a-zA-Z]/.test(g.body)) {
        // nested groups: unwrap only a body that is itself math
        // ("\mathit{f}\circ\mathit{g}"); prose with a nested group
        // ("\text{ upto $n^{\text{th}}$ term is }") is valid KaTeX
        // text mode and must stay wrapped
        out += g.body.includes('{')
          ? (g.body.trim().startsWith('\\') ? g.body : `\\text{${g.body}}`)
          : g.body
              .split(/(\\[a-zA-Z]+)/g)
              .map(part => (!part ? '' : part.startsWith('\\') ? part : `\\text{${part}}`))
              .join('')
        i = g.end
        continue
      }
    }
    out += s[i]
    i++
  }
  return out
}

/** Standard-state mark with its subscript trapped inside the superscript:
 *  E^{\mathit{o}_{cell}}, E^{\Theta_{Cu2+/Cu}}, E^{0_{\text{cell}}},
 *  P^{\mathit{o}_{A}} are E^{\circ}_{cell} etc. The old regex for the
 *  first form left the superscript's closing brace behind, so 39 segments
 *  were KaTeX hard failures (rendered as raw text). Brace-matched here.
 *  Marker 0 is restricted (word/couple subscripts, never e^{0_g} crystal
 *  field or integral bounds ^{0_{v0}}); \Theta keeps \ominus. */
function rewriteStandardState(s: string): string {
  let out = ''
  let i = 0
  while (i < s.length) {
    if (s[i] === '^' && s[i + 1] === '{') {
      const g = readGroup(s, i + 1)
      if (g) {
        const m = g.body.match(/^(\\mathit\{o\}|\\Theta|∘|o|0)_\{/)
        if (m) {
          const sub = readGroup(g.body, m[0].length - 1)
          if (sub && sub.end === g.body.length) {
            const marker = m[1]
            const wordSub = /\\text\{|\/|\+/.test(sub.body) ||
              /^(?:cell|red|vap|fus|sub|cathode|anode)$/.test(sub.body.trim()) ||
              /^(?:\\mathit\{[a-z]\}){3,}$/.test(sub.body.trim())
            if (marker !== '0' || wordSub) {
              out += `^{${marker === '\\Theta' ? '\\ominus' : '\\circ'}}_{${sub.body}}`
              i = g.end
              continue
            }
          }
        }
        // E^{\circ{}Fe3+/Fe2+} — subscript glued after an empty group
        const glued = g.body.match(/^(∘|\\circ)\{\}([\s\S]+)$/)
        if (glued && !/[{}]/.test(glued[2])) {
          out += `^{\\circ}_{${glued[2]}}`
          i = g.end
          continue
        }
      }
    }
    out += s[i]
    i++
  }
  return out
}

/** \lim_{x\to0+}^{num}_{den} is the corpus raised/lowered fraction encoding
 *  applied to a limit: it is \lim \frac{num}{den}, and as written it is a
 *  double-subscript KaTeX hard failure. */
function rewriteLimFraction(s: string): string {
  let out = ''
  let i = 0
  while (i < s.length) {
    if (s.startsWith('\\lim', i)) {
      let j = i + 4
      while (s[j] === ' ') j++
      if (s[j] === '_' && s[j + 1] === '{') {
        const sub = readGroup(s, j + 1)
        if (sub && s[sub.end] === '^' && s[sub.end + 1] === '{') {
          const num = readGroup(s, sub.end + 1)
          if (num && s[num.end] === '_' && s[num.end + 1] === '{') {
            const den = readGroup(s, num.end + 1)
            if (den) {
              out += `\\lim_{${sub.body}}\\frac{${num.body}}{${den.body}}`
              i = den.end
              continue
            }
          }
        }
      }
    }
    out += s[i]
    i++
  }
  return out
}

/** Collapsed linear system with unambiguous equation boundaries:
 *  "x+y+z=6x+2y+az=bx+2y+3z=14" style segments where an RHS letter/0 is
 *  glued to the next LHS ("=\mathit{b}\mathit{x}+...", "=0\mathit{x}+...")
 *  render as a false equality chain. Split those into aligned rows.
 *  Digit-glued boundaries ("=62\mathit{x}" = 6|2x or 62|x) are ambiguous
 *  and are NOT guessed here — those are data fixes. */
function splitCollapsedSystem(s: string): string {
  if ((s.match(/=/g) || []).length !== 3) return s
  if (/[,;]|\\Rightarrow|\\therefore|\\implies|\\\\/.test(s)) return s
  if (!s.includes('\\mathit{x}') || !s.includes('\\mathit{y}')) return s
  const parts = s.split('=')
  if (parts.length !== 4) return s
  const lhs: string[] = [parts[0]]
  const rhs: string[] = []
  for (let k = 1; k <= 2; k++) {
    const mid = parts[k]
    // RHS is a single parameter letter, or 0, glued to the next LHS which
    // starts with a coefficient/x term containing \mathit{x} before its +
    const m = mid.match(/^(-?\s*(?:\\mathit\{[a-z]\}|0))((?:\d*\\mathit\{x\}|\\mathit\{x\}|[+-]?\s*\d*\\mathit\{x\})[\s\S]*)$/)
    if (!m) return s
    rhs.push(m[1].trim())
    lhs.push(m[2])
  }
  rhs.push(parts[3])
  if (!lhs.every(l => l.includes('\\mathit{x}') && l.includes('\\mathit{y}'))) return s
  const rows = lhs.map((l, i) => `${l.trim()}&=${rhs[i].trim()}`).join('\\\\')
  return `\\begin{aligned}${rows}\\end{aligned}`
}

/** Collapsed piecewise definition: the cases brace/rows were stripped by
 *  extraction, gluing each row's condition to the next row's expression:
 *  "f(x)=[x],x<0|1-x|,x\geq 0" is f(x) = cases([x] x<0, |1-x| x>=0)
 *  (PYQ22-0628-E-M-27; 27 occ / 13 q with two comma conditions).
 *  Rebuild \begin{cases} only when >=2 comma conditions follow an
 *  f(x)= / g(x)= / f'(x)= head and the last condition ends the segment.
 *  Bound/coefficient gluing ("x<02x+3" = x<0, 2x+3; "x<13x-2" = x<1,
 *  3x-2): a digit run whose second digit is non-zero and is followed by
 *  the variable is bound+coefficient, not a two-digit bound ("x<10x"
 *  keeps bound 10, since a 0 coefficient is not an expression). */
function rewritePiecewise(s: string): string {
  if (!/\(\\mathit\{x\}\)=|\(x\)=/.test(s)) return s
  if (s.includes('\\begin{cases}')) return s
  const condRe = /,\s*(?:\\mathit\{x\}|x)\s*(<|>|\\leq|\\geq|\\le|\\ge)\s*(-?)(\d+(?:\.\d+)?)/g
  type Cond = { start: number; end: number; rel: string; bound: string }
  const conds: Cond[] = []
  let m: RegExpExecArray | null
  while ((m = condRe.exec(s))) {
    let bound = m[2] + m[3]
    let end = condRe.lastIndex
    const digits = m[3]
    const rest = s.slice(end)
    if (/^\d+$/.test(digits) && digits.length > 1 && digits[1] !== '0' &&
        /^(?:\\mathit\{x\}|x(?![a-zA-Z]))/.test(rest)) {
      // last digit of the run is the next row's coefficient
      bound = m[2] + digits.slice(0, -1)
      end -= 1
    }
    conds.push({ start: m.index, end, rel: m[1], bound })
  }
  if (conds.length < 2) return s
  const head = s.slice(0, conds[0].start)
  const eq = head.lastIndexOf('=')
  if (eq < 0) return s
  const tail = s.slice(conds[conds.length - 1].end).trim()
  if (tail && !/^[.,;:)]$/.test(tail)) return s
  const rows: string[] = []
  for (let i = 0; i < conds.length; i++) {
    const expr = (i === 0 ? head.slice(eq + 1) : s.slice(conds[i - 1].end, conds[i].start)).trim()
    if (!expr) return s
    rows.push(`${expr}, & \\mathit{x}${conds[i].rel}${conds[i].bound}`)
  }
  return `${head.slice(0, eq + 1)}\\begin{cases}${rows.join('\\\\ ')}\\end{cases}${tail}`
}

/** Normalize Unicode characters that PDF imports leave inside math segments —
 *  KaTeX rejects them (en-dash superscripts, ×, −) and the whole formula then
 *  falls back to raw text. Mapping to LaTeX equivalents keeps the source
 *  data untouched while making rendering robust. */
function normalizeMath(input: string, ctx?: MathContext): string {
  const pre = textGroupScripts(input)
    // C1 control chars (U+0080–U+0094) are a shifted-letter encoding in the
    // 2026 extraction: codepoint − 0x1A is the letter (x=U+0092, y=U+0093,
    // z=U+0094, i=U+0083, j=U+0084, f=U+0080, g=U+0081, h=U+0082, t=U+008E,
    // s=U+008D, r=U+008C, n=U+0088, v=U+0090 in "(v)/(vi)/(vii)" labels).
    // KaTeX has no glyphs for them — they rendered as tofu.
    .replace(/[\u0080-\u0094]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x1a))
    // Unicode sub/superscript runs -> real scripts (₂, ₜ, ⁻⁴, ² …);
    // KaTeX has no metrics for most of them inside math.
    .replace(new RegExp(`[${SUB_CHARS}]+`, 'g'),
      run => `_{${[...run].map(c => UNI_SUB[c]).join('')}}`)
    .replace(new RegExp(`[${SUP_CHARS}]+`, 'g'),
      run => `^{${[...run].map(c => UNI_SUP[c]).join('')}}`)
  const s = rewriteStandardState(pre)
    // angstrom unit inside math: \text{\AA} / \AA is a text-mode accent
    // in KaTeX (strict hard failure, 10 occ) — the glyph itself renders
    .replace(/\\text\{\\AA\}/g, '\\text{Å}')
    .replace(/\\AA\b/g, '\\text{Å}')
    // escaped prime f\'(0) is f'(0), not a text accent (PYQ24-0131-M-M-48)
    .replace(/\\'/g, "'")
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
    .replace(/\\mathit\{ı\}\u02C6/g, '\\hat{\\imath}')
    .replace(/\\mathit\{ȷ\}\u02C6/g, '\\hat{\\jmath}')
    .replace(/ı\u02C6/g, '\\hat{\\imath}')
    .replace(/ȷ\u02C6/g, '\\hat{\\jmath}')
    .replace(/\\mathit\{([a-zA-Z])\}\u02C6/g, '\\hat{\\mathit{$1}}')
    .replace(/\\(mathrm|mathbf)\{([a-zA-Z]*)([a-zA-Z])\}\u02C6/g,
      (_, cmd: string, head: string, last: string) =>
        head ? `\\${cmd}{${head}}\\hat{${last}}` : `\\hat{\\${cmd}{${last}}}`)
    .replace(/([a-zA-Z])\u02C6/g, '\\hat{$1}')
    // Mathematical Alphanumeric Symbols block (see mathAlphanumeric) and
    // the Planck-constant symbol ℎ, which is just an italic h here
    .replace(/[\u{1D434}-\u{1D467}\u{1D6A8}-\u{1D755}]/gu, mathAlphanumeric)
    .replace(/ℎ/g, 'h')
    // ℓn is the natural log, not script-l times n
    .replace(/\\mathit\{ℓ\}\\mathit\{n\}/g, '\\ln')
    .replace(/ℓn/g, '\\ln')
    // script l (length ℓ) and h-bar: \mathit{ℓ} has no KaTeX glyph
    .replace(/\\mathit\{ℓ\}/g, '\\ell')
    .replace(/ℓ/g, '\\ell ')
    .replace(/ℏ/g, '\\hbar ')
    .replace(/Å/g, 'Å')
    // letter-by-letter script labels: _{\mathit{u}\mathit{r}\mathit{e}\mathit{a}}
    // is the word label "urea", not a product of variables (247 occurrences)
    .replace(/([_^])\{((?:\\mathit\{[a-z]\}){3,})\}/g,
      (_, script: string, body: string) =>
        `${script}{\\text{${[...body.matchAll(/\\mathit\{([a-z])\}/g)].map(m => m[1]).join('')}}}`)
    // residual Unicode symbols KaTeX has no metrics for (unknownSymbol
    // warnings / tofu): arrows, relations, brackets, accents
    .replace(/⟶/g, '\\longrightarrow ')
    .replace(/⟵/g, '\\longleftarrow ')
    .replace(/⟷/g, '\\longleftrightarrow ')
    .replace(/⟹/g, '\\Longrightarrow ')
    .replace(/⟺/g, '\\Longleftrightarrow ')
    .replace(/⇌|⇋|⇄|⇆/g, '\\rightleftharpoons ')
    .replace(/⇉/g, '\\rightrightarrows ')
    .replace(/⇓/g, '\\Downarrow ')
    .replace(/⇔/g, '\\Leftrightarrow ')
    .replace(/≃/g, '\\simeq ')
    .replace(/⊖/g, '\\ominus ')
    .replace(/↓/g, '\\downarrow ')
    .replace(/↑/g, '\\uparrow ')
    .replace(/⟂/g, '\\perp ')
    .replace(/⩾/g, '\\geqslant ')
    .replace(/⩽/g, '\\leqslant ')
    .replace(/⋯/g, '\\cdots ')
    .replace(/⋮/g, '\\vdots ')
    .replace(/⌊/g, '\\lfloor ')
    .replace(/⌋/g, '\\rfloor ')
    .replace(/∙|·/g, '\\cdot ')
    .replace(/⟨/g, '\\langle ')
    .replace(/⟩/g, '\\rangle ')
    .replace(/∥/g, '\\parallel ')
    .replace(/⊊/g, '\\subsetneq ')
    .replace(/≡/g, '\\equiv ')
    .replace(/∖/g, '\\setminus ')
    .replace(/∅/g, '\\emptyset ')
    .replace(/⋆/g, '\\star ')
    .replace(/⋘/g, '\\lll ')
    .replace(/∡/g, '\\angle ')
    .replace(/º/g, '^\\circ ')
    .replace(/[‘’]/g, "'")
    .replace(/î/g, '\\hat\\imath ')
    .replace(/\\mathit\{([a-z])\}˙/g, '\\dot{\\mathit{$1}}')
    // radical dot: ĊH3 methyl radical
    .replace(/\\mathit\{([A-Z])\}˙/g, '\\mathit{$1}^\\bullet')
    .replace(/([a-z])˙/g, '\\dot{$1}')
    .replace(/˙/g, '^\\bullet')
    .replace(/([A-Z])¨/g, '\\ddot{$1}')
    // wavenumber ñ is \tilde{\nu}; other letter+tilde is a tilde accent
    .replace(/\\mathit\{n\}˜/g, '\\tilde{\\nu}')
    .replace(/([a-zA-Z])˜/g, '\\tilde{$1}')
    // underbrace label: A⏟_{Reactant 1}
    .replace(/(\\mathit\{[A-Za-z]\}|[A-Za-z])⏟/g, '\\underbrace{$1}')
    .replace(/⏟/g, '')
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
    .replace(/\^\{?o\}?(?=\s*[CK](?![a-zA-Z])|$)/g, '{}^{\\circ}')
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
  // structural rewrites, then Greek mis-maps. Extraction turned λ→l, π→p,
  // μ→m, ω→w, ε→e, γ→g in \mathit{...}; each Latin letter is also a
  // genuine variable, so every rule below is a context where the Greek
  // reading is the only sensible one (verified against corpus samples).
  let out = rewritePiecewise(rewriteLimFraction(rewriteLimits(rewriteFracSqrt(s))))
    // ---- function composition: f∘g degraded to \mathit{f}\mathit{o}\mathit{g}
    // (also g∘f, f∘f; plain fog/gof inside a segment likewise). The o is
    // the composition circle, never ω or a variable. ----
    .replace(/\\mathit\{([fgh])\}\\mathit\{o\}\\mathit\{([fgh])\}/g,
      '\\mathit{$1}\\circ\\mathit{$2}')
    .replace(/\b([fg])o([fg])\b/g, '\\mathit{$1}\\circ\\mathit{$2}')
    // ---- stem π forms the option rules missed: p = 22/7, p = 3.14,
    // sin(100pt) with plain t, μ0 = 4p×10^-7 ----
    .replace(/\\mathit\{p\}(\s*=\s*(?:3\.14|\\frac\{22\}\{7\}|22\s*\/\s*7))/g, '\\pi$1')
    .replace(/(\\(?:sin|cos|tan)\s*\(?\s*\d+(?:\.\d+)?)\\mathit\{p\}(?=t(?![a-zA-Z]))/g, '$1\\pi')
    .replace(/(\d+)\\mathit\{p\}(?=\\times\s*10\^\{-\s*7\})/g, '$1\\pi')
    // ---- π (was \mathit{p}); bare p stays (momentum/pressure/p orbital) ----
    // collapsed evaluation/integral limits: ^{\mathit{p}/40} is
    // ^{\pi/4}_{0} (53 occ, 2nd digit always 0; e^{\mathit{p}/12} is a
    // genuine exponent and does not match), ∫{}^{\mathit{p}0} and
    // ]^{\mathit{p}0} are ∫_0^π / ]_0^π (28 occ)
    .replace(/(?<!e)(?<!\\mathit\{e\})\^\{\\mathit\{p\}\/([234])0\}/g, '^{\\pi/$1}_{0}')
    .replace(/((?:∫|∮|\\int|\\oint)(?:\{\})?(?:\\,)?)\^\{\\mathit\{p\}0\}/g, '$1^{\\pi}_{0}')
    .replace(/\]\^\{\\mathit\{p\}0\}/g, ']^{\\pi}_{0}')
    // 4π ε0 with ε mis-mapped to \in: \mathit{p}\in 0 (19 occ)
    .replace(/\\mathit\{p\}\\in\s*0/g, '\\pi\\varepsilon_0')
    // letter coefficient over a number: \frac{\mathit{n}\mathit{p}}{2}
    // is nπ/2, \frac{2\mathit{n}\mathit{p}}{9}, \frac{\mathit{i}\mathit{p}}{4}
    // (PYQ24-0127-E-M-43 interval [0,np/2]; dp/dt has a letter denominator)
    .replace(/\\frac\{(-?\s*\d*\\mathit\{[nmkri]\})\\mathit\{p\}\}\{(\d+)\}/g,
      '\\frac{$1\\pi}{$2}')
    // p over a plain number: \frac{3p}{4} is 3π/4, p/6 in limits is π/6
    .replace(/\\frac\{(-?\s*(?:\d+|[a-z])?)\\mathit\{p\}(\d?)\}\{(\d+)\}/g,
      (_, coef: string, exp: string, den: string) =>
        `\\frac{${coef}\\pi${exp ? `^{${exp}}` : ''}}{${den}}`)
    .replace(/\\mathit\{p\}(\s*=\s*22\s*\/\s*7)/g, '\\pi$1')
    .replace(/\\mathrm\{take\}(?=\\pi)/g, '\\mathrm{take}\\ ')
    .replace(/\\mathit\{p\}\s*\/\s*(\d+)(?!\d)/g, '\\pi/$1')
    // 4π ε0: \mathit{p}\mathit{e}0 is π·ε₀ in every corpus occurrence
    .replace(/\\mathit\{p\}\\mathit\{e\}0/g, '\\pi\\varepsilon_0')
    .replace(/\\mathit\{p\}\\mathit\{e\}_\{0\}/g, '\\pi\\varepsilon_0')
    // 4π ε0 with ε already restored: 4\mathit{p}\varepsilon_0, q^2π ε0
    .replace(/\\mathit\{p\}(?=\\mathit\{\\varepsilon|\\varepsilon)/g, '\\pi')
    // Bohr angular momentum h/π (2h/π, 8h/π options)
    .replace(/\\frac\{\\mathit\{h\}\}\{\\mathit\{p\}\}/g, '\\frac{\\mathit{h}}{\\pi}')
    // π bond vs 2p orbital: \mathit{p}2\mathit{p}_{x} is π2p_x
    .replace(/\\mathit\{p\}2\\mathit\{p\}_/g, '\\pi 2\\mathit{p}_')
    // area/circumference: pr^2, 2pr, 2pf (f = frequency)
    .replace(/\\mathit\{p\}\\mathit\{r\}\^\{2\}/g, '\\pi\\mathit{r}^{2}')
    .replace(/2\\mathit\{p\}\\mathit\{([rf])\}/g, '2\\pi\\mathit{$1}')
    // trig/SHM coefficient: sin(100pt), cos(11p+…), cos 2px/… is π;
    // a bare cos p is cos φ and stays
    .replace(/(\\(?:sin|cos|tan)\s*\(?\s*(?:\d+(?:\.\d+)?))\\mathit\{p\}(?=\\mathit\{[tx]\}|[)+\-]|$)/g, '$1\\pi')
    .replace(/(\d+)\\mathit\{p\}\\mathit\{t\}/g, '$1\\pi\\mathit{t}')
    // angle range t ∈ (0, 4p) / [0, 2p] is (0, 4π) / [0, 2π]
    .replace(/(\\in\s*[\[(]\s*0\s*,\s*\d+)\\mathit\{p\}(?=[\])])/g, '$1\\pi')
    // 2πf / 2π×… / ×2π at segment end (2p orbital has a subscript, kept)
    .replace(/2\\mathit\{p\}(?=\\mathit\{f\}|f(?![a-zA-Z])|\\times|\/)/g, '2\\pi')
    .replace(/(\\times\s*2)\\mathit\{p\}(?![a-zA-Z}_])/g, '$1\\pi')
    // denominator digit-π: \frac{5}{6p}, \frac{h}{2p} (ħ), \frac{m_0}{4p},
    // \frac{2p}{100p} (272 occ; \int\frac{dy}{2p} with a d-numerator is
    // the one genuine-variable counterexample and is kept)
    .replace(/\}\{(\d+)\\mathit\{p\}\}/g, (m, coef: string, offset: number, str: string) =>
      /\\frac\{\\mathit\{d\}[^{}]*$/.test(str.slice(Math.max(0, offset - 25), offset))
        ? m : `}{${coef}\\pi}`)
    .replace(/\\frac\{(\d+)\\mathit\{p\}\}\{(\d+)\\pi\}/g, '\\frac{$1\\pi}{$2\\pi}')
    .replace(/\\frac\{(\d+)\\mathit\{p\}\}\{\\mathit\{p\}\}/g, '\\frac{$1\\pi}{\\pi}')
    // numeric numerator over bare π: \frac{2}{p}, \frac{315}{p},
    // \sqrt{\frac{2}{p}} (142 occ; kept: \log 0.\frac{6}{p} pressure and
    // V\frac{2}{p} = V²/power, and \frac{1}{p} which is usually a parameter)
    .replace(/\\frac\{([2-9]\d*)\}\{\\mathit\{p\}\}/g,
      (m, num: string, offset: number, str: string) =>
        /(?:0\.|\\mathit\{V\})$/.test(str.slice(Math.max(0, offset - 12), offset))
          ? m : `\\frac{${num}}{\\pi}`)
    // pendulum/SHM numerator over a radical: 2\frac{p}{\sqrt{L/g}} and
    // \frac{p}{\sqrt{2}} are π (176 occ, no momentum counterexample)
    .replace(/\\frac\{(\d*)\\mathit\{p\}\}\{\\sqrt/g, '\\frac{$1\\pi}{\\sqrt')
    .replace(/(\d)\\frac\{\\mathit\{p\}\}\{\\frac/g, '$1\\frac{\\pi}{\\frac')
    .replace(/\\mathit\{p\}3\\mathit\{e\}0/g, '\\pi^{3}\\varepsilon_{0}')
    .replace(/(\d+)\\mathit\{p\}\^\{2\}(?=\\mathit\{\\varepsilon|\\varepsilon)/g, '$1\\pi^{2}')
    // \frac{2p}{T} / \frac{2p}{l} / \frac{2p}{o} is 2π/T, 2π/λ, 2π/ω
    // (2p/m momentum and 6p/a parameter are excluded by the letter set);
    // 2\frac{p}{o} is the same collapsed form, \frac{p}{o} is π/ω
    .replace(/\\frac\{2\\mathit\{p\}\}\{(\\mathit\{[nkwolTb]\})\}/g, '\\frac{2\\pi}{$1}')
    .replace(/(?<![\d}])2\\frac\{\\mathit\{p\}\}\{(\\mathit\{[oklTbr]\})\}/g, '2\\frac{\\pi}{$1}')
    .replace(/\\frac\{\\mathit\{p\}\}\{\\mathit\{o\}\}/g, '\\frac{\\pi}{\\mathit{o}}')
    // B-field denominator collapsed into the numerator fraction:
    // \mathit{m}_{0}\mathit{I}4\frac{p}{r} is μ₀I/(4πr) (m₀-gated, so
    // dipole \frac{p}{a} options stay)
    .replace(/\\frac\{\\mathit\{p\}\}\{(\\mathit\{[rRad]\})\}/g,
      (m, den: string, offset: number, str: string) =>
        /\\mathit\{m\}(?:_\{0\}|0)/.test(str.slice(Math.max(0, offset - 32), offset))
          ? `\\frac{\\pi}{${den}}` : m)
    // area/volume with thin-space or flattened exponents: pr\,^{2},
    // pR^{3}, pR2, pa^{2} (existing rule only had pr^{2})
    .replace(/\\mathit\{p\}(\\mathit\{[rRa]\}(?:\\,)?(?:\^\{[23]\}|[23](?!\d)))/g, '\\pi$1')
    // digit-π-letter: 4πr, 2πx, 4πa², 6πη (pe), 2πm/qB, 4πG
    // (538 occ; pq probability, 2py circle parameter and 2pz orbital
    // are excluded by the letter set, _{2px} orbital by the subscript guard)
    .replace(/(\d+(?:\.\d+)?)\\mathit\{p\}(\\mathit\{[a-xA-Z]\})/g,
      (m, coef: string, letter: string, offset: number, str: string) =>
        /[qyz]\}$/.test(letter) || /_\{\d*$/.test(str.slice(Math.max(0, offset - 6), offset)) ||
        // x²−4px+q²… is a parameter pair (p,q), not 4πx (PYQ23-0129-M-M-40)
        (letter === '\\mathit{x}' && str.includes('\\mathit{q}'))
          ? m : `${coef}\\pi${letter}`)
    .replace(/(\d+)\\mathit\{p\}([rRf])(?![a-zA-Z])/g, '$1\\pi$2')
    // digit-π before a radical or a unit: 2π√(l/g), 100π rad s⁻¹,
    // 0.02π s, 2π C (48 unit occ, all π; p\text{-}Br para- stays)
    .replace(/(\d+(?:\.\d+)?)\\mathit\{p\}(?=\\sqrt|\\frac\{\\sqrt|\\text\{(?:rad|s|cm|m\/s|C|Wb|V|Nm))/g,
      '$1\\pi')
    .replace(/\\mathit\{p\}(?=\\text\{rad)/g, '\\pi')
    // trig πx: sin px / cos px / sin2(px) (67 occ; bare sin p is an
    // angle variable, sin p = 1/√5, and stays)
    .replace(/(\\(?:sin|cos|tan)(?:\s*\d)?\s*\(?\s*(?:\d+)?)\\mathit\{p\}(?=\\mathit\{x\})/g, '$1\\pi')
    // π − inverse trig: p − sin⁻¹(63/65) options (18 occ)
    .replace(/\\mathit\{p\}(\s*-\s*\\(?:sin|cos|tan)\s*(?:\\,)?\s*\^\{-)/g, '\\pi$1')
    // collapsed π-fraction: sin p\frac{2}{2} is sin(π/2), cos2p\frac{3}{3},
    // Area = p\frac{1}{6} + … — glyph only, structure is a data fix;
    // gated on trig/π/area in the segment so parameter p\frac{2}{4} stays
    .replace(/(\d*)\\mathit\{p\}(\\frac\{\d+\}\{\d+\})/g,
      (m, coef: string, frac: string, _offset: number, str: string) =>
        /\\(?:sin|cos|tan|pi)\b|\\text\{Area\}/.test(str) ? `${coef}\\pi${frac}` : m)
    // 4π²l/g pendulum, 4π²r³ Kepler, 8π²m Schrödinger (4p²+q² parameter
    // and 18p² options are excluded by the following-token guard)
    .replace(/([48])\\mathit\{p\}(?:\\,)?\^\{2\}(?=\\frac\{\\mathit\{[lL]\}|\\mathit\{[lLmr]\}|\\ell|\\varepsilon)/g,
      '$1\\pi^{2}')
    // digit-π as a term in a segment that already contains π
    // (8p − π/2 = 15π/2, = 7p after 2π, 6p + a ≤ np/2) or √3
    // (12p − 3√3 area options); π*2p orbital is star-guarded
    .replace(/(\d+(?:\.\d+)?)\\mathit\{p\}(?=\s*(?:[-+=),;\]]|$))/g,
      (m, coef: string, offset: number, str: string) =>
        (str.includes('\\pi') || str.includes('\\sqrt{3}')) &&
        !/\\ast\}?\s*$/.test(str.slice(Math.max(0, offset - 14), offset))
          ? `${coef}\\pi` : m)
    // whole-segment digit-π with a large coefficient: 18p / 100p / 256p
    // answers (chemistry orbital/electron segments top out at 14p)
    .replace(/^(\s*)(\d+)\\mathit\{p\}(\s*)$/,
      (m, pre: string, coef: string, post: string) =>
        Number(coef) >= 15 ? `${pre}${coef}\\pi${post}` : m)
    // interval (0, p√2); solenoid nπR²
    .replace(/([\[\(]0,)\\mathit\{p\}(?=\\sqrt)/g, '$1\\pi')
    .replace(/\\mathit\{n\}\\mathit\{p\}(?=\\mathit\{R\}\^\{2\})/g, '\\mathit{n}\\pi')
    // \frac{p2}{4√3} options are π² (p²/2m momentum has no radical)
    .replace(/\\frac\{\\mathit\{p\}2\}\{(\d*\\sqrt)/g, '\\frac{\\pi^{2}}{$1')
    // ---- ω (was \mathit{o}); genuine o is a subscript label (Δ_o,
    // E^o standard potential) or a letter in a spelled-out word
    // (\mathit{T}\mathit{o}\mathit{t}al), never these contexts ----
    // trig argument: cos o(t-z/c), sin(ot), cos o_1t (PYQ24-0404-M-P-75)
    .replace(/(\\(?:sin|cos|tan)\s*\(?\s*)\\mathit\{o\}(?=\\mathit\{t\}|t(?![a-zA-Z])|\(|_\{?\d)/g, '$1\\omega')
    // standalone ωt pair (not the "ot" inside a spelled word)
    .replace(/(?<!\\mathit\{[a-zA-Z]\})\\mathit\{o\}\\mathit\{t\}(?!\\mathit\{[a-z]\})/g, '\\omega\\mathit{t}')
    .replace(/(?<!\\mathit\{[a-zA-Z]\})\\mathit\{o\}t(?![a-zA-Z])/g, '\\omega t')
    // ω_1/ω_2 angular velocities (also complex cube roots ω_1/ω_2)
    .replace(/(?<!_\{)\\mathit\{o\}(\\,)?_\{(\d)\}/g, '\\omega_{$2}')
    // ω^2 (SHM mω^2, cube-root 1+ω+ω^2); flattened ω^21 keeps its digits
    .replace(/(?<!\\mathit\{[a-zA-Z]\})\\mathit\{o\}(\\,)?\^\{(\d+)\}/g, '\\omega^{$2}')
    .replace(/1\+\\mathit\{o\}\+/g, '1+\\omega+')
    // reactance ωL / ωC, wave number ω/k, amplitude Aω before trig
    .replace(/\\mathit\{o\}(?=\\mathit\{[LC]\}|[LC](?![a-zA-Z]))/g, '\\omega')
    .replace(/\\frac\{\\mathit\{o\}\}\{\\mathit\{k\}\}/g, '\\frac{\\omega}{\\mathit{k}}')
    .replace(/\\mathit\{A\}\\mathit\{o\}(?=\\(?:cos|sin))/g, '\\mathit{A}\\omega')
    .replace(/\(\\mathit\{o\}1-\s*\\mathit\{o\}2\)/g, '(\\omega_{1}-\\omega_{2})')
    // flattened ω scripts in options: I1ω1^2 (o21), ω1ω2 (o1o2),
    // mω^2 (o2), Mω0 (o0) — extraction dropped the script markers
    .replace(/\\mathit\{o\}21(?!\d)/g, '\\omega_{1}^{2}')
    .replace(/\\mathit\{o\}1\\mathit\{o\}2(?!\d)/g, '\\omega_{1}\\omega_{2}')
    .replace(/(?<!_\{)\\mathit\{o\}2(?!\d)/g, '\\omega^{2}')
    .replace(/\\mathit\{o\}0(?!\d)/g, '\\omega_{0}')
    // slash / bracket / fraction forms: 8ω/3, ω(R1+R2), ω(E×k),
    // sin[ω(t-z/c)], ω·M/(M+m) written ω\frac{M}{M+m}
    .replace(/(?<!\\mathit\{[A-Za-z]\})(?<!_\{)(?<!\^\{)\\mathit\{o\}(?=\s*(?:\/|\(|\[|\\frac))/g, '\\omega')
    // amplitude/field times ω at a term end: aω (speed), Bω, πabBω/R
    .replace(/\\mathit\{([aB])\}\\mathit\{o\}(?=\s*(?:$|[}\])]))/g, '\\mathit{$1}\\omega')
    // ωk / ωE0 wave relations (E^o standard potential is superscript-guarded)
    .replace(/(?<![A-Za-z}])\\mathit\{o\}(?=\\mathit\{[A-Z]\}|[kEB](?![a-z]))/g, '\\omega')
    .replace(/\\mathit\{m\}\\mathit\{o\}(?=\s*(?:$|[}\])]))/g, '\\mathit{m}\\omega')
    .replace(/\\mathit\{m\}\\mathit\{o\}(?=I|\\mathit\{I\})/g, '\\mu_{0}')
    .replace(/\\mathit\{l\}\\mathit\{o\}(?![a-zA-Z])/g, '\\lambda_{0}')
    .replace(/\\mathit\{l\}\\mathit\{i\}(?![a-zA-Z])/g, '\\lambda_{i}')
    // subscript o is zero, not omega: B0, v0, T0, C0, I0, ε0
    // (Δ_o octahedral splitting keeps its letter o; E^{\mathit{o}_{...}}
    // is rewriteStandardState above — a regex here left a stray brace)
    .replace(/\\mathit\{m\}_\{\\mathit\{o\}\}/g, '\\mu_{0}')
    .replace(/\\mathit\{e\}_\{\\mathit\{o\}\}/g, '\\varepsilon_{0}')
    .replace(/\\mathit\{l\}_\{\\mathit\{o\}\}/g, '\\lambda_{0}')
    .replace(/_\{\\mathit\{o\}([23])\}/g, '_{0}^{$1}')
    .replace(/_\{\\mathit\{o\}\}([23])(?!\d)/g, '_{0}^{$1}')
    .replace(/(?<!\\Delta)_\{\\mathit\{o\}\}/g, '_{0}')
    .replace(/(?<!\\Delta)_\{o\}/g, '_{0}')
    // ---- θ (was \mathit{t}) in-segment contexts; bare t elsewhere is
    // time / a substitution variable and stays ----
    // θ = 30°, 0°<θ<90° (degree mark already normalized to ^\circ)
    .replace(/\\mathit\{t\}(_\{\d\})?(\s*=\s*\d+(?:\.\d+)?\s*\^\{\\circ\})/g, '\\theta$1$2')
    .replace(/(\d+\^\{\\circ\}<)\\mathit\{t\}(<\d+\^\{\\circ\})/g, '$1\\theta$2')
    // sin θ_1 / cos θ_2 (subscripted angle; sin t with plain t stays)
    .replace(/(\\(?:sin|cos|tan)\s*)\\mathit\{t\}(\\,)?_\{(\d)\}/g, '$1\\theta_{$3}')
    // θ_0 = cos^-1(…) option form (PYQ19-0412-M-P-55)
    .replace(/\\mathit\{t\}(_\{\d\})(\s*=\s*\\(?:cos|sin|tan)\s*\^\{-)/g, '\\theta$1$2')
    // ---- ω / δ in SHM: x = A sin(wt + d) is sin(ωt + δ) ----
    .replace(/\\sin\s*\(\s*\\mathit\{w\}\\mathit\{t\}\s*\+\s*\\mathit\{d\}\)/g,
      '\\sin(\\omega\\mathit{t}+\\delta)')
    .replace(/(\\(?:sin|cos)\s*\(?\s*)\\mathit\{w\}\\mathit\{t\}/g, '$1\\omega\\mathit{t}')
    // ---- coordinate/root triple (a, b, g[, d]) is (α, β, γ[, δ]) ----
    .replace(/\(\\mathit\{a\},\s*\\mathit\{b\},\s*\\mathit\{g\}\)/g,
      '(\\alpha,\\beta,\\gamma)')
    .replace(/\\mathit\{a\},\s*\\mathit\{b\},\s*\\mathit\{g\},\s*\\mathit\{d\}/g,
      '\\alpha,\\beta,\\gamma,\\delta')
    .replace(/\\mathit\{a\},\s*\\mathit\{b\},\s*\\mathit\{g\}(?=\s*(?:\\in|∈|\\neq|are|be))/g,
      '\\alpha,\\beta,\\gamma')
    .replace(/\\mathit\{a\}\\mathit\{b\}\\mathit\{g\}/g, '\\alpha\\beta\\gamma')
    // ---- λ with a word/unit label: l_max, l_{violet}, l^{absorbed} ----
    .replace(/\\mathit\{l\}([_^]\{\\text\{(?:max|min|obs|violet|red|absorbed|emitted|shortest|longest|incident)\}\})/g,
      '\\lambda$1')
    .replace(/\\mathit\{l\}([_^]\{(?:max|min)\})/g, '\\lambda$1')
    // λ = 5890 Å / λ₁ = 500 nm: a length in nm/Å/pm is a wavelength
    .replace(/\\mathit\{l\}((?:_\{[^}]*\})?\s*=\s*[\d.]+\s*(?:\\text\{|\\mathrm\{)?(?:nm|Å|pm)\b)/g,
      '\\lambda$1')
    // E = hc/λ, E = 1240/λ(in nm), λ = h/(mv), 1/λ = R (Rydberg)
    .replace(/\\frac\{\\mathit\{h\}\\mathit\{c\}\}\{\\mathit\{l\}\}/g,
      '\\frac{\\mathit{h}\\mathit{c}}{\\lambda}')
    .replace(/\\frac\{1240[^}]*\}\{\\mathit\{l\}/g, m => m.replace('\\mathit{l}', '\\lambda'))
    .replace(/\\mathit\{l\}(?=\s*=\s*\\frac\{\\mathit\{h\}\})/g, '\\lambda')
    .replace(/\\frac\{1\}\{\\mathit\{l\}\}(?=\s*=\s*\\mathit\{R\})/g,
      '\\frac{1}{\\lambda}')
    // Bragg/grating: nλ = 2d sinθ, 2d sinθ = nλ
    .replace(/\\mathit\{n\}\\mathit\{l\}(?=\s*=\s*2\\mathit\{d\})/g,
      '\\mathit{n}\\lambda')
    .replace(/(2\\mathit\{d\}[^=]*=\s*\\mathit\{n\})\\mathit\{l\}/g, '$1\\lambda')
    // eigenvalue: |A − λI| = 0
    .replace(/\\mathit\{A\}-\s*\\mathit\{l\}\\mathit\{I\}/g,
      '\\mathit{A}-\\lambda\\mathit{I}')
    // line/vector parameter: r = a + λ(î − 2ĵ + 2k̂), λ·a⃗, λĵ component,
    // (λ − 2)a⃗ scalar multiple, λ₁/λ₂/λ₃ vector components
    .replace(/\\mathit\{l\}(?=\s*\(\s*(?:\d+\s*)?\\hat)/g, '\\lambda')
    .replace(/\\mathit\{l\}(?=\\vec)/g, '\\lambda')
    .replace(/\\mathit\{l\}(?=\\hat\{\\mathit\{[ijk]\}\})/g, '\\lambda')
    .replace(/(\(\\mathit\{l\}[^)]*\)|\\mathit\{l\})(?=\\vec)/g, m =>
      m.replace('\\mathit{l}', '\\lambda'))
    .replace(/\\mathit\{l\}(?=_\{\d\})/g, (m, offset: number, str: string) =>
      str.includes('\\hat') ? '\\lambda' : m)
    // interval upper bound t ∈ (−π/2, p) is π
    .replace(/(\\in\s*\([^)]*,\s*)\\mathit\{p\}(?=\))/g, '$1\\pi')
    // interval endpoints: x in (p, 3pi/2) — partner endpoint already pi
    // or 0 (135 conversions / 42 q, zero false positives in audit)
    .replace(/([\[\(]\s*-?\s*)(\d+\s*)?\\mathit\{p\}(\s*,\s*(?:0|-?\s*(?:\d+\s*)?\\(?:pi|mathit\{p\})(?:\s*\/\s*\d+)?|-?\s*\\frac\{[^{}]*\\(?:pi|mathit\{p\})[^{}]*\}\{\d+\})\s*[\]\)])/g,
      (_, a: string, c: string | undefined, b: string) => `${a}${c ?? ''}\\pi${b}`)
    .replace(/([\[\(]\s*(?:0|-?\s*(?:\d+\s*)?\\(?:pi|mathit\{p\})(?:\s*\/\s*\d+)?|-?\s*\\frac\{[^{}]*\\(?:pi|mathit\{p\})[^{}]*\}\{\d+\})\s*,\s*-?\s*)(\d+\s*)?\\mathit\{p\}(\s*[\]\)])/g,
      (_, a: string, c: string | undefined, b: string) => `${a}${c ?? ''}\\pi${b}`)
    .replace(/([\[\(]\s*-?\s*)(\d+\s*)?\\mathit\{p\}(\s*,\s*(?:0|-?\s*(?:\d+\s*)?\\(?:pi|mathit\{p\})(?:\s*\/\s*\d+)?|-?\s*\\frac\{[^{}]*\\(?:pi|mathit\{p\})[^{}]*\}\{\d+\})\s*[\]\)])/g,
      (_, a: string, c: string | undefined, b: string) => `${a}${c ?? ''}\\pi${b}`)
    .replace(/([\[\(]\s*(?:0|-?\s*(?:\d+\s*)?\\(?:pi|mathit\{p\})(?:\s*\/\s*\d+)?|-?\s*\\frac\{[^{}]*\\(?:pi|mathit\{p\})[^{}]*\}\{\d+\})\s*,\s*-?\s*)(\d+\s*)?\\mathit\{p\}(\s*[\]\)])/g,
      (_, a: string, c: string | undefined, b: string) => `${a}${c ?? ''}\\pi${b}`)
    // general solution 2np ± ... and integral limits int_0^{2p}
    .replace(/\\mathit\{n\}\\mathit\{p\}(?=\\pm)/g, '\\mathit{n}\\pi')
    // integral limits: ∫_0^p is ∫_0^π (PYQ19-0109-M-M-25). The corpus
    // integral sign is Unicode ∫/∮ here — it only becomes \int below,
    // which is why the \int-only form of this rule missed it.
    .replace(/((?:\\int|\\oint|[∫∮])\s*(?:[_^]\{(?:[^{}]|\{[^{}]*\})*\}){0,2})/g, (m: string) =>
      m.replace(/\\mathit\{p\}/g, '\\pi'))
    // decay constant: λ = ln2 / t_{1/2}
    .replace(/\\mathit\{l\}(?=\s*=\s*\\ln\s*2)/g, '\\lambda')
    // sum limits encoded inside one script: ∑{}_{n_{r=0}}^{n} and
    // ∑{}^{n^{r=0}} are both ∑_{r=0}^{n} (as written: double script error)
    .replace(/∑\{\}_\{\\mathit\{([a-z])\}_\{\\mathit\{([a-z])\}=0\}\}\^\{\\mathit\{\1\}\}(\^\{[^}]*\})?/g,
      (_, top: string, bot: string, extra?: string) =>
        `\\sum_{\\mathit{${bot}}=0}^{\\mathit{${top}}}${extra ? `{${extra}}` : ''}`)
    .replace(/∑\{\}\^\{\\mathit\{([a-z])\}[\^_]\{\\mathit\{([a-z])\}=0\}\}(\^\{[^}]*\})?/g,
      (_, top: string, bot: string, extra?: string) =>
        `\\sum_{\\mathit{${bot}}=0}^{\\mathit{${top}}}${extra ? `{${extra}}` : ''}`)
    // big-operator / composition glyphs left as Unicode
    .replace(/∫/g, '\\int ')
    .replace(/∮/g, '\\oint ')
    .replace(/∑/g, '\\sum ')
    .replace(/∏/g, '\\prod ')
    .replace(/⋂/g, '\\bigcap ')
    .replace(/∘/g, '\\circ ')
    // leftover combining vector/hat marks with no base to attach to
    .replace(/[\u20D7\u02C6]/g, '')

  // ---- context-dependent λ/μ (needs the surrounding prose) ----
  const field = ctx?.field ?? ''
  const before = ctx?.before ?? ''
  const after = ctx?.after ?? ''
  const hasL = out.includes('\\mathit{l}')
  // Λ_m molar conductivity (not λ_m wavelength in optics)
  if (/conductiv|conductance/i.test(field)) {
    out = out
      .replace(/\{?\\mathit\{l\}\}?_\{\\mathit\{m\}\}/g, '\\Lambda_{\\mathit{m}}')
      .replace(/\{?\\mathit\{l\}\}?_\{m\}/g, '\\Lambda_{m}')
  }
  if (hasL || out.includes('\\mathit{m}')) {
    const directionCosines =
      /direction cosines/i.test(field) ||
      /\\mathit\{l\}\s*[+-]\s*\\mathit\{m\}\s*[+-]\s*\\mathit\{n\}/.test(field) ||
      /\\mathit\{l\}\^\{2\}\s*\+\s*\\mathit\{m\}/.test(field)
    const systemField =
      /system of (?:linear )?equations/i.test(field) ||
      (/\\mathit\{l\}/.test(field) && /\\mathit\{m\}/.test(field) &&
        (/\\Delta\s*(?:=|_\{|\\,_\{)/.test(field) ||
          /\\mathit\{x\}\s*\+\s*(?:\d\s*)?\\mathit\{y\}/.test(field)))
    const paramInR =
      /\\mathit\{[lm]\}[^a-zA-Z]{0,16}(?:\\in|∈)\s*(?:\\mathbb\{R\}|R\b)/.test(field) &&
      /\\vec|⃗|\\to|line|vector/i.test(field)
    if (!directionCosines && (systemField || paramInR)) {
      // λ, μ parameters of a linear system / line. Line names l_1, l_2
      // (subscript digit) and the liquid-state (l) are not parameters.
      out = out
        .replace(/\\mathit\{l\}(?!_\{?\d)/g, '\\lambda')
        .replace(/\\mathit\{m\}(?!_\{?\d)/g, '\\mu')
    } else if (
      /wavelength/i.test(before.slice(-140)) ||
      /wavelength/i.test(after.slice(0, 60)) ||
      // ($\mathit{l}$ = 632.8 nm): unit in the following prose
      /^\s*=\s*[\d.]+\s*(?:nm|Å|pm)\b/.test(after) ||
      (/wavelength|de\s*-?\s*broglie/i.test(field) &&
        (/\\mathit\{l\}(?:_\{[^}]*\}|\^\{[^}]*\})?\s*(?:=|\\propto|\\approx)/.test(out) ||
          // bare λ, λ₁, λ_Li, (λ₄), path difference λ/4, 7λ/4
          /^\(?\\mathit\{l\}(?:_\{(?:[^{}]|\{[^{}]*\})*\})?\)?$/.test(out.trim()) ||
          /^\\frac\{\\mathit\{l\}\}\{\d+\}$/.test(out.trim()) ||
          /^\d+\\mathit\{l\}\/\d+$/.test(out.trim())))
    ) {
      out = out.replace(/\\mathit\{l\}/g, '\\lambda')
    } else if (
      /ratio/i.test(before.slice(-60)) &&
      (/\\mathit\{l\}\s*:/.test(out) || /^\s*:/.test(after))
    ) {
      // divides AB in the ratio λ : 1
      out = out.replace(/\\mathit\{l\}/g, '\\lambda')
    }
    // line equation r⃗ = a⃗ + λ(...) / μ(...) with no ∈R stated
    if (/\\vec\{\\mathit\{r\}\}/.test(out)) {
      out = out
        .replace(/\\mathit\{l\}(?=\s*\()/g, '\\lambda')
        .replace(/\\mathit\{m\}(?=\s*\()/g, '\\mu')
    }
  }
  // Maxwell equations: μ₀/ε₀ written \mathit{m}_{0} / \mathit{e}0
  if (out.includes('\\oint')) {
    out = out
      .replace(/\\mathit\{m\}_\{[0o]\}/g, '\\mu_0')
      .replace(/\\mathit\{m\}\\\,_\{[0o]\}/g, '\\mu_0')
      .replace(/\\mathit\{e\}0/g, '\\varepsilon_0')
  }
  // roots α, β, γ written \mathit{a}, \mathit{b}, \mathit{g} (bare segments
  // in a roots field; coefficients inside equations stay Latin)
  if (/roots?\b/i.test(field) && /^\\mathit\{[abg]\}$/.test(out.trim())) {
    out = { '\\mathit{a}': '\\alpha', '\\mathit{b}': '\\beta', '\\mathit{g}': '\\gamma' }[out.trim()]!
  }
  // α-particle (segment is just \mathit{a}, prose continues "-particle")
  if (out.trim() === '\\mathit{a}' && /^-particle/.test(after)) out = '\\alpha'
  // refractive index μ written \mathit{m}
  if (
    out.includes('\\mathit{m}') &&
    (/refractive index/i.test(before.slice(-120)) ||
      (/refractive index/i.test(field) && /^\\mathit\{m\}(?:_\{[^}]*\})?$/.test(out.trim())))
  ) {
    out = out.replace(/\\mathit\{m\}/g, '\\mu')
  }
  // ---- β/γ as \mathit{b}/\mathit{g} next to a real α: "2α+b+g"
  // after P(α,β,γ) (live draw; the repo fields with α+b/g are only 10,
  // so this class lives in DB-only questions — renderer is the fix) ----
  if (/\\alpha/.test(out) && /[+\-]/.test(out) &&
      !/\\mathit\{[bg]\}_/.test(out)) {
    out = out
      .replace(/(?<!_\{)(?<!\\mathit\{[a-z]\})\\mathit\{b\}(?!\\mathit\{[a-z]\})/g, '\\beta')
      .replace(/(?<!_\{)(?<!\\mathit\{[a-z]\})\\mathit\{g\}(?!\\mathit\{[a-z]\})/g, '\\gamma')
  }
  // α/β/γ triple spelled across segments ($a$, $b$, $g$ — g as third
  // variable is the degradation tell; clean data writes a,b,c):
  // bare a/b/g/d segments in such a field are the Greek letters
  const greekTripleField =
    /\$\\mathit\{a\}\$,\s*\$\\mathit\{b\}\$,\s*\$\\mathit\{g\}\$/.test(field) ||
    /\\alpha\s*,\s*\\beta\s*,\s*\\gamma/.test(field)
  if (greekTripleField && /^\\mathit\{[abgd]\}$/.test(out.trim())) {
    out = { '\\mathit{a}': '\\alpha', '\\mathit{b}': '\\beta', '\\mathit{g}': '\\gamma', '\\mathit{d}': '\\delta' }[out.trim()]!
  }
  // β-pleated sheet / α-D-glucose / β-D-galactose / γ-hydrogen / α-1,4
  if (out.trim() === '\\mathit{b}' && /^\s*-\s*Pleated/i.test(after)) out = '\\beta'
  if (out.trim() === '\\mathit{a}' && /^-D-/.test(after)) out = '\\alpha'
  if (out.trim() === '\\mathit{b}' && /^-D-/.test(after)) out = '\\beta'
  if (out.trim() === '\\mathit{g}' && /^-\s*(?:hydrogen|carbon)/i.test(after)) out = '\\gamma'
  if (out.trim() === '\\mathit{a}' && /^-1,4/.test(after)) out = '\\alpha'
  // ---- θ from prose: "angle $t_0$", "angular amplitude $t_0$",
  // "deflection … $t_0$", "angle $t$ = 15°" (144 occ / 117 q). Once a
  // subscripted t_i is introduced as an angle in the field, later bare
  // mentions of the same t_i in that field are the same angle; plain
  // t_1/t_2 with no angle introduction (time, temperature) stay. ----
  const angleBefore = /(?:angle|amplitude|deflection|inclination|displacement|deviation)[^$]{0,40}$/i.test(before)
  if (angleBefore && out.includes('\\mathit{t}')) {
    out = out.replace(/\\mathit\{t\}/g, '\\theta')
  }
  // angle $a$ = 30° is α (37 occ / 33 q), same degradation as θ→t
  if (angleBefore && out.trim() === '\\mathit{a}') out = '\\alpha'
  // ---- φ/Φ degraded to $p$ in stems: work function ($p$) is φ,
  // magnetic flux $p$ is Φ (phase-difference values p/4 etc. are π and
  // are handled by the π rules; para-$p$-hydroxy is genuine). ----
  if (out.trim() === '\\mathit{p}') {
    if (/work function\s*\(?\s*$/i.test(before) ||
        /work function[^$]{0,30}(?:is|denoted by|represented by)\s*$/i.test(before)) {
      out = '\\phi'
    } else if (/(?:magnetic\s+)?flux\s*\(?\s*$/i.test(before) &&
               !/flux density\s*\(?\s*$/i.test(before)) {
      out = '\\Phi'
    } else if (/(?:phase angle|phase constant|initial phase)\s*\(?\s*$/i.test(before)) {
      out = '\\phi'
    }
  }
  // 50 $p$ rad/sec, 25×2$p$ rad/s: bare p before rad prose is π
  if (/^\s*rad\b/.test(after)) {
    if (out.trim() === '\\mathit{p}') out = '\\pi'
    out = out.replace(/(\d+(?:\.\d+)?)\\mathit\{p\}$/, '$1\\pi')
  }
  // ---- bare $\mathit{p}$ segment (557 in repo corpus): π split from its
  // coefficient/operator into prose, vs genuine p (momentum, pressure,
  // p-orbital, para-, probability, parameter). Every rule below was
  // audited against all 575 raw occurrences: ~347 π, rest genuine and
  // left untouched. Context is the surrounding prose (before/after). ----
  if (out.trim() === '\\mathit{p}') {
    const b = before, a = after
    const piBare =
      // whole field is just $p$ / $p$²-style option: π (options are π
      // multiples in every corpus case; a lone parameter is never a field)
      /^\$\\mathit\{p\}(\$\$?\^\{2\}\$)?$/.test(field.trim()) ||
      // coefficient split into prose: 4 $p$ ×10⁻⁷, 2 $p$ electrons,
      // 50 $p$ rad, 7 $p$ option (184 occ, all π; 2$p$ orbital is one
      // segment and never reaches here, "digit $p$ orbital" is guarded)
      (/\d\s*$/.test(b) && !/^\s*orbitals?\b/.test(a)) ||
      // π-nouns: π electrons/bond/system/pair/antibonding/multiple bonds
      /^\s*(electrons?|bonds?|system|bonding|pair|antibonding|multiple bonds|molecular orbital)\b/.test(a) ||
      (/^\s*orbitals?\b/.test(a) && /\\pi|bonding|molecular/.test(b)) ||
      /^\s*(back-bond|back-donation|back-bonding)/.test(a) ||
      /^\s*[-–]\s*(acceptors?|accepting|donor|donating|stacking|bonds)\b/.test(a) ||
      /^\s*\(pi\)/.test(a) || /two pi \(\s*$/.test(b) ||
      /^\s*is the mathematical constant pi/.test(a) ||
      /^\s*or lone-pair/.test(a) ||
      (/^\s*type\b/.test(a) && /bond|aromatic|half/i.test(b)) ||
      /^\s*e\$-\$/.test(a) ||
      // pπ–pπ multiple bonds
      /^\s*[-–]\s*p?\s*\$?\\mathit\{p\}/.test(a) ||
      /^\s*\$-\$\s*p\$\\pi\$/.test(a) ||
      // interval/domain endpoints: (0, $p$), [0, $p$], x < $p$, (–$p$, $p$)
      /(?:\(0,\s*|\[0,\s*|\(–\s*|\( -\s*|<\s*|\\leq\$\s*|≤\s*|,\s*)$/.test(b) &&
        /^\s*[)\],]/.test(a) && /sin|cos|tan|\\in|∈|interval|function|values of|solutions in/i.test(b + a) ||
      /^\s*\/\s*\d/.test(a) || // $p$/3 angle, $p$/4
      /^\s*=\s*(3\.14|22\s*\/\s*7)/.test(a) ||
      /\\mathit\{p\}\s*=\s*3\.14/.test(field) || // field defines p = 3.14
      (/[Tt]ake\s*$/.test(b) && /^\s*as\b/.test(a)) ||
      /angles?\s*$/.test(b) ||
      // function argument / evaluation point in trig-DE fields: y($p$),
      // sin($p$x), at x = $p$, x = $p$, y = $p$ + 2
      /(?:y\(|sin\(|cos\(|tan\()\s*$/.test(b) ||
      /(?:at x =|x =|\\mathit\{[xt]\}\$?\s*=)\s*$/.test(b) &&
        /^\s*([,.)]|is\b|\$|$)/.test(a) ||
      (/y =\s*$/.test(b) && /sin|cos/.test(field)) ||
      // period/phase positions: repeats every $p$, phase change of $p$,
      // turns through $p$, integrating 0 to $p$ (angle), arg 0 or $p$
      /(?:repeats (?:every|after)|period|phase (?:is|change of)|differ by|turns through|0 or)\s*$/.test(b) ||
      (/\bto\s*$/.test(b) && /angle|integrat/i.test(b + a)) ||
      (/and\s*$/.test(b) && /^\s*at point/.test(a) && /phase/.test(b)) ||
      // fill-blank coefficient: ______ $p$ J / A, x $p$ m²
      /_{3,}\s*$/.test(b) && /^\s*(J|A|Nm|m\$)/.test(a) ||
      /\bx\s*$/.test(b) && /^\s*(m\$|A\b)/.test(a) ||
      // n$p$ split: 2n $p$ +, x ≠ 2n $p$,
      /(?:^|\d)n\s*$/.test(b) && /^\s*([+\-,.)]|$)/.test(a) ||
      // √-coefficient option: 2√3⁄3 $p$
      /frac\{\\sqrt/.test(b.slice(-40)) && a.trim() === '' ||
      // 11 − $p$ / −$p$ / (x − $p$) cos x
      /[-–+]\s*$/.test(b) && /^\s*([)\],]|$)/.test(a) ||
      /\$-\$\s*$/.test(b) && /^\s*\)/.test(a) ||
      /equals\s*$/.test(b) ||
      // = $p$ r²h / = $p$ab / = $p$ ⇒ / B = $p$ T / L = $p$R
      /=\s*$/.test(b) &&
        /^\s*([+\-–)]|$|r\$|x\$|a\$|ab\b|\(|R\b|T\b|\\times|\$\\(?:Rightarrow|therefore))/.test(a) ||
      // set/parenthesis: {0, $p$}, m($p$ + n), 2($p$ − 1), $p$ + 1 option
      /(?:m\(|\{0,|\{)\s*$/.test(b) && /^\s*([+\-–)}])/.test(a) ||
      (b.trim() === '' && /^\s*([+\-–]|\$-\$)\s*1\b/.test(a)) ||
      (/\(\s*$/.test(b) && /^\s*[+\-–]\s*1\)/.test(a)) ||
      // formula factor: B$p$r², nI$p$R², J × $p$R², × $p$ × 10
      /(?:B|I|J \$\\times\$|\\times\$|×)\s*$/.test(b) &&
        /^\s*(r\$|R\$|\(|\\times)/.test(a) ||
      (b.trim() === '' && /^\s*(T\b|\\times\$ 10)/.test(a)) ||
      (/factor\s*$/.test(b) && /^\s*multiplies/.test(a)) ||
      (/Since\s*$/.test(b) && /^\s*,\s*\$\\mathit\{a\}/.test(a)) ||
      /x = e\s*$/.test(b) ||
      (/\(if\s*$/.test(b) && /^\s*=/.test(a)) ||
      /exact\s*$/.test(b) ||
      /[Dd]imensions of 2 and\s*$/.test(b) ||
      /^\s*is irrational/.test(a)
    if (piBare) out = '\\pi'
  }
  // nπ / mπ general-solution and interval endpoints: x ≠ np,
  // ωt = np, [2mp, 2(m+1)p], 2mp ± a (PYQ24-0127-E-M-43). Gated on a
  // trig/angle field or π already in the segment, so s = np (parallel
  // resistance), bare np (power) and ns²np³ (electron config, also
  // script-guarded) stay. The mathit-before guard keeps "Ampere" intact.
  if (out.includes('\\mathit{p}') &&
      (/\\(?:sin|cos|tan|omega)\b|trigonometr|interval|angle|general solution/i.test(field) ||
       out.includes('\\pi'))) {
    out = out
      .replace(/(?<!\\mathit\{[a-z]\})(\\mathit\{[nm]\})\\mathit\{p\}(?![a-zA-Z0-9_^}]|\\mathit\{|\\,[_^])/g,
        '$1\\pi')
      .replace(/(\(\\mathit\{[nm]\}\+1\))\\mathit\{p\}/g, '$1\\pi')
      // solution list a, 2p−a, 2p+a, 4p−a, … and 6p+a / 8p−a in the
      // same trig field (segment alone carries no π to gate on)
      .replace(/(\d+)\\mathit\{p\}(?=\s*[-+]\s*\\mathit\{a\}(?:\s*[,)\]]|$))/g, '$1\\pi')
  }
  // π-as-p in answer options (audit 2026-12-26): a whole option
  // "$2\mathit{p}$" / "$\mathit{p}$" is 2π/π in every corpus occurrence
  // (54 options, maths+physics, none chemistry); fraction-coefficient
  // $\frac{4}{3}\mathit{p}$, $(\mathit{p}-2)$, $(7\mathit{p}-5)$,
  // $\frac{\mathit{p}-1}{4}$, $\sqrt{\mathit{p}}$ likewise. Guards keep
  // subscripted p_1, the (p,q) parameter pair and orbital 2p_x.
  if (ctx?.option && out.includes('\\mathit{p}') && !out.includes('\\mathit{q}')) {
    out = out
      .replace(/^(\s*-?\d*)\\mathit\{p\}(\s*)$/, '$1\\pi$2')
      .replace(/(\\frac\{[^{}]*\}\{[^{}]*\})\\mathit\{p\}(?=\s*(?:$|[-+),;\]]))/g, '$1\\pi')
      .replace(/\(\s*(-?\d*)\\mathit\{p\}(\s*[-+]\s*\d+\s*\))/g, '($1\\pi$2')
      .replace(/\(\s*(\d+)(\s*[-+]\s*)\\mathit\{p\}(\s*\))/g, '($1$2\\pi$3')
      .replace(/\{\s*(-?\d*)\\mathit\{p\}(\s*[-+]\s*\d+\s*\})/g, '{$1\\pi$2')
      .replace(/\\sqrt\{(-?\d*)\\mathit\{p\}\}/g, '\\sqrt{$1\\pi}')
      .replace(/\\mathit\{p\}\^\{2\}(?=\s*(?:$|[-+),;\]]))/g, '\\pi^{2}')
      .replace(/\\frac\{\\mathit\{p\}2\}/g, '\\frac{\\pi^{2}}')
      .replace(/\{\s*(\d+)(\s*[-+]\s*)\\mathit\{p\}(\s*\})/g, '{$1$2\\pi$3')
      .replace(/([-+]\s*)\\mathit\{p\}(\s*)$/, '$1\\pi$2')
      .replace(/(\\(?:sin|cos|tan)[^=]*?[-+]\s*)\\mathit\{p\}(\s*)$/, '$1\\pi$2')
      .replace(/\\mathit\{e\}\^\{\\mathit\{p\}2\}/g, '\\mathit{e}^{\\pi^{2}}')
      .replace(/(\d+)\\mathit\{p\}(\s*=\s*\d+\s*)$/, '$1\\pi$2')
      .replace(/\\mathit\{p\}(?=\s*[-+]\s*\\sqrt)/g, '\\pi')
      .replace(/(\))\s*\\mathit\{p\}(\s*)$/, '$1\\pi$2')
      .replace(/\\frac\{\\mathit\{p\}\}\{(\d*\\sqrt)/g, '\\frac{\\pi}{$1')
      .replace(/\\mathit\{p\}(\\frac\{\\sqrt)/g, '\\pi$1')
    if (/\\(?:sin|cos|tan)\b/.test(out)) {
      out = out.replace(/\{(\\mathit\{p\})\}/g, '{\\pi}')
    }
  }
  if (ctx?.option && out.includes('\\mathit{p}') && !out.includes('\\mathit{q}')) {
    out = out
      // 2π/(3√3), 2π/√5-style radical denominators
      .replace(/\\frac\{(\d+)\\mathit\{p\}\}\{(\d+)\\sqrt/g, '\\frac{$1\\pi}{$2\\sqrt')
      // area/integral answers: 3π+8, 6π-16, 2+3π, 3π-50log, 0.128π N·m
      .replace(/(\d+(?:\.\d+)?)\\mathit\{p\}(?=\s*(?:[-+]\s*(?:\d|\\frac|\\log)|\\mathrm\{|\\text\{|[,)\]]|$))/g, '$1\\pi')
      .replace(/(^|[-+({\s])\\mathit\{p\}(?=\s*(?:[-+]\s*(?:\d|\\frac|\\tan)|\\tan\s*\^\{-|\\sqrt|\\mathit\{a\}0))/g, '$1\\pi')
      // flattened π²: √2π²/8, ML²/π², 8π²ε0, 4π²r³, 24-π²
      .replace(/(?<=[\d{+\-}])\\mathit\{p\}2(?=[}\s+\-]|\\mathit\{|\\varepsilon|[A-Z](?![a-z]))/g, '\\pi^{2}')
      // 6πa0 de Broglie / orbit options
      .replace(/(\d+)\\mathit\{p\}(?=\\mathit\{a\}(?:0|_\{0\}))/g, '$1\\pi')
      // 2π over a nested fraction (pendulum/oscillation options)
      .replace(/(\d)\\frac\{\\mathit\{p\}\}\{\\frac/g, '$1\\frac{\\pi}{\\frac')
      .replace(/\\frac\{\\mathit\{p\}\}\{\\mathit\{k\}\}/g, '\\frac{\\pi}{\\mathit{k}}')
      // π times a letter in a fraction: πabBω/R, πF/√(mk), πm/IB;
      // denominator πd, πN, πb, πl, π√(mk), π(a²+b²), πeB
      .replace(/\\frac\{\\mathit\{p\}(?=\\mathit\{[a-zA-Z]\})/g, '\\frac{\\pi')
      .replace(/\}\{\\mathit\{p\}(?=\\mathit\{[a-zA-Z]\}|\\sqrt|\()/g, '}{\\pi')
      .replace(/\}\{(\d+)\\mathit\{p\}(?=\()/g, '}{$1\\pi')
      .replace(/^\\mathit\{p\}(?=\\mathit\{[a-z]\}\\mathit\{[a-z]\})/g, '\\pi')
      .replace(/^\\mathit\{p\}(?=\\mathit\{a\}\^\{)/g, '\\pi')
      // sin[200π(y+ct)] wave options
      .replace(/(\d+)\\mathit\{p\}(?=\()/g, (m, coef: string, _o: number, str: string) =>
        /\\(?:sin|cos)\b/.test(str) ? `${coef}\\pi` : m)
      // e^π / e^-20π integral answers; 4π² unit, 3π²y DE options
      .replace(/\\mathit\{e\}(?:_\{\\mathit\{p\}\}|\^\{\\mathit\{p\}\})/g, '\\mathit{e}^{\\pi}')
      .replace(/\^\{(-\d+)\\mathit\{p\}\}/g, '^{$1\\pi}')
      .replace(/(\d+)\\mathit\{p\}\^\{2\}(?=\\mathrm\{|\\mathit\{y\})/g, '$1\\pi^{2}')
      .replace(/\\mathit\{p\}(?=L(?![a-z])|\\mathit\{l\}\})/g, '\\pi')
      .replace(/(\d+)\\mathit\{p\}(?=\\hat)/g, '$1\\pi')
      .replace(/(\\sin\s*\d*)\\mathit\{p\}(?=\[)/g, '$1\\pi')
      .replace(/^\\mathit\{p\}(?=\\log)/g, '\\pi')
      .replace(/\\mathit\{p\}\^\{2\}(?=\(1[+-]\\frac\{\\pi)/g, '\\pi^{2}')
      .replace(/(\d+)\\mathit\{p\}(?:\\,)?\^\{2\}(?=\\mathit\{y\})/g, '$1\\pi^{2}')
    // bare π denominator: μ/π, 1/π, √50/π (K_p pressure options keep p)
    if (!out.includes('\\mathit{K}_{\\mathit{p}}')) {
      out = out.replace(/\}\{\\mathit\{p\}\}/g, '}{\\pi}')
    }
  }
  // segment already contains π: a remaining bare \mathit{p} (not
  // subscripted, no q-pair) is the same π (=\mathit{p}-\sqrt2 after
  // y'(π/4), \frac{\pi}{2}-\frac{1}{\mathit{p}})
  if (out.includes('\\pi') && out.includes('\\mathit{p}') && !out.includes('\\mathit{q}')) {
    out = out.replace(/(?<!_\{)(?<!\^\{)\\mathit\{p\}(?![a-zA-Z0-9_^]|\\mathit\{|\\,[_^])/g, '\\pi')
  }
  {
    const introduced = new Set<string>()
    for (const mm of field.matchAll(/(?:angle|amplitude|deflection|inclination|displacement|deviation)[^$]{0,40}\$\\mathit\{t\}_\{(\d)\}/gi)) {
      introduced.add(mm[1])
    }
    if (introduced.size) {
      out = out.replace(/\\mathit\{t\}_\{(\d)\}/g, (mm, d: string) =>
        introduced.has(d) ? `\\theta_{${d}}` : mm)
    }
  }
  // restoring torque τ: "torque is $t$ = k$t$ for angular displacement"
  if (/torque[^$]{0,24}$/i.test(before) && out.trim() === '\\mathit{t}') out = '\\tau'
  // ---- ω from prose: angular velocity/speed/frequency fields, and a
  // bare $o$ segment in such a field (109 prose occ / 83 q) ----
  if (/angular (?:velocity|speed|frequency|acceleration)/i.test(field) &&
      out.includes('\\mathit{o}')) {
    out = out.replace(/(?<!_\{)(?<!\\mathit\{[a-zA-Z]\})\\mathit\{o\}(?!\\mathit\{[a-z]\})/g, '\\omega')
  }
  if (out.trim() === '\\mathit{o}' && /angular|frequency|rad\s*\/|cube root/i.test(field)) {
    out = '\\omega'
  }
  // ω degraded to \mathit{o} in operator position (audit 2026-12-26:
  // ~860 occ). Guards exclude spelled words (adjacent \mathit{letter}),
  // script labels (_{o} octahedral, E^{o}) and Co cobalt.
  out = out
    .replace(/(?<!\\mathit\{[A-Za-z]\})(?<!_\{)(?<!\^\{)\\mathit\{o\}(?=\s*(?:=|[+\-)\]},.;]|\||\\times|\\text\{|\\mathrm\{|$)|[_^]\{(?:\\mathit\{[fi]\}|′|')\}|\\sqrt|\\cos|\\sin)/g, '\\omega')
    .replace(/(?<![0-9A-Za-z}])\\mathit\{o\}\\mathit\{([Rr])\}(?![A-Za-z])/g, '\\omega\\mathit{$1}')
    .replace(/\\mathit\{([mIaArMbx])\}\\mathit\{o\}(?=\^\{\d)/g, '\\mathit{$1}\\omega')
    .replace(/\\mathit\{([AI])\}\\mathit\{o\}(?=\s*(?:$|[=+\-)\]},.;]|\/))/g, '\\mathit{$1}\\omega')
  if (out.trim() === '\\mathit{o}' &&
      (/^\s*(?:t(?![A-Za-z])|L(?![A-Za-z])|R(?![A-Za-z])|cos\b|sin\b|=)/.test(after) ||
       /(?:cos|sin|tan)\s*\(?\s*$/.test(before) ||
       /[A-Za-z0-9]$/.test(before))) {
    out = '\\omega'
  }
  out = out
    // dotted i/j under a hat looks displaced (4,868 occ): use dotless
    .replace(/\\hat\{(?:\\mathit\{i\}|i)\}/g, '\\hat{\\imath}')
    .replace(/\\hat\{(?:\\mathit\{j\}|j)\}/g, '\\hat{\\jmath}')
    .replace(/\\vec\{(?:\\mathit\{i\}|i)\}/g, '\\vec{\\imath}')
    .replace(/\\vec\{(?:\\mathit\{j\}|j)\}/g, '\\vec{\\jmath}')
    // thin space before a script detaches it (R\,_{e}, 23k occ)
    .replace(/(?<=[A-Za-z0-9})])\\,([_^]\{)/g, (m, script: string, offset: number, str: string) =>
      /[_^]\{[\s\S]*\}$/.test(str.slice(Math.max(0, offset - 60), offset)) && str[offset - 1] === '}' ? m : script)
    // script nested in superscript: R^{2_{e}} is R_e^2, t^{6_{2g}} is t_{2g}^6
    .replace(/\\mathit\{([A-Za-z])\}\^\{(\d+|\\ast)_\{((?:[^{}]|\{[^{}]*\})+)\}\}/g,
      '\\mathit{$1}_{$3}^{$2}')
    // unescaped set braces are invisible grouping in KaTeX (527 occ):
    // {1,2,3} / {x : ...} where prev char is not a command/script/letter
    .replace(/(?<![\\^_A-Za-z}])\{([^{}]*[,:][^{}]*)\}/g, '\\{$1\\}')
    // glued function words between math tokens: 1\text{or}t=3,
    // \text{Let}I=..., \text{Moles of}Fe3O4 (audit: ~800 occ).
    // Dictionary-scoped to \text{} only; subscript labels are safe
    // (prev "{" / next "}" match neither side).
    .replace(/\\text\{((?:and|or|For|for|Now|now|Let|let|is|at|in|of|to|if|If|then|Then|where|Where|Given|given|Hence|hence|So|so|but|But|as|are|by|with|from|when|When|than|per|all|each|Here|here|And|Or)[.,]?)\}(?=[A-Za-z0-9(]|\\[A-Za-z])/g, '\\text{$1}\\ ')
    .replace(/(?<=[A-Za-z0-9})\]])\\text\{((?:and|or|For|for|Now|now|Let|let|is|at|in|of|to|if|If|then|Then|where|Where|Given|given|Hence|hence|So|so|but|But|as|are|by|with|from|when|When|than|per|all|each|Here|here|And|Or)[.,]?)\}/g, '\\ \\text{$1}')
    .replace(/\\text\{([A-Za-z]+(?: [A-Za-z]+)* (?:of|in|at|to|for|all|is|are|and|or))\}(?=[A-Za-z0-9(]|\\[A-Za-z])/g, '\\text{$1}\\ ')
    .replace(/\\(?:mathrm|text)\{and\}(?=[\\(\[])/g, '\\ \\text{and}\\ ')
    .replace(/(?<=[A-Za-z0-9})])\\(?:mathrm|text)\{and\}/g, '\\ \\text{and}')
    // cramped glued units: kgm^-1, cms^-1, Nm^-1 (dictionary-scoped)
    .replace(/\\mathit\{k\}\\mathit\{g\}\\mathit\{m\}/g, '\\mathrm{kg\\,m}')
    .replace(/\\mathrm\{kgm\}/g, '\\mathrm{kg\\,m}')
    .replace(/\\mathrm\{cms\}/g, '\\mathrm{cm\\,s}')
    .replace(/\\mathrm\{Nm\}/g, '\\mathrm{N\\,m}')
    .replace(/\\mathrm\{Wm\}/g, '\\mathrm{W\\,m}')
    .replace(/\\mathrm\{ms\}(\^\{)/g, '\\mathrm{m\\,s}$1')
    .replace(/\\mathrm\{Jkg\}/g, '\\mathrm{J\\,kg}')
    .replace(/\\mathrm\{gmol\}/g, '\\mathrm{g\\,mol}')
    .replace(/\\(mathrm|text)\{kJmol\}/g, '\\$1{kJ\\,mol}')
    .replace(/\\(mathrm|text)\{Jmol\}/g, '\\$1{J\\,mol}')
    .replace(/\\(mathrm|text)\{kgmol\}/g, '\\$1{kg\\,mol}')
    .replace(/\\(mathrm|text)\{molL\}/g, '\\$1{mol\\,L}')
    .replace(/\\(mathrm|text)\{Js\}/g, '\\$1{J\\,s}')
    .replace(/\\(mathrm|text)\{Ns\}/g, '\\$1{N\\,s}')
    .replace(/\\(mathrm|text)\{JK\}/g, '\\$1{J\\,K}')
    .replace(/\\(mathrm|text)\{Kkgmol\}/g, '\\$1{K\\,kg\\,mol}')
    .replace(/\\(mathrm|text)\{(ms|Nm)\}(\\,)?(\^\{)/g, (_, c, u, thin, sup) => `\\${c}{${u === 'ms' ? 'm\\,s' : 'N\\,m'}}${sup}`)
    // number/close-brace glued to a unit: 2.83\text{BM}, 51\text{g mol}^-1,
    // 10^{4}\text{J mol}^-1, \frac{1}{2}\text{m} (audit: ~5,700 occ).
    // Dictionary/compound-scoped so chemical coefficients (2\mathrm{SO}2)
    // and orbitals (3s) are untouched; subscript-close excluded.
    .replace(/(\d)\s*(\\(?:mathrm|text)\{(?:cm|mm|km|kg|mol|eV|mL|nm|kJ|atm|BM|mA|mH|Hz|Pa|rad|cal|kcal|mmHg|torr|rpm|dB|Wb|lm|lx|MeV|mmol|pm|mg|min|moles?|kPa|MSD|VSD|bar|Å|u|D|N|J|W|V|A|K|T|F|L|g|m|s|M|[A-Za-z]+(?: [A-Za-z]+)+|[A-Za-z]+\/[A-Za-z]+|[A-Za-z]+\\,[A-Za-z]+)\})/g,
      '$1\\,$2')
    .replace(/(\}|\]|\))\s*(\\(?:mathrm|text)\{(?:cm|mm|km|kg|mol|eV|mL|nm|kJ|atm|BM|mA|mH|Hz|Pa|rad|cal|kcal|mmHg|torr|rpm|dB|Wb|lm|lx|MeV|mmol|pm|mg|min|moles?|kPa|MSD|VSD|bar|Å|u|D|N|J|W|V|A|K|T|F|L|g|m|s|M|[A-Za-z]+(?: [A-Za-z]+)+|[A-Za-z]+\/[A-Za-z]+)\})/g,
      (m, close, unit, offset, str) => /_\{[^{}]*\}$/.test(str.slice(0, offset + 1)) ? m : `${close}\\,${unit}`)
    // plain glued units in math: 328m/s, 13.6eV, 1000mL (487 occ);
    // skip inside \text{}/\mathrm{} bodies
    .replace(/(?<![A-Za-z0-9.\[])(\d+(?:\.\d+)?)(m\/s|km\/h|rad\/s|cm\/s|kg\/m|J\/mol|g\/mol|kJ\/mol|mL\/mol|cm|mm|km|kg|mol|Hz|Pa|atm|eV|kJ|nm|mL|rad|rpm|mmHg|moles)(?![A-Za-z])/g,
      (m, num, unit, offset, str) => /\\(?:text|mathrm)\{[^{}]*$/.test(str.slice(Math.max(0, offset - 40), offset)) ? m : `${num}\\,\\mathrm{${unit}}`)
    // ohm unit glued to a number: 6.28\Omega, 30k\Omega, 5\times10^3\Omega
    // (Daily-10 Q1 2026-12-26 rendered "6.28Ω" with no gap)
    // value+unit display: 0.128π N·m, 4π² m s^-2 (thin space, not glued)
    .replace(/(\\pi|\\omega)(\^?\{?\d*\}?)(\\(?:mathrm|text)\{)/g, '$1$2\\,$3')
    .replace(/(\d)([kMG])\\Omega\b/g, '$1\\,\\mathrm{$2}\\Omega')
    .replace(/(\d|\})\s*\\Omega\b/g, (m, pre: string, offset: number, str: string) =>
      /\\mathrm\{[kMG]$/.test(str.slice(0, offset)) ? m : `${pre}\\,\\Omega`)
  // commands introduced above glued to a following letter are undefined
  // ("\lambdae" from λ_e flattened, "\ellB" from ℓB, "\mut" from μt)
  out = out.replace(
    /\\(lambda|Lambda|mu|pi|omega|theta|tau|delta|alpha|beta|gamma|ell|varepsilon|ln|bullet|circ|cdot)(?=[A-Za-z])/g,
    '\\$1{}')
  return splitTextGroups(splitCollapsedSystem(out))
}

/** Split raw text into text / inline math / display math segments */
export function parseSegments(rawInput: string, opts?: { option?: boolean }): Segment[] {
  // NBSP runs force overflow; bare \ce{...} in prose (1,461 occ) only
  // parses inside math, so wrap it
  const input = (() => {
    const src = rawInput.replace(/\u00a0{2,}/g, ' ').replace(/(?<![A-Za-z$])p\s*=\s*22\/7/g, '$\\pi = 22/7$')
      // closing paren stranded outside math: "$V=260\sin (628t$ )" (Daily Q1)
      .replace(/\$([^$\n]*)\$\s*\)/g, (m, inner: string) =>
        (inner.match(/\(/g)?.length ?? 0) > (inner.match(/\)/g)?.length ?? 0) ? `$${inner})$` : m)
    let out = ''
    let inMath = false
    let mathStart = -1
    for (let i = 0; i < src.length; i++) {
      if (src[i] === '$' && src[i - 1] !== '\\') {
        if (src[i + 1] === '$') { inMath = !inMath; out += '$$'; i++; continue }
        if (!inMath) {
          mathStart = out.length
        } else if (mathStart >= 0) {
          // short math pair spanning a blank line ($T\n\n16 J = 1$) renders
          // literal $ — join it. Guards keep stray-$ pairing shifts out:
          // opening after prose punctuation/space, short pre-blank part.
          const seg = out.slice(mathStart + 1)
          const blank = seg.search(/\n[ \t]*\n/)
          const beforeOpen = mathStart > 0 ? out[mathStart - 1] : ''
          if (blank > 0 && blank <= 40 && seg.length <= 90 &&
              (mathStart === 0 || /[\s(:=]/.test(beforeOpen))) {
            out = out.slice(0, mathStart + 1) + seg.replace(/\n[ \t]*\n/g, ' ')
          }
          mathStart = -1
        }
        inMath = !inMath
      }
      if (!inMath && src.startsWith('\\ce{', i)) {
        const g = readGroup(src, i + 3)
        if (g && /^[A-Za-z0-9()+\- ^_{}\[\]<>=.*\\]{1,160}$/.test(g.body) && !g.body.includes('$')) {
          out += `$\\ce{${g.body}}$`
          i = g.end - 1
          continue
        }
      }
      out += src[i]
    }
    return out
  })()
  const segments: Segment[] = []
  // $$...$$ first (display), then $...$ (inline); \$ escapes a literal
  // dollar, including inside math. Inline math may span a single newline
  // (never a blank line, so a stray $ in prose cannot swallow a paragraph;
  // short blank-line pairs are joined in the preprocessing scan above).
  const re = /\$\$((?:\\\$|[\s\S])+?)\$\$|\$((?:\\\$|[^$\n]|\n(?!\n))+?)\$|\\\$/g
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(input))) {
    if (m.index > last) segments.push({ kind: 'text', value: input.slice(last, m.index) })
    if (m[0] === '\\$') {
      segments.push({ kind: 'text', value: '$' })
    } else {
      const kind = typeof m[1] === 'string' && !opts?.option ? 'block' : 'inline'
      const inner = normalizeMath(m[1] ?? m[2], {
        before: input.slice(Math.max(0, m.index - 200), m.index),
        after: input.slice(re.lastIndex, re.lastIndex + 80),
        field: input,
        option: opts?.option,
      })
      // NTA blank placeholders ("$________ m$") are not math — typesetting
      // them yields subscript garbage. Render as plain text instead.
      if (inner.trim() === '∣' || inner.trim() === '|') {
        // Electrochemical cell notation Cu(s) | Cu²⁺ … | Ag(s): the bar
        // is a genuine phase boundary, not a stripped determinant.
        if (/\\ce\{|\(s\)/.test(input.slice(Math.max(0, m.index - 40), re.lastIndex + 40))) {
          segments.push({ kind: 'inline', value: String.raw`\mid` })
        } else {
          // Stripped determinant/magnitude body: show an explicit omitted-
          // matrix placeholder instead of a misleading answer blank.
          segments.push({ kind: 'inline', value: String.raw`\left|\,\cdots\,\right|` })
        }
      } else if (/^\s*\d+(?:\.\d+)?\s+(?:and|or)\s*$/.test(inner)) {
        // "$5 and $10" is currency in prose, not math — keep both dollars literal
        segments.push({ kind: 'text', value: `$${inner}$` })
      } else if (/_{3,}/.test(inner)) {
        segments.push({ kind: 'text', value: inner })
      } else if (inner.replace(/[{}\s]/g, '') === '') {
        // "${}$" is often just an extraction artifact before labels such
        // as "Given"/"Let" or punctuation — drop it there. Elsewhere it
        // marks a lost inline value, so keep an honest blank.
        const beforeTxt = input.slice(Math.max(0, m.index - 24), m.index)
        const afterTxt = input.slice(re.lastIndex, re.lastIndex + 24)
        if (!(/[.;:]\s*$/.test(beforeTxt) || /^\s*[.;:,)]/.test(afterTxt) ||
              /^\s*(?:then|given|let|where|and|the|this|it|find|calculate|hence|therefore)\b/i.test(afterTxt))) {
          segments.push({ kind: 'text', value: '____' })
        }
      } else {
        segments.push({ kind, value: inner.replace(/=\s*\|\s*$/, '=\\underline{\\hspace{2.5em}}') })
      }
    }
    last = re.lastIndex
  }
  if (last < input.length) segments.push({ kind: 'text', value: input.slice(last) })
  // Letter sub/superscripts in plain prose (Δₜ, Φₑ, Iₓ) are tofu in fonts
  // without U+2090-block glyphs; typeset base+script as inline math.
  // Digit subscripts (H₂O) render fine as text and stay untouched.
  // plain-prose composition: "(fog) (x)", "function fog is", "(gof)-1"
  // is f∘g / g∘f, not the English word fog
  {
    const comp: Segment[] = []
    for (const seg of segments) {
      if (seg.kind !== 'text' || !/\b[fg]o[fg]\b/.test(seg.value)) { comp.push(seg); continue }
      const re = /\b([fg])o([fg])\b/g
      let pos = 0
      let cm: RegExpExecArray | null
      while ((cm = re.exec(seg.value))) {
        if (cm.index > pos) comp.push({ kind: 'text', value: seg.value.slice(pos, cm.index) })
        comp.push({ kind: 'inline', value: `\\mathit{${cm[1]}}\\circ\\mathit{${cm[2]}}` })
        pos = re.lastIndex
      }
      if (pos < seg.value.length) comp.push({ kind: 'text', value: seg.value.slice(pos) })
    }
    segments.length = 0
    segments.push(...comp)
  }
  const expanded: Segment[] = []
  const letterScript = /([A-Za-z0-9ΔΦΩ])([₀₁₂₃₄₅₆₇₈₉₊₋ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ]+)|([A-Za-z0-9ΔΦΩ])([⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖʳˢᵗᵘᵛʷˣʸᶻ]+)/g
  for (const seg of segments) {
    if (seg.kind !== 'text' || !letterScript.test(seg.value)) {
      expanded.push(seg)
      continue
    }
    letterScript.lastIndex = 0
    let pos = 0
    let mm: RegExpExecArray | null
    while ((mm = letterScript.exec(seg.value))) {
      if (mm.index > pos) expanded.push({ kind: 'text', value: seg.value.slice(pos, mm.index) })
      const base = { 'Δ': '\\Delta', 'Φ': '\\Phi', 'Ω': '\\Omega' }[mm[1] || mm[3]] || (/\d/.test(mm[1] || mm[3]) ? (mm[1] || mm[3]) : `\\mathrm{${mm[1] || mm[3]}}`)
      const map = mm[2] ? UNI_SUB : UNI_SUP
      const inner = [...(mm[2] || mm[4])].map(c => map[c]).join('')
      expanded.push({ kind: 'inline', value: `${base}${mm[2] ? '_' : '^'}{${inner}}` })
      pos = letterScript.lastIndex
    }
    if (pos < seg.value.length) expanded.push({ kind: 'text', value: seg.value.slice(pos) })
  }
  segments.length = 0
  segments.push(...expanded)
  // Adjacent inline segments whose second half is a script belong to one
  // formula: "$\Delta$$_{0}$" is Δ₀, not Δ followed by a floating ₀.
  // Brace the first half so a script-ending formula cannot produce a
  // double-superscript error. Non-script neighbours stay separate
  // (truth-table cells "$1101$$1301$" must not fuse into one number).
  // Prose exponents/subscripts (x^2, 10^-2, v_0 outside $...$) typeset
  // instead of rendering flat with a literal caret. Snake_case words
  // (file_name) are excluded: subscript must be digits or braced.
  const proseScript = /(\d+(?:\.\d+)?|[A-Za-z)\]])(\^|_)(\{-?[^{}]+\}|-?\d+(?:\.\d+)?)/g
  const expanded2: Segment[] = []
  for (const seg of segments) {
    if (seg.kind !== 'text' || !proseScript.test(seg.value)) { expanded2.push(seg); continue }
    proseScript.lastIndex = 0
    let pos = 0
    let pm: RegExpExecArray | null
    while ((pm = proseScript.exec(seg.value))) {
      if (pm.index > pos) expanded2.push({ kind: 'text', value: seg.value.slice(pos, pm.index) })
      const base = /^[\d)\]]/.test(pm[1]) ? pm[1] : `\\mathit{${pm[1]}}`
      const script = pm[3].startsWith('{') ? pm[3] : `{${pm[3]}}`
      expanded2.push({ kind: 'inline', value: `${base}${pm[2]}${script}` })
      pos = proseScript.lastIndex
    }
    if (pos < seg.value.length) expanded2.push({ kind: 'text', value: seg.value.slice(pos) })
  }
  segments.length = 0
  segments.push(...expanded2)
  const merged: Segment[] = []
  for (const seg of segments) {
    const prev = merged[merged.length - 1]
    if (prev?.kind === 'inline' && seg.kind === 'inline' && /^\s*[_^]/.test(seg.value)) {
      prev.value = `{${prev.value}}${seg.value}`
      // "$\mathit{l}$$_{m}$" in a conductivity field is Λ_m
      if (/conductiv|conductance/i.test(input)) {
        prev.value = prev.value
          .replace(/\{\\mathit\{l\}\}_\{\\mathit\{m\}\}/g, '\\Lambda_{\\mathit{m}}')
          .replace(/\{\\mathit\{l\}\}_\{m\}/g, '\\Lambda_{m}')
      }
    } else if (
      prev?.kind === 'text' && seg.kind === 'inline' &&
      /^\s*[_^]\{[^{}]*\}$/.test(seg.value)
    ) {
      // Orphan script segment: prose base + $_{2}$ / $^{-1}$ (17,479
      // segments). Glue the trailing prose token into the formula so
      // the script sits on the baseline and cannot wrap away from it:
      // 10$^{-2}$ -> $10^{-2}$, ms$^{-1}$ -> $\mathrm{ms}^{-1}$,
      // SnCl$_{2}$ -> $\mathrm{SnCl}_{2}$, R$_{e}$ -> $\mathit{R}_{e}$
      // trailing whitespace/newline between base and script ("10 ms\n
      // $^{-2}$", PYQ19-0410-E-P-64) must not detach the exponent onto
      // its own line — glue across at most a short gap
      const tail = prev.value.match(/([A-Za-z]+|\d+(?:\.\d+)?|[)\]])(\s{0,2})$/)
      if (tail && !/^(?:the|and|for|with|from|value|answer)$/i.test(tail[1])) {
        const tok = tail[1]
        prev.value = prev.value.slice(0, prev.value.length - tok.length - tail[2].length)
        const base = /^[\d)\]]/.test(tok) ? tok
          : tok.length === 1 ? `\\mathit{${tok}}` : `\\mathrm{${tok}}`
        merged.push({ kind: 'inline', value: `${base}${seg.value.trim()}` })
      } else {
        merged.push({ ...seg })
      }
    } else {
      merged.push({ ...seg })
    }
  }
  // "$\mu_1$and that of 2" — function word glued to a formula (~21 occ)
  for (let i = 1; i < merged.length; i++) {
    const seg = merged[i]
    if (seg.kind === 'text' && (merged[i - 1].kind === 'inline' || merged[i - 1].kind === 'block') &&
        /^(?:and|is|in|of|where|are|to|then|hence|therefore)\b/.test(seg.value)) {
      seg.value = ' ' + seg.value
    }
  }
  return merged
}

/** Prose spacing normalization (spacing audit 2026-12-26). Corpus text
 *  carries extraction spacing: "is equal to :", "$x$ .", "( $x$ )",
 *  "sq.units", "5mH", double spaces and NBSPs. Fix at render so every
 *  surface (practice/mock/results/library) benefits without a DB patch.
 *  Math interiors are untouched — only text segments pass through here. */
function normalizeProse(v: string): string {
  return v
    // raw LaTeX leaking into prose (audit: 176 occ): match-table
    // \multicolumn, tabular wrappers, \textbf, \AA, \quad, \par
    .replace(/\\multicolumn\{\d+\}\{[^{}]*\}\{([^{}]*)\}/g, '$1')
    .replace(/\\begin\{tabular\}(?:\{[^{}]*\})?/g, ' ')
    .replace(/\\end\{tabular\}/g, ' ')
    .replace(/\\textbf\{([^{}]*)\}/g, '**$1**')
    .replace(/\\AA\b/g, 'Å')
    .replace(/\\(?:quad|qquad)\b/g, ' ')
    .replace(/\\(?:par|newline)\b/g, '\n')
    .replace(/\(figure in original paper; not recovered\)/gi, '(figure not available)')
    .replace(/\u00a0/g, ' ')
    .replace(/\t/g, ' ')
    .replace(/ {2,}/g, ' ')
    // punctuation hugs the preceding word/formula: "is :" -> "is:",
    // "$x$ ." (text chunk " .") -> ".", "99 %" -> "99%"
    .replace(/ +([.,;:!?%\)\]])/g, '$1')
    // opening bracket hugs what follows: "( $x$" -> "($x$"
    .replace(/([\(\[]) +/g, '$1')
    // missing space after sentence punctuation: "sq.units", "A.P.Then"
    // (decimals/abbreviations with digits or lowercase are untouched)
    .replace(/([.,;:])(?=[A-Z])/g, '$1 ')
    .replace(/(\.{3,})(?=[A-Za-z])/g, '$1 ')
    // glued number+unit: 5mH, 4cm, 6.28Ω, 2kg (single-letter units like
    // 4s orbital / 10m are ambiguous and left alone)
    .replace(/(\d(?:\.\d+)?)(mH|cm|mm|km|kg|mol|Hz|Pa|atm|eV|kJ|nm|mL|mg|mmol|min|rad|rpm|kPa|MeV|pm|cal|kcal|Ω)\b/g, '$1 $2')
    // spaced slash in units: "cm / min" -> "cm/min"
    .replace(/([A-Za-z]) \/ ([A-Za-z])/g, '$1/$2')
}

const LINE_START = /^(#{1,6}\s|\*\*)?\s*(step\s+\d|statement|assertion|reason|list|column|given|where|then|hence|therefore|note|answer|solution|\(?[A-E][.)]|\(i{1,3}v?\)|\(vi{0,3}\)|\(ix\)|\(x\)|\d+[.)]|[-•])\b/i

/** Turn corpus newlines into controlled breaks. Previously every \n was
 *  a block row and every blank line an empty nbsp row, so \n\n (3,627
 *  stems, 11,101 solutions) rendered as a full empty line at 1.85
 *  leading — far too much gap — while wrapped mid-sentence single \n
 *  (2,049 stems) forced a hard break mid-thought. Now: \n\n+ is one
 *  paragraph gap, a single \n joins with a space unless the next line
 *  starts a list/statement/step, and 3+ newlines collapse to one gap. */
/** Standalone math-only paragraphs (35,406 in solutions) are derivations
 *  isolated by blank lines; as inline math they render left-aligned with
 *  cramped fractions. Promote equation-like ones to display math (tight
 *  margins now) — never in options, where left alignment is the layout. */
function promoteStandaloneMath(segments: Segment[]): Segment[] {
  const paraEdgeBefore = (i: number) => {
    if (i === 0) return true
    const p = segments[i - 1]
    return p.kind === 'text' && /(?:^|\n)[ \t]*\n[ \t]*$/.test(p.value)
  }
  const paraEdgeAfter = (i: number) => {
    if (i === segments.length - 1) return true
    const n = segments[i + 1]
    return n.kind === 'text' && /^[ \t]*\n[ \t]*(?:\n|$)/.test(n.value)
  }
  return segments.map((seg, i) =>
    seg.kind === 'inline' && paraEdgeBefore(i) && paraEdgeAfter(i) &&
    (visibleLength(seg.value) >= 10 || seg.value.includes('='))
      ? { kind: 'block' as const, value: seg.value }
      : seg)
}

function expandSpacing(segments: Segment[]): Segment[] {
  const out: Segment[] = []
  for (const seg of segments) {
    if (seg.kind !== 'text') { out.push(seg); continue }
    const raw = seg.value.replace(/\r\n?/g, '\n')
    const paras = raw.split(/\n[ \t]*\n(?:[ \t]*\n)*/)
    paras.forEach((para, pi) => {
      if (pi > 0) out.push({ kind: 'break', value: 'para' })
      const lines = para.split('\n')
      let buf = ''
      const flush = () => { if (buf) { out.push({ kind: 'text', value: buf }); buf = '' } }
      lines.forEach((line, li) => {
        const clean = normalizeProse(line)
        if (li === 0) { buf = clean; return }
        const prev = lines[li - 1].trim()
        const keepBreak = LINE_START.test(line.trim()) || /^#{1,6}\s/.test(prev) || /^\*\*[^*]+\*\*:?$/.test(prev) ||
          (prev.endsWith(':') && /^[A-Z(]/.test(line.trim()))
        if (keepBreak) {
          flush()
          out.push({ kind: 'break', value: 'line' })
          buf = clean.trimStart()
        } else {
          // wrapped line: join with one space (none if either side
          // already supplies it or punctuation must hug)
          const needSpace = buf && !/[\s(\[]$/.test(buf) && clean && !/^[\s.,;:!?%\)\]]/.test(clean)
          buf += (needSpace ? ' ' : '') + clean.trimStart()
        }
      })
      flush()
    })
  }
  // trim break runs at the edges and collapse para+line duplicates
  const trimmed: Segment[] = []
  for (const seg of out) {
    if (seg.kind === 'break') {
      if (!trimmed.length) continue
      const prev = trimmed[trimmed.length - 1]
      if (prev.kind === 'break') {
        if (seg.value === 'para') trimmed[trimmed.length - 1] = seg
        continue
      }
      if (prev.kind === 'block') continue // display math carries its own margin
    }
    if (seg.kind === 'block' && trimmed[trimmed.length - 1]?.kind === 'break') trimmed.pop()
    trimmed.push(seg)
  }
  while (trimmed[trimmed.length - 1]?.kind === 'break') trimmed.pop()
  // orphan transition paragraphs ("So," / "Hence," alone, 1,793 solutions)
  // join the following step instead of costing a paragraph gap
  for (let i = 0; i < trimmed.length - 1; i++) {
    const seg = trimmed[i]
    if (seg.kind === 'text' && /^(so|now|hence|thus|given|therefore|then)[,:]?$/i.test(seg.value.trim()) &&
        trimmed[i + 1].kind === 'break') {
      trimmed[i + 1] = { kind: 'text', value: ' ' }
    }
  }
  // a text chunk that is only spaces between two formulas is one space;
  // at the very start/end it is nothing
  return trimmed.filter((seg, i) =>
    !(seg.kind === 'text' && seg.value.trim() === '' && (i === 0 || i === trimmed.length - 1)))
}
/** Minimal inline markdown for corpus solution bodies: **bold** and *italic*
 *  (the corpus importers emit them; they used to render as literal
 *  asterisks — prod bug 2026-12-02). */
function renderLine(line: string): React.ReactNode {
  if (line === '') return '\u00A0'
  // AI solutions emit markdown headings; MathText has no md parser, so a
  // leading ## used to render literally. Show it as a bold heading line.
  const heading = line.match(/^#{1,6}\s+(.+)$/)
  if (heading) return <strong className="font-display">{renderLine(heading[1])}</strong>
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
  // breaks are explicit segments now (expandSpacing); text stays inline
  // so formulas never get pushed onto their own line
  return <span className="inline whitespace-pre-wrap break-words">{renderLine(value)}</span>
}


/** Visible-width proxy: strip commands/wrappers, count what remains. */
function visibleLength(math: string): number {
  return math
    .replace(/\\(?:mathit|mathrm|mathbf|text|frac|dfrac|sqrt|left|right)\b/g, '')
    .replace(/[{}\\]/g, '')
    .replace(/\s+/g, '').length
}

/** Preview truncation that never leaves raw LaTeX / half a match table:
 *  cuts only at segment boundaries; a cut inside display math or a pipe
 *  table drops that whole block and appends an ellipsis. */
export function previewText(raw: string, max = 260): string {
  // drop pipe-table blocks and display math from previews entirely —
  // line-clamp over a grid/display clips rows and reads as truncated
  const lines = raw.split('\n')
  const kept: string[] = []
  let inDisplay = false
  for (const line of lines) {
    if (line.includes('$$')) { inDisplay = !inDisplay && (line.match(/\$\$/g) ?? []).length % 2 === 1; continue }
    if (inDisplay) continue
    if (splitCells(line).length > 1) continue
    kept.push(line)
  }
  let text = kept.join('\n').trim()
  const hadBlock = text.length !== raw.trim().length
  if (text.length <= max) return hadBlock && text ? `${text} …` : text
  let cut = text.slice(0, max)
  const dollars = (cut.match(/(?<!\\)\$/g) ?? []).length
  if (dollars % 2 !== 0) cut = cut.slice(0, Math.max(cut.lastIndexOf('$'), 0))
  // unbalanced braces (cut inside \frac{...}) -> back off to last space before '{'
  let depth = 0
  for (const ch of cut) { if (ch === '{') depth++; else if (ch === '}') depth-- }
  if (depth > 0) {
    const brace = cut.indexOf('{')
    const sp = cut.lastIndexOf(' ', brace)
    if (sp > 40) cut = cut.slice(0, sp)
  }
  return `${cut.trimEnd()}…`
}

/** Split a line into cells on pipes outside $...$ math. */
function splitCells(line: string): string[] {
  const cells: string[] = []
  let cur = ''
  let inMath = false
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '$') inMath = !inMath
    if (line[i] === '|' && !inMath) { cells.push(cur); cur = '' }
    else cur += line[i]
  }
  cells.push(cur)
  return cells.map(c => c.trim())
}

function hasOutsidePipe(line: string): boolean {
  return splitCells(line).length > 1
}

/** Match-list / rate-table blocks: >=2 consecutive lines with pipes
 *  outside math (312 match questions, 417 table-like stems). Returns
 *  before/rows/after, merging wrapped continuation lines into the
 *  previous row's last cell. Single-line cell notation stays prose. */
function splitPipeTable(text: string): { before: string; rows: string[][]; after: string } | null {
  const lines = text.split('\n')
  const firstPipe = lines.findIndex(l => hasOutsidePipe(l))
  if (firstPipe < 0) return null
  // extend while pipe lines keep resuming after blank/continuation gaps
  let end = firstPipe
  let pipeCount = 0
  let gap = 0
  for (let i = firstPipe; i < lines.length; i++) {
    if (hasOutsidePipe(lines[i])) {
      end = i
      pipeCount++
      gap = 0
    } else if (lines[i].trim() === '') {
      gap++
      if (gap > 2) break
    } else {
      // a prose line ends the table unless a pipe row resumes right
      // after it (wrapped cell continuation) and it does not read as
      // the following question prose
      // resume may be a blank line away (wrapped cell, blank, next row:
      // PYQ20-0904-E-P-43 row IV); only short non-prose lines qualify
      const resumes = [1, 2, 3].some(k => i + k < lines.length && hasOutsidePipe(lines[i + k]) &&
        lines.slice(i + 1, i + k).every(l => l.trim() === ''))
      if (!resumes || lines[i].trim().length > 60 ||
          /^(choose|the|where|then|which|if|in|on|for)\b/i.test(lines[i].trim())) break
      gap++
      if (gap > 1) break
    }
  }
  if (pipeCount < 2) return null
  // trailing wrapped cell (e.g. "Ceric ammonium\nnitrate"): absorb short
  // non-prose continuation lines into the table instead of orphaning them
  while (end + 1 < lines.length) {
    const nxt = lines[end + 1].trim()
    if (!nxt || nxt.length > 40 || hasOutsidePipe(lines[end + 1]) ||
        /^(choose|the|where|then|which|if|in|on|for|answer)\b/i.test(nxt)) break
    end++
  }
  const start = firstPipe
  const rows: string[][] = []
  for (const line of lines.slice(start, end + 1)) {
    if (!hasOutsidePipe(line)) {
      if (rows.length && line.trim()) {
        const last = rows[rows.length - 1]
        last[last.length - 1] = `${last[last.length - 1]} ${line.trim()}`.trim()
      }
      continue
    }
    let cells = splitCells(line)
    while (cells.length && cells[0] === '') cells.shift()
    while (cells.length && cells[cells.length - 1] === '') cells.pop()
    if (!cells.length) continue
    // markdown separator row |---|---| is not data
    if (cells.every(c => /^:?-{2,}:?$/.test(c))) continue
    const startsRow = /^\(?[a-zA-Z]\)/.test(cells[0]) || /^\((?:i{1,3}v?|vi{0,3}|ix|x)\)/i.test(cells[0]) || /^\d+[.)]/.test(cells[0]) ||
      /^[A-E][.)]/.test(cells[0]) || /list|column/i.test(cells.join(' '))
    if (!startsRow && rows.length && cells.length < Math.max(...rows.map(r => r.length))) {
      const last = rows[rows.length - 1]
      last[last.length - 1] = `${last[last.length - 1]} ${cells.join(' ')}`.trim()
      continue
    }
    rows.push(cells)
  }
  if (rows.length < 2) return null
  return {
    before: lines.slice(0, start).join('\n'),
    rows,
    after: lines.slice(end + 1).join('\n'),
  }
}

/** Leaked-answer guard for option text: extraction sometimes appends
 *  the full "Answer: (a) …" explanation inside the last option (live
 *  screw-gauge draw). Repo options contain zero such leaks, so this
 *  class is DB-only; stripping at render covers it without a DB patch.
 *  Applied only where the caller marks the text as an option. */
export function stripLeakedAnswer(optionText: string): string {
  const m = optionText.match(/\s*(?:\*\*)?(?:correct\s+)?answer\s*(?::|is)\s*\(?[a-dA-D]\)?\b/i)
  if (!m || m.index === undefined || m.index === 0) return optionText
  const stripped = optionText.slice(0, m.index).trim()
  return stripped || optionText
}

/** Insert \allowbreak after top-level relations/operators so a long
 *  formula can wrap between KaTeX .base blocks instead of clipping
 *  inside the panel (KaTeX splits bases at \allowbreak). */
function allowBreaks(math: string): string {
  let out = ''
  let depth = 0
  for (let i = 0; i < math.length; i++) {
    const c = math[i]
    if (c === '{') depth++
    else if (c === '}') depth--
    out += c
    if (depth !== 0) continue
    if (c === '=' || c === '+' || c === ',') {
      // not an exponent sign / script content (depth covers those)
      if (math[i - 1] !== '^' && math[i - 1] !== '_') out += '\\allowbreak '
    } else if (c === '-' && /[\w})]$/.test(math.slice(0, i))) {
      out += '\\allowbreak '
    }
  }
  return out
}

export function MathText({
  text: rawText,
  className,
  option = false,
}: {
  text: string
  className?: string
  /** mark option text so a leaked "Answer: (a) …" suffix is stripped */
  option?: boolean
}) {
  const text = option ? stripLeakedAnswer(rawText) : rawText
  const table = useMemo(() => splitPipeTable(text), [text])
  const segments = useMemo(
    () => (table ? [] : expandSpacing(option ? parseSegments(text, { option: true }) : promoteStandaloneMath(parseSegments(text)))),
    [text, table, option])
  if (table) {
    const cols = Math.max(...table.rows.map(r => r.length))
    return (
      <span className={cn('math-text block', className)}>
        {table.before.trim() && <MathText text={table.before} option={option} />}
        <span
          className="math-table-scroll my-2.5 grid gap-x-3 gap-y-2.5 overflow-x-auto rounded-lg border border-border p-2.5"
          style={{ gridTemplateColumns: `auto repeat(${Math.max(cols - 1, 0)}, minmax(7rem, 1fr))`, minWidth: cols > 2 ? `${cols * 7}rem` : undefined }}
        >
          {table.rows.map((row, ri) =>
            Array.from({ length: cols }, (_, ci) => (
              <span key={`${ri}-${ci}`} className="min-w-0">
                {row[ci] ? <MathText text={row[ci]} option={option} /> : null}
              </span>
            )),
          )}
        </span>
        {table.after.trim() && <MathText text={table.after} option={option} />}
      </span>
    )
  }
  const renderSegment = (s: Segment, i: number) => {
    if (s.kind === 'break') {
      return <span key={i} aria-hidden className={s.value === 'para' ? 'math-break block h-[0.55em]' : 'math-break block h-[0.18em]'} />
    }
    if (s.kind === 'text') return <TextChunk key={i} value={s.value} />
    if (s.kind === 'inline') {
      const len = visibleLength(s.value)
      const long = len > 32
      // Only long formulas get the horizontal-scroll wrapper: putting
      // every inline symbol in an overflow container painted a small
      // white scrollbar pill (◀ ▶ arrows) under short symbols.
      return (
        <span key={i} className={cn(
          long && 'katex-inline-scroll',
          len > 60 ? 'math-xlong' : long ? 'math-long' : 'whitespace-nowrap',
        )}>
          <InlineMath
            math={long ? allowBreaks(s.value) : s.value}
            renderError={() => <span>{s.value.replace(/\\[a-zA-Z]+/g, ' ').replace(/[{}$\\]/g, '').trim() || '____'}</span>}
          />
        </span>
      )
    }
    const blockLen = visibleLength(s.value)
    return (
      <span key={i} className={cn(
        'block max-w-full',
        blockLen > 60 ? 'math-xlong' : blockLen > 32 && 'math-long',
      )}>
        <BlockMath
          math={blockLen > 32 ? allowBreaks(s.value) : s.value}
          renderError={() => <span className="block">{s.value.replace(/\\[a-zA-Z]+/g, ' ').replace(/[{}$\\]/g, '').trim() || '____'}</span>}
        />
      </span>
    )
  }
  // Solution/stem lists (442 solution bodies with "- " items, 96 numbered,
  // 13 bulleted) rendered as literal markers flush-left with wrapped lines
  // back at the margin. Group each item (up to the next break) into a
  // hanging-indent block and normalize "-"/"*"/"•" to a bullet; "- 1. x"
  // keeps its number. Never in options ("- 4" is a negative answer), and
  // a lone numbered line is left alone (wrapped values like "11. Then…").
  const listMarker = (seg: Segment | undefined): string | null => {
    if (option || seg?.kind !== 'text') return null
    const v = seg.value
    const numberedDash = v.match(/^\s*[-•*]\s+(\d+[.)])\s+/)
    if (numberedDash) return `${numberedDash[1]} `
    if (/^\s*[-•*]\s+\S/.test(v) &&
        !/^\s*-\s+\d/.test(v) &&
        !/^\s*-\s+[a-z]\s*[-+=<>]/.test(v)) return '• '
    return null
  }
  const numberedStarts = segments.filter((s, i) =>
    (i === 0 || segments[i - 1].kind === 'break') &&
    s.kind === 'text' && /^\s*\d+[.)]\s+\S/.test(s.value)).length
  const rendered: React.ReactNode[] = []
  for (let i = 0; i < segments.length; i++) {
    const atRunStart = i === 0 || segments[i - 1].kind === 'break'
    const seg = segments[i]
    let marker = atRunStart ? listMarker(seg) : null
    if (!marker && atRunStart && !option && numberedStarts >= 2 &&
        seg.kind === 'text' && /^\s*\d+[.)]\s+\S/.test(seg.value)) {
      marker = seg.value.match(/^\s*(\d+[.)])\s+/)![1] + ' '
    }
    if (!marker || seg.kind !== 'text') {
      rendered.push(renderSegment(seg, i))
      continue
    }
    let end = i
    while (end + 1 < segments.length && segments[end + 1].kind !== 'break') end++
    const first: Segment = {
      kind: 'text',
      value: marker + seg.value.replace(/^\s*(?:[-•*]\s+)?(?:\d+[.)]\s+)?/, ''),
    }
    rendered.push(
      <span key={i} className="block pl-6 [text-indent:-1.15rem]">
        {[first, ...segments.slice(i + 1, end + 1)].map((s, j) => renderSegment(s, i + j))}
      </span>,
    )
    i = end
  }
  return (
    // .math-text sets overflow-wrap:anywhere for prose; inherited into
    // KaTeX's inline spans it lets a formula break mid-token, dropping
    // exponents/subscripts onto the next line. Formulas must never wrap
    // internally — the inline/block wrappers scroll horizontally instead.
    <span
      className={cn(
        'math-text block',
        '[&_.katex]:[overflow-wrap:normal] [&_.katex]:[word-break:normal]',
        '[&_.katex_*]:[overflow-wrap:normal] [&_.katex_*]:[word-break:normal]',
        className,
      )}
    >
      {rendered}
    </span>
  )
}
