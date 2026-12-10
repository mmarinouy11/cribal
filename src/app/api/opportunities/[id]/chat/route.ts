import { NextResponse } from 'next/server'
import { loadOpportunityItems } from '@/lib/opportunities/load-items'
import { characteristicsText } from '@/lib/market/format'
import Anthropic from '@anthropic-ai/sdk'
import type { MarketAnalysis, Opportunity } from '@prisma/client'
import { prisma } from '@/lib/db/prisma'
import { getRequestContext } from '@/lib/authz/request-context'
import { opportunityScope } from '@/lib/authz/records'
import { scopedWhere, type CompanyScope } from '@/lib/authz/guards'
import type { Capability } from '@/lib/authz/decide-access'
import { ForbiddenError, NO_ACCESS_MESSAGE, UnauthorizedError } from '@/lib/authz/errors'
import { logAiError } from '@/lib/ai/errors'
import { extractPliego } from '@/lib/pliego/extractor'
import { formatClosingDateTime, formatWallDate } from '@/lib/dates'
import type { TenderItem } from '@/lib/scraper/arce-parser'
import { loadTenderConditions } from '@/lib/tender-conditions/load'
import { conditionsPromptText } from '@/lib/tender-conditions/view'

// The chat calls Claude and may fetch/parse a PDF — keep it on the Node runtime.
export const runtime = 'nodejs'

const MODEL = 'claude-sonnet-4-6'
const MAX_TOKENS = 2000
const MAX_MESSAGES = 50 // hard cap of messages stored per chat
const CONTEXT_MESSAGES = 20 // how many recent messages are sent to Claude
const RATE_LIMIT_MS = 2000 // min gap between messages per opportunity
const MAX_PROMPT_CHARS = 150_000 // total system prompt budget

interface PostBody {
  message?: string
}

/** The items for the prompt, with their characteristics ("Potencia: 18000 BTU / H"). */
function formatTenderItems(items: TenderItem[]): string {
  if (items.length === 0) return 'No disponible'
  return items
    .map((item) => {
      const code = item.articleCode ? ` (Cód. Artículo ${item.articleCode})` : ''
      const qty = item.quantity ? ` — Cantidad: ${item.quantity}` : ''
      const chars = characteristicsText(item.characteristics)
      return `${item.itemNumber}. ${item.name}${code}${qty}${chars ? ` — ${chars}` : ''}`
    })
    .join('\n')
}

/** Build the system prompt with everything known about the opportunity. */
function buildSystemPrompt(
  opportunity: Opportunity,
  items: TenderItem[],
  market: MarketAnalysis | null,
  pliegoText: string | null,
  conditionsText: string | null
): string {
  const marketSection = market
    ? `=== ANÁLISIS DE MERCADO ===
${market.summary ?? 'No disponible'}

Adjudicaciones similares encontradas: ${market.adjudicationsFound}
Competidores identificados: ${market.competitorsFound}
`
    : ''

  const conditionsSection = conditionsText
    ? `=== CONDICIONES DEL PLIEGO (extraídas de los documentos del llamado) ===
${conditionsText}
`
    : ''

  const pliegoSection = pliegoText
    ? `=== CONTENIDO DEL PLIEGO ===
${pliegoText}`
    : 'Pliego PDF: no disponible o no procesado aún.'

  return `Sos un asistente especializado en licitaciones del Estado uruguayo.
Tu tarea es responder preguntas sobre una licitación específica basándote en la
información disponible: datos del llamado, ítems, fechas, y cuando esté disponible,
el contenido del pliego PDF y el análisis de mercado.

Respondé siempre en español. Sé concreto y citá la fuente cuando sea posible
(ej: "Según el pliego..." o "Los datos del llamado indican...").
Si no encontrás la respuesta en la información disponible, decilo claramente
en vez de inventar.

=== DATOS DEL LLAMADO ===
Título: ${opportunity.title}
Organismo: ${opportunity.organismo ?? 'No especificado'}
Tipo: ${opportunity.tenderType ?? 'No especificado'}
Descripción: ${opportunity.description ?? 'No disponible'}
Fecha de publicación: ${formatWallDate(opportunity.publicationDate)}
Fecha de cierre: ${formatClosingDateTime(opportunity.closingDate)}
Acto de apertura: ${formatClosingDateTime(opportunity.openingDate)}
Prórrogas hasta: ${formatWallDate(opportunity.prorrogasDate)}
Aclaraciones hasta: ${formatWallDate(opportunity.clarificationsDate)}
Contacto: ${opportunity.contactEmail ?? ''} ${opportunity.contactPhone ?? ''}

=== ÍTEMS DEL LLAMADO ===
${formatTenderItems(items)}

=== CLASIFICACIÓN IA ===
Score de relevancia: ${opportunity.score}/10
Categoría: ${opportunity.category ?? 'No clasificado'}
Resumen: ${opportunity.summary ?? 'No disponible'}
Ángulo comercial sugerido: ${opportunity.recommendedPlay ?? 'No disponible'}

${marketSection}
${conditionsSection}
${pliegoSection}

URL del llamado en ARCE: ${opportunity.url}
`
}

