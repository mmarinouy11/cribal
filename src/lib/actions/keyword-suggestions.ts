'use server'

import { prisma } from '@/lib/db/prisma'
import { getActiveCompanyScope, getRequestContext } from '@/lib/authz/request-context'
import { ActionError, runAction, type ActionResult } from '@/lib/authz/action-result'
import { logAiError } from '@/lib/ai/errors'
import { proposeKeywords } from '@/lib/keywords/regen'
import { suggestKeywordChanges, type KeywordSuggestions } from '@/lib/keywords/pliego-vocabulary'

// CRIBA2.1 Part 4: "Sugerir palabras clave" in Mi empresa → Perfil de búsqueda.
// Generated on demand and never persisted: the user ticks what to accept and
// saves the form as usual (keywords and, if any, exclusions).

export interface KeywordSuggestionsResult extends KeywordSuggestions {
  /** The company's exclusions now, the base the accepted ones are added to. */
  currentExclusions: string[]
}

export async function suggestCompanyKeywords(input: {
  description: string
  capabilities: string[]
  relevantKeywords: string[]
}): Promise<ActionResult<KeywordSuggestionsResult>> {
  return runAction(async () => {
    const { companyId } = await getActiveCompanyScope(await getRequestContext(), 'MANAGE_COMPANY')
    const company = await prisma.companyConfig.findUniqueOrThrow({
      where: { id: companyId },
      select: { companyName: true, excludedKeywords: true },
    })
    if (!input.description.trim() && input.capabilities.length === 0) {
      throw new ActionError('INVALID', 'Completá la descripción o las capacidades para poder sugerir palabras clave.')
    }
    try {
      const proposal = await proposeKeywords({
        companyName: company.companyName,
        description: input.description,
        capabilities: input.capabilities,
        relevantKeywords: input.relevantKeywords,
        excludedKeywords: company.excludedKeywords,
      })
      const suggestions = suggestKeywordChanges({ keywords: input.relevantKeywords, exclusions: company.excludedKeywords }, proposal)
      return { ...suggestions, currentExclusions: company.excludedKeywords }
    } catch (error) {
      logAiError('sugerencia de palabras clave', error)
      throw new ActionError('FAILED', 'No se pudieron generar sugerencias. Intentá de nuevo en un rato.')
    }
  })
}
