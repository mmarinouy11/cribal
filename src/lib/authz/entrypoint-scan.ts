// Static scan of a source file's entry points (exported 'use server' functions,
// route handlers) and whether each one reaches the authorization layer. Pure
// text analysis used by the coverage test — never imported by the app.

/** Blank out string/template/comment CONTENTS (keeping length) so braces in text don't count. */
export function codeOnly(src: string): string {
  const out = src.split('')
  let i = 0
  const blank = (from: number, to: number) => {
    for (let k = from; k < to; k++) if (out[k] !== '\n') out[k] = ' '
  }
  // Stack of template-literal nesting: each entry is the brace depth at which a
  // `${` expression started, so the matching `}` returns to the template text.
  const templateExprDepth: number[] = []
  let braceDepth = 0
  const scanTemplate = (): void => {
    // At a backtick (or after `}` closing an expression): scan template text.
    while (i < src.length) {
      const c = src[i]
      if (c === '\\') {
        blank(i, i + 2)
        i += 2
        continue
      }
      if (c === '`') {
        i++
        return
      }
      if (c === '$' && src[i + 1] === '{') {
        templateExprDepth.push(braceDepth)
        braceDepth++
        i += 2
        return
      }
      blank(i, i + 1)
      i++
    }
  }
  // Last significant code character / word, to tell a regex literal from a division.
  let lastSig = ''
  let lastWord = ''
  const REGEX_PREV = '(,=:[!&|?{};+-*%<>~^'
  const REGEX_WORDS = new Set(['return', 'typeof', 'case', 'in', 'of', 'void', 'throw', 'delete', 'new'])
  while (i < src.length) {
    const c = src[i]
    const n = src[i + 1]
    if (
      c === '/' &&
      n !== '/' &&
      n !== '*' &&
      (lastSig === '' || REGEX_PREV.includes(lastSig) || REGEX_WORDS.has(lastWord))
    ) {
      // Regex literal: blank its body up to the closing unescaped `/` (outside [...]).
      let j = i + 1
      let inClass = false
      while (j < src.length && src[j] !== '\n') {
        if (src[j] === '\\') {
          j += 2
          continue
        }
        if (src[j] === '[') inClass = true
        else if (src[j] === ']') inClass = false
        else if (src[j] === '/' && !inClass) break
        j++
      }
      blank(i + 1, j)
      i = j + 1
      lastSig = '/'
      lastWord = ''
      continue
    }
    if (/\S/.test(c) && !(c === '/' && (n === '/' || n === '*'))) {
      if (/[A-Za-z0-9_$]/.test(c)) {
        lastWord = /[A-Za-z0-9_$]/.test(lastSig) ? lastWord + c : c
      } else {
        lastWord = ''
      }
      lastSig = c
    }
    if (c === '/' && n === '/') {
      const end = src.indexOf('\n', i)
      const stop = end === -1 ? src.length : end
      blank(i, stop)
      i = stop
    } else if (c === '/' && n === '*') {
      const end = src.indexOf('*/', i + 2)
      const stop = end === -1 ? src.length : end + 2
      blank(i, stop)
      i = stop
    } else if (c === '"' || c === "'") {
      let j = i + 1
      while (j < src.length && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1
      blank(i + 1, j)
      i = j + 1
    } else if (c === '`') {
      i++
      scanTemplate()
    } else if (c === '{') {
      braceDepth++
      i++
    } else if (c === '}') {
      braceDepth--
      i++
      if (templateExprDepth.length > 0 && templateExprDepth[templateExprDepth.length - 1] === braceDepth) {
        templateExprDepth.pop()
        scanTemplate()
      }
    } else {
      i++
    }
  }
  return out.join('')
}

function matchClose(code: string, open: number, openCh: string, closeCh: string): number {
  let depth = 0
  for (let k = open; k < code.length; k++) {
    if (code[k] === openCh) depth++
    else if (code[k] === closeCh && --depth === 0) return k
  }
  return -1
}

export interface ScannedFunction {
  name: string
  exported: boolean
  body: string
}

/** Every `function name(...) {...}` declaration (exported or local) with its body. */
export function scanFunctions(src: string): ScannedFunction[] {
  const code = codeOnly(src)
  const result: ScannedFunction[] = []
  const re = /(export\s+)?(?:async\s+)?function\s+([A-Za-z0-9_$]+)\s*(?:<[^>]*>)?\s*\(/g
  let m: RegExpExecArray | null
  while ((m = re.exec(code)) !== null) {
    const parenOpen = m.index + m[0].length - 1
    const parenClose = matchClose(code, parenOpen, '(', ')')
    if (parenClose === -1) continue
    // Skip the return type annotation: the body is the first `{` outside <...>.
    let k = parenClose + 1
    let angle = 0
    for (; k < code.length; k++) {
      if (code[k] === '=' && code[k + 1] === '>') {
        k++
        continue
      }
      if (code[k] === '<') angle++
      else if (code[k] === '>') angle--
      else if (code[k] === '{' && angle > 0) {
        // Object type inside a generic, e.g. Promise<{ a: T; b: U }>: skip it.
        k = matchClose(code, k, '{', '}')
        if (k === -1) break
      } else if (code[k] === '{' && angle === 0) {
        // `: { a: string }` object return types: a body is preceded by `)` or a
        // type, never by `:` directly — only accept when not a type literal.
        const before = code.slice(parenClose + 1, k).trim()
        if (before.endsWith(':')) {
          k = matchClose(code, k, '{', '}')
          continue
        }
        break
      } else if (code[k] === ';' && angle === 0) {
        k = -1 // declaration without body (overload)
        break
      }
    }
    if (k <= 0 || k >= code.length) continue
    const bodyEnd = matchClose(code, k, '{', '}')
    if (bodyEnd === -1) continue
    result.push({ name: m[2], exported: !!m[1], body: code.slice(k, bodyEnd + 1) })
  }
  return result
}

export const CONTEXT_CALL = /\b(getRequestContext|getPageContext)\s*\(/
// PAG1: authorizeBillingManager = requireOrgRole OWNER/ADMIN outside the admin view (billing/access.ts).
export const GUARD_CALL =
  /\b(requireCompanyAccess|tryCompanyAccess|getActiveCompanyScope|tryActiveCompanyScope|opportunityScope|nicheScope|requireOrgRole|requireOrgManager|authorizeBillingManager|listAccessibleCompanies)\s*\(/
export const PLATFORM_CALL = /\b(requirePlatformAdmin|isPlatformAdmin)\s*\(/

export interface EntryVerdict {
  name: string
  hasContext: boolean
  hasGuard: boolean
  hasPlatformCheck: boolean
}

/**
 * For each exported function: does it (or a local function it calls, followed
 * transitively within the same file) call getRequestContext and a guard?
 */
export function analyzeEntryPoints(src: string): EntryVerdict[] {
  const fns = scanFunctions(src)
  const byName = new Map(fns.map((f) => [f.name, f]))
  const memo = new Map<string, { ctx: boolean; guard: boolean; platform: boolean }>()

  const flags = (name: string, seen: Set<string>): { ctx: boolean; guard: boolean; platform: boolean } => {
    const cached = memo.get(name)
    if (cached) return cached
    const fn = byName.get(name)
    const acc = { ctx: false, guard: false, platform: false }
    if (!fn || seen.has(name)) return acc
    seen.add(name)
    acc.ctx = CONTEXT_CALL.test(fn.body)
    acc.guard = GUARD_CALL.test(fn.body)
    acc.platform = PLATFORM_CALL.test(fn.body)
    for (const other of fns) {
      if (other.name === name || !new RegExp(`\\b${other.name}\\s*\\(`).test(fn.body)) continue
      const sub = flags(other.name, seen)
      acc.ctx ||= sub.ctx
      acc.guard ||= sub.guard
      acc.platform ||= sub.platform
    }
    memo.set(name, acc)
    return acc
  }

  return fns
    .filter((f) => f.exported)
    .map((f) => {
      const r = flags(f.name, new Set())
      return { name: f.name, hasContext: r.ctx, hasGuard: r.guard, hasPlatformCheck: r.platform }
    })
}

/** Names exported via `export const { GET, POST } = ...` (e.g. NextAuth handlers). */
export function destructuredExports(src: string): string[] {
  const m = codeOnly(src).match(/export\s+const\s*\{([^}]*)\}\s*=/)
  return m ? m[1].split(',').map((s) => s.trim()).filter(Boolean) : []
}