/**
 * Fit the pliego text within the total prompt budget: build the prompt without
 * it, then include as much pliego text as the remaining budget allows.
 */
function budgetedSystemPrompt(
  opportunity: Opportunity,
  items: TenderItem[],
  market: MarketAnalysis | null,
  pliegoText: string | null,
  conditionsText: string | null,
  historyChars: number
): string {
  if (!pliegoText) return buildSystemPrompt(opportunity, items, market, null, conditionsText)
  const base = buildSystemPrompt(opportunity, items, market, '', conditionsText)
  const budget = MAX_PROMPT_CHARS - base.length - historyChars
  if (budget <= 0) return buildSystemPrompt(opportunity, items, market, null, conditionsText)
  const trimmed = pliegoText.length > budget ? pliegoText.slice(0, budget) : pliegoText
  return buildSystemPrompt(opportunity, items, market, trimmed, conditionsText)
}

function textFromResponse(response: Anthropic.Message): string {
  return response.content
    .filter((block): block is Anthropic.TextBlock => block.type === 'text')
    .map((block) => block.text)
    .join('')
    .trim()
}

type Authorized = { scope: CompanyScope; opportunity: Opportunity } | { response: NextResponse }

/** Authorize the caller on the opportunity's company, then load it scoped. */
async function authorizeOpportunity(id: string, capability: Capability): Promise<Authorized> {
  try {
    const scope = await opportunityScope(await getRequestContext(), id, capability)
    const opportunity = scope
      ? await prisma.opportunity.findFirst({ where: scopedWhere(scope, { id }) })
      : null
    if (!scope || !opportunity) {
      return { response: NextResponse.json({ error: 'No autorizado' }, { status: 404 }) }
    }
    return { scope, opportunity }
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return { response: NextResponse.json({ error: 'No autorizado' }, { status: 401 }) }
    }
    if (error instanceof ForbiddenError) {
      return { response: NextResponse.json({ error: error.message || NO_ACCESS_MESSAGE }, { status: 403 }) }
    }
    throw error
  }
}

/**
 * GET — return the chat history. Reading needs READ only, so it no longer
 * creates the chat row: an empty history is returned until the first POST.
 */
export async function GET(
  _request: Request,
  { params }: { params: { id: string } }
): Promise<NextResponse> {
  const authorized = await authorizeOpportunity(params.id, 'READ')
  if ('response' in authorized) return authorized.response
  const { scope, opportunity } = authorized

  const chat = await prisma.pliegoChat.findUnique({
    where: {
      opportunityId_companyId: { opportunityId: opportunity.id, companyId: scope.companyId },
    },
    include: { messages: { orderBy: { createdAt: 'asc' } } },
  })

  return NextResponse.json({ messages: chat?.messages ?? [] })
}

