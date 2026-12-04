import 'dotenv/config'
import { PrismaClient } from '@prisma/client'
import { checkTenantQuery } from './tenant-guard'
import { currentUnscopedReason } from './unscoped'

export class TenantGuardError extends Error {
  constructor(reason: string) {
    super(`[CRIBAL][TENANT-GUARD] ${reason}`)
    this.name = 'TenantGuardError'
  }
}

// "enforce" (default) throws on a violation; "log" only logs it. "log" is an
// operational escape hatch (set TENANT_GUARD_MODE=log and restart) should a
// legitimate query pattern ever be missed — never the normal setting.
const GUARD_MODE = process.env.TENANT_GUARD_MODE === 'log' ? 'log' : 'enforce'

function createClient() {
  return new PrismaClient({ log: ['error'] }).$extends({
    name: 'tenant-guard',
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          const verdict = checkTenantQuery({
            model,
            operation,
            args,
            unscoped: currentUnscopedReason() !== undefined,
          })
          if (!verdict.ok) {
            if (GUARD_MODE === 'enforce') throw new TenantGuardError(verdict.reason)
            console.error(`[CRIBAL][TENANT-GUARD] (modo log) ${verdict.reason}`)
          }
          return query(args)
        },
      },
    },
  })
}

type GuardedClient = ReturnType<typeof createClient>

const globalForPrisma = globalThis as unknown as {
  prisma: GuardedClient | undefined
}

export const prisma: GuardedClient = globalForPrisma.prisma ?? createClient()

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma

/** The interactive-transaction client of the guarded Prisma client. */
export type DbTransaction = Parameters<Parameters<GuardedClient['$transaction']>[0]>[0]
