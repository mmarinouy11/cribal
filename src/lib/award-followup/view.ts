import type { OpportunityOutcome } from '@prisma/client'
import { plural } from '@/lib/text/plural'
import { openingLabel } from './acta'
import { normalizeCompanyName, priceGapPct, type ItemResult, type ItemResultKind } from './award'
import { isFinalAwardStatus, type AwardStatus } from './selection'

// MKT3a: what the screens and e-mails show about a call's opening record and
// adjudication. Pure.

export const AWARD_STATUS_LABEL: Record<AwardStatus, string> = {
  ADJUDICADA_TOTAL: 'Adjudicada totalmente',
  ADJUDICADA_PARCIAL: 'Adjudicada parcialmente',
  DESIERTA: 'Desierta',
  SIN_EFECTO: 'Sin efecto',
  ANULADA: 'Anulada',
  OFERTAS_RECHAZADAS: 'Ofertas rechazadas',
}

export function awardStatusLabel(status: string | null): string | null {
  return status && isFinalAwardStatus(status) ? AWARD_STATUS_LABEL[status as AwardStatus] : null
}

/** The call was resolved without awarding anything. */
export function isVoidAward(status: string | null): boolean {
  return status === 'DESIERTA' || status === 'SIN_EFECTO' || status === 'ANULADA' || status === 'OFERTAS_RECHAZADAS'
}

export const ITEM_RESULT_LABEL: Record<ItemResultKind, string> = {
  GANADO: 'Ganado',
  PERDIDO: 'Perdido',
  SIN_CONFIRMAR: 'Sin confirmar',
  NO_ADJUDICADO: 'No adjudicado',
  NO_OFERTADO: 'No ofertaste',
  // Not qualified: the row already says who it was awarded to.
  ADJUDICADO_A_OTRO: 'Adjudicado a otro',
}

/** An own unit price (no tax), currency as a code ("UYU"). */
export interface OwnPrice {
  price: number
  currency: string | null
}

/**
 * MKT3c: the results with the company's price taken from its uploaded offers
 * report where its quote has none, and the gap to the awarded price computed
 * with it (unit price without tax, same currency only).
 */
export function withReportPrices(
  results: readonly ItemResult[],
  reportPrices: Readonly<Record<number, OwnPrice>>
): ItemResult[] {
  return results.map((r) => {
    const fromReport = reportPrices[r.itemNumber]
    if (r.ownPrice !== null || !fromReport) return r
    const compared = r.winners.find((w) => w.unitPriceNoTax !== null) ?? null
    return {
      ...r,
      ownPrice: fromReport.price,
      ownCurrency: fromReport.currency,
      diffPct: compared
        ? priceGapPct(
            { price: fromReport.price, currency: fromReport.currency },
            { price: compared.unitPriceNoTax, currency: compared.currency }
          )
        : null,
    }
  })
}

/** "Precio ganador" / "Vs. ganador" of an item the company offered on and someone else won. */
export interface WinnerComparison {
  supplierName: string
  price: number
  currency: string | null
  /** Own vs the winner's price, % (one decimal); null across currencies or without an own price. */
  vsWinnerPct: number | null
}

/**
 * Per item awarded to another supplier that the company offered on (PERDIDO,
 * or SIN_CONFIRMAR when the winner may be the company under another name), the
 * winner and the gap. Items it won or did not offer on have none.
 */
export function winnerComparisons(results: readonly ItemResult[]): Record<number, WinnerComparison> {
  return Object.fromEntries(
    results.flatMap((r) => {
      if (r.result !== 'PERDIDO' && r.result !== 'SIN_CONFIRMAR') return []
      const winner = r.winners.find((w) => w.unitPriceNoTax !== null)
      if (!winner || winner.unitPriceNoTax === null) return []
      const vsWinnerPct = priceGapPct(
        { price: r.ownPrice, currency: r.ownCurrency },
        { price: winner.unitPriceNoTax, currency: winner.currency }
      )
      return [[r.itemNumber, { supplierName: winner.name, price: winner.unitPriceNoTax, currency: winner.currency, vsWinnerPct }] as const]
    })
  )
}

export interface CompetitorStats {
  /** Followed calls (the company has an opportunity on them) where it submitted an offer. */
  tenders: number
  /** Of those calls, how many it won at least one item of. */
  won: number
}

/**
 * Per offerer RUT: in how many of the calls the company follows it submitted
 * an offer, and how many of them it won (an award line with its RUT, or, when
 * the page gives no RUT, its same razón social). The same RUT in several
 * records is the same competitor.
 */