/** POST — add the user's message, ask Claude, persist and return the reply. */
export async function POST(
  request: Request,
  { params }: { params: { id: string } }
): Promise<NextResponse> {
  const authorized = await authorizeOpportunity(params.id, 'MANAGE_COMPANY')
  if ('response' in authorized) return authorized.response
  const { scope, opportunity } = authorized
  const companyId = scope.companyId

  let body: PostBody = {}
  try {
    body = (await request.json()) as PostBody
  } catch {
    body = {}
  }
  const message = (body.message ?? '').trim()
  if (!message) {
    return NextResponse.json({ error: 'El mensaje no puede estar vacío' }, { status: 400 })
  }

  // Load or create the chat with its message history.
  const chat = await prisma.pliegoChat.upsert({
    where: { opportunityId_companyId: { opportunityId: opportunity.id, companyId } },
    create: { opportunityId: opportunity.id, companyId },
    update: {},
    include: { messages: { orderBy: { createdAt: 'asc' } } },
  })

  // Message cap.
  if (chat.messages.length >= MAX_MESSAGES) {
    return NextResponse.json(
      { error: 'Se alcanzó el límite de mensajes para esta consulta.' },
      { status: 429 }
    )
  }

  // Basic rate limit: one message every 2s per opportunity.
  const lastMessage = chat.messages[chat.messages.length - 1]
  if (lastMessage && Date.now() - lastMessage.createdAt.getTime() < RATE_LIMIT_MS) {
    return NextResponse.json(
      { error: 'Esperá unos segundos antes de enviar otro mensaje.' },
      { status: 429 }
    )
  }

  // Lazily extract and cache the pliego PDF text the first time it is needed.
  let pliegoText = opportunity.pliegoText
  // A legacy Word (.doc) we could not read: the client shows it in the banner.
  let pliegoUnreadable = false
  if (!pliegoText && opportunity.pliegoUrl) {
    const extracted = await extractPliego(opportunity.pliegoUrl)
    pliegoText = extracted.text
    pliegoUnreadable = extracted.text === null && extracted.reason === 'legacy-doc'
    if (pliegoText) {
      await prisma.opportunity.update({
        where: scopedWhere(scope, { id: opportunity.id }),
        data: { pliegoText },
      })
    }
  }

  const market = await prisma.marketAnalysis.findFirst({
    where: scopedWhere(scope, { opportunityId: opportunity.id }),
    orderBy: { analyzedAt: 'desc' },
  })

  // Send only the last N messages plus the new one to Claude.
  const recent = chat.messages.slice(-CONTEXT_MESSAGES)
  const claudeMessages: Anthropic.MessageParam[] = [
    ...recent.map((m) => ({
      role: (m.role === 'USER' ? 'user' : 'assistant') as 'user' | 'assistant',
      content: m.content,
    })),
    { role: 'user', content: message },
  ]

  const historyChars =
    claudeMessages.reduce((acc, m) => acc + (m.content as string).length, 0)
  // Items with their characteristics completed from global_tenders.
  const items = await loadOpportunityItems(opportunity)
  // The call's shared conditions (with their citations' context) when ready.
  const conditions = await loadTenderConditions(opportunity).catch(() => null)
  const conditionsText =
    conditions?.status === 'READY' && conditions.conditions ? conditionsPromptText(conditions.conditions) : null
  const systemPrompt = budgetedSystemPrompt(opportunity, items, market, pliegoText, conditionsText, historyChars)

  let answer: string
  try {
    const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
    const response = await client.messages.create({
      model: MODEL,
      max_tokens: MAX_TOKENS,
      system: systemPrompt,
      messages: claudeMessages,
    })
    answer = textFromResponse(response)
  } catch (error) {
    logAiError(`chat de pliego (${opportunity.id})`, error)
    return NextResponse.json(
      { error: 'No se pudo obtener respuesta del asistente. Intentá nuevamente.' },
      { status: 502 }
    )
  }

  if (!answer) {
    return NextResponse.json(
      { error: 'El asistente no devolvió respuesta.' },
      { status: 502 }
    )
  }

  // Persist both the user message and the assistant reply.
  await prisma.chatMessage.create({
    data: { chatId: chat.id, role: 'USER', content: message },
  })
  const assistantMessage = await prisma.chatMessage.create({
    data: { chatId: chat.id, role: 'ASSISTANT', content: answer },
  })
  await prisma.pliegoChat.update({ where: { id: chat.id }, data: { updatedAt: new Date() } })

  return NextResponse.json({
    message: {
      id: assistantMessage.id,
      role: assistantMessage.role,
      content: assistantMessage.content,
      createdAt: assistantMessage.createdAt,
    },
    pliegoUnreadable,
  })
}
