import { NextResponse } from 'next/server'
import { LeadKind } from '@prisma/client'
import { getRequestContext } from '@/lib/authz/request-context'
import { isPlatformAdmin } from '@/lib/authz/guards'
import { UnauthorizedError } from '@/lib/authz/errors'
import { prisma } from '@/lib/db/prisma'

export const runtime = 'nodejs'

/** Escape a value for a CSV cell (RFC 4180: wrap in quotes, double inner quotes). */
function csvCell(value: unknown): string {
  const s = value === null || value === undefined ? '' : String(value)
  return `"${s.replace(/"/g, '""')}"`
}

const COLUMNS: { key: string; label: string }[] = [
  { key: 'createdAt', label: 'fecha' },
  { key: 'kind', label: 'tipo' },
  { key: 'email', label: 'email' },
  { key: 'name', label: 'nombre' },
  { key: 'organization', label: 'organizacion' },
  { key: 'rubro', label: 'rubro' },
  { key: 'interestPlan', label: 'plan' },
  { key: 'message', label: 'mensaje' },
  { key: 'utmSource', label: 'utm_source' },
  { key: 'utmMedium', label: 'utm_medium' },
  { key: 'utmCampaign', label: 'utm_campaign' },
  { key: 'referrer', label: 'referrer' },
]

/** GET /api/admin/leads[?kind=...] — admin-only CSV export of landing leads. */
export async function GET(request: Request): Promise<NextResponse | Response> {
  // Platform staff only; the role is reloaded from the database.
  let allowed = false
  try {
    allowed = isPlatformAdmin(await getRequestContext())
  } catch (error) {
    if (!(error instanceof UnauthorizedError)) throw error
  }
  if (!allowed) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

  const kindParam = new URL(request.url).searchParams.get('kind')
  const kind =
    kindParam === 'NICHOS_NEWSLETTER' || kindParam === 'CONTACT'
      ? (kindParam as LeadKind)
      : undefined

  const leads = await prisma.landingLead.findMany({
    where: kind ? { kind } : undefined,
    orderBy: { createdAt: 'desc' },
  })

  const header = COLUMNS.map((c) => c.label).join(',')
  const rows = leads.map((lead) =>
    COLUMNS.map((c) => {
      const value = (lead as Record<string, unknown>)[c.key]
      return csvCell(value instanceof Date ? value.toISOString() : value)
    }).join(',')
  )
  // BOM so Excel opens UTF-8 (accents) correctly.
  const csv = `﻿${[header, ...rows].join('\r\n')}\r\n`

  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="cribal-leads${kind ? `-${kind.toLowerCase()}` : ''}.csv"`,
    },
  })
}
