'use server'

import { revalidatePath } from 'next/cache'
import Anthropic from '@anthropic-ai/sdk'
import { NicheStatus } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { getRequestContext } from '@/lib/authz/request-context'
import { nicheScope } from '@/lib/authz/records'
import { scopedWhere, type CompanyScope } from '@/lib/authz/guards'
import {
  ActionError,
  NotFoundError,
  runAction,
  type ActionResult,
} from '@/lib/authz/action-result'

const NICHE_NOT_FOUND = 'No encontramos ese nicho.'

/** The verified scope of a niche the caller may work on, or NotFound/Forbidden. */
async function requireManagedNiche(nicheId: string): Promise<CompanyScope> {
  const scope = await nicheScope(await getRequestContext(), nicheId, 'MANAGE_COMPANY')
  if (!scope) throw new NotFoundError(NICHE_NOT_FOUND)
  return scope
}

const MODEL = 'claude-sonnet-4-6'

const SYSTEM_PROMPT = `Sos un analista de oportunidades de negocio en compras públicas de Uruguay.

Recibís un "nicho": un organismo que intentó contratar algo y falló
repetidamente, sea porque nadie se presentó o porque todas las ofertas fueron
rechazadas.

Respondé en español, máximo 350 palabras, con estas secciones:

**Por qué falló** — hipótesis concretas: requisitos técnicos excesivos, plazo
inviable, tope de precio por debajo de mercado, garantías desproporcionadas,
ausencia de proveedores locales capacitados.

**Encaje con la empresa** — si las capacidades actuales cubren la necesidad, y
qué le faltaría. Si el nicho está fuera del rubro actual, evaluá honestamente
si vale la pena el esfuerzo de entrada.

**Cómo entrar** — pasos concretos: pedir aclaraciones antes del próximo llamado,
proponer un alcance alternativo, aliarse con otro proveedor, contacto directo
con el organismo, incorporar una capacidad específica.

**Probabilidad de re-llamado** — Alta / Media / Baja, justificada por la
recurrencia y la fecha del último fallo.

Sé directo. Si el nicho no es atacable, decilo.`

function formatDate(date: Date | null): string {
  if (!date) return 'sin fecha'
  return new Intl.DateTimeFormat('es-UY', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'America/Montevideo',
  }).format(date)
}

/**
 * Generate an on-demand AI analysis for a niche and persist it. Always
 * company-scoped: a user can only analyze niches owned by their company.
 */
export async function analyzeNiche(nicheId: string): Promise<ActionResult> {
  return runAction(async () => {
    const scope = await requireManagedNiche(nicheId)
    const companyId = scope.companyId

    const niche = await prisma.niche.findFirst({
      where: scopedWhere(scope, { id: nicheId }),
      include: { failures: { orderBy: { publicationDate: 'asc' } } },
  })
  if (!niche) throw new NotFoundError(NICHE_NOT_FOUND)

  const [company, profile] = await Promise.all([
    prisma.companyConfig.findUnique({ where: { id: companyId } }),
    prisma.companyProfile.findUnique({ where: { companyId } }),
  ])
  if (!company) throw new NotFoundError()

  const failuresContext = niche.failures.map((failure) => ({
    titulo: failure.title,
    descripcion: failure.description ?? '',
    tipoFallo: failure.failureType === 'DESIERTA' ? 'Desierta' : 'Ofertas rechazadas',
    fecha: formatDate(failure.publicationDate),
  }))

  const userMessage = `Empresa: ${company.companyName}
Descripción: ${company.description ?? ''}
Capacidades actuales: ${company.capabilities.join(', ')}
${profile?.longDescription ? `Descripción extendida: ${profile.longDescription}` : ''}
${profile?.differentiators ? `Diferenciadores: ${profile.differentiators}` : ''}
${profile?.certifications ? `Certificaciones: ${profile.certifications}` : ''}
${profile?.caseStudies ? `Casos de éxito: ${profile.caseStudies}` : ''}

Nicho:
- Organismo: ${niche.organismo}
- Ítem / objeto: ${niche.label}${niche.articleCode ? ` (Cód. Artículo ${niche.articleCode})` : ''}
- Categoría de encaje: ${niche.category}${niche.missingCapability ? ` — le faltaría: ${niche.missingCapability}` : ''}
- Cantidad de fallos: ${niche.failureCount} (${niche.desiertaCount} desierta(s), ${niche.rechazadaCount} con ofertas rechazadas)
- Primer fallo: ${formatDate(niche.firstFailureAt)} · Último fallo: ${formatDate(niche.lastFailureAt)}

Llamados fallidos:
${JSON.stringify(failuresContext, null, 2)}`

  let analysis: string
  try {
    const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
    const response = await client.messages.create({
      model: MODEL,
      max_tokens: 2048,
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: userMessage }],
    })
    analysis = response.content
      .filter((block): block is Anthropic.TextBlock => block.type === 'text')
      .map((block) => block.text)
      .join('')
      .trim()

  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[CRIBAL][NICHOS] Error analizando nicho ${nicheId}: ${message}`)
    throw new ActionError('FAILED', 'No se pudo completar el análisis del nicho')
  }
  if (!analysis) throw new ActionError('FAILED', 'La IA no devolvió análisis')

  await prisma.niche.update({
    where: scopedWhere(scope, { id: niche.id }),
    data: { aiAnalysis: analysis, analyzedAt: new Date() },
  })
  revalidatePath(`/nichos/${nicheId}`)
  })
}

/** Update a niche's status. Company-scoped. */
export async function updateNicheStatus(nicheId: string, status: NicheStatus): Promise<ActionResult> {
  return runAction(async () => {
    const scope = await requireManagedNiche(nicheId)

    const result = await prisma.niche.updateMany({
      where: scopedWhere(scope, { id: nicheId }),
      data: { status },
  })
  if (result.count === 0) throw new NotFoundError(NICHE_NOT_FOUND)
  revalidatePath('/nichos')
  revalidatePath(`/nichos/${nicheId}`)
  })
}

/** Update a niche's notes. Company-scoped. */
export async function updateNicheNotes(nicheId: string, notes: string): Promise<ActionResult> {
  return runAction(async () => {
    const scope = await requireManagedNiche(nicheId)

    const result = await prisma.niche.updateMany({
      where: scopedWhere(scope, { id: nicheId }),
      data: { notes: notes.trim() || null },
  })
  if (result.count === 0) throw new NotFoundError(NICHE_NOT_FOUND)
  revalidatePath(`/nichos/${nicheId}`)
  })
}
