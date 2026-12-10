import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { CHECK_STATUSES, isCheckStatus } from '../checks'

test('check statuses match the migration 36 CHECK constraint', () => {
  assert.deepEqual([...CHECK_STATUSES], ['PENDING', 'DONE', 'NA'])
  assert.equal(isCheckStatus('DONE'), true)
  assert.equal(isCheckStatus('done'), false)
  assert.equal(isCheckStatus(null), false)
  const sql = readFileSync(join(process.cwd(), 'prisma/migrations/36_add_requirement_checks/migration.sql'), 'utf8')
  assert.match(sql, /CHECK \("status" IN \('PENDING', 'DONE', 'NA'\)\)/)
  assert.match(sql, /FOREIGN KEY \("opportunityId", "companyId"\) REFERENCES "opportunities"\("id", "companyId"\) ON DELETE CASCADE/)
  assert.match(sql, /^BEGIN;$/m)
  assert.match(sql, /^COMMIT;$/m)
})
