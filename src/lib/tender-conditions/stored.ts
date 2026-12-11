import { z } from 'zod'
import { conditionsSchema } from './schema'
import { DOCUMENT_KINDS } from './document-kind'

/** What is stored in tender_conditions.data: the extraction plus its provenance. */
export const storedConditionsSchema = conditionsSchema.extend({
  documents: z.array(z.object({ name: z.string(), url: z.string(), kind: z.enum(DOCUMENT_KINDS).optional() })),
  /**
   * Requirements of earlier versions that are no longer in the pliego (key and
   * title), so the marks companies kept on them can still be named.
   */
  retiredRequirements: z.array(z.object({ key: z.string(), title: z.string() })).optional(),
  /** What generating this version cost (every model call of the cycle, failed attempts included). */
  cost: z
    .object({
      usd: z.number(),
      inputTokens: z.number().int(),
      outputTokens: z.number().int(),
      cacheWriteTokens: z.number().int(),
      cacheReadTokens: z.number().int(),
    })
    .optional(),
  /** Read from an opening record among the documents (the opportunity's state is not changed here). */
  openingHeld: z
    .object({
      date: z.string().nullable(),
      offersCount: z.number().int().nullable(),
      citation: z.object({ document: z.string(), page: z.number().int().nullable(), quote: z.string() }),
    })
    .optional(),
  verification: z.object({
    total: z.number().int(),
    verified: z.number().int(),
    /** Of the verified ones, approximate matches. */
    approx: z.number().int().optional(),
    /** Dates / numbers not written in their own citation. */
    valueMismatches: z.number().int().optional(),
  }),
})
export type StoredConditions = z.infer<typeof storedConditionsSchema>