export function competitorHistory(
  offerers: readonly { rut: string; name: string }[],
  followedTenderIds: ReadonlySet<string>,
  offerRows: readonly { globalTenderId: string; rut: string }[],
  awardRows: readonly { globalTenderId: string; supplierRut: string | null; supplierName: string }[]
): Map<string, CompetitorStats> {
  const out = new Map<string, CompetitorStats>()
  for (const offerer of offerers) {
    const name = normalizeCompanyName(offerer.name)
    const tenders = new Set(
      offerRows.filter((r) => r.rut === offerer.rut && followedTenderIds.has(r.globalTenderId)).map((r) => r.globalTenderId)
    )
    const won = new Set(
      awardRows
        .filter(
          (a) =>
            tenders.has(a.globalTenderId) &&
            (a.supplierRut ? a.supplierRut === offerer.rut : name !== '' && normalizeCompanyName(a.supplierName) === name)
        )
        .map((a) => a.globalTenderId)
    )
    out.set(offerer.rut, { tenders: tenders.size, won: won.size })
  }
  return out
}

/** "se presentó en 3 llamados que seguís · ganó 1". */
export function competitorLine(stats: CompetitorStats): string {
  return `se presentó en ${plural(stats.tenders, 'llamado que seguís', 'llamados que seguís')} · ganó ${stats.won}`
}

/** "Se presentaron 4 oferentes · 09/12 12:00". */
export function openingHeadline(count: number, openedAt: Date | null): string {
  const who = count === 1 ? 'Se presentó 1 oferente' : `Se presentaron ${count} oferentes`
  return openedAt ? `${who} · ${openingLabel(openedAt)}` : who
}

export type OfferResultTone = 'won' | 'lost' | 'void' | 'pending' | 'unconfirmed'

/**
 * The "Resultado de tu oferta" headline: "Ganaste 1 de 3 ítems", "No
 * resultaste adjudicado", "Llamado desierto", "Esperando adjudicación · acta
 * del 09/12 con 4 oferentes". Items counted: the ones the company offered on
 * (bid-evidence.ts), or every item of the result when no source says which —
 * an item it did not offer on is never a loss.
 */
export function offerResultHeadline(input: {
  awardStatus: string | null
  results: readonly ItemResult[]
  /** The items the company offered on, by the evidence; null when no source says. */
  bidItems: readonly number[] | null
  offerersCount: number
  openedAt: Date | null
}): { text: string; tone: OfferResultTone } {
  const { awardStatus } = input
  if (awardStatus === 'DESIERTA' || awardStatus === 'OFERTAS_RECHAZADAS') return { text: 'Llamado desierto', tone: 'void' }
  if (awardStatus === 'SIN_EFECTO') return { text: 'Llamado sin efecto', tone: 'void' }
  if (awardStatus === 'ANULADA') return { text: 'Llamado anulado', tone: 'void' }
  if (!awardStatus) {
    if (input.offerersCount > 0) {
      const when = input.openedAt ? ` del ${openingLabel(input.openedAt).split(' ')[0]}` : ''
      return {
        text: `Esperando adjudicación · acta${when} con ${plural(input.offerersCount, 'oferente', 'oferentes')}`,
        tone: 'pending',
      }
    }
    return { text: 'Esperando adjudicación', tone: 'pending' }
  }
  const bid = input.bidItems
  // Won items always count (an award line with the company is evidence it offered).
  const scope = bid
    ? input.results.filter((r) => bid.includes(r.itemNumber) || r.result === 'GANADO')
    : input.results.filter((r) => r.result !== 'NO_OFERTADO')
  const won = scope.filter((r) => r.result === 'GANADO').length
  if (won > 0) return { text: `Ganaste ${won} de ${plural(scope.length, 'ítem', 'ítems')}`, tone: 'won' }
  if (scope.some((r) => r.result === 'SIN_CONFIRMAR')) return { text: 'Resultado sin confirmar', tone: 'unconfirmed' }
  if (bid && scope.length > 0 && scope.every((r) => r.result === 'NO_ADJUDICADO')) {
    return { text: bid.length === 1 ? 'El ítem que ofertaste no se adjudicó' : 'Los ítems que ofertaste no se adjudicaron', tone: 'void' }
  }
  return { text: 'No resultaste adjudicado', tone: 'lost' }
}

/** Why the follow-up set the outcome (the "automático" badge's tooltip). */
export function autoOutcomeReason(
  outcome: OpportunityOutcome,
  awardStatus: string | null,
  results: readonly ItemResult[]
): string {
  if (outcome === 'GANADA') {
    const won = results.filter((r) => r.result === 'GANADO').length
    const counted = results.filter((r) => r.result !== 'NO_OFERTADO').length
    return `Automático: ARCE adjudicó a tu empresa ${won} de ${plural(counted, 'ítem', 'ítems')}. Si no es correcto, corregilo.`
  }
  if (outcome === 'PERDIDA') return 'Automático: ARCE adjudicó a otros proveedores los ítems que ofertaste. Si no es correcto, corregilo.'
  const label = awardStatusLabel(awardStatus)?.toLowerCase() ?? 'desierta'
  return `Automático: ARCE publicó el llamado como ${label}. Si no es correcto, corregilo.`
}
