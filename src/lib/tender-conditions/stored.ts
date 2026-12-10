import { z } from 'zod'
import { conditionsSchema } from './schema'

/** What is stored in tender_conditions.data: the extraction plus its provenance. */
export const storedConditionsSchema = conditionsSchema.extend({
  documents: z.array(z.object({ name: z.string(), url: z.string() })),
  verification: z.object({
    total: z.number().int(),
    verified: z.number().int(),
    /** Dates / numbers not written in their own citation. */
    valueMismatches: z.number().int().optional(),
  }),
})
export type StoredConditions = z.infer<typeof storedConditionsSchema>
