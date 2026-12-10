'use server'

import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/db/prisma'
import { getRequestContext } from '@/lib/authz/request-context'
import { opportunityScope } from '@/lib/authz/records'
import { scopedWhere, type CompanyScope } from '@/lib/authz/guards'
import { ActionError, NotFoundError, runAction, type ActionResult } from '@/lib/authz/action-result'
import { loadOpportunityItems } from '@/lib/opportunities/load-items'
import type { TenderItem } from '@/lib/scraper/arce-parser'
import { isIvaRate, isQuoteCurrency, parseUyAmount } from '@/lib/quote/quote'
import { QUOTE_LINE_SELECT, quoteLineView, type QuoteLineView } from '@/lib/quote/load'

// "Mi cotización" (MKT2). Writes need MANAGE_COMPANY on the opportunity's
// company: the guard refuses the admin "ver como" view, a read-only plan and
// the viewer role with the usual messages. A quote never changes the
// opportunity's status and is kept after the call closes.

const MAX_TEXT = 200
const MAX_NOTE = 1000

export interface QuoteLineInput {
  itemNumber: number
  /** The price as typed ("19.605,90"); empty for none. */
  unitPrice: string
  currency: string
  ivaRate: number
  brand: string
  model: string
  note: string
}

async function managedOpportunity(opportunityId: string): Promise<{ scope: CompanyScope; userId: string; items: TenderItem[] }> {
  const ctx = await getRequestContext()
  const scope = await opportunityScope(ctx, opportunityId, 'MANAGE_COMPANY')
  if (!scope) throw new NotFoundError('No encontramos esa oportunidad.')
  const opportunity = await prisma.opportunity.findFirst({
    where: scopedWhere(scope, { id: opportunityId }),
    select: { externalId: true, opportunityId: true, tenderItems: true },
  })
  if (!opportunity) throw new NotFoundError('No encontramos esa oportunidad.')
  return { scope, userId: ctx.userId, items: await loadOpportunityItems(opportunity) }
}

function text(value: string, max: number, label: string): string | null {
  const t = value.trim()
  if (t.length > max) throw new ActionError('INVALID', `${label}: máximo ${max} caracteres.`)
  return t || null
}

/**
 * Save the quote of one item (create or update). An empty line (no price,
 * brand, model nor note) is removed. Returns the saved line, or null when removed.
 */
export async function upsertQuoteLine(
  opportunityId: string,
  input: QuoteLineInput
): Promise<ActionResult<QuoteLineView | null>> {
  return runAction(async () => {
    const { scope, userId, items } = await managedOpportunity(opportunityId)
    const item = items.find((i) => i.itemNumber === input.itemNumber)
    if (!item) throw new ActionError('INVALID', 'Ese ítem no está en el llamado.')

    const raw = input.unitPrice.trim()
    const unitPrice = raw ? parseUyAmount(raw) : null
    if (raw && unitPrice === null) {
      throw new ActionError('INVALID', 'Precio inválido: escribí un número mayor que cero, por ejemplo 19.605,90.')
    }
    if (!isQuoteCurrency(input.currency)) throw new ActionError('INVALID', 'Moneda inválida.')
    if (!isIvaRate(input.ivaRate)) throw new ActionError('INVALID', 'IVA inválido.')
    const brand = text(input.brand, MAX_TEXT, 'Marca')
    const model = text(input.model, MAX_TEXT, 'Modelo')
    const note = text(input.note, MAX_NOTE, 'Nota')

    const key = { opportunityId_itemNumber: { opportunityId, itemNumber: item.itemNumber } }
    if (unitPrice === null && !brand && !model && !note) {
      await prisma.quoteLine.deleteMany({ where: scopedWhere(scope, { opportunityId, itemNumber: item.itemNumber }) })
      revalidatePath(`/oportunidades/${opportunityId}`)
      return null
    }
    const data = {
      articleCode: item.articleCode,
      unitPrice,
      currency: input.currency,
      ivaRate: input.ivaRate,
      brand,
      model,
      note,
      updatedById: userId,
    }
    const row = await prisma.quoteLine.upsert({
      where: key,
      create: { ...data, companyId: scope.companyId, opportunityId, itemNumber: item.itemNumber },
      update: data,
      select: QUOTE_LINE_SELECT,
    })
    revalidatePath(`/oportunidades/${opportunityId}`)
    return quoteLineView(row)
  })
}

/** Remove the quote of one item. */
export async function clearQuoteLine(opportunityId: string, itemNumber: number): Promise<ActionResult> {
  return runAction(async () => {
    const { scope, items } = await managedOpportunity(opportunityId)
    if (!items.some((i) => i.itemNumber === itemNumber)) throw new ActionError('INVALID', 'Ese ítem no está en el llamado.')
    await prisma.quoteLine.deleteMany({ where: scopedWhere(scope, { opportunityId, itemNumber }) })
    revalidatePath(`/oportunidades/${opportunityId}`)
  })
}
