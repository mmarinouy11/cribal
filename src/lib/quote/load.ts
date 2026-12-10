import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { scopedWhere, type CompanyScope } from '@/lib/authz/guards'

// Quote lines read through the caller's company scope, as plain values (the
// Decimal columns become numbers) so they can cross to client components.

export interface QuoteLineView {
  itemNumber: number
  articleCode: string | null
  unitPrice: number | null
  currency: string
  ivaRate: number
  brand: string | null
  model: string | null
  note: string | null
  updatedAt: string
}

export const QUOTE_LINE_SELECT = {
  itemNumber: true,
  articleCode: true,
  unitPrice: true,
  currency: true,
  ivaRate: true,
  brand: true,
  model: true,
  note: true,
  updatedAt: true,
} satisfies Prisma.QuoteLineSelect

type QuoteLineRow = Prisma.QuoteLineGetPayload<{ select: typeof QUOTE_LINE_SELECT }>

export function quoteLineView(row: QuoteLineRow): QuoteLineView {
  return {
    itemNumber: row.itemNumber,
    articleCode: row.articleCode,
    unitPrice: row.unitPrice === null ? null : Number(row.unitPrice),
    currency: row.currency,
    ivaRate: Number(row.ivaRate),
    brand: row.brand,
    model: row.model,
    note: row.note,
    updatedAt: row.updatedAt.toISOString(),
  }
}

export async function loadQuoteLines(scope: CompanyScope, opportunityId: string): Promise<QuoteLineView[]> {
  const rows = await prisma.quoteLine.findMany({
    where: scopedWhere(scope, { opportunityId }),
    select: QUOTE_LINE_SELECT,
    orderBy: { itemNumber: 'asc' },
  })
  return rows.map(quoteLineView)
}
