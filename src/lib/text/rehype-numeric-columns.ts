import type { Element, ElementContent, Root, RootContent } from 'hast'

// Rehype plugin for AI markdown tables: marks every cell of a column whose body
// cells are all numeric (prices, counts, percentages) with `data-numeric`, so
// the renderer can right-align it. Pure tree walk, no dependencies.

const NUMERIC_CELL = /^[\s$€%+\-−–.,()0-9]*(UYU|USD|U\$S|EUR)?[\s$€%+\-−–.,()0-9]*$/i

function textOf(node: ElementContent | RootContent): string {
  if (node.type === 'text') return node.value
  if (node.type === 'element') return node.children.map(textOf).join('')
  return ''
}

/** Whether a cell's text reads as a number ("$ 19.605,90", "UYU 1.200", "12 %", "3"). */
export function isNumericCell(text: string): boolean {
  const t = text.trim()
  return t !== '' && /\d/.test(t) && NUMERIC_CELL.test(t)
}

function elements(children: readonly (ElementContent | RootContent)[], tag: string): Element[] {
  return children.filter((c): c is Element => c.type === 'element' && c.tagName === tag)
}

function rowsOf(table: Element): { head: Element[]; body: Element[] } {
  const head = elements(table.children, 'thead').flatMap((s) => elements(s.children, 'tr'))
  const body = elements(table.children, 'tbody').flatMap((s) => elements(s.children, 'tr'))
  return { head, body }
}

function cellsOf(row: Element): Element[] {
  return row.children.filter((c): c is Element => c.type === 'element' && (c.tagName === 'td' || c.tagName === 'th'))
}

function markTable(table: Element): void {
  const { head, body } = rowsOf(table)
  if (body.length === 0) return
  const width = Math.max(...[...head, ...body].map((r) => cellsOf(r).length))
  for (let col = 0; col < width; col++) {
    const values = body.map((r) => cellsOf(r)[col]).filter((c): c is Element => Boolean(c)).map(textOf)
    const filled = values.filter((v) => v.trim() !== '')
    if (filled.length === 0 || !filled.every(isNumericCell)) continue
    for (const row of [...head, ...body]) {
      const cell = cellsOf(row)[col]
      if (cell) cell.properties = { ...cell.properties, dataNumeric: 'true' }
    }
  }
}

function walk(node: Root | Element): void {
  for (const child of node.children) {
    if (child.type !== 'element') continue
    if (child.tagName === 'table') markTable(child)
    else walk(child)
  }
}

export function rehypeNumericColumns() {
  return (tree: Root) => walk(tree)
}
