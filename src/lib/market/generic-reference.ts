import type { ItemMarket } from './analysis-doc'
import { conditionOnly, matchingConditions } from './constraints'

// Items of the same article whose comparable awards are EXACTLY the same set,
// while the conditions that tell those items apart (e.g. Potencia 400–900 W vs
// 1.701–2.200 W) are neither reported nor inferred in any of those awards: the
// reference is the same for all of them, and the Mercado tab and the AI
// analysis must say so instead of presenting it as item-specific. Pure, tested.

export interface GenericReference {
  /** The conditions that differ between the items and no award informs ("Potencia"). */
  labels: string[]
  /** Every item sharing the same reference, ascending (this one included). */
  items: number[]
}

function lineKey(m: ItemMarket): string {
  return m.exact
    .map((l) => `${l.awardId}#${l.itemNumber}`)
    .sort()
    .join('|')
}

/** Per item number, its generic-reference mark (absent for item-specific references). */
export function genericReferences(markets: readonly ItemMarket[]): Map<number, GenericReference> {
  const out = new Map<number, GenericReference>()
  const groups = new Map<string, ItemMarket[]>()
  for (const m of markets) {
    if (!m.item.articleCode || m.exact.length === 0) continue
    const key = `${m.item.articleCode}::${lineKey(m)}`
    groups.set(key, [...(groups.get(key) ?? []), m])
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue
    // Conditions present in every item of the group, with different requirements.
    const perItem = group.map((m) => new Map(matchingConditions(m.item.characteristics).map((c) => [c.key, c])))
    const labels: string[] = []
    for (const [key, first] of perItem[0]) {
      if (!perItem.every((conds) => conds.has(key))) continue
      const texts = new Set(perItem.map((conds) => {
        const c = conds.get(key)
        return c ? conditionOnly(c.label, c.constraint) : ''
      }))
      if (texts.size > 1) labels.push(first.label)
    }
    if (labels.length === 0) continue
    // Generic only when no award informs any of those conditions (reported or inferred).
    const informed = group.some((m) =>
      m.exact.some((l) => l.match?.checks?.some((c) => labels.includes(c.label) && c.status !== 'no-data'))
    )
    if (informed) continue
    const items = group.map((m) => m.item.itemNumber).sort((a, b) => a - b)
    for (const m of group) out.set(m.item.itemNumber, { labels, items })
  }
  return out
}

function list(values: readonly (string | number)[], conjunction: string): string {
  const v = values.map(String)
  return v.length > 1 ? `${v.slice(0, -1).join(', ')} ${conjunction} ${v[v.length - 1]}` : (v[0] ?? '')
}

/** "Referencia genérica: las adjudicaciones no informan Potencia; la misma referencia aplica a los ítems 23, 24 y 25." */
export function genericReferenceText(g: GenericReference): string {
  return `Referencia genérica: las adjudicaciones no informan ${list(g.labels, 'ni')}; la misma referencia aplica a los ítems ${list(g.items, 'y')}.`
}
